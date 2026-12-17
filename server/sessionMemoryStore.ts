import fs from "node:fs";
import path from "node:path";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

export interface StoredMemoryFact {
  id: string;
  text: string;
  createdAt: string;
}

export interface StoredSessionSummary {
  id: string;
  summary: string;
  createdAt: string;
}

export interface StoredMemoryData {
  facts: StoredMemoryFact[];
  sessions: StoredSessionSummary[];
}

export interface StoredTranscriptEntry {
  id: string;
  role: "user" | "companion";
  text: string;
  timestamp: number;
}

export interface ServerPersistedMemoryState {
  memory: StoredMemoryData;
  transcripts: StoredTranscriptEntry[];
  lastExtractedMessageId: string | null;
  activeSessionId?: string | null;
  memoryClearedAt?: string | null;
  updatedAt: string;
}

const DATA_DIR = path.resolve(process.cwd(), ".data");
const MEMORY_STORE_PATH = path.join(DATA_DIR, "ava-memory.json");
const MAX_FACTS = 60;
const MAX_SESSIONS = 30;
const MAX_TRANSCRIPTS = 40;

function normalizeForDedup(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[.,!?;:]+$/g, "")
    .replace(/\s+/g, " ");
}

export function normalizeMemoryData(raw: unknown): StoredMemoryData {
  if (!raw || typeof raw !== "object") {
    return { facts: [], sessions: [] };
  }
  const obj = raw as { facts?: unknown; sessions?: unknown };
  const facts = Array.isArray(obj.facts)
    ? obj.facts.filter(
        (f): f is StoredMemoryFact =>
          Boolean(
            f &&
              typeof f === "object" &&
              typeof (f as StoredMemoryFact).text === "string" &&
              (f as StoredMemoryFact).text.trim().length > 0
          )
      )
    : [];
  const sessions = Array.isArray(obj.sessions)
    ? obj.sessions.filter(
        (s): s is StoredSessionSummary =>
          Boolean(
            s &&
              typeof s === "object" &&
              typeof (s as StoredSessionSummary).summary === "string" &&
              (s as StoredSessionSummary).summary.trim().length > 0
          )
      )
    : [];

  return {
    facts: facts.slice(0, MAX_FACTS),
    sessions: sessions.slice(0, MAX_SESSIONS),
  };
}

