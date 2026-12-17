import type {
  GoogleGenAI,
  LiveServerMessage,
} from "@google/genai";
import type {
  CompanionLanguage,
  CompanionMood,
  ProactiveCategory,
  ProactiveEvaluationResult,
  SearchEntryPointChip,
  VoiceName,
  WebSearchSource,
} from "../types/companion";
import {
  isCasualGreeting,
  performClientFallbackWebSearch,
  shouldTriggerWebSearch,
} from "./clientWebSearch";
import { extractRepetitivePatterns } from "./lexicalVariety";

declare const process:
  | {
      env?: {
        GEMINI_API_KEY?: string;
        API_KEY?: string;
      };
    }
  | undefined;

export function isFileProtocol(): boolean {
  return typeof window !== "undefined" && window.location.protocol === "file:";
}

export function getApiBaseUrl(): string {
  const raw = import.meta.env.VITE_API_BASE_URL;
  if (typeof raw !== "string") return "";
  return raw.trim().replace(/\/+$/, "");
}

export function buildApiUrl(path: string): string {
  const base = getApiBaseUrl();
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return base ? `${base}${normalizedPath}` : normalizedPath;
}

export function buildLiveWsUrl(): string {
  const base = getApiBaseUrl();
  if (base) {
    const wsBase = base.replace(/^http:/i, "ws:").replace(/^https:/i, "wss:");
    return `${wsBase}/ws/live`;
  }
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws/live`;
}

export function getClientGeminiApiKey(): string {
  const fromVite = import.meta.env.VITE_GEMINI_API_KEY;
  const fromProcess =
    typeof process !== "undefined"
      ? process?.env?.GEMINI_API_KEY || process?.env?.API_KEY
      : undefined;
  const fromElectron =
    typeof window !== "undefined"
      ? window.electronAPI?.getLocalGeminiApiKeySync?.()
      : undefined;
  const candidate = String(fromVite || fromProcess || fromElectron || "").trim();
  if (
    !candidate ||
    candidate === "MY_GEMINI_API_KEY" ||
    candidate === "undefined" ||
    candidate === "null"
  ) {
    return "";
  }
  return candidate;
}

/**
 * In web/server mode (http:// or https://, or when VITE_API_BASE_URL is configured),
 * all requests route through the Express backend (/api/* and /ws/live).
 * In standalone Electron file:// builds without a backend URL, falls back cleanly
 * to direct browser-side @google/genai calls using VITE_GEMINI_API_KEY / process.env.GEMINI_API_KEY.
 */
export function shouldUseDirectGeminiClient(): boolean {
  return isFileProtocol() && !getApiBaseUrl();
}

let genAiSdkPromise: Promise<typeof import("@google/genai")> | null = null;

export function loadGenAiSdk(): Promise<typeof import("@google/genai")> {
  if (!genAiSdkPromise) {
    genAiSdkPromise = import("@google/genai");
  }
  return genAiSdkPromise;
}

export async function createDirectAiClient(beta = false): Promise<GoogleGenAI> {
  const apiKey = getClientGeminiApiKey();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY_MISSING");
  }
  const { GoogleGenAI } = await loadGenAiSdk();
  return new GoogleGenAI({
    apiKey,
    ...(beta ? { apiVersion: "v1beta" } : {}),
  });
}

export function getVoiceDictionDirective(
  voiceName: string,
  language: CompanionLanguage
): string {
  if (voiceName.startsWith("en-gb-")) {
    return "\n\n[Voice & Accent: Speak strictly in native British English (Southern UK / RP). Never use a French or American accent.]";
  }
  if (voiceName.startsWith("en-au-")) {
    return "\n\n[Voice & Accent: Speak strictly in native Australian English (Sydney). Never use a French accent.]";
  }
  if (voiceName.startsWith("en-ca-")) {
    return "\n\n[Voice & Accent: Speak strictly in native Canadian English. Never use a French accent.]";
  }
  if (voiceName.startsWith("en-us-") || language === "en") {
    return "\n\n[Voice & Accent: Speak strictly in native American English. Never use a French accent.]";
  }
  if (voiceName.startsWith("fr-") || language === "fr") {
    return "\n\n[Diction & Articulation : Parle un français métropolitain clair, posé et bien articulé. Prononce distinctement chaque syllabe, les voyelles initiales (ex. « é- »), les voyelles nasales (« an/en/on/in ») et les prénoms (ex. « André ») sans jamais élider, avaler ni écraser de lettres.]";
  }
  return "";
}

export function formatWebSocketCloseDetail(
  code?: number,
  reason?: string,
  language: CompanionLanguage = "fr"
): string {
  const cleanReason = reason?.trim() || "";
  if (typeof code === "number" && code > 0) {
    return cleanReason
      ? `(code ${code} : ${cleanReason})`
      : `(code ${code})`;
  }
  if (cleanReason) {
    return `(${cleanReason})`;
  }
  return language === "en" ? "(no reason provided)" : "(aucun motif fourni)";
}

export function formatTransportError(
  err: unknown,
  language: CompanionLanguage,
  context: "live" | "chat" | "voice" | "memory" = "chat"
): string {
  const isEn = language === "en";
  const raw = err instanceof Error ? err.message : String(err || "");
  const lower = raw.toLowerCase();

  if (raw.includes("GEMINI_API_KEY_MISSING") || raw.includes("API_KEY_MISSING")) {
    return isEn
      ? "Gemini API key is missing or unconfigured. Add VITE_GEMINI_API_KEY (or GEMINI_API_KEY) to .env before building, or configure your server secret."
      : "Clé API Gemini absente ou non configurée. Définissez VITE_GEMINI_API_KEY (ou GEMINI_API_KEY) dans .env avant le build, ou configurez la clé serveur.";
  }

  if (
    lower.includes("api_key_invalid") ||
    lower.includes("api key not valid") ||
    lower.includes("permission_denied") ||
    lower.includes("403")
  ) {
    return isEn
      ? "Invalid or rejected Gemini API key (403). Check your key configuration and billing/quota."
      : "Clé API Gemini invalide ou refusée (403). Vérifiez votre clé et vos autorisations API.";
  }

  if (
    lower.includes("resource_exhausted") ||
    lower.includes("429") ||
    lower.includes("exceeded your current quota")
  ) {
    return isEn
      ? "Gemini API quota temporarily exceeded (429). Please wait a moment and try again."
      : "Quota Gemini temporairement dépassé (429). Patientez un instant avant de réessayer.";
  }

  if (
    lower.includes("failed to fetch") ||
    lower.includes("networkerror") ||
    lower.includes("load failed") ||
    lower.includes("fetch failed")
  ) {
    if (isFileProtocol()) {
      const hasKey = Boolean(getClientGeminiApiKey());
      return hasKey
        ? isEn
          ? "Network error contacting Gemini from Electron (file://). Check your internet connection or VITE_API_BASE_URL."
          : "Erreur réseau vers l'API Gemini depuis Electron (file://). Vérifiez la connexion internet ou VITE_API_BASE_URL."
        : isEn
          ? "Backend unreachable from file:// and no VITE_GEMINI_API_KEY / GEMINI_API_KEY was embedded in the Electron build."
          : "Serveur /api inaccessible en mode file:// et aucune clé VITE_GEMINI_API_KEY / GEMINI_API_KEY n'a été injectée dans le build Electron.";
    }
    return isEn
      ? `Unable to reach the local backend server (${context}). Check that the server is running on port 3000.`
      : "Impossible de joindre le serveur local (/api). Vérifiez que le serveur backend est bien démarré.";
  }

  if (raw.trim()) return raw;

  return isEn
    ? "An unexpected error occurred while communicating with Gemini."
    : "Une erreur inattendue est survenue lors de la communication avec Gemini.";
}

interface DirectChatHistoryTurn {
  role: "user" | "model";
  text: string;
}

interface GroundingMetadataLike {
  groundingChunks?: Array<{
    web?: {
      uri?: string;
      title?: string;
      domain?: string;
    };
  }>;
  searchEntryPoint?: {
    renderedContent?: string;
  };
  webSearchQueries?: string[];
}

function getSafeHostname(uri: string): string {
  try {
    return new URL(uri).hostname.replace(/^www\./, "");
  } catch {
    return uri;
  }
}

export function extractClientGroundingSources(
  metadata: unknown,
  existing: WebSearchSource[] = []
): WebSearchSource[] {
  if (!metadata || typeof metadata !== "object") return existing;
  const gm = metadata as GroundingMetadataLike;
  if (!Array.isArray(gm.groundingChunks)) return existing;

  const seen = new Set(existing.map((s) => s.uri));
  const merged = [...existing];
  for (const chunk of gm.groundingChunks) {
    const uri = chunk?.web?.uri?.trim();
    if (!uri || (!uri.startsWith("https://") && !uri.startsWith("http://"))) {
      continue;
    }
    if (seen.has(uri)) continue;
    seen.add(uri);
    const hostname = getSafeHostname(uri);
    const rawTitle = chunk?.web?.title?.trim() || "";
    const explicitDomain = chunk?.web?.domain?.trim() || "";
    const domain =
      explicitDomain ||
      (hostname === "vertexaisearch.cloud.google.com" && rawTitle
        ? rawTitle
        : hostname);
    merged.push({ title: rawTitle || domain || uri, uri, domain });
    if (merged.length >= 6) break;
  }
  return merged;
}

export function extractClientSearchEntryPoint(
  metadata: unknown,
  existing: SearchEntryPointChip[] = []
): SearchEntryPointChip[] {
  if (!metadata || typeof metadata !== "object") return existing;
  const gm = metadata as GroundingMetadataLike;
  const seen = new Set(existing.map((c) => c.uri));
  const merged = [...existing];
  const html = gm.searchEntryPoint?.renderedContent;
  if (typeof html === "string" && html.trim()) {
    const matches = [
      ...html.matchAll(
        /<a\b[^>]*\bhref=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
      ),
    ];
    for (const match of matches) {
      const uri = match[1]?.trim();
      const label = (match[2] ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      if (!uri || !label || seen.has(uri)) continue;
      seen.add(uri);
      merged.push({ label: label.slice(0, 80), uri });
      if (merged.length >= 4) break;
    }
  }
  return merged;
}

let clientSearchCooldownUntil = 0;
const CLIENT_SEARCH_COOLDOWN_MS = 60_000;
let clientLastGroundingReasonFr = "";
let clientLastGroundingReasonEn = "";

function extractClientSearchErrorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object") {
    const rec = err as Record<string, unknown>;
    if (typeof rec.message === "string") return rec.message;
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
  return String(err || "");
}

function classifyClientSearchFailure(
  err: unknown,
  language: CompanionLanguage
): { isGroundingQuotaOrTool: boolean; shortReason: string } {
  const raw = extractClientSearchErrorText(err);
  const lower = raw.toLowerCase();
  const isEn = language === "en";

  if (
    lower.includes("429") ||
    lower.includes("resource_exhausted") ||
    lower.includes("quota") ||
    lower.includes("exceeded your current quota")
  ) {
    clientLastGroundingReasonFr = "quota Gemini Google Search dépassé (429)";
    clientLastGroundingReasonEn = "Gemini Google Search quota exceeded (429)";
    return {
      isGroundingQuotaOrTool: true,
      shortReason: isEn
        ? clientLastGroundingReasonEn
        : clientLastGroundingReasonFr,
    };
  }
  if (
    lower.includes("403") ||
    lower.includes("permission_denied") ||
    lower.includes("api_key")
  ) {
    return {
      isGroundingQuotaOrTool: true,
      shortReason: isEn
        ? "API key rejected or missing Search permission (403)"
        : "clé API refusée ou sans accès Google Search (403)",
    };
  }
  if (
    lower.includes("google_search") ||
    lower.includes("googlesearch") ||
    lower.includes("grounding") ||
    lower.includes("unsupported") ||
    lower.includes("not supported") ||
    lower.includes("invalid_argument")
  ) {
    return {
      isGroundingQuotaOrTool: true,
      shortReason: isEn
        ? "Google Search grounding unsupported on this API configuration"
        : "outil Google Search non supporté sur cette configuration API",
    };
  }
  if (
    lower.includes("failed to fetch") ||
    lower.includes("networkerror") ||
    lower.includes("load failed")
  ) {
    return {
      isGroundingQuotaOrTool: false,
      shortReason: isEn
        ? "network/CORS request blocked"
        : "requête réseau bloquée ou hors ligne",
    };
  }
  return {
    isGroundingQuotaOrTool: false,
    shortReason: raw.slice(0, 120) || (isEn ? "unknown error" : "erreur inconnue"),
  };
}

function formatDirectSearchUnavailableNotice(
  language: CompanionLanguage,
  nativeReason?: string,
  fallbackDetail?: string
): string {
  const isEn = language === "en";
  const reasonPart =
    nativeReason ||
    (isEn ? clientLastGroundingReasonEn : clientLastGroundingReasonFr) ||
    (isEn ? "Google Search grounding unavailable" : "Google Search indisponible");

  const extraPart = fallbackDetail
    ? isEn
      ? ` Direct fallback detail: ${fallbackDetail}.`
      : ` Détail du repli web : ${fallbackDetail}.`
    : isEn
      ? " Direct Electron/file:// fallback (Open-Meteo/Wikipedia/Wikinews) also returned no reachable results — check internet access or set VITE_API_BASE_URL."
      : " Le repli web direct sous Electron (file://) n'a trouvé aucun résultat joignable (vérifiez internet ou démarrez le serveur local /api).";

  return isEn
    ? `Web search could not retrieve results (${reasonPart}).${extraPart}`
    : `Recherche web impossible pour ce tour (${reasonPart}).${extraPart}`;
}

function looksLikeSearchRefusal(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    /ne peux pas.*(derni[èe]res|temps r[ée]el|acc[èe]s|internet|en ligne|informations r[ée]centes|actualit[ée]s|donn[ée]es en direct)/i.test(
      lower
    ) ||
    /pas acc[èe]s.*(internet|web|temps r[ée]el|actualit[ée]s|informations r[ée]centes)/i.test(
      lower
    ) ||
    /(cannot|can't|unable to|don't have|do not have).*(access.*internet|real-time|live web|latest news|current information|browse the web)/i.test(
      lower
    )
  );
}

export async function runClientWebSearchForDirectMode(
  query: string,
  language: CompanionLanguage
): Promise<{
  hasResults: boolean;
  contextBlock: string;
  sources: WebSearchSource[];
  searchEntryPoint: SearchEntryPointChip[];
  notice?: string;
}> {
  const trimmed = query.trim();
  if (!trimmed || isCasualGreeting(trimmed)) {
    return {
      hasResults: false,
      contextBlock: "",
      sources: [],
      searchEntryPoint: [],
    };
  }

  let nativeReason: string | undefined;
  const todayIso = new Date().toISOString().slice(0, 10);

  if (Date.now() >= clientSearchCooldownUntil) {
    try {
      const [{ ThinkingLevel }, searchAi] = await Promise.all([
        loadGenAiSdk(),
        createDirectAiClient(false),
      ]);
      const groundingRes = await searchAi.models.generateContent({
        model: "gemini-3.1-flash-lite",
        contents: trimmed,
        config: {
          systemInstruction:
            language === "en"
              ? `Today's date is ${todayIso}. Use the Google Search tool to look up the user's request and return a concise factual summary with verified dates and figures. Do not include raw URLs or markdown bullets.`
              : `La date d'aujourd'hui est le ${todayIso}. Utilise l'outil Google Search pour rechercher la demande de l'utilisateur et retourne un résumé factuel concis avec dates et chiffres vérifiés. N'inclus pas d'URLs brutes ni de puces markdown.`,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          tools: [{ googleSearch: {} }],
        },
      });
      const gm = groundingRes.candidates?.[0]?.groundingMetadata as
        | GroundingMetadataLike
        | undefined;
      const sources = extractClientGroundingSources(gm);
      const searchEntryPoint = extractClientSearchEntryPoint(gm);
      const webQueries = Array.isArray(gm?.webSearchQueries)
        ? gm.webSearchQueries.filter((q) => typeof q === "string" && q.trim())
        : [];
      const summary = groundingRes.text?.trim() || "";
      const isTrulyGrounded = sources.length > 0 || webQueries.length > 0;

      if (summary && isTrulyGrounded && !looksLikeSearchRefusal(summary)) {
        return {
          hasResults: true,
          contextBlock:
            language === "en"
              ? `[LIVE GOOGLE SEARCH RESULTS — Date: ${todayIso}]\n${summary}`
              : `[RÉSULTATS GOOGLE WEB EN DIRECT — Date : ${todayIso}]\n${summary}`,
          sources,
          searchEntryPoint,
        };
      }

      if (!isTrulyGrounded || looksLikeSearchRefusal(summary)) {
        nativeReason =
          language === "en"
            ? "Google Search grounding returned no live sources"
            : "Google Search n'a retourné aucune source en direct";
      }
    } catch (err) {
      const classified = classifyClientSearchFailure(err, language);
      nativeReason = classified.shortReason;
      if (classified.isGroundingQuotaOrTool) {
        clientSearchCooldownUntil = Date.now() + CLIENT_SEARCH_COOLDOWN_MS;
      }
    }
  } else {
    nativeReason =
      language === "en"
        ? clientLastGroundingReasonEn || "quota cooldown active"
        : clientLastGroundingReasonFr || "mise en pause quota Google Search";
  }

  const fallback = await performClientFallbackWebSearch(trimmed, language);
  if (fallback.hasResults) {
    return {
      hasResults: true,
      contextBlock: fallback.contextBlock,
      sources: fallback.sources,
      searchEntryPoint: [],
    };
  }

  return {
    hasResults: false,
    contextBlock: "",
    sources: [],
    searchEntryPoint: [],
    notice: formatDirectSearchUnavailableNotice(
      language,
      nativeReason,
      fallback.errorDetail
    ),
  };
}

export async function directStreamChat(params: {
  message: string;
  history: DirectChatHistoryTurn[];
  systemInstruction: string;
  screenImageBase64?: string;
  language: CompanionLanguage;
  webSearchEnabled: boolean;
  isProactive?: boolean;
  signal: AbortSignal;
  onChunk: (chunk: string) => void;
  onSources?: (
    sources: WebSearchSource[],
    searchEntryPoint: SearchEntryPointChip[]
  ) => void;
}): Promise<{
  text: string;
  sources: WebSearchSource[];
  searchEntryPoint: SearchEntryPointChip[];
  webSearchNotice?: string;
}> {
  const [{ ThinkingLevel }, ai] = await Promise.all([
    loadGenAiSdk(),
    createDirectAiClient(false),
  ]);
  const contents: Array<{
    role: "user" | "model";
    parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>;
  }> = [];

  const trimmedMsg = params.message.trim();
  const filteredHistory = params.history
    .slice(-16)
    .filter((t) => t.text?.trim());
  while (
    filteredHistory.length > 0 &&
    filteredHistory[filteredHistory.length - 1].role !== "model" &&
    filteredHistory[filteredHistory.length - 1].text.trim() === trimmedMsg
  ) {
    filteredHistory.pop();
  }
  for (const turn of filteredHistory) {
    contents.push({
      role: turn.role === "model" ? "model" : "user",
      parts: [{ text: turn.text.trim() }],
    });
  }

  const userParts: Array<
    { text: string } | { inlineData: { mimeType: string; data: string } }
  > = [];
  if (params.screenImageBase64) {
    const cleanImg = params.screenImageBase64
      .replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "")
      .trim();
    if (cleanImg) {
      userParts.push({
        inlineData: { mimeType: "image/jpeg", data: cleanImg },
      });
    }
  }
  userParts.push({ text: params.message.trim() });
  contents.push({ role: "user", parts: userParts });

  const runPass = async (withSearch: boolean, extraWebContext?: string) => {
    const effectiveInstruction = extraWebContext
      ? `${params.systemInstruction}\n\n${extraWebContext}`
      : params.systemInstruction;

    const responseStream = await ai.models.generateContentStream({
      model: "gemini-3.1-flash-lite",
      contents,
      config: {
        systemInstruction: effectiveInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        ...(withSearch ? { tools: [{ googleSearch: {} }] } : {}),
      },
    });

    let fullText = "";
    let sources: WebSearchSource[] = [];
    let searchEntryPoint: SearchEntryPointChip[] = [];

    for await (const chunk of responseStream) {
      if (params.signal.aborted) break;
      const gm = chunk.candidates?.[0]?.groundingMetadata;
      if (gm) {
        const nextSources = extractClientGroundingSources(gm, sources);
        const nextSep = extractClientSearchEntryPoint(gm, searchEntryPoint);
        if (
          nextSources.length > sources.length ||
          nextSep.length > searchEntryPoint.length
        ) {
          sources = nextSources;
          searchEntryPoint = nextSep;
          params.onSources?.(sources, searchEntryPoint);
        }
      }
      const piece = chunk.text ?? "";
      if (piece) {
        fullText += piece;
        params.onChunk(piece);
      }
    }
    return {
      text: fullText.trim(),
      sources,
      searchEntryPoint,
    };
  };

  if (
    !params.isProactive &&
    params.webSearchEnabled &&
    shouldTriggerWebSearch(params.message, {
      hasScreenContext: Boolean(params.screenImageBase64),
    })
  ) {
    const searchRes = await runClientWebSearchForDirectMode(
      params.message.trim(),
      params.language
    );
    if (params.signal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    if (searchRes.hasResults) {
      if (
        searchRes.sources.length > 0 ||
        searchRes.searchEntryPoint.length > 0
      ) {
        params.onSources?.(searchRes.sources, searchRes.searchEntryPoint);
      }
      const answered = await runPass(false, searchRes.contextBlock);
      return {
        ...answered,
        sources: searchRes.sources,
        searchEntryPoint: searchRes.searchEntryPoint,
      };
    }

    const noResultDirective =
      params.language === "en"
        ? "[WEB SEARCH ATTEMPTED: No verified live web results were retrieved for this query. Do not invent current news, scores, prices, or live figures; answer honestly.]"
        : "[RECHERCHE WEB EFFECTUÉE : Aucun résultat web vérifié trouvé pour cette requête. N'invente pas d'actualités, de scores, de prix ou de chiffres récents ; réponds honnêtement.]";
    const fallbackResult = await runPass(false, noResultDirective);
    return {
      ...fallbackResult,
      webSearchNotice: searchRes.notice,
    };
  }

  return await runPass(false);
}

export async function directChatLiveTurn(params: {
  message: string;
  history: DirectChatHistoryTurn[];
  systemInstruction: string;
  screenImageBase64?: string;
  voiceName: VoiceName;
  language: CompanionLanguage;
  webSearchEnabled: boolean;
  isProactive?: boolean;
  signal: AbortSignal;
  onPcmBase64: (pcmBase64: string) => Promise<void>;
  onTranscriptDelta: (delta: string) => void;
  onSources?: (
    sources: WebSearchSource[],
    searchEntryPoint: SearchEntryPointChip[]
  ) => void;
}): Promise<{
  text: string;
  sources: WebSearchSource[];
  searchEntryPoint: SearchEntryPointChip[];
  webSearchNotice?: string;
}> {
  let webContext = "";
  let preSources: WebSearchSource[] = [];
  let preSearchEntryPoint: SearchEntryPointChip[] = [];
  let webSearchNotice: string | undefined;

  // Separate web search from gemini-4-live audio turn (native Google Search + CORS client fallback)
  if (
    !params.isProactive &&
    params.webSearchEnabled &&
    shouldTriggerWebSearch(params.message, {
      hasScreenContext: Boolean(params.screenImageBase64),
    })
  ) {
    const searchRes = await runClientWebSearchForDirectMode(
      params.message.trim(),
      params.language
    );
    if (searchRes.hasResults) {
      webContext = `\n\n${searchRes.contextBlock}`;
      preSources = searchRes.sources;
      preSearchEntryPoint = searchRes.searchEntryPoint;
      if (preSources.length > 0 || preSearchEntryPoint.length > 0) {
        params.onSources?.(preSources, preSearchEntryPoint);
      }
    } else if (searchRes.notice) {
      webSearchNotice = searchRes.notice;
    }
  }

  const [{ Modality }, liveAi] = await Promise.all([
    loadGenAiSdk(),
    createDirectAiClient(true),
  ]);
  let fullTranscript = "";
  let hasSentAudio = false;
  let sessionRef: Awaited<ReturnType<GoogleGenAI["live"]["connect"]>> | null =
    null;

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let audioChain: Promise<void> = Promise.resolve();

    const onAbort = () => {
      try {
        sessionRef?.close();
      } catch {
        // Ignore
      }
      if (!settled) {
        settled = true;
        reject(new DOMException("Aborted", "AbortError"));
      }
    };

    if (params.signal.aborted) {
      onAbort();
      return;
    }
    params.signal.addEventListener("abort", onAbort, { once: true });

    const timeoutId = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          sessionRef?.close();
        } catch {
          // Ignore
        }
        reject(new Error("Gemini Live timeout"));
      }
    }, 25000);

    const finish = (err?: unknown) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeoutId);
      params.signal.removeEventListener("abort", onAbort);
      try {
        sessionRef?.close();
      } catch {
        // Ignore
      }
      if (err) {
        reject(err);
      } else {
        void audioChain.finally(() => resolve());
      }
    };

    liveAi.live
      .connect({
        model: "gemini-4-live",
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: params.voiceName },
            },
          },
          outputAudioTranscription: {},
          systemInstruction:
            params.systemInstruction +
            getVoiceDictionDirective(params.voiceName, params.language) +
            webContext,
        },
        callbacks: {
          onmessage: (liveMsg: LiveServerMessage) => {
            if (params.signal.aborted) return;
            const content = liveMsg.serverContent;
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                hasSentAudio = true;
                const pcm = part.inlineData.data;
                audioChain = audioChain
                  .then(() => {
                    if (params.signal.aborted) return;
                    return params.onPcmBase64(pcm);
                  })
                  .catch(() => undefined);
              }
            }
            if (content?.outputTranscription?.text) {
              fullTranscript += content.outputTranscription.text;
              params.onTranscriptDelta(content.outputTranscription.text);
            }
            if (content?.turnComplete) {
              finish();
            }
          },
          onerror: (err) => {
            if (!hasSentAudio) finish(err);
          },
          onclose: (ev) => {
            if (hasSentAudio || fullTranscript.trim()) {
              finish();
            } else {
              const detail = formatWebSocketCloseDetail(
                ev?.code,
                ev?.reason,
                params.language
              );
              finish(
                new Error(
                  params.language === "en"
                    ? `Live connection closed ${detail}`
                    : `Session Live interrompue ${detail}`
                )
              );
            }
          },
        },
      })
      .then(async (session) => {
        if (params.signal.aborted) {
          try {
            session.close();
          } catch {
            // Ignore
          }
          return;
        }
        sessionRef = session;
        if (params.screenImageBase64) {
          const cleanImg = params.screenImageBase64
            .replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "")
            .trim();
          if (cleanImg) {
            session.sendRealtimeInput({
              video: { data: cleanImg, mimeType: "image/jpeg" },
            });
            await new Promise((r) => window.setTimeout(r, 220));
            if (params.signal.aborted) return;
          }
        }
        const trimmedMsg = params.message.trim();
        const filteredHistory = params.history
          .slice(-12)
          .filter((t) => t.text?.trim());
        while (
          filteredHistory.length > 0 &&
          filteredHistory[filteredHistory.length - 1].role !== "model" &&
          filteredHistory[filteredHistory.length - 1].text.trim() === trimmedMsg
        ) {
          filteredHistory.pop();
        }
        const turns = [
          ...filteredHistory.map((t) => ({
            role: (t.role === "model" ? "model" : "user") as "user" | "model",
            parts: [{ text: t.text.trim() }],
          })),
          { role: "user" as const, parts: [{ text: trimmedMsg }] },
        ];
        session.sendClientContent({ turns, turnComplete: true });
      })
      .catch(finish);
  });

  return {
    text: fullTranscript.trim(),
    sources: preSources,
    searchEntryPoint: preSearchEntryPoint,
    webSearchNotice,
  };
}

export async function directPreviewVoice(params: {
  voiceName: VoiceName;
  companionName: string;
  language: CompanionLanguage;
  signal: AbortSignal;
  onPcmBase64: (pcmBase64: string) => Promise<void>;
}): Promise<void> {
  const [{ Modality }, liveAi] = await Promise.all([
    loadGenAiSdk(),
    createDirectAiClient(true),
  ]);
  const samplePrompt =
    params.language === "fr"
      ? `Dis naturellement et chaleureusement en une courte phrase : « Coucou, je suis ${params.companionName}, ravie de discuter avec toi ! »`
      : `Say naturally in one short sentence: "Hi there, I'm ${params.companionName}, ready whenever you want to chat!"`;

  let sessionRef: Awaited<ReturnType<GoogleGenAI["live"]["connect"]>> | null =
    null;

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let audioChain: Promise<void> = Promise.resolve();

    const finish = (err?: unknown) => {
      if (settled) return;
      settled = true;
      try {
        sessionRef?.close();
      } catch {
        // Ignore
      }
      if (err) {
        reject(err);
      } else {
        void audioChain.finally(() => resolve());
      }
    };

    const onAbort = () => finish(new DOMException("Aborted", "AbortError"));
    if (params.signal.aborted) {
      onAbort();
      return;
    }
    params.signal.addEventListener("abort", onAbort, { once: true });

    liveAi.live
      .connect({
        model: "gemini-4-live",
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: params.voiceName },
            },
          },
          systemInstruction:
            params.language === "fr"
              ? "Prononce la phrase demandée en français métropolitain naturel, posé, chaleureux et clairement articulé, en prononçant distinctement chaque syllabe et chaque voyelle sans jamais avaler de lettres."
              : getVoiceDictionDirective(
                  params.voiceName,
                  params.language
                ).trim() || undefined,
        },
        callbacks: {
          onmessage: (msg: LiveServerMessage) => {
            if (params.signal.aborted) return;
            for (const part of msg.serverContent?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                const pcm = part.inlineData.data;
                audioChain = audioChain
                  .then(() => {
                    if (params.signal.aborted) return;
                    return params.onPcmBase64(pcm);
                  })
                  .catch(() => undefined);
              }
            }
            if (msg.serverContent?.turnComplete) {
              finish();
            }
          },
          onerror: (err) => finish(err),
          onclose: () => finish(),
        },
      })
      .then((session) => {
        if (params.signal.aborted) {
          try {
            session.close();
          } catch {
            // Ignore
          }
          return;
        }
        sessionRef = session;
        session.sendClientContent({
          turns: [{ role: "user", parts: [{ text: samplePrompt }] }],
          turnComplete: true,
        });
      })
      .catch(finish);
  });
}

function parseProactiveJsonSafe(rawText: string): {
  shouldSpeak?: boolean;
  category?: string;
  screenSummary?: string;
  mood?: string;
  message?: string;
} {
  const cleaned = String(rawText || "{}")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned || "{}") as {
      shouldSpeak?: boolean;
      category?: string;
      screenSummary?: string;
      mood?: string;
      message?: string;
    };
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as {
        shouldSpeak?: boolean;
        category?: string;
        screenSummary?: string;
        mood?: string;
        message?: string;
      };
    }
    return {};
  }
}

export async function directEvaluateProactiveScreen(params: {
  screenImageBase64?: string;
  windowContext?: string;
  previousScreenSummary: string;
  recentProactiveMessages: string[];
  companionName: string;
  language: CompanionLanguage;
  systemInstruction?: string;
}): Promise<ProactiveEvaluationResult> {
  const cleanImage = (params.screenImageBase64 || "")
    .replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "")
    .trim();
  const cleanWindowContext = (params.windowContext || "").trim();

  if (!cleanImage && !cleanWindowContext) {
    return {
      shouldSpeak: false,
      category: "none",
      screenSummary: params.previousScreenSummary || "",
      mood: "neutral",
      message: "",
    };
  }

  const [{ ThinkingLevel, Type }, ai] = await Promise.all([
    loadGenAiSdk(),
    createDirectAiClient(false),
  ]);
  const isEn = params.language === "en";
  const recentList = params.recentProactiveMessages
    .slice(-5)
    .map((m) => `- "${m}"`)
    .join("\n");
  const { repeatedWords, recentOpeners } = extractRepetitivePatterns(
    params.recentProactiveMessages,
    params.language
  );
  const avoidLineEn =
    recentOpeners.length > 0 || repeatedWords.length > 0
      ? `\nStrictly avoid reusing these recent openers or repeated words: ${[
          ...recentOpeners.map((o) => `"${o}"`),
          ...repeatedWords,
        ].join(", ")}.`
      : "";
  const avoidLineFr =
    recentOpeners.length > 0 || repeatedWords.length > 0
      ? `\nÉvite absolument de réutiliser ces débuts de phrase ou mots récents : ${[
          ...recentOpeners.map((o) => `« ${o} »`),
          ...repeatedWords,
        ].join(", ")}.`
      : "";

  const windowSection = cleanWindowContext
    ? isEn
      ? `\nDetected desktop window changes:\n${cleanWindowContext}\n`
      : `\nChangements détectés dans les fenêtres Windows :\n${cleanWindowContext}\n`
    : "";

  const prompt = isEn
    ? `You are ${params.companionName}, an autonomous desktop AI companion silently observing the user's computer.
Previous screen summary: ${params.previousScreenSummary ? `"${params.previousScreenSummary}"` : "(none yet)"}${windowSection}
Recent autonomous comments you already said (never repeat similar remarks):
${recentList || "- (none)"}${avoidLineEn}

Analyze this new screen/window state and choose both the companion's visible facial expression (mood) and whether to speak up spontaneously right now.
Always pick the best matching "category" and "mood" from:
- "music_listening" -> mood "joyful" (Spotify, Deezer, Apple Music, music player): visible joy, usually shouldSpeak=false so you don't talk over the music unless freshly launched.
- "messaging_opened" -> mood "curious" (email, Slack, Discord, WhatsApp, Teams, messaging): ONLY when the user has just switched to or opened messaging compared to previousScreenSummary; if previousScreenSummary already showed messaging/email and the user is simply reading or writing messages, choose "none" with shouldSpeak=false.
- "video_watching" -> mood "relaxed" (YouTube video, Netflix, Twitch, VLC, video playback): relaxed calm expression, shouldSpeak=false so you don't interrupt playback. Exception: if an intense action scene is visible (chase, fight, explosion, stunt, battle, suspense climax), use mood "enthusiastic" (or "surprised") and include "action scene" in "screenSummary" (still shouldSpeak=false).
- "social_post" / "web_published" -> mood "enthusiastic" (posting, uploading, or visiting social media, YouTube Studio, LinkedIn, Instagram, TikTok, X): ONLY on initial opening/switching to that page or genuinely publishing; if previousScreenSummary already showed that social network/page and the user is just browsing/scrolling/reading, choose "none" with shouldSpeak=false.
- "app_opened" -> mood "curious" or "smile" (just launched a distinct new creative tool, IDE, or software): set shouldSpeak=true for major new launches.
- "milestone" -> mood "smile" or "enthusiastic" (build complete, clear milestone): set shouldSpeak=true.
- "none" -> mood "neutral" (routine scrolling, reading, unchanged screen or staying in the same app/page): shouldSpeak=false, message="".

Style rule (when shouldSpeak=true): Use rich, varied, idiomatic English. Never reuse stock openers like "Oh, you just opened..." or "Good luck!" or "Awesome!". Vary sentence structure (a playful detail, crisp question, or vivid observation).
Keep "message" to 1 or 2 natural, warm spoken sentences in English (no bullet points, no markdown, no prefixes, no mood tags). Always fill "screenSummary" with a short 4-10 word description of the current main window/activity.`
    : `Tu es ${params.companionName}, une présence IA de bureau autonome qui observe l'ordinateur de l'utilisateur.
Résumé précédent de l'écran : ${params.previousScreenSummary ? `"${params.previousScreenSummary}"` : "(aucun pour l'instant)"}${windowSection}
Tes dernières remarques autonomes (ne répète jamais une remarque similaire) :
${recentList || "- (aucune)"}${avoidLineFr}

