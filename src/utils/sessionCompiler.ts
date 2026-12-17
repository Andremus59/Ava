import type {
  CompanionLanguage,
  CompanionMemoryData,
  TranscriptEntry,
} from "../types/companion";
import { cleanCandidateFirstName } from "./userNameCadence";

const MAX_FACTS = 60;
const MAX_SESSIONS = 30;

function normalizeForDedup(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[.,!?;:]+$/g, "")
    .replace(/\s+/g, " ");
}

export function getUnextractedTranscripts(
  transcripts: TranscriptEntry[],
  lastExtractedMessageId: string | null
): TranscriptEntry[] {
  if (!Array.isArray(transcripts) || transcripts.length === 0) return [];
  if (!lastExtractedMessageId) return transcripts;
  const idx = transcripts.findIndex((t) => t.id === lastExtractedMessageId);
  if (idx < 0) return transcripts;
  return transcripts.slice(idx + 1);
}

export function extractLocalFactsFromTurns(
  turns: TranscriptEntry[],
  language: CompanionLanguage,
  companionName?: string
): string[] {
  const isEn = language === "en";
  const found: string[] = [];
  const userTurns = turns.filter((t) => t.role === "user");
  const excludedNames = companionName?.trim()
    ? new Set([
        companionName
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .toLowerCase()
          .trim(),
      ])
    : undefined;

  const extractValidName = (raw: string): string | null =>
    cleanCandidateFirstName(raw, excludedNames);

  const patterns: Array<{ re: RegExp; fmt: (m: RegExpMatchArray) => string }> =
    isEn
      ? [
          {
            re: /\bmy (?:first )?name(?:'s| is)\s+([A-ZÀ-ÖØ-Ýa-zà-öø-ÿ'-]{2,28}(?:\s+[A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ'-]{1,28})?)/i,
            fmt: (m) => {
              const name = extractValidName(m[1]);
              return name ? `The user's name is ${name}.` : "";
            },
          },
          {
            re: /\bi(?:'m| am)\s+called\s+([A-ZÀ-ÖØ-Ýa-zà-öø-ÿ'-]{2,28}(?:\s+[A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ'-]{1,28})?)/i,
            fmt: (m) => {
              const name = extractValidName(m[1]);
              return name ? `The user's name is ${name}.` : "";
            },
          },
          {
            re: /\bcall me\s+([A-ZÀ-ÖØ-Ýa-zà-öø-ÿ'-]{2,28})/i,
            fmt: (m) => {
              const name = extractValidName(m[1]);
              return name ? `The user's name is ${name}.` : "";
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
            re: /\bje m['’]appelle\s+([A-ZÀ-ÖØ-Ýa-zà-öø-ÿ'-]{2,28}(?:\s+[A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ'-]{1,28})?)/i,
            fmt: (m) => {
              const name = extractValidName(m[1]);
              return name ? `L'utilisateur s'appelle ${name}.` : "";
            },
          },
          {
            re: /\bmon pr[ée]nom(?:,?\s*c['’]est|\s+est)\s+([A-ZÀ-ÖØ-Ýa-zà-öø-ÿ'-]{2,28})/i,
            fmt: (m) => {
              const name = extractValidName(m[1]);
              return name ? `L'utilisateur s'appelle ${name}.` : "";
            },
          },
          {
            re: /\bmoi,?\s+c['’]est\s+([A-ZÀ-ÖØ-Ýa-zà-öø-ÿ'-]{2,28})/i,
            fmt: (m) => {
              const name = extractValidName(m[1]);
              return name ? `L'utilisateur s'appelle ${name}.` : "";
            },
          },
          {
            re: /\bappelle[- ]moi\s+([A-ZÀ-ÖØ-Ýa-zà-öø-ÿ'-]{2,28})/i,
            fmt: (m) => {
              const name = extractValidName(m[1]);
              return name ? `L'utilisateur s'appelle ${name}.` : "";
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
        const sentence = fmt(m).replace(/\s+/g, " ").trim();
        if (sentence.length >= 8) found.push(sentence);
      }
    }
  }
  return found;
}

export function buildLocalSessionSummaryText(
  turns: TranscriptEntry[],
  companionName: string,
  language: CompanionLanguage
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
      .map((msg) => (msg.length > 90 ? `${msg.slice(0, 87).trim()}...` : msg))
      .join(" / ");
    return language === "en"
      ? `Autonomous observations by ${companionName} (${companionMessages.length} remark(s)): "${preview}".`
      : `Observations autonomes de ${companionName} (${companionMessages.length} intervention(s)) : « ${preview} ».`;
  }

  const preview = userMessages
    .slice(-4)
    .map((msg) => (msg.length > 90 ? `${msg.slice(0, 87).trim()}...` : msg))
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

export function compileSessionLocally(params: {
  transcripts: TranscriptEntry[];
  memory: CompanionMemoryData;
  lastExtractedMessageId: string | null;
  companionName: string;
  language: CompanionLanguage;
  activeSessionId?: string | null;
}): {
  memory: CompanionMemoryData;
  lastExtractedMessageId: string | null;
  activeSessionId: string | null;
  compiledCount: number;
} {
  const unextracted = getUnextractedTranscripts(
    params.transcripts,
    params.lastExtractedMessageId
  );
  if (unextracted.length === 0) {
    return {
      memory: params.memory,
      lastExtractedMessageId: params.lastExtractedMessageId,
      activeSessionId: params.activeSessionId ?? null,
      compiledCount: 0,
    };
  }

  const existingNorm = new Set(
    params.memory.facts.map((f) => normalizeForDedup(f.text))
  );
  const nowIso = new Date().toISOString();
  const baseTs = Date.now();
  const addedFacts: CompanionMemoryData["facts"] = [];

  for (const candidate of extractLocalFactsFromTurns(
    unextracted,
    params.language,
    params.companionName
  )) {
    const norm = normalizeForDedup(candidate);
    if (!norm || existingNorm.has(norm)) continue;
    existingNorm.add(norm);
    addedFacts.push({
      id: `fact-${baseTs}-${addedFacts.length}`,
      text: candidate,
      createdAt: nowIso,
    });
  }

  let summary = buildLocalSessionSummaryText(
    unextracted,
    params.companionName,
    params.language
  );
  let nextSessions = params.memory.sessions;
  let resolvedSessionId = params.activeSessionId ?? null;

  if (summary) {
    const targetIdx = resolvedSessionId
      ? params.memory.sessions.findIndex((s) => s.id === resolvedSessionId)
      : -1;
    if (targetIdx >= 0) {
      const existingSummary = params.memory.sessions[targetIdx].summary;
      const hasUserTurns = unextracted.some((t) => t.role === "user");
      if (!hasUserTurns) {
        const lastProactive = [...unextracted]
          .reverse()
          .find((t) => t.role === "companion")?.text;
        const snippet = lastProactive
          ? lastProactive.replace(/\s+/g, " ").trim().slice(0, 85)
          : "";
        if (snippet && !existingSummary.includes(snippet)) {
          const note =
            params.language === "en"
              ? ` [Autonomous: "${snippet}"]`
              : ` [Autonome : « ${snippet} »]`;
          summary = `${existingSummary.slice(0, 220)}${note}`;
        } else {
          summary = existingSummary;
        }
      }
      nextSessions = params.memory.sessions.map((s, idx) =>
        idx === targetIdx ? { ...s, summary } : s
      );
    } else {
      const latestNorm = params.memory.sessions[0]
        ? normalizeForDedup(params.memory.sessions[0].summary)
        : "";
      if (normalizeForDedup(summary) !== latestNorm) {
        const newId = `sess-${baseTs}`;
        resolvedSessionId = newId;
        nextSessions = [
          { id: newId, summary, createdAt: nowIso },
          ...params.memory.sessions,
        ].slice(0, MAX_SESSIONS);
      }
    }
  }

  const tailId =
    params.transcripts[params.transcripts.length - 1]?.id ??
    params.lastExtractedMessageId;

  return {
    memory: {
      facts: [...addedFacts, ...params.memory.facts].slice(0, MAX_FACTS),
      sessions: nextSessions,
    },
    lastExtractedMessageId: tailId,
    activeSessionId: resolvedSessionId,
    compiledCount: unextracted.length,
  };
}
