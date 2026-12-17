const fs = require("fs");
const path = require("path");

const MAX_FACTS = 60;
const MAX_SESSIONS = 30;
const MAX_TRANSCRIPTS = 40;

function normalizeForDedup(text) {
  return String(text || "")
    .trim()
    .toLowerCase()
    .replace(/[.,!?;:]+$/g, "")
    .replace(/\s+/g, " ");
}

function safeReadJsonWithBackup(filePath) {
  const candidates = [filePath, `${filePath}.bak`];
  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const raw = fs.readFileSync(candidate, "utf8");
      if (!raw || !raw.trim()) continue;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        return parsed;
      }
    } catch {
      // Try backup if primary failed
    }
  }
  return {};
}

function safeAtomicWriteJson(filePath, data) {
  try {
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    const serialized = JSON.stringify(data, null, 2);
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;

    fs.writeFileSync(tmpPath, serialized, "utf8");
    try {
      fs.renameSync(tmpPath, filePath);
    } catch {
      // Windows antivirus / indexer can briefly lock target for renameSync
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup error
      }
      fs.writeFileSync(filePath, serialized, "utf8");
    }

    try {
      fs.writeFileSync(`${filePath}.bak`, serialized, "utf8");
    } catch {
      // Non-fatal if backup write fails
    }
    return true;
  } catch (err) {
    console.error("Erreur écriture JSON persistant:", err);
    return false;
  }
}

function normalizeMemory(raw) {
  const facts = Array.isArray(raw?.facts)
    ? raw.facts.filter(
        (f) => f && typeof f.text === "string" && f.text.trim().length > 0
      )
    : [];
  const sessions = Array.isArray(raw?.sessions)
    ? raw.sessions.filter(
        (s) => s && typeof s.summary === "string" && s.summary.trim().length > 0
      )
    : [];
  return {
    facts: facts.slice(0, MAX_FACTS),
    sessions: sessions.slice(0, MAX_SESSIONS),
  };
}