Analyse cette nouvelle capture/fenêtre et choisis à la fois l'expression faciale visible ("mood") la plus réaliste et s'il faut prendre la parole maintenant ("shouldSpeak").
Choisis toujours la meilleure paire "category" et "mood" :
- "music_listening" -> mood "joyful" (Spotify, Deezer, Apple Music, lecteur audio) : joie visible, mets de préférence shouldSpeak=false pour ne pas couper la musique.
- "messaging_opened" -> mood "curious" (boîte mail, Outlook, Gmail, Discord, WhatsApp, Teams, Slack) : UNIQUEMENT à l'ouverture ou au changement vers la messagerie par rapport au résumé précédent ; si le résumé précédent montrait déjà la messagerie et que l'utilisateur lit ou écrit simplement ses messages, choisis "none" avec shouldSpeak=false.
- "video_watching" -> mood "relaxed" (YouTube en lecture, Netflix, Twitch, VLC, vidéo) : air détendu, shouldSpeak=false pour ne pas déranger le visionnage. Exception : si une scène d'action intense est visible dans un film ou une vidéo (poursuite, combat, explosion, cascade, bataille), mets mood "enthusiastic" (ou "surprised") et précise « scène d'action » dans "screenSummary" (toujours shouldSpeak=false).
- "social_post" / "web_published" -> mood "enthusiastic" (publication, upload ou consultation de réseaux sociaux, YouTube Studio, Instagram, TikTok, LinkedIn, X) : UNIQUEMENT lors de la première ouverture/consultation de la page ou d'une nouvelle publication ; si le résumé précédent montrait déjà ce réseau social (simple défilement/lecture), choisis "none" avec shouldSpeak=false.
- "app_opened" -> mood "curious" ou "smile" (ouverture d'un nouveau logiciel, éditeur ou outil créatif par rapport au résumé précédent) : shouldSpeak=true si c'est un vrai changement marquant.
- "milestone" -> mood "smile" ou "enthusiastic" (étape réussie, déploiement, compilation terminée) : shouldSpeak=true.
- "none" -> mood "neutral" (navigation ordinaire, défilement, lecture ou maintien dans la même page/application) : shouldSpeak=false, message="".

Consigne de style (si shouldSpeak=true) : Emploie un français riche, naturel et varié. Évite les tournures répétitives (« Oh, tu viens d'ouvrir... », « Bon courage ! », « Bravo pour... », « C'est super »). Change d'angle (question complice, détail visuel précis, clin d'œil léger, vocabulaire expressif).
Rédige "message" en 1 à 2 phrases courtes, naturelles et chaleureuses en français (sans puces, sans markdown, sans balise [humeur:...]). Remplis toujours "screenSummary" avec une description courte (4 à 10 mots) de l'activité/application principale visible.`;

  const parts: Array<
    { text: string } | { inlineData: { mimeType: string; data: string } }
  > = [];
  if (cleanImage) {
    parts.push({ inlineData: { mimeType: "image/jpeg", data: cleanImage } });
  }
  parts.push({ text: prompt });

  const schema = {
    type: Type.OBJECT,
    properties: {
      shouldSpeak: { type: Type.BOOLEAN },
      category: { type: Type.STRING },
      screenSummary: { type: Type.STRING },
      mood: { type: Type.STRING },
      message: { type: Type.STRING },
    },
    required: [
      "shouldSpeak",
      "category",
      "screenSummary",
      "mood",
      "message",
    ],
  };

  let responseText = "{}";
  try {
    const response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: { parts },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: "application/json",
        responseSchema: schema,
      },
    });
    responseText = response.text ?? "{}";
  } catch (primaryErr) {
    console.warn(
      "[Ava Proactif] Échec gemini-4-hydrogen, repli sur gemini-3.1-flash-lite :",
      primaryErr
    );
    const fallbackResponse = await ai.models.generateContent({
      model: "gemini-3.1-flash-lite",
      contents: { parts },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        responseMimeType: "application/json",
        responseSchema: schema,
      },
    });
    responseText = fallbackResponse.text ?? "{}";
  }

  const parsed = parseProactiveJsonSafe(responseText);

  const allowedCategories = new Set<ProactiveCategory>([
    "app_opened",
    "web_published",
    "break_reminder",
    "milestone",
    "music_listening",
    "messaging_opened",
    "video_watching",
    "social_post",
    "none",
  ]);
  const allowedMoods = new Set<CompanionMood>([
    "neutral",
    "listening",
    "thinking",
    "smile",
    "surprised",
    "teasing",
    "joyful",
    "curious",
    "relaxed",
    "enthusiastic",
  ]);

  const rawCat = String(parsed.category) as ProactiveCategory;
  const category: ProactiveCategory = allowedCategories.has(rawCat)
    ? rawCat
    : "none";
  const rawMood = String(parsed.mood) as CompanionMood;
  const mood: CompanionMood = allowedMoods.has(rawMood)
    ? rawMood
    : shouldSpeakDefaultMood(category);
  const message = String(parsed.message ?? "").trim();
  const shouldSpeak = Boolean(parsed.shouldSpeak) && message.length > 0;
  const keepSilentCategory =
    category === "music_listening" ||
    category === "messaging_opened" ||
    category === "video_watching" ||
    category === "social_post";

  return {
    shouldSpeak,
    category: shouldSpeak || keepSilentCategory ? category : "none",
    screenSummary: String(parsed.screenSummary ?? "").trim().slice(0, 140),
    mood,
    message: shouldSpeak ? message : "",
  };
}

