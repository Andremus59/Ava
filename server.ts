import "dotenv/config";
import http from "node:http";
import path from "node:path";
import fs from "node:fs";
import express from "express";
import { WebSocketServer, WebSocket } from "ws";
import {
  GoogleGenAI,
  Modality,
  ThinkingLevel,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from "@google/genai";
import {
  performFallbackWebSearch,
  shouldTriggerWebSearch,
  type WebSearchSource,
} from "./server/webSearchFallback.ts";
import {
  compileAndSaveServerSession,
  loadAndReconcileServerMemoryState,
  saveServerMemoryState,
} from "./server/sessionMemoryStore.ts";
import {
  deduplicateRepeatedSentences,
  extractRepetitivePatterns,
} from "./src/utils/lexicalVariety.ts";
import {
  buildGetCurrentTimeTool,
  buildLiveTimeContextBlock,
  resolveTimeForLocationAsync,
} from "./src/utils/timeContext.ts";

let searchGroundingCooldownUntil = 0;
const SEARCH_COOLDOWN_MS = 60_000;

function markSearchGroundingQuotaHit() {
  searchGroundingCooldownUntil = Date.now() + SEARCH_COOLDOWN_MS;
}

function canUseNativeSearchGrounding(): boolean {
  return Date.now() >= searchGroundingCooldownUntil;
}

const GET_CURRENT_TIME_TOOL_DECLARATION: FunctionDeclaration =
  buildGetCurrentTimeTool(Type);

const SEARCH_WEB_TOOL_DECLARATION: FunctionDeclaration = {
  name: "search_web",
  description:
    "Search the live web ONLY when the user explicitly requests a web search or asks about weather, recent news, live sports scores, current prices/rates, or verifiable real-time external facts. NEVER call this for normal conversation, personal/memory chat, creative tasks, coding advice, or screen analysis.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: {
        type: Type.STRING,
        description: "Concise web search query keywords",
      },
    },
    required: ["query"],
  },
};

function ensureClockInInstruction(
  baseInstruction: string,
  language: "fr" | "en",
  clientTimeZone?: string
): string {
  if (
    baseInstruction.includes("[HORLOGE EN DIRECT") ||
    baseInstruction.includes("[LIVE CLOCK")
  ) {
    return baseInstruction;
  }
  const clockBlock = buildLiveTimeContextBlock(language, undefined, {
    clientTimeZone,
  });
  return `${clockBlock}\n\n${baseInstruction}`;
}

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === "production";

let cachedAiClient: GoogleGenAI | null = null;
let cachedBetaAiClient: GoogleGenAI | null = null;

function requireApiKey(): string {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY_MISSING");
  }
  return apiKey;
}