export function normalizeTranscripts(raw: unknown): StoredTranscriptEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (t): t is Record<string, unknown> =>
        Boolean(
          t &&
            typeof t === "object" &&
            ((t as { role?: unknown }).role === "user" ||
              (t as { role?: unknown }).role === "companion" ||
              (t as { role?: unknown }).role === "model") &&
            typeof (t as { text?: unknown }).text === "string" &&
            ((t as { text: string }).text || "").trim().length > 0
        )
    )
    .map((t) => ({
      id:
        typeof t.id === "string" && t.id
          ? t.id
          : `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: (t.role === "model" ? "companion" : t.role) as "user" | "companion",
      text: String(t.text).trim(),
      timestamp: typeof t.timestamp === "number" ? t.timestamp : Date.now(),
    }))
    .slice(-MAX_TRANSCRIPTS);
}

function getUnextractedTurns(
  transcripts: StoredTranscriptEntry[],
  lastExtractedMessageId: string | null
): StoredTranscriptEntry[] {
  if (transcripts.length === 0) return [];
  if (!lastExtractedMessageId) return transcripts;
  const idx = transcripts.findIndex((t) => t.id === lastExtractedMessageId);
  if (idx < 0) return transcripts;
  return transcripts.slice(idx + 1);
}

const LOCAL_INVALID_NAME_TOKENS = new Set([
  "utilisateur",
  "utilisatrice",
  "user",
  "moi",
  "inconnu",
  "inconnue",
  "unknown",
  "none",
  "aucun",
  "aucune",
  "pas",
  "bon",
  "bien",
  "oui",
  "non",
  "comment",
  "bonjour",
  "bonsoir",
  "salut",
  "coucou",
  "hello",
  "hi",
  "hey",
  "enchante",
  "enchantee",
  "merci",
  "thanks",
  "ava",
  "clara",
]);

function foldToken(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function cleanExtractedName(
  rawSegment: string,
  companionName?: string
): string | null {
  const clause = rawSegment
    .replace(/^[\s:,"'«»(“”]+/, "")
    .split(/[,.;!?\n()[\]«»"]|\s+(?:et|and|mais|but|qui|who|alias)\b/i)[0]
    ?.trim();
  if (!clause) return null;
  const firstToken = clause
    .split(/\s+/)[0]
    ?.replace(/^[^A-Za-zÀ-ÖØ-öø-ÿ]+|[^A-Za-zÀ-ÖØ-öø-ÿ'-]+$/g, "")
    .trim();
  if (!firstToken || firstToken.length < 2 || firstToken.length > 28) {
    return null;
  }
  const folded = foldToken(firstToken);
  if (!folded || LOCAL_INVALID_NAME_TOKENS.has(folded)) return null;
  if (companionName && foldToken(companionName) === folded) return null;
  if (
    firstToken === firstToken.toLowerCase() ||
    firstToken === firstToken.toUpperCase()
  ) {
    return firstToken
      .split("-")
      .map((p) =>
        p ? p.charAt(0).toLocaleUpperCase() + p.slice(1).toLocaleLowerCase() : p
      )
      .join("-");
  }
  return firstToken;
}

function extractFactsLocally(
  turns: StoredTranscriptEntry[],
  language: "fr" | "en",
  companionName?: string
): string[] {
  const isEn = language === "en";
  const found: string[] = [];
  const userTurns = turns.filter((t) => t.role === "user");

  const patterns: Array<{ re: RegExp; fmt: (m: RegExpMatchArray) => string | null }> =
    isEn
      ? [
          {
            re: /\bmy\s+(?:first\s+)?name\s+is\s+([^\n.!?]+)/i,
            fmt: (m) => {
              const name = cleanExtractedName(m[1], companionName);
              return name ? `The user's name is ${name}.` : null;
            },
          },
          {
            re: /\bi(?:'m| am)\s+called\s+([^\n.!?]+)/i,
            fmt: (m) => {
              const name = cleanExtractedName(m[1], companionName);
              return name ? `The user's name is ${name}.` : null;
            },
          },
          {
            re: /\bi live in\s+([A-ZÀ-ÖØ-Ýa-zà-öø-ÿ' -]{2,40})/i,
            fmt: (m) => `The user lives in ${m[1].trim()}.`,
          },
          {
            re: /\bi work (?:as|in|at|on)\s+([^.!?\n]{3,70})/i,
            fmt: (m) => `User work/project: ${m[1].trim()}.`,
          },
          {
            re: /\bi(?:'m| am) working on\s+([^.!?\n]{3,70})/i,
            fmt: (m) => `Ongoing project: ${m[1].trim()}.`,
          },
          {
            re: /\bi (?:love|really like|prefer|enjoy)\s+([^.!?\n]{3,65})/i,
            fmt: (m) => `User preference: enjoys ${m[1].trim()}.`,
          },
        ]
      : [
          {
            re: /\bje m['’]appelle\s+([^\n.!?]+)/i,
            fmt: (m) => {
              const name = cleanExtractedName(m[1], companionName);
              return name ? `L'utilisateur s'appelle ${name}.` : null;
            },
          },
          {
            re: /\bmon pr[ée]nom\s+(?:est|c['’]est)\s+([^\n.!?]+)/i,
            fmt: (m) => {
              const name = cleanExtractedName(m[1], companionName);
              return name ? `L'utilisateur s'appelle ${name}.` : null;
            },
          },
          {
            re: /\bj['’]habite\s+(?:[àa]|en|au|aux)\s+([A-ZÀ-ÖØ-Ýa-zà-öø-ÿ' -]{2,40})/i,
            fmt: (m) => `L'utilisateur habite à ${m[1].trim()}.`,
          },
          {
            re: /\bje travaille\s+(?:comme|en|dans|sur|chez)\s+([^.!?\n]{3,70})/i,
            fmt: (m) =>
              `Activité/projet : travaille ${m[0].replace(/^je travaille\s+/i, "").trim()}.`,
          },
          {
            re: /\bje code\s+(?:en|avec|sur)\s+([^.!?\n]{2,60})/i,
            fmt: (m) =>
              `L'utilisateur code ${m[0].replace(/^je code\s+/i, "").trim()}.`,
          },
          {
            re: /\bj['’](?:aime|adore|pr[ée]f[èe]re)\s+([^.!?\n]{3,65})/i,
            fmt: (m) => `Préférence utilisateur : ${m[0].trim()}.`,
          },
          {
            re: /\b(?:souviens[- ]toi|retiens|n['’]oublie pas)\s+(?:que\s+)?([^.!?\n]{4,90})/i,
            fmt: (m) =>
              `${m[1].trim().replace(/^[a-zà-ÿ]/, (c) => c.toUpperCase())}.`,
          },
        ];

  for (const turn of userTurns) {
    for (const { re, fmt } of patterns) {
      const m = turn.text.match(re);
      if (m && m[1]) {
        const built = fmt(m);
        if (!built) continue;
        const line = built.replace(/\s+/g, " ").trim();
        if (line.length >= 8) found.push(line);
      }
    }
  }
  return found;
}

function buildLocalSessionSummary(
  turns: StoredTranscriptEntry[],
  companionName: string,
  language: "fr" | "en"
): string {
  const userMessages = turns
    .filter((t) => t.role === "user")
    .map((t) => t.text.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  if (userMessages.length === 0) {
    const companionMessages = turns
      .filter((t) => t.role === "companion")
      .map((t) => t.text.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    if (companionMessages.length === 0) return "";
    const preview = companionMessages
      .slice(-3)
      .map((m) => (m.length > 90 ? `${m.slice(0, 87).trim()}...` : m))
      .join(" / ");
    return language === "en"
      ? `Autonomous observations by ${companionName} (${companionMessages.length} remark(s)): "${preview}".`
      : `Observations autonomes de ${companionName} (${companionMessages.length} intervention(s)) : « ${preview} ».`;
  }
  const preview = userMessages
    .slice(-4)
    .map((m) => (m.length > 90 ? `${m.slice(0, 87).trim()}...` : m))
    .join(" / ");
  const lastCompanion = [...turns].reverse().find((t) => t.role === "companion");

  if (language === "en") {
    const tail = lastCompanion?.text
      ? ` (${companionName} replied: "${lastCompanion.text.slice(0, 75).trim()}${lastCompanion.text.length > 75 ? "..." : ""}")`
      : "";
    return `Session with ${turns.length} message(s) about: "${preview}"${tail}.`;
  }
  const tail = lastCompanion?.text
    ? ` (${companionName} a répondu : « ${lastCompanion.text.slice(0, 75).trim()}${lastCompanion.text.length > 75 ? "..." : ""} »)`
    : "";
  return `Session de ${turns.length} échange(s) portant sur : « ${preview} »${tail}.`;
}

export function mergeExtractedIntoMemory(
  prevMemory: StoredMemoryData,
  rawFacts: string[],
  rawSummary: string,
  updateSessionId?: string | null
): {
  memory: StoredMemoryData;
  addedFactsCount: number;
  summarySaved: boolean;
  sessionId: string | null;
} {
  const existingNorm = new Set(
    prevMemory.facts.map((f) => normalizeForDedup(f.text))
  );
  const nowIso = new Date().toISOString();
  const baseTs = Date.now();
  const addedFacts: StoredMemoryFact[] = [];

  for (const item of rawFacts) {
    const cleaned = String(item || "").trim();
    if (!cleaned) continue;
    const norm = normalizeForDedup(cleaned);
    if (!norm || existingNorm.has(norm)) continue;
    existingNorm.add(norm);
    addedFacts.push({
      id: `fact-${baseTs}-${addedFacts.length}`,
      text: cleaned,
      createdAt: nowIso,
    });
  }

  let nextSessions = prevMemory.sessions;
  let summarySaved = false;
  let sessionId = updateSessionId ?? null;
  const trimmedSummary = rawSummary.trim();

  if (trimmedSummary) {
    const targetIdx = sessionId
      ? prevMemory.sessions.findIndex((s) => s.id === sessionId)
      : -1;
    if (targetIdx >= 0) {
      nextSessions = prevMemory.sessions.map((s, idx) =>
        idx === targetIdx ? { ...s, summary: trimmedSummary } : s
      );
      summarySaved = true;
    } else {
      const latestNorm = prevMemory.sessions[0]
        ? normalizeForDedup(prevMemory.sessions[0].summary)
        : "";
      if (normalizeForDedup(trimmedSummary) !== latestNorm) {
        const newId = `sess-${baseTs}`;
        sessionId = newId;
        nextSessions = [
          { id: newId, summary: trimmedSummary, createdAt: nowIso },
          ...prevMemory.sessions,
        ].slice(0, MAX_SESSIONS);
        summarySaved = true;
      }
    }
  }

  return {
    memory: {
      facts: [...addedFacts, ...prevMemory.facts].slice(0, MAX_FACTS),
      sessions: nextSessions,
    },
    addedFactsCount: addedFacts.length,
    summarySaved,
    sessionId,
  };
}

export function mergeMemorySnapshots(
  primary: StoredMemoryData,
  secondary: StoredMemoryData
): StoredMemoryData {
  const seenFacts = new Set<string>();
  const facts: StoredMemoryFact[] = [];
  for (const f of [...primary.facts, ...secondary.facts]) {
    const norm = normalizeForDedup(f.text);
    if (!norm || seenFacts.has(norm)) continue;
    seenFacts.add(norm);
    facts.push(f);
  }

  const seenSessions = new Set<string>();
  const sessions: StoredSessionSummary[] = [];
  for (const s of [...primary.sessions, ...secondary.sessions]) {
    const norm = normalizeForDedup(s.summary);
    if (!norm || seenSessions.has(norm)) continue;
    seenSessions.add(norm);
    sessions.push(s);
  }

  return {
    facts: facts.slice(0, MAX_FACTS),
    sessions: sessions.slice(0, MAX_SESSIONS),
  };
}

function safeReadStoreFromDisk(): ServerPersistedMemoryState {
  for (const candidate of [MEMORY_STORE_PATH, `${MEMORY_STORE_PATH}.bak`]) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const raw = fs.readFileSync(candidate, "utf8");
      if (!raw.trim()) continue;
      const parsed = JSON.parse(raw) as Partial<ServerPersistedMemoryState>;
      if (parsed && typeof parsed === "object") {
        return {
          memory: normalizeMemoryData(parsed.memory),
          transcripts: normalizeTranscripts(parsed.transcripts),
          lastExtractedMessageId:
            typeof parsed.lastExtractedMessageId === "string"
              ? parsed.lastExtractedMessageId
              : null,
          activeSessionId:
            typeof parsed.activeSessionId === "string"
              ? parsed.activeSessionId
              : null,
          memoryClearedAt:
            typeof parsed.memoryClearedAt === "string"
              ? parsed.memoryClearedAt
              : null,
          updatedAt:
            typeof parsed.updatedAt === "string"
              ? parsed.updatedAt
              : new Date().toISOString(),
        };
      }
    } catch {
      // Try backup
    }
  }
  return {
    memory: { facts: [], sessions: [] },
    transcripts: [],
    lastExtractedMessageId: null,
    activeSessionId: null,
    memoryClearedAt: null,
    updatedAt: new Date(0).toISOString(),
  };
}

function safeWriteStoreToDisk(state: ServerPersistedMemoryState): boolean {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const serialized = JSON.stringify(state, null, 2);
    const tmpPath = `${MEMORY_STORE_PATH}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, serialized, "utf8");
    try {
      fs.renameSync(tmpPath, MEMORY_STORE_PATH);
    } catch {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure
      }
      fs.writeFileSync(MEMORY_STORE_PATH, serialized, "utf8");
    }
    try {
      fs.writeFileSync(`${MEMORY_STORE_PATH}.bak`, serialized, "utf8");
    } catch {
      // Ignore backup error
    }
    return true;
  } catch (err) {
    console.error("Failed to write server memory store:", err);
    return false;
  }
}

/**
 * Loads server disk state and runs deterministic recovery compilation on any
 * uncompiled session transcripts left over from a previous abrupt shutdown.
 */
export function loadAndReconcileServerMemoryState(): ServerPersistedMemoryState {
  const state = safeReadStoreFromDisk();
  const unextracted = getUnextractedTurns(
    state.transcripts,
    state.lastExtractedMessageId
  );
  if (unextracted.length > 0) {
    const facts = extractFactsLocally(unextracted, "fr", "Clara");
    let summary = buildLocalSessionSummary(unextracted, "Clara", "fr");
    const existingTarget = state.activeSessionId
      ? state.memory.sessions.find((s) => s.id === state.activeSessionId)
      : undefined;
    if (existingTarget && summary && !unextracted.some((t) => t.role === "user")) {
      const lastProactive = [...unextracted]
        .reverse()
        .find((t) => t.role === "companion")?.text;
      const snippet = lastProactive
        ? lastProactive.replace(/\s+/g, " ").trim().slice(0, 85)
        : "";
      if (snippet && !existingTarget.summary.includes(snippet)) {
        summary = `${existingTarget.summary.slice(0, 220)} [Autonome : « ${snippet} »]`;
      } else {
        summary = existingTarget.summary;
      }
    }
    const merged = mergeExtractedIntoMemory(
      state.memory,
      facts,
      summary,
      state.activeSessionId
    );
    const nextState: ServerPersistedMemoryState = {
      ...state,
      memory: merged.memory,
      lastExtractedMessageId:
        state.transcripts[state.transcripts.length - 1]?.id ??
        state.lastExtractedMessageId,
      activeSessionId: merged.sessionId,
      updatedAt: new Date().toISOString(),
    };
    safeWriteStoreToDisk(nextState);
    return nextState;
  }
  return state;
}

export function saveServerMemoryState(params: {
  memory?: unknown;
  transcripts?: unknown;
  lastExtractedMessageId?: string | null;
  activeSessionId?: string | null;
  memoryClearedAt?: string | null;
  replace?: boolean;
}): ServerPersistedMemoryState {
  const current = safeReadStoreFromDisk();
  const incomingMemory =
    params.memory !== undefined
      ? normalizeMemoryData(params.memory)
      : current.memory;
  const incomingTranscripts =
    params.transcripts !== undefined
      ? normalizeTranscripts(params.transcripts)
      : current.transcripts;

  const memory = params.replace
    ? incomingMemory
    : params.memory !== undefined
      ? mergeMemorySnapshots(incomingMemory, current.memory)
      : current.memory;

  const nextState: ServerPersistedMemoryState = {
    memory,
    transcripts: incomingTranscripts,
    lastExtractedMessageId:
      params.lastExtractedMessageId !== undefined
        ? params.lastExtractedMessageId
        : current.lastExtractedMessageId,
    activeSessionId:
      params.activeSessionId !== undefined
        ? params.activeSessionId
        : current.activeSessionId,
    memoryClearedAt:
      params.memoryClearedAt !== undefined
        ? params.memoryClearedAt
        : current.memoryClearedAt,
    updatedAt: new Date().toISOString(),
  };
  safeWriteStoreToDisk(nextState);
  return nextState;
}

export async function compileAndSaveServerSession(params: {
  ai: GoogleGenAI | null;
  transcripts?: unknown;
  memory?: unknown;
  lastExtractedMessageId?: string | null;
  activeSessionId?: string | null;
  companionName?: string;
  language?: "fr" | "en";
}): Promise<{
  state: ServerPersistedMemoryState;
  compiledTurnsCount: number;
  addedFactsCount: number;
  summarySaved: boolean;
  usedAi: boolean;
}> {
  const current = safeReadStoreFromDisk();
  const transcripts =
    params.transcripts !== undefined
      ? normalizeTranscripts(params.transcripts)
      : current.transcripts;

  const baseMemory =
    params.memory !== undefined
      ? mergeMemorySnapshots(normalizeMemoryData(params.memory), current.memory)
      : current.memory;

  const lastExtractedMessageId =
    params.lastExtractedMessageId !== undefined
      ? params.lastExtractedMessageId
      : current.lastExtractedMessageId;
  const companionName = params.companionName?.trim() || "Clara";
  const language: "fr" | "en" = params.language === "en" ? "en" : "fr";

  const unextracted = getUnextractedTurns(transcripts, lastExtractedMessageId);
  if (unextracted.length === 0) {
    const saved = saveServerMemoryState({
      memory: baseMemory,
      transcripts,
      lastExtractedMessageId,
      activeSessionId: params.activeSessionId ?? current.activeSessionId,
    });
    return {
      state: saved,
      compiledTurnsCount: 0,
      addedFactsCount: 0,
      summarySaved: false,
      usedAi: false,
    };
  }

  let newFacts: string[] = [];
  let sessionSummary = "";
  let usedAi = false;

  if (params.ai) {
    try {
      const isEn = language === "en";
      const dialogue = transcripts
        .slice(-36)
        .map(
          (t) =>
            `${t.role === "user" ? (isEn ? "User" : "Utilisateur") : companionName}: ${t.text}`
        )
        .join("\n");
      const knownList = baseMemory.facts.map((f) => `- ${f.text}`).join("\n");
      const prompt = isEn
        ? `Analyze this session between the user and ${companionName}.\nKnown facts:\n${knownList || "(none)"}\n\nConversation:\n${dialogue}\n\nExtract only NEW durable facts about the user and write a concise 1-sentence session summary in English. IMPORTANT: Never treat the assistant's name or a greeting like "Hi Ava" as the user's own name.`
        : `Analyse cette session entre l'utilisateur et ${companionName}.\nFaits déjà connus :\n${knownList || "(aucun)"}\n\nÉchanges :\n${dialogue}\n\nExtrais uniquement les NOUVEAUX faits durables sur l'utilisateur et rédige un résumé concis de session en 1 phrase (en français). IMPORTANT : ne confonds jamais le prénom avec lequel l'utilisateur salue l'assistant (ex. « Bonsoir Ava ») avec le propre prénom de l'utilisateur.`;

      const aiRes = await params.ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              newFacts: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              sessionSummary: { type: Type.STRING },
            },
            required: ["newFacts", "sessionSummary"],
          },
        },
      });
      const parsed = JSON.parse((aiRes.text ?? "{}").trim()) as {
        newFacts?: string[];
        sessionSummary?: string;
      };
      newFacts = Array.isArray(parsed.newFacts) ? parsed.newFacts : [];
      sessionSummary =
        typeof parsed.sessionSummary === "string"
          ? parsed.sessionSummary.trim()
          : "";
      if (newFacts.length > 0 || sessionSummary) {
        usedAi = true;
      }
    } catch {
      // Fall back to deterministic local compiler
    }
  }

  if (!usedAi) {
    newFacts = extractFactsLocally(unextracted, language, companionName);
    sessionSummary = buildLocalSessionSummary(
      unextracted,
      companionName,
      language
    );
  } else if (!sessionSummary) {
    sessionSummary = buildLocalSessionSummary(
      unextracted,
      companionName,
      language
    );
  }

  const merged = mergeExtractedIntoMemory(
    baseMemory,
    newFacts,
    sessionSummary,
    params.activeSessionId ?? current.activeSessionId
  );

  const tailId =
    transcripts[transcripts.length - 1]?.id ?? lastExtractedMessageId;

  const saved = saveServerMemoryState({
    memory: merged.memory,
    transcripts,
    lastExtractedMessageId: tailId,
    activeSessionId: merged.sessionId,
    replace: true,
  });

  return {
    state: saved,
    compiledTurnsCount: unextracted.length,
    addedFactsCount: merged.addedFactsCount,
    summarySaved: merged.summarySaved,
    usedAi,
  };
}