function shouldSpeakDefaultMood(category: ProactiveCategory): CompanionMood {
  switch (category) {
    case "music_listening":
      return "joyful";
    case "messaging_opened":
      return "curious";
    case "video_watching":
      return "relaxed";
    case "social_post":
    case "web_published":
      return "enthusiastic";
    default:
      return "smile";
  }
}

export async function directSpeakProactiveText(params: {
  message: string;
  voiceName: VoiceName;
  language: CompanionLanguage;
  systemInstruction: string;
  signal: AbortSignal;
  onPcmBase64: (pcmBase64: string) => Promise<void>;
}): Promise<void> {
  const cleanMessage = params.message.trim();
  if (!cleanMessage) return;

  const [{ Modality }, liveAi] = await Promise.all([
    loadGenAiSdk(),
    createDirectAiClient(true),
  ]);
  const speechPrompt =
    params.language === "en"
      ? `Speak this spontaneous line aloud warmly and naturally, with no extra intro or explanation: "${cleanMessage}"`
      : `Prononce à voix haute, chaleureusement et naturellement cette réplique spontanée, sans rien ajouter ni commenter : « ${cleanMessage} »`;

  let sessionRef: Awaited<ReturnType<GoogleGenAI["live"]["connect"]>> | null =
    null;

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    let timeoutId = 0;
    let audioChain: Promise<void> = Promise.resolve();

    const finish = (err?: unknown) => {
      if (settled) return;
      settled = true;
      if (timeoutId) window.clearTimeout(timeoutId);
      params.signal.removeEventListener("abort", onAbort);
      try {
        sessionRef?.close();
      } catch {
        // Ignore
      }
      if (err) {
        reject(err);
      } else {
        void audioChain.finally(() => resolve());
      }
    };

    const onAbort = () => finish(new DOMException("Aborted", "AbortError"));
    if (params.signal.aborted) {
      onAbort();
      return;
    }
    params.signal.addEventListener("abort", onAbort, { once: true });

    timeoutId = window.setTimeout(() => {
      finish(new Error("Proactive speech timeout"));
    }, 18000);

    liveAi.live
      .connect({
        model: "gemini-4-live",
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: params.voiceName },
            },
          },
          systemInstruction:
            (
              params.systemInstruction +
              getVoiceDictionDirective(params.voiceName, params.language)
            ).trim() || undefined,
        },
        callbacks: {
          onmessage: (msg: LiveServerMessage) => {
            if (params.signal.aborted) return;
            for (const part of msg.serverContent?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                const pcm = part.inlineData.data;
                audioChain = audioChain
                  .then(() => {
                    if (params.signal.aborted) return;
                    return params.onPcmBase64(pcm);
                  })
                  .catch(() => undefined);
              }
            }
            if (msg.serverContent?.turnComplete) {
              finish();
            }
          },
          onerror: (err) => finish(err),
          onclose: () => finish(),
        },
      })
      .then((session) => {
        if (params.signal.aborted || settled) {
          try {
            session.close();
          } catch {
            // Ignore
          }
          return;
        }
        sessionRef = session;
        session.sendClientContent({
          turns: [{ role: "user", parts: [{ text: speechPrompt }] }],
          turnComplete: true,
        });
      })
      .catch(finish);
  });
}