function getAiClient(): GoogleGenAI {
  const apiKey = requireApiKey();
  if (!cachedAiClient) {
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return cachedAiClient;
}

function getBetaAiClient(): GoogleGenAI {
  const apiKey = requireApiKey();
  if (!cachedBetaAiClient) {
    cachedBetaAiClient = new GoogleGenAI({
      apiKey,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return cachedBetaAiClient;
}

function extractErrorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object") {
    const record = err as Record<string, unknown>;
    if (typeof record.message === "string") return record.message;
    if (typeof record.reason === "string") return record.reason;
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
  return String(err);
}

function isTransientHighDemandError(err: unknown): boolean {
  const raw = extractErrorText(err);
  return (
    raw.includes("503") ||
    raw.includes("UNAVAILABLE") ||
    raw.toLowerCase().includes("high demand") ||
    raw.toLowerCase().includes("temporarily unavailable")
  );
}

async function withRetry<T>(
  fn: () => Promise<T>,
  maxAttempts = 3,
  baseDelayMs = 500
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts && isTransientHighDemandError(err)) {
        const delay = baseDelayMs * Math.pow(2, attempt - 1);
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

function classifyGeminiError(err: unknown): {
  status: number;
  code: string;
  message: string;
} {
  const raw = extractErrorText(err);
  if (raw.includes("GEMINI_API_KEY_MISSING")) {
    return {
      status: 500,
      code: "API_KEY_MISSING",
      message:
        "Clé API Gemini manquante. Veuillez la configurer dans Settings > Secrets.",
    };
  }
  if (isTransientHighDemandError(err)) {
    return {
      status: 503,
      code: "UNAVAILABLE",
      message:
        "Le service vocal Gemini connaît actuellement un pic de charge temporaire (503). Vous pouvez réessayer dans quelques secondes ou écrire en mode texte avec lecture vocale.",
    };
  }
  if (
    raw.includes("PERMISSION_DENIED") ||
    raw.includes("API_KEY_INVALID") ||
    raw.includes("403")
  ) {
    return {
      status: 403,
      code: "PERMISSION_DENIED",
      message:
        "Accès refusé ou clé API invalide. Vérifiez votre clé Gemini dans Settings > Secrets.",
    };
  }
  if (
    raw.includes("RESOURCE_EXHAUSTED") ||
    raw.includes("429") ||
    raw.toLowerCase().includes("exceeded your current quota")
  ) {
    return {
      status: 429,
      code: "RESOURCE_EXHAUSTED",
      message:
        "Quota temporairement dépassé. Veuillez patienter un instant avant de réessayer.",
    };
  }
  if (raw.includes("NOT_FOUND") || raw.includes("404")) {
    return {
      status: 404,
      code: "NOT_FOUND",
      message: "Modèle Gemini introuvable ou indisponible pour cette requête.",
    };
  }
  return {
    status: 500,
    code: "GEMINI_ERROR",
    message:
      raw || "Une erreur est survenue lors de la communication avec Gemini.",
  };
}

const VOICE_ID_PATTERN = /^[a-zA-Z0-9_-]{2,64}$/;
const LEGACY_VOICE_IDS = new Set([
  "Zephyr",
  "Kore",
  "Aoede",
  "Puck",
  "Charon",
  "Fenrir",
  "achernar",
  "aoede",
  "autonoe",
]);

function resolveLiveVoiceName(
  voiceName?: string,
  language: "fr" | "en" = "fr"
): string {
  const trimmed = voiceName?.trim();
  if (
    trimmed &&
    VOICE_ID_PATTERN.test(trimmed) &&
    !LEGACY_VOICE_IDS.has(trimmed)
  ) {
    return trimmed;
  }
  return language === "en" ? "en-gb-commercial-9" : "fr-fr-assistant-12";
}

function getServerAccentNote(
  voiceName: string,
  language: "fr" | "en"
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
    return "\n\n[Voix & Diction : Parle un français métropolitain naturel, posé et fluide, en articulant nettement les mots sans précipitation et sans jamais répéter tes phrases.]";
  }
  return "";
}

interface ChatHistoryTurn {
  role: "user" | "model";
  text: string;
}

interface GroundingChunkLike {
  web?: {
    uri?: string;
    title?: string;
    domain?: string;
  };
}

interface SearchEntryPointChip {
  label: string;
  uri: string;
}

interface GroundingMetadataLike {
  groundingChunks?: GroundingChunkLike[];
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

function decodeHtmlEntitiesMinimal(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function extractGroundingSources(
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
    const title = rawTitle || domain || uri;
    merged.push({ title, uri, domain });
    if (merged.length >= 6) break;
  }
  return merged;
}

function extractSearchEntryPoint(
  metadata: unknown,
  existing: SearchEntryPointChip[] = []
): SearchEntryPointChip[] {
  if (!metadata || typeof metadata !== "object") return existing;
  const gm = metadata as GroundingMetadataLike;
  const seen = new Set(existing.map((c) => c.uri));
  const merged = [...existing];

  const html = gm.searchEntryPoint?.renderedContent;
  if (typeof html === "string" && html.trim()) {
    const anchorMatches = [
      ...html.matchAll(
        /<a\b[^>]*\bhref=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi
      ),
    ];
    for (const match of anchorMatches) {
      const uri = match[1]?.trim();
      const label = decodeHtmlEntitiesMinimal(match[2] ?? "");
      if (!uri || !label || seen.has(uri)) continue;
      seen.add(uri);
      merged.push({ label: label.slice(0, 80), uri });
      if (merged.length >= 4) break;
    }
  }

  if (
    merged.length === 0 &&
    html &&
    Array.isArray(gm.webSearchQueries) &&
    gm.webSearchQueries.length > 0
  ) {
    for (const q of gm.webSearchQueries.slice(0, 3)) {
      const label = q?.trim();
      if (!label) continue;
      const uri = `https://www.google.com/search?q=${encodeURIComponent(label)}`;
      if (seen.has(uri)) continue;
      seen.add(uri);
      merged.push({ label: label.slice(0, 80), uri });
    }
  }

  return merged;
}

function isSearchGroundingFailure(err: unknown): boolean {
  const raw = extractErrorText(err).toLowerCase();
  return (
    raw.includes("429") ||
    raw.includes("resource_exhausted") ||
    raw.includes("quota") ||
    raw.includes("1007") ||
    raw.includes("1008") ||
    raw.includes("1011") ||
    raw.includes("google_search") ||
    raw.includes("googlesearch") ||
    raw.includes("grounding") ||
    raw.includes("tool") ||
    raw.includes("invalid_argument") ||
    raw.includes("not supported") ||
    raw.includes("unsupported") ||
    raw.includes("not implemented") ||
    raw.includes("before setup completed")
  );
}

async function performLiveSearchSynthesis(
  query: string,
  language: "fr" | "en"
): Promise<{
  hasResults: boolean;
  contextBlock: string;
  sources: WebSearchSource[];
  searchEntryPoint: SearchEntryPointChip[];
}> {
  const trimmed = query.trim();
  if (!trimmed) {
    return {
      hasResults: false,
      contextBlock: "",
      sources: [],
      searchEntryPoint: [],
    };
  }

  if (canUseNativeSearchGrounding()) {
    try {
      const ai = getAiClient();
      const res = await ai.models.generateContent({
        model: "gemini-3.1-flash-lite",
        contents: trimmed,
        config: {
          systemInstruction:
            language === "en"
              ? "Return a concise factual summary of verified web search results with current dates/figures. Do not include URLs or markdown bullets."
              : "Retourne un résumé factuel concis des résultats web vérifiés avec dates et chiffres à jour. N'inclus pas d'URLs ni de puces markdown.",
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          tools: [{ googleSearch: {} }],
        },
      });
      const gm = res.candidates?.[0]?.groundingMetadata;
      const sources = extractGroundingSources(gm);
      const searchEntryPoint = extractSearchEntryPoint(gm);
      const summary = res.text?.trim() || "";
      if (summary || sources.length > 0) {
        const contextBlock =
          language === "en"
            ? `[LIVE GOOGLE SEARCH RESULTS]\n${summary}`
            : `[RÉSULTATS GOOGLE WEB EN DIRECT]\n${summary}`;
        return {
          hasResults: true,
          contextBlock,
          sources,
          searchEntryPoint,
        };
      }
    } catch (err) {
      if (isSearchGroundingFailure(err)) {
        markSearchGroundingQuotaHit();
      }
    }
  }

  const fallback = await performFallbackWebSearch(trimmed, language);
  return {
    hasResults: fallback.hasResults,
    contextBlock: fallback.contextBlock,
    sources: fallback.sources,
    searchEntryPoint: [],
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "12mb" }));

  // Health & config status (never leaks API key)
  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      configured: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  // Text fallback & screen-aware chat endpoint (gemini-3.1-flash-lite, minimal thinking for instant responses)
  app.post("/api/chat", async (req, res) => {
    try {
      const ai = getAiClient();
      const {
        message,
        history = [],
        systemInstruction,
        screenImageBase64,
        language = "fr",
        stream = false,
        webSearchEnabled = false,
        isProactive = false,
      } = req.body as {
        message?: string;
        history?: ChatHistoryTurn[];
        systemInstruction?: string;
        screenImageBase64?: string;
        language?: "fr" | "en";
        stream?: boolean;
        webSearchEnabled?: boolean;
        isProactive?: boolean;
      };

      if (!message || !message.trim()) {
        res.status(400).json({
          error:
            language === "en"
              ? "Message cannot be empty."
              : "Le message ne peut pas être vide.",
        });
        return;
      }

      const contents: Array<{
        role: "user" | "model";
        parts: Array<
          | { text: string }
          | { inlineData: { mimeType: string; data: string } }
        >;
      }> = [];

      const trimmedMsg = message.trim();
      const filteredHistory = history.slice(-16).filter((t) => t.text?.trim());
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

      if (screenImageBase64) {
        userParts.push({
          inlineData: {
            mimeType: "image/jpeg",
            data: screenImageBase64,
          },
        });
      }
      userParts.push({ text: message.trim() });

      contents.push({
        role: "user",
        parts: userParts,
      });

      const fallbackInstruction =
        language === "en"
          ? "You are a realistic, warm, and natural desktop AI companion. Reply concisely in English."
          : "Tu es un compagnon IA de bureau réaliste, bienveillant et naturel. Réponds de façon concise en français.";
      const baseChatInstruction = ensureClockInInstruction(
        systemInstruction || fallbackInstruction,
        language
      );

      const buildRequestConfig = (
        withNativeSearch: boolean,
        extraWebContext?: string
      ) => ({
        systemInstruction: extraWebContext
          ? `${baseChatInstruction}\n\n${extraWebContext}`
          : baseChatInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        ...(withNativeSearch ? { tools: [{ googleSearch: {} }] } : {}),
      });

      const shouldUseSearchForTurn =
        !isProactive &&
        Boolean(webSearchEnabled) &&
        shouldTriggerWebSearch(message.trim(), {
          hasScreenContext: Boolean(screenImageBase64),
        });

      const runFallbackSearchAndNote = async () => {
        const fallback = await performFallbackWebSearch(message.trim(), language);
        return fallback;
      };

      if (stream) {
        res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("Connection", "keep-alive");
        res.flushHeaders?.();

        let clientClosed = false;
        res.on("close", () => {
          if (!res.writableEnded) {
            clientClosed = true;
          }
        });

        const runStreamAttempt = async (
          withNativeSearch: boolean,
          extraWebContext?: string
        ) => {
          const responseStream = await withRetry(() =>
            ai.models.generateContentStream({
              model: "gemini-3.1-flash-lite",
              contents,
              config: buildRequestConfig(withNativeSearch, extraWebContext),
            })
          );

          let fullText = "";
          let sources: WebSearchSource[] = [];
          let searchEntryPoint: SearchEntryPointChip[] = [];
          for await (const chunk of responseStream) {
            if (clientClosed || res.writableEnded) break;
            const gm = chunk.candidates?.[0]?.groundingMetadata;
            if (gm) {
              sources = extractGroundingSources(gm, sources);
              searchEntryPoint = extractSearchEntryPoint(gm, searchEntryPoint);
            }
            const piece = chunk.text ?? "";
            if (piece) {
              fullText += piece;
              res.write(`data: ${JSON.stringify({ chunk: piece })}\n\n`);
            }
          }
          return {
            fullText: deduplicateRepeatedSentences(fullText),
            sources,
            searchEntryPoint,
          };
        };

        try {
          let result: {
            fullText: string;
            sources: WebSearchSource[];
            searchEntryPoint: SearchEntryPointChip[];
          };
          let webSearchNotice: string | undefined;

          if (shouldUseSearchForTurn && canUseNativeSearchGrounding()) {
            try {
              result = await runStreamAttempt(true);
            } catch (searchErr) {
              if (isSearchGroundingFailure(searchErr)) {
                markSearchGroundingQuotaHit();
                const fallback = await runFallbackSearchAndNote();
                if (fallback.hasResults) {
                  result = await runStreamAttempt(false, fallback.contextBlock);
                  result.sources = fallback.sources;
                } else {
                  result = await runStreamAttempt(false);
                }
              } else {
                throw searchErr;
              }
            }
          } else if (shouldUseSearchForTurn) {
            const fallback = await runFallbackSearchAndNote();
            if (fallback.hasResults) {
              result = await runStreamAttempt(false, fallback.contextBlock);
              result.sources = fallback.sources;
            } else {
              result = await runStreamAttempt(false);
            }
          } else {
            result = await runStreamAttempt(false);
          }

          if (!clientClosed && !res.writableEnded) {
            res.write(
              `data: ${JSON.stringify({
                done: true,
                text: result.fullText,
                sources: result.sources,
                searchEntryPoint: result.searchEntryPoint,
                webSearchNotice,
              })}\n\n`
            );
          }
        } catch (streamErr) {
          if (!clientClosed && !res.writableEnded) {
            const classified = classifyGeminiError(streamErr);
            res.write(
              `data: ${JSON.stringify({ error: classified.message, code: classified.code })}\n\n`
            );
          }
        } finally {
          if (!res.writableEnded) {
            res.end();
          }
        }
        return;
      }

      let webSearchNotice: string | undefined;
      let sources: WebSearchSource[] = [];
      let searchEntryPoint: SearchEntryPointChip[] = [];
      let response;

      if (shouldUseSearchForTurn && canUseNativeSearchGrounding()) {
        try {
          response = await withRetry(() =>
            ai.models.generateContent({
              model: "gemini-3.1-flash-lite",
              contents,
              config: buildRequestConfig(true),
            })
          );
          const gm = response.candidates?.[0]?.groundingMetadata;
          sources = extractGroundingSources(gm);
          searchEntryPoint = extractSearchEntryPoint(gm);
        } catch (searchErr) {
          if (isSearchGroundingFailure(searchErr)) {
            markSearchGroundingQuotaHit();
            const fallback = await runFallbackSearchAndNote();
            if (fallback.hasResults) {
              sources = fallback.sources;
              response = await withRetry(() =>
                ai.models.generateContent({
                  model: "gemini-3.1-flash-lite",
                  contents,
                  config: buildRequestConfig(false, fallback.contextBlock),
                })
              );
            } else {
              response = await withRetry(() =>
                ai.models.generateContent({
                  model: "gemini-3.1-flash-lite",
                  contents,
                  config: buildRequestConfig(false),
                })
              );
            }
          } else {
            throw searchErr;
          }
        }
      } else if (shouldUseSearchForTurn) {
        const fallback = await runFallbackSearchAndNote();
        if (fallback.hasResults) {
          sources = fallback.sources;
          response = await withRetry(() =>
            ai.models.generateContent({
              model: "gemini-3.1-flash-lite",
              contents,
              config: buildRequestConfig(false, fallback.contextBlock),
            })
          );
        } else {
          response = await withRetry(() =>
            ai.models.generateContent({
              model: "gemini-3.1-flash-lite",
              contents,
              config: buildRequestConfig(false),
            })
          );
        }
      } else {
        response = await withRetry(() =>
          ai.models.generateContent({
            model: "gemini-3.1-flash-lite",
            contents,
            config: buildRequestConfig(false),
          })
        );
      }

      res.json({
        text: deduplicateRepeatedSentences(response.text ?? ""),
        sources,
        searchEntryPoint,
        webSearchNotice,
      });
    } catch (err) {
      const classified = classifyGeminiError(err);
      res.status(classified.status).json({
        code: classified.code,
        error: classified.message,
      });
    }
  });

  // Distills important facts & session summary from conversation transcripts
  app.post("/api/memory/extract", async (req, res) => {
    try {
      const ai = getAiClient();
      const {
        transcript,
        existingFacts = [],
        companionName = "Clara",
        language = "fr",
      } = req.body as {
        transcript?: Array<{ role: string; text: string }>;
        existingFacts?: string[];
        companionName?: string;
        language?: "fr" | "en";
      };

      if (!Array.isArray(transcript) || transcript.length === 0) {
        res.status(400).json({
          error:
            language === "en"
              ? "No conversation turns to analyze for memory extraction."
              : "Aucun échange à analyser pour extraire des souvenirs.",
        });
        return;
      }

      const isEn = language === "en";
      const formattedDialogue = transcript
        .slice(-40)
        .map(
          (t) =>
            `${t.role === "user" ? (isEn ? "User" : "Utilisateur") : companionName}: ${t.text}`
        )
        .join("\n");

      const prompt = isEn
        ? `Analyze this conversation between the user and ${companionName}.
Already known facts:
${existingFacts.length > 0 ? existingFacts.map((f) => `- ${f}`).join("\n") : "(none)"}

Recent exchange:
${formattedDialogue}

Extract only NEW durable and useful facts about the user (preferences, ongoing projects, name, habits, work or personal context) that are not already in known facts, plus a concise 1-sentence session summary in English. Only record the user's name (e.g. "The user's name is X.") if the user explicitly introduces themselves; never confuse a greeting or name addressed to the assistant/app (e.g. "Hello Ava") with the user's own name.`
        : `Analyse cet échange entre l'utilisateur et ${companionName}.
Faits déjà connus :
${existingFacts.length > 0 ? existingFacts.map((f) => `- ${f}`).join("\n") : "(aucun)"}

Échange récent :
${formattedDialogue}

Extrais uniquement les NOUVEAUX faits durables et utiles sur l'utilisateur (préférences, projets en cours, prénom, habitudes, contexte professionnel ou personnel) qui ne sont pas déjà dans les faits connus, ainsi qu'un bref résumé de session en une phrase (en français). N'enregistre le prénom de l'utilisateur (ex. « L'utilisateur s'appelle X. ») que s'il se présente clairement lui-même ; ne confonds jamais un prénom utilisé pour te saluer (ex. « Bonsoir Ava ») avec le prénom de l'utilisateur.`;

      const extractionConfig = {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            newFacts: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: isEn
                ? "List of new important, durable facts about the user."
                : "Liste de nouveaux faits importants et durables sur l'utilisateur.",
            },
            sessionSummary: {
              type: Type.STRING,
              description: isEn
                ? "Concise 1 to 2 sentence summary of what was discussed in this session."
                : "Résumé concis en 1 à 2 phrases de ce qui a été abordé durant la session.",
            },
          },
          required: ["newFacts", "sessionSummary"],
        },
      };

      let response;
      try {
        response = await withRetry(
          () =>
            ai.models.generateContent({
              model: "gemini-4-hydrogen",
              contents: prompt,
              config: {
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                ...extractionConfig,
              },
            }),
          1,
          350
        );
      } catch (primaryErr) {
        console.warn(
          "[Ava Mémoire] Échec gemini-4-hydrogen, repli sur gemini-3.1-flash-lite :",
          extractErrorText(primaryErr)
        );
        response = await withRetry(
          () =>
            ai.models.generateContent({
              model: "gemini-3.1-flash-lite",
              contents: prompt,
              config: {
                thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
                ...extractionConfig,
              },
            }),
          2,
          450
        );
      }

      const parsed = JSON.parse((response.text ?? "{}").trim()) as {
        newFacts?: string[];
        sessionSummary?: string;
      };

      res.json({
        newFacts: Array.isArray(parsed.newFacts) ? parsed.newFacts : [],
        sessionSummary: parsed.sessionSummary ?? "",
      });
    } catch (err) {
      const classified = classifyGeminiError(err);
      res.status(classified.status).json({
        code: classified.code,
        error: classified.message,
      });
    }
  });

  // Reload persisted memory & transcripts on startup (with auto-recovery compilation)
  app.get("/api/memory/state", (_req, res) => {
    try {
      const state = loadAndReconcileServerMemoryState();
      res.json(state);
    } catch (err) {
      const msg = extractErrorText(err) || "Failed to load persisted memory state.";
      res.status(500).json({ error: msg });
    }
  });

  // Save current memory & transcripts snapshot to disk
  app.post("/api/memory/state", (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        memory?: unknown;
        transcripts?: unknown;
        lastExtractedMessageId?: string | null;
        activeSessionId?: string | null;
        memoryClearedAt?: string | null;
        replace?: boolean;
      };
      const saved = saveServerMemoryState(body);
      res.json({ ok: true, state: saved });
    } catch (err) {
      const msg = extractErrorText(err) || "Failed to save memory state.";
      res.status(500).json({ error: msg });
    }
  });

  // End-of-session compiler & persistence endpoint (supports sendBeacon text/plain & JSON)
  app.post(
    "/api/memory/compile-session",
    express.text({ type: "text/plain", limit: "4mb" }),
    async (req, res) => {
      try {
        const rawBody =
          typeof req.body === "string"
            ? (JSON.parse(req.body || "{}") as Record<string, unknown>)
            : ((req.body ?? {}) as Record<string, unknown>);

        let aiClient: GoogleGenAI | null = null;
        try {
          aiClient = getAiClient();
        } catch {
          aiClient = null;
        }

        const compiled = await compileAndSaveServerSession({
          ai: aiClient,
          transcripts: rawBody.transcripts,
          memory: rawBody.memory,
          lastExtractedMessageId:
            typeof rawBody.lastExtractedMessageId === "string"
              ? rawBody.lastExtractedMessageId
              : null,
          activeSessionId:
            typeof rawBody.activeSessionId === "string"
              ? rawBody.activeSessionId
              : null,
          companionName:
            typeof rawBody.companionName === "string"
              ? rawBody.companionName
              : "Clara",
          language: rawBody.language === "en" ? "en" : "fr",
        });

        res.json({
          ok: true,
          ...compiled,
        });
      } catch (err) {
        const classified = classifyGeminiError(err);
        res.status(classified.status).json({
          code: classified.code,
          error: classified.message,
        });
      }
    }
  );

  // Expressive neural voice chat endpoint powered by Gemini Live (gemini-4-live)
  app.post("/api/chat-live", async (req, res) => {
    const {
      message,
      history = [],
      systemInstruction,
      screenImageBase64,
      voiceName,
      language = "fr",
      webSearchEnabled = false,
      isProactive = false,
    } = req.body as {
      message?: string;
      history?: ChatHistoryTurn[];
      systemInstruction?: string;
      screenImageBase64?: string;
      voiceName?: string;
      language?: "fr" | "en";
      webSearchEnabled?: boolean;
      isProactive?: boolean;
    };

    if (!message || !message.trim()) {
      res.status(400).json({
        error:
          language === "en"
            ? "Message cannot be empty."
            : "Le message ne peut pas être vide.",
      });
      return;
    }

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    let liveSession: Awaited<ReturnType<GoogleGenAI["live"]["connect"]>> | null =
      null;
    let settled = false;
    let clientClosed = false;

    const cleanupSession = () => {
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // Ignore already closed session
        }
        liveSession = null;
      }
    };

    const finishStream = () => {
      if (settled) return;
      settled = true;
      cleanupSession();
      if (!res.writableEnded) {
        res.end();
      }
    };

    res.on("close", () => {
      if (!res.writableEnded) {
        clientClosed = true;
        finishStream();
      }
    });

    try {
      const liveAi = getBetaAiClient();
      const chosenVoice = resolveLiveVoiceName(voiceName, language);
      const fallbackInstruction =
        language === "en"
          ? "You are a realistic, warm, and expressive desktop AI companion. Speak naturally with rich human intonation."
          : "Tu es un compagnon IA de bureau réaliste, chaleureux et expressif. Parle naturellement en français avec une intonation vivante et humaine.";

      const cleanScreenImageBase64 = screenImageBase64
        ? screenImageBase64
            .replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "")
            .trim()
        : "";
      const screenContextNote = cleanScreenImageBase64
        ? language === "en"
          ? "\n\n[Live Screen Context: A fresh screenshot of the user's current screen is attached to this turn. Describe and use what you see directly, ignoring any earlier turn where screen sharing was unavailable.]"
          : "\n\n[Contexte écran en direct : Une capture fraîche de l'écran actuel de l'utilisateur est transmise avec ce tour. Décris et utilise directement ce que tu vois, en ignorant tout tour précédent où le partage n'était pas actif.]"
        : "";
      const baseLiveChatInstruction = ensureClockInInstruction(
        systemInstruction || fallbackInstruction,
        language
      );
      const effectiveInstruction =
        baseLiveChatInstruction +
        getServerAccentNote(chosenVoice, language) +
        screenContextNote;

      const runChatLiveTurn = async (
        fallbackContext?: {
          contextBlock: string;
          sources: WebSearchSource[];
          searchEntryPoint?: SearchEntryPointChip[];
        }
      ) => {
        let fullTranscript = "";
        let hasSentAudio = false;
        const sources: WebSearchSource[] = fallbackContext?.sources
          ? [...fallbackContext.sources]
          : [];
        const searchEntryPoint: SearchEntryPointChip[] =
          fallbackContext?.searchEntryPoint
            ? [...fallbackContext.searchEntryPoint]
            : [];
        if (
          (sources.length > 0 || searchEntryPoint.length > 0) &&
          !clientClosed &&
          !res.writableEnded
        ) {
          res.write(
            `data: ${JSON.stringify({ sources, searchEntryPoint })}\n\n`
          );
        }

        const turnInstruction = fallbackContext?.contextBlock
          ? `${effectiveInstruction}\n\n${fallbackContext.contextBlock}`
          : effectiveInstruction;

        await new Promise<void>((resolve, reject) => {
          let turnDone = false;
          const timeoutId = setTimeout(() => {
            reject(new Error("Gemini Live response timeout."));
          }, 45000);

          const safeResolve = () => {
            if (turnDone) return;
            turnDone = true;
            clearTimeout(timeoutId);
            resolve();
          };
          const safeReject = (err: unknown) => {
            if (turnDone) return;
            turnDone = true;
            clearTimeout(timeoutId);
            cleanupSession();
            reject(err);
          };

          liveAi.live
            .connect({
              model: "gemini-4-live",
              config: {
                responseModalities: [Modality.AUDIO],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName: chosenVoice },
                  },
                },
                outputAudioTranscription: {},
                systemInstruction: turnInstruction,
              },
              callbacks: {
                onmessage: (liveMsg: LiveServerMessage) => {
                  if (clientClosed || res.writableEnded) {
                    safeResolve();
                    return;
                  }
                  const content = liveMsg.serverContent;
                  if (content?.modelTurn?.parts) {
                    for (const part of content.modelTurn.parts) {
                      if (part.inlineData?.data) {
                        hasSentAudio = true;
                        res.write(
                          `data: ${JSON.stringify({ pcmBase64: part.inlineData.data })}\n\n`
                        );
                      }
                    }
                  }
                  if (content?.outputTranscription?.text) {
                    fullTranscript += content.outputTranscription.text;
                    res.write(
                      `data: ${JSON.stringify({ transcriptDelta: content.outputTranscription.text })}\n\n`
                    );
                  }
                  if (content?.turnComplete) {
                    res.write(
                      `data: ${JSON.stringify({
                        done: true,
                        text: deduplicateRepeatedSentences(fullTranscript),
                        sources,
                        searchEntryPoint,
                      })}\n\n`
                    );
                    safeResolve();
                  }
                },
                onerror: (err) => {
                  if (!hasSentAudio) {
                    safeReject(err);
                  }
                },
                onclose: (ev) => {
                  if (!settled && !clientClosed && !turnDone) {
                    if (hasSentAudio) {
                      res.write(
                        `data: ${JSON.stringify({
                          done: true,
                          text: deduplicateRepeatedSentences(fullTranscript),
                          sources,
                          searchEntryPoint,
                        })}\n\n`
                      );
                      safeResolve();
                    } else {
                      const codeLabel =
                        typeof ev?.code === "number" ? `code ${ev.code}` : "";
                      const reasonLabel = ev?.reason?.trim() || "";
                      const detail = [codeLabel, reasonLabel]
                        .filter(Boolean)
                        .join(": ");
                      safeReject(
                        new Error(
                          detail
                            ? `Session vocale interrompue (${detail}).`
                            : "Session vocale interrompue."
                        )
                      );
                    }
                  }
                },
              },
            })
            .then(async (session) => {
              if (clientClosed) {
                try {
                  session.close();
                } catch {
                  // Ignore
                }
                safeResolve();
                return;
              }
              liveSession = session;

              if (cleanScreenImageBase64) {
                session.sendRealtimeInput({
                  video: {
                    data: cleanScreenImageBase64,
                    mimeType: "image/jpeg",
                  },
                });
                const settleMs = Math.min(
                  280,
                  180 + Math.floor(cleanScreenImageBase64.length / 8000)
                );
                await new Promise((r) => setTimeout(r, settleMs));
                if (clientClosed || res.writableEnded) {
                  safeResolve();
                  return;
                }
              }

              const trimmedMsg = message.trim();
              const filteredHistory = history
                .slice(-12)
                .filter((t) => t.text?.trim());
              while (
                filteredHistory.length > 0 &&
                filteredHistory[filteredHistory.length - 1].role !== "model" &&
                filteredHistory[filteredHistory.length - 1].text.trim() ===
                  trimmedMsg
              ) {
                filteredHistory.pop();
              }
              const turns: Array<{
                role: "user" | "model";
                parts: Array<{ text: string }>;
              }> = [];
              for (const turn of filteredHistory) {
                turns.push({
                  role: turn.role === "model" ? "model" : "user",
                  parts: [{ text: turn.text.trim() }],
                });
              }
              turns.push({
                role: "user",
                parts: [{ text: trimmedMsg }],
              });

              session.sendClientContent({
                turns,
                turnComplete: true,
              });
            })
            .catch(safeReject);
        });
      };

      const shouldUseSearchForLiveTurn =
        !isProactive &&
        Boolean(webSearchEnabled) &&
        shouldTriggerWebSearch(message.trim(), {
          hasScreenContext: Boolean(cleanScreenImageBase64),
        });

      if (shouldUseSearchForLiveTurn) {
        const searchResult = await performLiveSearchSynthesis(
          message.trim(),
          language
        );
        if (searchResult.hasResults) {
          await runChatLiveTurn({
            contextBlock: searchResult.contextBlock,
            sources: searchResult.sources,
            searchEntryPoint: searchResult.searchEntryPoint,
          });
        } else {
          await runChatLiveTurn();
        }
      } else {
        await runChatLiveTurn();
      }

      finishStream();
    } catch (err) {
      if (!clientClosed && !res.writableEnded) {
        const classified = classifyGeminiError(err);
        res.write(
          `data: ${JSON.stringify({ error: classified.message, code: classified.code })}\n\n`
        );
      }
      finishStream();
    }
  });

  // Short voice sample preview endpoint powered by Gemini Live
  app.post("/api/voice/preview", async (req, res) => {
    const {
      voiceName,
      companionName = "Clara",
      language = "fr",
    } = req.body as {
      voiceName?: string;
      companionName?: string;
      language?: "fr" | "en";
    };

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    let liveSession: Awaited<ReturnType<GoogleGenAI["live"]["connect"]>> | null =
      null;
    let settled = false;
    let clientClosed = false;

    const finishStream = () => {
      if (settled) return;
      settled = true;
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // Ignore
        }
        liveSession = null;
      }
      if (!res.writableEnded) {
        res.end();
      }
    };

    res.on("close", () => {
      if (!res.writableEnded) {
        clientClosed = true;
        finishStream();
      }
    });

    try {
      const liveAi = getBetaAiClient();
      const previewLang: "fr" | "en" = voiceName?.startsWith("fr-")
        ? "fr"
        : voiceName?.startsWith("en-")
          ? "en"
          : language;
      const chosenVoice = resolveLiveVoiceName(voiceName, previewLang);

      let samplePrompt = "";
      let previewSystem = "";
      if (previewLang === "fr") {
        samplePrompt = `Dis naturellement et chaleureusement en une courte phrase : « Coucou, je suis ${companionName}, ravie de discuter avec toi ! »`;
        previewSystem =
          "Prononce la phrase demandée en français métropolitain naturel, posé, chaleureux et clairement articulé, en prononçant distinctement chaque syllabe et chaque voyelle sans jamais avaler de lettres.";
      } else if (chosenVoice.startsWith("en-gb-")) {
        samplePrompt = `Say naturally in one short sentence: "Hi there, I'm ${companionName}! Lovely to chat with you today."`;
        previewSystem =
          "Speak strictly in your natural native British English accent (Southern UK / RP). Never use a French or American accent.";
      } else if (chosenVoice.startsWith("en-au-")) {
        samplePrompt = `Say naturally in one short sentence: "Hey there, I'm ${companionName}! Great to catch up with you today."`;
        previewSystem =
          "Speak strictly in your natural native Australian English accent (Sydney). Never use a French accent.";
      } else if (chosenVoice.startsWith("en-ca-")) {
        samplePrompt = `Say naturally in one short sentence: "Hi there, I'm ${companionName}! Happy to chat with you anytime."`;
        previewSystem =
          "Speak strictly in your natural native Canadian English accent. Never use a French accent.";
      } else {
        samplePrompt = `Say naturally in one short sentence: "Hi, I'm ${companionName}, ready whenever you want to chat!"`;
        previewSystem =
          "Speak strictly in your natural native American English accent. Never use a French accent.";
      }

      await new Promise<void>((resolve, reject) => {
        const timeoutId = setTimeout(() => {
          reject(new Error("Voice preview timeout."));
        }, 25000);

        const safeResolve = () => {
          clearTimeout(timeoutId);
          resolve();
        };
        const safeReject = (err: unknown) => {
          clearTimeout(timeoutId);
          reject(err);
        };

        liveAi.live
          .connect({
            model: "gemini-4-live",
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: chosenVoice },
                },
              },
              systemInstruction: previewSystem,
            },
            callbacks: {
              onmessage: (liveMsg: LiveServerMessage) => {
                if (clientClosed || res.writableEnded) {
                  safeResolve();
                  return;
                }
                const content = liveMsg.serverContent;
                for (const part of content?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    res.write(
                      `data: ${JSON.stringify({ pcmBase64: part.inlineData.data })}\n\n`
                    );
                  }
                }
                if (content?.turnComplete) {
                  res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
                  safeResolve();
                }
              },
              onerror: (err) => safeReject(err),
              onclose: () => {
                if (!settled && !clientClosed) {
                  safeResolve();
                }
              },
            },
          })
          .then((session) => {
            if (clientClosed) {
              try {
                session.close();
              } catch {
                // Ignore
              }
              safeResolve();
              return;
            }
            liveSession = session;
            session.sendClientContent({
              turns: [{ role: "user", parts: [{ text: samplePrompt }] }],
              turnComplete: true,
            });
          })
          .catch(safeReject);
      });

      finishStream();
    } catch (err) {
      if (!clientClosed && !res.writableEnded) {
        const classified = classifyGeminiError(err);
        res.write(
          `data: ${JSON.stringify({ error: classified.message, code: classified.code })}\n\n`
        );
      }
      finishStream();
    }
  });

  // Evaluate a screen/window change for autonomous proactive companion reactions
  app.post("/api/proactive/evaluate", async (req, res) => {
    try {
      const {
        screenImageBase64,
        windowContext = "",
        previousScreenSummary = "",
        recentProactiveMessages = [],
        companionName = "Clara",
        language = "fr",
      } = req.body as {
        screenImageBase64?: string;
        windowContext?: string;
        previousScreenSummary?: string;
        recentProactiveMessages?: string[];
        companionName?: string;
        language?: "fr" | "en";
        systemInstruction?: string;
      };

      const cleanImage = (screenImageBase64 || "")
        .replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "")
        .trim();
      const cleanWindowContext = (windowContext || "").trim();

      if (!cleanImage && !cleanWindowContext) {
        res.json({
          shouldSpeak: false,
          category: "none",
          screenSummary: previousScreenSummary || "",
          mood: "neutral",
          message: "",
        });
        return;
      }

      const ai = getAiClient();
      const isEn = language === "en";
      const recentList = recentProactiveMessages
        .slice(-5)
        .map((m) => `- "${m}"`)
        .join("\n");
      const { repeatedWords, recentOpeners } = extractRepetitivePatterns(
        recentProactiveMessages,
        language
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
        ? `You are ${companionName}, an autonomous desktop AI companion silently observing the user's computer.
Previous screen summary: ${previousScreenSummary ? `"${previousScreenSummary}"` : "(none yet)"}${windowSection}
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
        : `Tu es ${companionName}, une présence IA de bureau autonome qui observe l'ordinateur de l'utilisateur.
Résumé précédent de l'écran : ${previousScreenSummary ? `"${previousScreenSummary}"` : "(aucun pour l'instant)"}${windowSection}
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
        parts.push({
          inlineData: {
            mimeType: "image/jpeg",
            data: cleanImage,
          },
        });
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

      let rawText = "{}";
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
        rawText = response.text ?? "{}";
      } catch {
        const fallbackResponse = await ai.models.generateContent({
          model: "gemini-3.1-flash-lite",
          contents: { parts },
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
            responseMimeType: "application/json",
            responseSchema: schema,
          },
        });
        rawText = fallbackResponse.text ?? "{}";
      }

      const cleanedJson = rawText
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();
      let parsed: {
        shouldSpeak?: boolean;
        category?: string;
        screenSummary?: string;
        mood?: string;
        message?: string;
      } = {};
      try {
        parsed = JSON.parse(cleanedJson || "{}");
      } catch {
        const s = cleanedJson.indexOf("{");
        const e = cleanedJson.lastIndexOf("}");
        if (s >= 0 && e > s) {
          parsed = JSON.parse(cleanedJson.slice(s, e + 1));
        }
      }

      const allowedCategories = new Set([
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
      const allowedMoods = new Set([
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

      const category = allowedCategories.has(String(parsed.category))
        ? String(parsed.category)
        : "none";
      const defaultMoodForCat =
        category === "music_listening"
          ? "joyful"
          : category === "messaging_opened"
            ? "curious"
            : category === "video_watching"
              ? "relaxed"
              : category === "social_post" || category === "web_published"
                ? "enthusiastic"
                : "smile";
      const mood = allowedMoods.has(String(parsed.mood))
        ? String(parsed.mood)
        : defaultMoodForCat;
      const message = String(parsed.message ?? "").trim();
      const shouldSpeak = Boolean(parsed.shouldSpeak) && message.length > 0;
      const keepSilentCategory =
        category === "music_listening" ||
        category === "messaging_opened" ||
        category === "video_watching" ||
        category === "social_post";

      res.json({
        shouldSpeak,
        category: shouldSpeak || keepSilentCategory ? category : "none",
        screenSummary: String(parsed.screenSummary ?? "").trim().slice(0, 140),
        mood,
        message: shouldSpeak ? message : "",
      });
    } catch (err) {
      const classified = classifyGeminiError(err);
      res.status(classified.status).json({ error: classified.message });
    }
  });

  // Stream a spontaneous proactive utterance in the companion's neural voice
  app.post("/api/proactive/speak", async (req, res) => {
    const {
      message,
      voiceName,
      language = "fr",
      systemInstruction,
    } = req.body as {
      message?: string;
      voiceName?: string;
      language?: "fr" | "en";
      systemInstruction?: string;
    };

    const cleanMessage = (message || "").trim();
    if (!cleanMessage) {
      res.status(400).json({ error: "Empty proactive message." });
      return;
    }

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    let liveSession: Awaited<ReturnType<GoogleGenAI["live"]["connect"]>> | null =
      null;
    let settled = false;
    let clientClosed = false;

    const finishStream = () => {
      if (settled) return;
      settled = true;
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // Ignore
        }
        liveSession = null;
      }
      if (!res.writableEnded) {
        res.end();
      }
    };

    res.on("close", () => {
      if (!res.writableEnded) {
        clientClosed = true;
        finishStream();
      }
    });

    try {
      const liveAi = getBetaAiClient();
      const chosenVoice = resolveLiveVoiceName(voiceName, language);
      const accentNote = getServerAccentNote(chosenVoice, language);
      const speechPrompt =
        language === "en"
          ? `Speak this spontaneous line aloud warmly and naturally, with no extra intro or explanation: "${cleanMessage}"`
          : `Prononce à voix haute, chaleureusement et naturellement cette réplique spontanée, sans rien ajouter ni commenter : « ${cleanMessage} »`;

      await new Promise<void>((resolve, reject) => {
        const timeoutId = setTimeout(() => {
          reject(new Error("Proactive speech timeout."));
        }, 25000);

        const safeResolve = () => {
          clearTimeout(timeoutId);
          resolve();
        };
        const safeReject = (err: unknown) => {
          clearTimeout(timeoutId);
          reject(err);
        };

        liveAi.live
          .connect({
            model: "gemini-4-live",
            config: {
              responseModalities: [Modality.AUDIO],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: chosenVoice },
                },
              },
              systemInstruction: `${systemInstruction || ""}${accentNote}`.trim() || undefined,
            },
            callbacks: {
              onmessage: (liveMsg: LiveServerMessage) => {
                if (clientClosed || res.writableEnded) {
                  safeResolve();
                  return;
                }
                const content = liveMsg.serverContent;
                for (const part of content?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    res.write(
                      `data: ${JSON.stringify({ pcmBase64: part.inlineData.data })}\n\n`
                    );
                  }
                }
                if (content?.turnComplete) {
                  res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
                  safeResolve();
                }
              },
              onerror: (err) => safeReject(err),
              onclose: () => {
                if (!settled && !clientClosed) {
                  safeResolve();
                }
              },
            },
          })
          .then((session) => {
            if (clientClosed) {
              try {
                session.close();
              } catch {
                // Ignore
              }
              safeResolve();
              return;
            }
            liveSession = session;
            session.sendClientContent({
              turns: [{ role: "user", parts: [{ text: speechPrompt }] }],
              turnComplete: true,
            });
          })
          .catch(safeReject);
      });

      finishStream();
    } catch (err) {
      if (!clientClosed && !res.writableEnded) {
        const classified = classifyGeminiError(err);
        res.write(
          `data: ${JSON.stringify({ error: classified.message, code: classified.code })}\n\n`
        );
      }
      finishStream();
    }
  });

  // Streaming raw 24kHz PCM TTS endpoint (low-latency incremental playback)
  app.post("/api/tts/stream", async (req, res) => {
    try {
      const ttsAi = getBetaAiClient();
      const { text, voiceName, language = "fr" } = req.body as {
        text?: string;
        voiceName?: string;
        language?: "fr" | "en";
      };

      if (!text || !text.trim()) {
        res.status(400).json({
          error:
            language === "en"
              ? "Missing text for speech synthesis."
              : "Texte manquant pour la synthèse vocale.",
        });
        return;
      }

      const chosenVoice = resolveLiveVoiceName(voiceName, language);

      const speechStyle =
        language === "en"
          ? "Natural, warm, expressive English voice"
          : "Natural, warm, expressive Paris French voice";

      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders?.();

      let clientClosed = false;
      res.on("close", () => {
        if (!res.writableEnded) {
          clientClosed = true;
        }
      });

      const responseStream = await withRetry(() =>
        ttsAi.models.generateContentStream({
          model: "gemini-3.8-flash-lite-tts",
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: text.trim(),
                  speechMetadata: {
                    style: speechStyle,
                  },
                },
              ],
            },
          ],
          config: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: chosenVoice },
              },
            },
          },
        })
      );

      for await (const chunk of responseStream) {
        if (clientClosed || res.writableEnded) break;
        const pcmBase64 =
          chunk.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (pcmBase64) {
          res.write(`data: ${JSON.stringify({ pcmBase64 })}\n\n`);
        }
      }

      if (!clientClosed && !res.writableEnded) {
        res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      }
      if (!res.writableEnded) {
        res.end();
      }
    } catch (err) {
      const classified = classifyGeminiError(err);
      if (!res.headersSent) {
        res.status(classified.status).json({
          code: classified.code,
          error: classified.message,
        });
      } else if (!res.writableEnded) {
        res.write(
          `data: ${JSON.stringify({ error: classified.message, code: classified.code })}\n\n`
        );
        res.end();
      }
    }
  });

  // Unary WAV Text-to-Speech endpoint (gemini-3.8-flash-lite-tts)
  app.post("/api/tts", async (req, res) => {
    try {
      const ttsAi = getBetaAiClient();
      const { text, voiceName, language = "fr" } = req.body as {
        text?: string;
        voiceName?: string;
        language?: "fr" | "en";
      };

      if (!text || !text.trim()) {
        res.status(400).json({
          error:
            language === "en"
              ? "Missing text for speech synthesis."
              : "Texte manquant pour la synthèse vocale.",
        });
        return;
      }

      const chosenVoice = resolveLiveVoiceName(voiceName, language);

      const speechStyle =
        language === "en"
          ? "Natural, warm, expressive English voice"
          : "Natural, warm, expressive Paris French voice";

      const response = await withRetry(() =>
        ttsAi.models.generateContent({
          model: "gemini-3.8-flash-lite-tts",
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: text.trim(),
                  speechMetadata: {
                    style: speechStyle,
                  },
                },
              ],
            },
          ],
          config: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: chosenVoice },
              },
            },
          },
        })
      );

      const wavBase64 =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;

      if (!wavBase64) {
        res.status(502).json({
          error: "Aucune donnée audio retournée par le service vocal.",
        });
        return;
      }

      res.json({ wavBase64 });
    } catch (err) {
      const classified = classifyGeminiError(err);
      res.status(classified.status).json({
        code: classified.code,
        error: classified.message,
      });
    }
  });

  const httpServer = http.createServer(app);

  // Mount Vite middleware in dev or serve static bundle in production
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: {
          server: httpServer,
        },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), "dist");
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get("/{*splat}", (_req, res) => {
        res.sendFile(path.join(distDir, "index.html"));
      });
    }
  }

  // Dedicated WebSocket bridge for Gemini Live API (/ws/live)
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on("upgrade", (request, socket, head) => {
    const urlPath = request.url?.split("?")[0];
    if (urlPath === "/ws/live") {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
      });
      return;
    }
    const protocol = request.headers["sec-websocket-protocol"];
    const isViteWs =
      !IS_PROD &&
      typeof protocol === "string" &&
      (protocol === "vite-hmr" || protocol === "vite-ping");
    if (!isViteWs) {
      socket.destroy();
    }
  });

  wss.on("connection", (clientWs: WebSocket) => {
    let liveSession: Awaited<ReturnType<GoogleGenAI["live"]["connect"]>> | null =
      null;
    let isClosing = false;
    let lastVideoSentAt = 0;
    let currentSessionLang: "fr" | "en" = "fr";
    let currentSessionVoice = "fr-fr-assistant-12";

    let webSearchMode: "off" | "native" | "function" = "off";
    let pendingUserText: string | null = null;
    let clientTimeZone: string | undefined;
    let clientUserLocation: { label?: string; timeZone?: string } | null = null;

    const sendToClient = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const closeSession = () => {
      isClosing = true;
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // Ignore already closed session
        }
        liveSession = null;
      }
    };

    const getLiveToolsConfig = (mode: "off" | "native" | "function") => {
      const declarations: FunctionDeclaration[] = [
        GET_CURRENT_TIME_TOOL_DECLARATION,
      ];
      if (mode === "function") {
        declarations.push(SEARCH_WEB_TOOL_DECLARATION);
      }
      return [{ functionDeclarations: declarations }];
    };

    clientWs.on("message", async (rawData) => {
      try {
        const msg = JSON.parse(rawData.toString()) as {
          type?: string;
          systemInstruction?: string;
          voiceName?: string;
          language?: "fr" | "en";
          webSearchEnabled?: boolean;
          proactiveModeEnabled?: boolean;
          clientTimeZone?: string;
          userLocation?: { label?: string; timeZone?: string } | null;
          enabled?: boolean;
          data?: string;
          text?: string;
          force?: boolean;
        };

        if (msg.type === "init") {
          // Re-initialize if already connected
          if (liveSession) {
            try {
              liveSession.close();
            } catch {
              // Ignore
            }
            liveSession = null;
          }

          const liveAi = getBetaAiClient();
          const sessionLang: "fr" | "en" =
            msg.language === "en" ? "en" : "fr";
          currentSessionLang = sessionLang;
          const chosenVoice = resolveLiveVoiceName(msg.voiceName, sessionLang);
          currentSessionVoice = chosenVoice;
          clientTimeZone =
            typeof msg.clientTimeZone === "string" && msg.clientTimeZone.trim()
              ? msg.clientTimeZone.trim()
              : undefined;
          clientUserLocation = msg.userLocation ?? null;

          const baseLiveInstruction = ensureClockInInstruction(
            msg.systemInstruction ||
              (sessionLang === "en"
                ? "You are a realistic desktop AI companion. Reply naturally and concisely in English."
                : "Tu es un compagnon IA de bureau réaliste. Réponds de manière naturelle et concise en français."),
            sessionLang,
            clientTimeZone
          );
          const liveSystemInstruction =
            baseLiveInstruction + getServerAccentNote(chosenVoice, sessionLang);

          // Separate Live audio from native googleSearch tool by using functionDeclarations
          webSearchMode = msg.webSearchEnabled ? "function" : "off";
          let readySent = false;
          let receivedModelOutput = false;
          let turnHadOutput = false;
          let awaitingToolResponse = false;
          let errorSent = false;
          let turnSources: WebSearchSource[] = [];
          let turnSearchEntryPoint: SearchEntryPointChip[] = [];
          const notifyReady = () => {
            if (!readySent) {
              readySent = true;
              sendToClient({ type: "ready" });
            }
          };

          const connectLiveWithRetry = async (attempt = 1): Promise<void> => {
            const tools = getLiveToolsConfig(webSearchMode);
            liveSession = await liveAi.live.connect({
              model: "gemini-4-live",
              config: {
                responseModalities: [Modality.AUDIO],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: {
                      voiceName: chosenVoice,
                    },
                  },
                },
                inputAudioTranscription: {},
                outputAudioTranscription: {},
                tools,
                systemInstruction: liveSystemInstruction,
              },
              callbacks: {
                onopen: () => {
                  // Wait until live.connect() resolves and assigns liveSession before notifying client
                },
                onmessage: (message: LiveServerMessage) => {
                  const toolCalls = message.toolCall?.functionCalls;
                  if (toolCalls && toolCalls.length > 0) {
                    awaitingToolResponse = true;
                    sendToClient({ type: "toolActivity" });
                    void (async () => {
                      const responses = await Promise.all(
                        toolCalls.map(async (call) => {
                          if (call.name === "get_current_time") {
                            const locArg = String(
                              (call.args as { location?: unknown })?.location ?? ""
                            ).trim();
                            const syntheticFacts = clientUserLocation?.label
                              ? [
                                  `L'utilisateur vit à ${clientUserLocation.label} (${clientUserLocation.timeZone || ""}).`,
                                ]
                              : undefined;
                            const resolved = await resolveTimeForLocationAsync(
                              locArg,
                              {
                                language: currentSessionLang,
                                facts: syntheticFacts,
                                fallbackTimeZone:
                                  clientUserLocation?.timeZone || clientTimeZone,
                                fallbackLocationLabel: clientUserLocation?.label,
                              }
                            );
                            return {
                              id: call.id,
                              name: call.name,
                              response: {
                                ok: resolved.ok,
                                location: resolved.locationLabel,
                                timeZone: resolved.timeZone,
                                date: resolved.dateIso,
                                time24: resolved.time24,
                                utcOffset: resolved.utcOffset,
                                formatted:
                                  currentSessionLang === "en"
                                    ? resolved.formattedEn
                                    : resolved.formattedFr,
                                isMultiZoneCountryDefault: Boolean(
                                  resolved.isMultiZoneCountryDefault
                                ),
                                ...(resolved.error ? { error: resolved.error } : {}),
                              },
                            };
                          }
                          if (call.name === "search_web") {
                            const query = String(
                              (call.args as { query?: unknown })?.query ?? ""
                            ).trim();
                            const effectiveQuery = query || pendingUserText || "";
                            const hasRecentScreen =
                              lastVideoSentAt > 0 &&
                              Date.now() - lastVideoSentAt < 6000;
                            if (
                              !shouldTriggerWebSearch(effectiveQuery, {
                                hasScreenContext: hasRecentScreen,
                              })
                            ) {
                              return {
                                id: call.id,
                                name: call.name,
                                response: {
                                  ok: false,
                                  skipped: true,
                                  results:
                                    currentSessionLang === "en"
                                      ? "Web search is not needed for casual, personal, creative, or screen questions. Answer directly."
                                      : "Recherche web inutile pour une discussion générale, personnelle, créative ou sur l'écran. Réponds directement.",
                                },
                              };
                            }
                            const searchRes = await performLiveSearchSynthesis(
                              effectiveQuery,
                              currentSessionLang
                            );
                            if (searchRes.sources.length > 0) {
                              const seen = new Set(
                                turnSources.map((s) => s.uri)
                              );
                              const merged = [...turnSources];
                              for (const src of searchRes.sources) {
                                if (!seen.has(src.uri)) {
                                  seen.add(src.uri);
                                  merged.push(src);
                                }
                              }
                              turnSources = merged.slice(0, 6);
                              if (searchRes.searchEntryPoint.length > 0) {
                                turnSearchEntryPoint = searchRes.searchEntryPoint;
                              }
                              sendToClient({
                                type: "sources",
                                sources: turnSources,
                                searchEntryPoint: turnSearchEntryPoint,
                              });
                            }
                            return {
                              id: call.id,
                              name: call.name,
                              response: {
                                ok: searchRes.hasResults,
                                results: searchRes.hasResults
                                  ? searchRes.contextBlock
                                  : "No web results found.",
                              },
                            };
                          }
                          return {
                            id: call.id,
                            name: call.name,
                            response: { error: "Unsupported tool" },
                          };
                        })
                      );
                      if (liveSession && !isClosing) {
                        try {
                          liveSession.sendToolResponse({
                            functionResponses: responses,
                          });
                        } catch {
                          awaitingToolResponse = false;
                        }
                      } else {
                        awaitingToolResponse = false;
                      }
                    })();
                  }

                  const content = message.serverContent;
                  const gm =
                    content?.groundingMetadata ??
                    (message as { groundingMetadata?: unknown }).groundingMetadata;
                  if (gm) {
                    const updated = extractGroundingSources(gm, turnSources);
                    const updatedSep = extractSearchEntryPoint(
                      gm,
                      turnSearchEntryPoint
                    );
                    if (
                      updated.length > turnSources.length ||
                      updatedSep.length > turnSearchEntryPoint.length
                    ) {
                      turnSources = updated;
                      turnSearchEntryPoint = updatedSep;
                      sendToClient({
                        type: "sources",
                        sources: turnSources,
                        searchEntryPoint: turnSearchEntryPoint,
                      });
                    }
                  }
                  if (content?.modelTurn?.parts) {
                    for (const part of content.modelTurn.parts) {
                      if (part.inlineData?.data) {
                        receivedModelOutput = true;
                        turnHadOutput = true;
                        awaitingToolResponse = false;
                        sendToClient({
                          type: "audio",
                          data: part.inlineData.data,
                        });
                      }
                    }
                  }
                  if (content?.inputTranscription?.text) {
                    sendToClient({
                      type: "inputTranscript",
                      text: content.inputTranscription.text,
                    });
                  }
                  if (content?.outputTranscription?.text) {
                    receivedModelOutput = true;
                    turnHadOutput = true;
                    awaitingToolResponse = false;
                    sendToClient({
                      type: "outputTranscript",
                      text: content.outputTranscription.text,
                    });
                  }
                  if (content?.interrupted) {
                    awaitingToolResponse = false;
                    turnHadOutput = false;
                    turnSources = [];
                    turnSearchEntryPoint = [];
                    pendingUserText = null;
                    sendToClient({ type: "interrupted" });
                  }
                  if (content?.turnComplete) {
                    if (awaitingToolResponse && !turnHadOutput) {
                      // Intermediate turnComplete right after toolCall before tool response audio
                      return;
                    }
                    awaitingToolResponse = false;
                    turnHadOutput = false;
                    turnSources = [];
                    turnSearchEntryPoint = [];
                    pendingUserText = null;
                    sendToClient({ type: "turnComplete" });
                  }
                },
                onerror: (err) => {
                  // During initial setup (!readySent), let connectLiveWithRetry / init catch handle fallback & retries cleanly
                  if (!readySent || isClosing) {
                    return;
                  }
                  const classified = classifyGeminiError(err);
                  if (
                    webSearchMode === "native" &&
                    isSearchGroundingFailure(err)
                  ) {
                    return;
                  }
                  if (
                    !receivedModelOutput &&
                    classified.code === "UNAVAILABLE" &&
                    attempt < 3
                  ) {
                    return;
                  }
                  if (!errorSent) {
                    errorSent = true;
                    sendToClient({
                      type: "error",
                      code: classified.code,
                      message: classified.message,
                    });
                  }
                },
                onclose: (event) => {
                  // During initial setup (!readySent), let the outer init try/catch handle retries & native->function fallback without racing
                  if (!readySent || isClosing) {
                    return;
                  }
                  const closeCode = event?.code;
                  const reason = event?.reason || "";
                  if (
                    webSearchMode !== "off" &&
                    (isSearchGroundingFailure(reason) ||
                      closeCode === 1007 ||
                      closeCode === 1008 ||
                      closeCode === 1011)
                  ) {
                    webSearchMode = "off";
                    if (clientWs.readyState === WebSocket.OPEN) {
                      void connectLiveWithRetry(1)
                        .then(() => {
                          notifyReady();
                          sendToClient({
                            type: "webSearchWarning",
                            message:
                              currentSessionLang === "en"
                                ? "Web search tool disabled for voice stability during this call."
                                : "Recherche web désactivée pour maintenir la session vocale stable.",
                          });
                          if (pendingUserText && liveSession && !isClosing) {
                            const replay = pendingUserText;
                            pendingUserText = null;
                            liveSession.sendClientContent({
                              turns: [{ role: "user", parts: [{ text: replay }] }],
                              turnComplete: true,
                            });
                          }
                        })
                        .catch((err) => {
                          if (!errorSent) {
                            errorSent = true;
                            const classified = classifyGeminiError(err);
                            sendToClient({
                              type: "error",
                              code: classified.code,
                              closeCode,
                              message: classified.message,
                            });
                          }
                        });
                    }
                    return;
                  }

                  if (
                    !receivedModelOutput &&
                    isTransientHighDemandError(reason) &&
                    attempt < 3
                  ) {
                    const delay = 700 * Math.pow(2, attempt - 1);
                    setTimeout(() => {
                      if (!isClosing && clientWs.readyState === WebSocket.OPEN) {
                        void connectLiveWithRetry(attempt + 1).catch((err) => {
                          if (!errorSent) {
                            errorSent = true;
                            const classified = classifyGeminiError(err);
                            sendToClient({
                              type: "error",
                              code: classified.code,
                              closeCode,
                              message: classified.message,
                            });
                          }
                        });
                      }
                    }, delay);
                    return;
                  }

                  if (isTransientHighDemandError(reason) && !errorSent) {
                    errorSent = true;
                    const classified = classifyGeminiError(reason);
                    sendToClient({
                      type: "error",
                      code: classified.code,
                      closeCode,
                      message: classified.message,
                    });
                    return;
                  }

                  sendToClient({
                    type: "closed",
                    code: closeCode,
                    reason: reason || "Session Live terminée",
                  });
                },
              },
            });
          };

          try {
            await withRetry(() => connectLiveWithRetry(1), 3, 600);
          } catch (initErr) {
            if (webSearchMode !== "off" && isSearchGroundingFailure(initErr)) {
              webSearchMode = "off";
              await withRetry(() => connectLiveWithRetry(1), 2, 500);
              sendToClient({
                type: "webSearchWarning",
                message:
                  currentSessionLang === "en"
                    ? "Web search disabled during live voice connection."
                    : "Recherche web désactivée pour cette session vocale.",
              });
            } else {
              const rawInitMsg = extractErrorText(initErr).toLowerCase();
              const isSetupGlitch1011 =
                rawInitMsg.includes("1011") ||
                rawInitMsg.includes("before setup completed");
              if (isSetupGlitch1011 && !isClosing) {
                await new Promise((resolve) => setTimeout(resolve, 450));
                await withRetry(() => connectLiveWithRetry(1), 2, 600);
              } else {
                throw initErr;
              }
            }
          }
          notifyReady();
          return;
        }

        if (msg.type === "setUserContext") {
          if (typeof msg.clientTimeZone === "string" && msg.clientTimeZone.trim()) {
            clientTimeZone = msg.clientTimeZone.trim();
          }
          if (msg.userLocation !== undefined) {
            clientUserLocation = msg.userLocation ?? null;
          }
          return;
        }

        if (!liveSession) return;

        if (msg.type === "updateInstruction" && msg.systemInstruction) {
          try {
            liveSession.sendContextUpdate({
              systemInstruction:
                ensureClockInInstruction(
                  msg.systemInstruction,
                  currentSessionLang,
                  clientTimeZone
                ) + getServerAccentNote(currentSessionVoice, currentSessionLang),
            });
          } catch {
            // Ignore if mid-call context update is unsupported
          }
        } else if (msg.type === "setWebSearch") {
          const enabled = Boolean(msg.enabled);
          webSearchMode = enabled ? "function" : "off";
          try {
            liveSession.sendContextUpdate({
              tools: {
                tools: getLiveToolsConfig(webSearchMode),
              },
            });
          } catch {
            sendToClient({
              type: "webSearchWarning",
              message:
                currentSessionLang === "en"
                  ? "Unable to update web search in this active call."
                  : "Impossible de modifier la recherche web pendant cet appel.",
            });
          }
        } else if (msg.type === "audio" && msg.data) {
          liveSession.sendRealtimeInput({
            audio: {
              data: msg.data,
              mimeType: "audio/pcm;rate=16000",
            },
          });
        } else if (msg.type === "video" && msg.data) {
          const cleanVideo = msg.data
            .replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "")
            .trim();
          const now = Date.now();
          if (
            cleanVideo &&
            (msg.force || lastVideoSentAt === 0 || now - lastVideoSentAt >= 800)
          ) {
            liveSession.sendRealtimeInput({
              video: {
                data: cleanVideo,
                mimeType: "image/jpeg",
              },
            });
            lastVideoSentAt = now;
          }
        } else if (msg.type === "text" && msg.text) {
          const cleanText = msg.text.trim();
          if (!cleanText) return;
          pendingUserText = cleanText;
          if (lastVideoSentAt > 0) {
            const elapsed = Date.now() - lastVideoSentAt;
            if (elapsed < 180) {
              await new Promise((r) => setTimeout(r, 180 - elapsed));
              if (!liveSession || isClosing) return;
            }
          }
          liveSession.sendClientContent({
            turns: [{ role: "user", parts: [{ text: cleanText }] }],
            turnComplete: true,
          });
        } else if (msg.type === "close") {
          closeSession();
        }
      } catch (err) {
        const classified = classifyGeminiError(err);
        sendToClient({
          type: "error",
          code: classified.code,
          message: classified.message,
        });
      }
    });

    clientWs.on("close", () => {
      closeSession();
    });

    clientWs.on("error", () => {
      closeSession();
    });
  });

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Aura Companion server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