function normalizeTranscripts(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (t) =>
        t &&
        typeof t === "object" &&
        (t.role === "user" || t.role === "companion" || t.role === "model") &&
        typeof t.text === "string" &&
        t.text.trim().length > 0
    )
    .map((t) => ({
      id: typeof t.id === "string" && t.id ? t.id : `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      role: t.role === "model" ? "companion" : t.role,
      text: t.text.trim(),
      timestamp: typeof t.timestamp === "number" ? t.timestamp : Date.now(),
    }))
    .slice(-MAX_TRANSCRIPTS);
}

function getUnextractedTurns(transcripts, lastExtractedMessageId) {
  if (!Array.isArray(transcripts) || transcripts.length === 0) return [];
  if (!lastExtractedMessageId) return transcripts;
  const idx = transcripts.findIndex((t) => t.id === lastExtractedMessageId);
  if (idx < 0) return transcripts;
  return transcripts.slice(idx + 1);
}

const HEURISTIC_INVALID_NAMES = new Set([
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

function foldNameToken(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function cleanExtractedName(rawSegment, companionName) {
  const clause = String(rawSegment || "")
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
  const folded = foldNameToken(firstToken);
  if (!folded || HEURISTIC_INVALID_NAMES.has(folded)) return null;
  if (companionName && foldNameToken(companionName) === folded) return null;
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

function extractFactsHeuristically(turns, language, companionName) {
  const isEn = language === "en";
  const found = [];
  const userTurns = turns.filter((t) => t.role === "user");

  const patterns = isEn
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
        { re: /\bi live in\s+([A-ZÀ-ÖØ-Ýa-zà-öø-ÿ' -]{2,40})/i, fmt: (m) => `The user lives in ${m[1].trim()}.` },
        { re: /\bi work (?:as|in|at|on)\s+([^.!?\n]{3,70})/i, fmt: (m) => `User work/project: ${m[1].trim()}.` },
        { re: /\bi(?:'m| am) working on\s+([^.!?\n]{3,70})/i, fmt: (m) => `Ongoing project: ${m[1].trim()}.` },
        { re: /\bi (?:love|really like|prefer|enjoy)\s+([^.!?\n]{3,65})/i, fmt: (m) => `User preference: enjoys ${m[1].trim()}.` },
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
        { re: /\bj['’]habite\s+(?:[àa]|en|au|aux)\s+([A-ZÀ-ÖØ-Ýa-zà-öø-ÿ' -]{2,40})/i, fmt: (m) => `L'utilisateur habite à ${m[1].trim()}.` },
        { re: /\bje vis\s+(?:[àa]|en|au|aux)\s+([A-ZÀ-ÖØ-Ýa-zà-öø-ÿ' -]{2,40})/i, fmt: (m) => `L'utilisateur vit à ${m[1].trim()}.` },
        { re: /\bje travaille\s+(?:comme|en|dans|sur|chez)\s+([^.!?\n]{3,70})/i, fmt: (m) => `Activité/projet : travaille ${m[0].replace(/^je travaille\s+/i, "").trim()}.` },
        { re: /\bje code\s+(?:en|avec|sur)\s+([^.!?\n]{2,60})/i, fmt: (m) => `L'utilisateur code ${m[0].replace(/^je code\s+/i, "").trim()}.` },
        { re: /\bj['’](?:aime|adore|pr[ée]f[èe]re)\s+([^.!?\n]{3,65})/i, fmt: (m) => `Préférence utilisateur : ${m[0].trim()}.` },
        { re: /\b(?:souviens[- ]toi|retiens|n['’]oublie pas)\s+(?:que\s+)?([^.!?\n]{4,90})/i, fmt: (m) => `${m[1].trim().replace(/^[a-zà-ÿ]/, (c) => c.toUpperCase())}.` },
      ];

  for (const turn of userTurns) {
    for (const { re, fmt } of patterns) {
      const m = turn.text.match(re);
      if (m && m[1]) {
        const built = fmt(m);
        if (!built) continue;
        const sentence = built.replace(/\s+/g, " ").trim();
        if (sentence.length >= 8) found.push(sentence);
      }
    }
  }
  return found;
}

function buildLocalSessionSummary(turns, companionName, language) {
  const isEn = language === "en";
  const userMessages = turns
    .filter((t) => t.role === "user")
    .map((t) => t.text.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  if (userMessages.length === 0) {
    const companionMessages = turns
      .filter((t) => t.role === "companion" || t.role === "model")
      .map((t) => t.text.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    if (companionMessages.length === 0) return "";
    const preview = companionMessages
      .slice(-3)
      .map((msg) => (msg.length > 90 ? `${msg.slice(0, 87).trim()}...` : msg))
      .join(" / ");
    return isEn
      ? `Autonomous observations by ${companionName} (${companionMessages.length} remark(s)): "${preview}".`
      : `Observations autonomes de ${companionName} (${companionMessages.length} intervention(s)) : « ${preview} ».`;
  }

  const cleanSnippets = userMessages
    .slice(-4)
    .map((msg) => (msg.length > 90 ? `${msg.slice(0, 87).trim()}...` : msg));

  const lastAssistant = [...turns]
    .reverse()
    .find((t) => t.role === "companion" || t.role === "model");

  const topicPreview = cleanSnippets.join(" / ");
  if (isEn) {
    const tail = lastAssistant?.text
      ? ` (${companionName} replied on ${lastAssistant.text.slice(0, 75).trim()}${lastAssistant.text.length > 75 ? "..." : ""})`
      : "";
    return `Session with ${turns.length} message(s) covering: "${topicPreview}"${tail}.`;
  }
  const tail = lastAssistant?.text
    ? ` (${companionName} a répondu : « ${lastAssistant.text.slice(0, 75).trim()}${lastAssistant.text.length > 75 ? "..." : ""} »)`
    : "";
  return `Session de ${turns.length} échange(s) portant sur : « ${topicPreview} »${tail}.`;
}

function mergeMemoryWithExtracted(prevMemory, rawFacts, rawSummary, options = {}) {
  const prev = normalizeMemory(prevMemory);
  const existingNorm = new Set(prev.facts.map((f) => normalizeForDedup(f.text)));
  const nowIso = new Date().toISOString();
  const baseTs = Date.now();

  const addedFacts = [];
  for (const item of Array.isArray(rawFacts) ? rawFacts : []) {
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

  let nextSessions = prev.sessions;
  let summarySaved = false;
  let sessionId = options.updateSessionId || null;
  const trimmedSummary = String(rawSummary || "").trim();

  if (trimmedSummary) {
    const targetIdx = sessionId
      ? prev.sessions.findIndex((s) => s.id === sessionId)
      : -1;
    if (targetIdx >= 0) {
      nextSessions = prev.sessions.map((s, idx) =>
        idx === targetIdx ? { ...s, summary: trimmedSummary } : s
      );
      summarySaved = true;
    } else {
      const latestNorm = prev.sessions[0]
        ? normalizeForDedup(prev.sessions[0].summary)
        : "";
      if (normalizeForDedup(trimmedSummary) !== latestNorm) {
        const newId = `sess-${baseTs}`;
        sessionId = newId;
        nextSessions = [
          { id: newId, summary: trimmedSummary, createdAt: nowIso },
          ...prev.sessions,
        ].slice(0, MAX_SESSIONS);
        summarySaved = true;
      }
    }
  }

  return {
    memory: {
      facts: [...addedFacts, ...prev.facts].slice(0, MAX_FACTS),
      sessions: nextSessions,
    },
    addedFactsCount: addedFacts.length,
    summarySaved,
    sessionId,
  };
}

function compileSessionExchangesLocally({
  transcripts,
  existingMemory,
  lastExtractedMessageId,
  companionName = "Clara",
  language = "fr",
  updateSessionId = null,
}) {
  const normalizedTranscripts = normalizeTranscripts(transcripts);
  const unextracted = getUnextractedTurns(
    normalizedTranscripts,
    lastExtractedMessageId
  );

  if (unextracted.length === 0) {
    return {
      memory: normalizeMemory(existingMemory),
      transcripts: normalizedTranscripts,
      lastExtractedMessageId: lastExtractedMessageId || null,
      compiledTurnsCount: 0,
      addedFactsCount: 0,
      summarySaved: false,
      sessionId: updateSessionId,
    };
  }

  const localFacts = extractFactsHeuristically(unextracted, language, companionName);
  let localSummary = buildLocalSessionSummary(
    unextracted,
    companionName,
    language
  );
  const existingTarget = updateSessionId
    ? normalizeMemory(existingMemory).sessions.find((s) => s.id === updateSessionId)
    : null;
  if (existingTarget && localSummary && !unextracted.some((t) => t.role === "user")) {
    const lastProactive = [...unextracted]
      .reverse()
      .find((t) => t.role === "companion" || t.role === "model")?.text;
    const snippet = lastProactive
      ? lastProactive.replace(/\s+/g, " ").trim().slice(0, 85)
      : "";
    if (snippet && !existingTarget.summary.includes(snippet)) {
      const note =
        language === "en"
          ? ` [Autonomous: "${snippet}"]`
          : ` [Autonome : « ${snippet} »]`;
      localSummary = `${existingTarget.summary.slice(0, 220)}${note}`;
    } else {
      localSummary = existingTarget.summary;
    }
  }
  const merged = mergeMemoryWithExtracted(
    existingMemory,
    localFacts,
    localSummary,
    { updateSessionId }
  );

  const tailId =
    normalizedTranscripts[normalizedTranscripts.length - 1]?.id ||
    lastExtractedMessageId ||
    null;

  return {
    memory: merged.memory,
    transcripts: normalizedTranscripts,
    lastExtractedMessageId: tailId,
    compiledTurnsCount: unextracted.length,
    addedFactsCount: merged.addedFactsCount,
    summarySaved: merged.summarySaved,
    sessionId: merged.sessionId,
  };
}

async function compileSessionExchangesWithGemini({
  apiKey,
  transcripts,
  existingMemory,
  lastExtractedMessageId,
  companionName = "Clara",
  language = "fr",
  updateSessionId = null,
  timeoutMs = 2800,
}) {
  const normalizedTranscripts = normalizeTranscripts(transcripts);
  const unextracted = getUnextractedTurns(
    normalizedTranscripts,
    lastExtractedMessageId
  );
  const baseMemory = normalizeMemory(existingMemory);

  if (unextracted.length === 0) {
    return {
      memory: baseMemory,
      transcripts: normalizedTranscripts,
      lastExtractedMessageId: lastExtractedMessageId || null,
      compiledTurnsCount: 0,
      addedFactsCount: 0,
      summarySaved: false,
      sessionId: updateSessionId,
      usedAi: false,
    };
  }

  if (apiKey && typeof fetch === "function") {
    try {
      const isEn = language === "en";
      const dialogue = normalizedTranscripts
        .slice(-30)
        .map(
          (t) =>
            `${t.role === "user" ? (isEn ? "User" : "Utilisateur") : companionName}: ${t.text}`
        )
        .join("\n");

      const knownList = baseMemory.facts.map((f) => `- ${f.text}`).join("\n");
      const prompt = isEn
        ? `Compile this desktop companion session into long-term memory.\nKnown facts:\n${knownList || "(none)"}\n\nSession exchange:\n${dialogue}\n\nReturn JSON with keys "newFacts" (array of concise NEW durable facts about the user, empty array if none) and "sessionSummary" (1 concise sentence summarizing what was discussed). IMPORTANT: Never record a name used to greet the assistant (e.g., "Hi Ava") as the user's own first name.`
        : `Compile cette session du compagnon IA en mémoire à long terme.\nFaits déjà connus :\n${knownList || "(aucun)"}\n\nÉchanges de la session :\n${dialogue}\n\nRetourne du JSON avec les clés "newFacts" (liste des NOUVEAUX faits durables sur l'utilisateur, [] s'il n'y en a aucun) et "sessionSummary" (1 phrase concise résumant les échanges). IMPORTANT : ne confonds jamais le prénom avec lequel l'utilisateur salue l'assistant (ex. « Bonsoir Ava ») avec le propre prénom de l'utilisateur.`;

      const tryModelCompile = async (modelName, thinkingLevel) => {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(timeoutMs),
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: {
              responseMimeType: "application/json",
              thinkingConfig: { thinkingLevel },
            },
          }),
        });
        if (!res.ok) return null;
        const data = await res.json();
        const rawText =
          data?.candidates?.[0]?.content?.parts
            ?.map((p) => p?.text || "")
            .join("") || "{}";
        const cleaned = rawText
          .trim()
          .replace(/^```(?:json)?\s*/i, "")
          .replace(/\s*```$/i, "")
          .trim();
        try {
          return JSON.parse(cleaned || "{}");
        } catch {
          const s = cleaned.indexOf("{");
          const e = cleaned.lastIndexOf("}");
          if (s >= 0 && e > s) {
            return JSON.parse(cleaned.slice(s, e + 1));
          }
          return null;
        }
      };

      const parsed =
        (await tryModelCompile("gemini-4-hydrogen", "LOW").catch(() => null)) ||
        (await tryModelCompile("gemini-3.1-flash-lite", "MINIMAL").catch(() => null));

      if (parsed && typeof parsed === "object") {
        const aiFacts = Array.isArray(parsed.newFacts) ? parsed.newFacts : [];
        const aiSummary =
          typeof parsed.sessionSummary === "string"
            ? parsed.sessionSummary.trim()
            : "";

        if (aiFacts.length > 0 || aiSummary) {
          const merged = mergeMemoryWithExtracted(
            baseMemory,
            aiFacts,
            aiSummary || buildLocalSessionSummary(unextracted, companionName, language),
            { updateSessionId }
          );
          const tailId =
            normalizedTranscripts[normalizedTranscripts.length - 1]?.id ||
            lastExtractedMessageId ||
            null;
          return {
            memory: merged.memory,
            transcripts: normalizedTranscripts,
            lastExtractedMessageId: tailId,
            compiledTurnsCount: unextracted.length,
            addedFactsCount: merged.addedFactsCount,
            summarySaved: merged.summarySaved,
            sessionId: merged.sessionId,
            usedAi: true,
          };
        }
      }
    } catch {
      // Fall back to immediate deterministic local compiler below
    }
  }

  const localRes = compileSessionExchangesLocally({
    transcripts: normalizedTranscripts,
    existingMemory: baseMemory,
    lastExtractedMessageId,
    companionName,
    language,
    updateSessionId,
  });
  return { ...localRes, usedAi: false };
}

function reconcilePersistenceStore(rawStore) {
  const store = rawStore && typeof rawStore === "object" ? { ...rawStore } : {};
  const settings =
    store.settings && typeof store.settings === "object" ? store.settings : {};
  const companionName =
    typeof settings.name === "string" && settings.name.trim()
      ? settings.name.trim()
      : "Clara";
  const language = settings.language === "en" ? "en" : "fr";
  const transcripts = normalizeTranscripts(store.transcripts);
  const existingMemory = normalizeMemory(store.memory);
  const lastExtractedMessageId =
    typeof store.lastExtractedMessageId === "string"
      ? store.lastExtractedMessageId
      : null;

  const activeSessionId =
    typeof store.activeSessionId === "string" && store.activeSessionId
      ? store.activeSessionId
      : null;

  const compiled = compileSessionExchangesLocally({
    transcripts,
    existingMemory,
    lastExtractedMessageId,
    companionName,
    language,
    updateSessionId: activeSessionId,
  });

  if (compiled.compiledTurnsCount > 0) {
    return {
      changed: true,
      store: {
        ...store,
        memory: compiled.memory,
        transcripts: compiled.transcripts,
        lastExtractedMessageId: compiled.lastExtractedMessageId,
        activeSessionId: compiled.sessionId || activeSessionId || null,
        updatedAt: new Date().toISOString(),
      },
      compiled,
    };
  }

  return {
    changed: false,
    store: {
      ...store,
      memory: existingMemory,
      transcripts,
      lastExtractedMessageId,
    },
    compiled,
  };
}

module.exports = {
  safeReadJsonWithBackup,
  safeAtomicWriteJson,
  normalizeMemory,
  normalizeTranscripts,
  getUnextractedTurns,
  extractFactsHeuristically,
  buildLocalSessionSummary,
  mergeMemoryWithExtracted,
  compileSessionExchangesLocally,
  compileSessionExchangesWithGemini,
  reconcilePersistenceStore,
};