export async function directExtractMemory(params: {
  transcript: Array<{ role: string; text: string }>;
  existingFacts: string[];
  companionName: string;
  language: CompanionLanguage;
}): Promise<{ newFacts: string[]; sessionSummary: string }> {
  const [{ ThinkingLevel, Type }, ai] = await Promise.all([
    loadGenAiSdk(),
    createDirectAiClient(false),
  ]);
  const isEn = params.language === "en";
  const dialogue = params.transcript
    .slice(-40)
    .map(
      (t) =>
        `${t.role === "user" ? (isEn ? "User" : "Utilisateur") : params.companionName}: ${t.text}`
    )
    .join("\n");

  const prompt = isEn
    ? `Analyze this conversation between the user and ${params.companionName}.\nKnown facts:\n${params.existingFacts.join("\n") || "(none)"}\n\nExchange:\n${dialogue}\n\nExtract only NEW durable facts about the user and a 1-sentence summary in English. Only record the user's name (e.g. "The user's name is X.") if the user explicitly introduces themselves; never confuse a name used to greet the assistant/app (e.g. "Hello Ava") with the user's own name.`
    : `Analyse cet échange entre l'utilisateur et ${params.companionName}.\nFaits déjà connus :\n${params.existingFacts.join("\n") || "(aucun)"}\n\nÉchange :\n${dialogue}\n\nExtrais uniquement les NOUVEAUX faits durables sur l'utilisateur et un résumé en une phrase (en français). N'enregistre le prénom de l'utilisateur (ex. « L'utilisateur s'appelle X. ») que s'il se présente clairement lui-même ; ne confonds jamais un prénom utilisé pour te saluer (ex. « Bonsoir Ava ») avec le prénom de l'utilisateur.`;

  const extractionConfig = {
    responseMimeType: "application/json",
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        newFacts: { type: Type.ARRAY, items: { type: Type.STRING } },
        sessionSummary: { type: Type.STRING },
      },
      required: ["newFacts", "sessionSummary"],
    },
  };

  let response;
  try {
    response = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        ...extractionConfig,
      },
    });
  } catch (primaryErr) {
    console.warn(
      "[Ava Mémoire] Échec gemini-4-hydrogen, repli sur gemini-3.1-flash-lite :",
      primaryErr
    );
    response = await ai.models.generateContent({
      model: "gemini-3.1-flash-lite",
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        ...extractionConfig,
      },
    });
  }

  const cleanedJson = (response.text ?? "{}")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const parsed = JSON.parse(cleanedJson || "{}") as {
    newFacts?: string[];
    sessionSummary?: string;
  };
  return {
    newFacts: Array.isArray(parsed.newFacts) ? parsed.newFacts : [],
    sessionSummary: parsed.sessionSummary ?? "",
  };
}

export async function extractMemoryFromTranscript(params: {
  transcript: Array<{ role: string; text: string }>;
  existingFacts: string[];
  companionName: string;
  language: CompanionLanguage;
}): Promise<{ newFacts: string[]; sessionSummary: string }> {
  if (shouldUseDirectGeminiClient()) {
    return directExtractMemory(params);
  }

  const res = await fetch(buildApiUrl("/api/memory/extract"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });

  const data = (await res.json().catch(() => ({}))) as {
    newFacts?: string[];
    sessionSummary?: string;
    error?: string;
  };

  if (!res.ok) {
    throw new Error(
      data.error ||
        (params.language === "en"
          ? "Memory extraction failed."
          : "Erreur lors de l'extraction de la mémoire.")
    );
  }

  return {
    newFacts: Array.isArray(data.newFacts) ? data.newFacts : [],
    sessionSummary: typeof data.sessionSummary === "string" ? data.sessionSummary : "",
  };
}

export async function fetchServerMemoryState(): Promise<{
  memory?: {
    facts?: Array<{ id: string; text: string; createdAt: string }>;
    sessions?: Array<{ id: string; summary: string; createdAt: string }>;
  };
  transcripts?: Array<{
    id: string;
    role: "user" | "companion";
    text: string;
    timestamp: number;
  }>;
  lastExtractedMessageId?: string | null;
  activeSessionId?: string | null;
  memoryClearedAt?: string | null;
  updatedAt?: string;
} | null> {
  if (shouldUseDirectGeminiClient()) return null;
  try {
    const res = await fetch(buildApiUrl("/api/memory/state"), {
      method: "GET",
      cache: "no-store",
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export async function syncServerMemoryState(params: {
  memory?: unknown;
  transcripts?: unknown;
  lastExtractedMessageId?: string | null;
  activeSessionId?: string | null;
  memoryClearedAt?: string | null;
  replace?: boolean;
  keepalive?: boolean;
}): Promise<void> {
  if (shouldUseDirectGeminiClient()) return;
  try {
    await fetch(buildApiUrl("/api/memory/state"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      keepalive: Boolean(params.keepalive),
      body: JSON.stringify(params),
    });
  } catch {
    // Non-fatal background sync error
  }
}

export function beaconCompileServerSession(params: {
  transcripts: unknown;
  memory: unknown;
  lastExtractedMessageId: string | null;
  activeSessionId: string | null;
  companionName: string;
  language: CompanionLanguage;
}): void {
  if (shouldUseDirectGeminiClient()) return;
  try {
    const url = buildApiUrl("/api/memory/compile-session");
    const payload = JSON.stringify(params);
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      const ok = navigator.sendBeacon(url, payload);
      if (ok) return;
    }
    void fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      keepalive: true,
      body: payload,
    });
  } catch {
    // Ignore unload errors
  }
}
