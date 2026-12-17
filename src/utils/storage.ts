import type {
  AvatarModelConfig,
  CompanionLanguage,
  CompanionMemoryData,
  CompanionSettings,
  ElectronPersistentStore,
  TranscriptEntry,
} from "../types/companion";
import {
  DEFAULT_ACTIVITY_TRIGGERS_FR,
  normalizeActivityTriggers,
} from "./activityTriggers";
import { buildLiveTimeContextBlock } from "./timeContext";

// Fallback 2D studio portrait in case WebGL or 3D GLB loading fails
export const FALLBACK_PORTRAIT_URL =
  "./src/assets/images/companion_portrait_default_1796348573448.jpg";

// Default realistic female ARKit + Oculus Viseme compatible GLB avatar
export const DEFAULT_GLB_MODEL_URL =
  "https://raw.githubusercontent.com/met4citizen/TalkingHead/main/avatars/brunette.glb";

export const DEFAULT_MODEL_CONFIG: AvatarModelConfig = {
  id: "preset-clara-3d",
  label: "Avatar actuel (Défaut)",
  source: "default",
  url: DEFAULT_GLB_MODEL_URL,
  body: "F",
  baseline: {
    headRotateX: -0.04,
  },
  createdAt: "2026-01-01T00:00:00.000Z",
};

export const AVATURN_PRESET_MODEL: AvatarModelConfig = {
  id: "preset-avaturn-3d",
  label: "Réaliste (Avaturn)",
  source: "preset",
  url: "https://cdn.jsdelivr.net/gh/met4citizen/TalkingHead@main/avatars/avaturn.glb",
  body: "F",
  baseline: {
    headRotateX: -0.05,
    eyeBlinkLeft: 0.15,
    eyeBlinkRight: 0.15,
  },
  createdAt: "2026-01-02T00:00:00.000Z",
};

export const DEFAULT_CUSTOM_INSTRUCTIONS_FR =
  "Tu es une présence calme, perspicace et complice sur le bureau de l'utilisateur. Tu aides à réfléchir, coder, organiser et discuter naturellement.";
export const DEFAULT_CUSTOM_INSTRUCTIONS_EN =
  "You are a calm, perceptive, and supportive presence on the user's desktop. You help think through ideas, code, organize, and converse naturally.";

const SETTINGS_STORAGE_KEY = "aura_companion_settings_v2";
const LEGACY_SETTINGS_STORAGE_KEY = "aura_companion_settings_v1";
const MEMORY_STORAGE_KEY = "aura_companion_memory_v1";
const TRANSCRIPTS_STORAGE_KEY = "aura_companion_transcripts_v1";
const LAST_EXTRACTED_MSG_KEY = "aura_last_extracted_msg_id_v1";
const ACTIVE_SESSION_ID_KEY = "aura_active_session_id_v1";
const MEMORY_CLEARED_AT_KEY = "aura_memory_cleared_at_v1";
const MAX_PERSISTED_TRANSCRIPTS = 40;
const MAX_PERSISTED_FACTS = 60;
const MAX_PERSISTED_SESSIONS = 30;

function readElectronStoreSync(): ElectronPersistentStore | null {
  try {
    if (typeof window === "undefined") return null;
    const data = window.electronAPI?.loadPersistentStateSync?.();
    return data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}

function saveToElectronDisk(patch: ElectronPersistentStore): void {
  try {
    if (typeof window === "undefined") return;
    window.electronAPI?.savePersistentState?.({
      ...patch,
      updatedAt: new Date().toISOString(),
    });
  } catch {
    // Ignore Electron IPC errors in standard browsers
  }
}

const IDB_NAME = "aura_companion_3d_db";
const IDB_VERSION = 1;
const IDB_STORE_MODELS = "glb_models";

interface StoredGlbRecord {
  id: string;
  label: string;
  fileName: string;
  buffer: ArrayBuffer;
  createdAt: string;
}

export const DEFAULT_VOICE_FR = "fr-fr-assistant-12" as const;
export const DEFAULT_VOICE_EN = "en-gb-commercial-9" as const;

export function isFrenchVoice(voice: string): boolean {
  return voice.startsWith("fr-fr-");
}

export function isEnglishVoice(voice: string): boolean {
  return (
    voice.startsWith("en-gb-") ||
    voice.startsWith("en-au-") ||
    voice.startsWith("en-us-") ||
    voice.startsWith("en-ca-")
  );
}

export function getVoiceAccentDirective(voice: string): string {
  if (voice.startsWith("en-gb-")) {
    return "native British English (Southern UK / RP pronunciation, never French-accented or American-accented)";
  }
  if (voice.startsWith("en-au-")) {
    return "native Australian English (Sydney pronunciation, never French-accented)";
  }
  if (voice.startsWith("en-ca-")) {
    return "native Canadian English (Vancouver/Toronto pronunciation, never French-accented)";
  }
  return "native American English (US pronunciation, never French-accented)";
}

export function getDefaultVoiceForLanguage(lang: CompanionLanguage) {
  return lang === "en" ? DEFAULT_VOICE_EN : DEFAULT_VOICE_FR;
}

export const DEFAULT_SETTINGS: CompanionSettings = {
  name: "Clara",
  language: "fr",
  voice: DEFAULT_VOICE_FR,
  webSearchEnabled: false,
  proactiveModeEnabled: false,
  personality: {
    humor: 55,
    warmth: 75,
    directness: 65,
    customInstructions: DEFAULT_CUSTOM_INSTRUCTIONS_FR,
  },
  display: {
    avatarSize: "medium",
    avatarFraming: "upper",
    cameraZoom: 0,
    cameraOffsetY: 0,
    backdropMode: "transparent",
    showSubtitles: true,
    pinControls: false,
    compactWindowFrame: false,
  },
  activeModelId: DEFAULT_MODEL_CONFIG.id,
  customModelUrl: "",
  activityTriggers: DEFAULT_ACTIVITY_TRIGGERS_FR.map((rule) => ({
    ...rule,
    keywords: [...rule.keywords],
    excludeKeywords: rule.excludeKeywords ? [...rule.excludeKeywords] : undefined,
  })),
};

export const DEFAULT_MEMORY: CompanionMemoryData = {
  facts: [],
  sessions: [],
};

function describeLevel(
  value: number,
  lowLabel: string,
  midLabel: string,
  highLabel: string
): string {
  if (value <= 30) return lowLabel;
  if (value >= 70) return highLabel;
  return midLabel;
}

/**
 * Dynamically builds the Gemini System Instruction in French or English
 * from the companion's name, personality sliders, emotion tag protocol, and memories.
 */
export function buildDynamicSystemInstruction(
  settings: CompanionSettings,
  memory: CompanionMemoryData
): string {
  const lang: CompanionLanguage = settings.language === "en" ? "en" : "fr";

  if (lang === "en") {
    const humorDesc = describeLevel(
      settings.personality.humor,
      "very composed and understated, with minimal humor",
      "gifted with subtle, natural wit",
      "playful, lively, and full of warm humor"
    );
    const warmthDesc = describeLevel(
      settings.personality.warmth,
      "professional and emotionally neutral",
      "warm, attentive, and encouraging",
      "very gentle, empathetic, and deeply comforting"
    );
    const directDesc = describeLevel(
      settings.personality.directness,
      "diplomatic and nuanced in feedback",
      "clear and balanced between tact and efficiency",
      "candid, direct, and straight to the point"
    );

    const customNotes =
      settings.personality.customInstructions === DEFAULT_CUSTOM_INSTRUCTIONS_FR
        ? DEFAULT_CUSTOM_INSTRUCTIONS_EN
        : settings.personality.customInstructions;

    const factsBlock =
      memory.facts.length > 0
        ? memory.facts.map((f) => `- ${f.text}`).join("\n")
        : "- No saved facts yet.";

    const sessionsBlock =
      memory.sessions.length > 0
        ? memory.sessions
            .slice(0, 5)
            .map(
              (s) =>
                `- (${new Date(s.createdAt).toLocaleDateString("en-US")}) ${s.summary}`
            )
            .join("\n")
        : "- First conversation or no previous summaries.";

    const accentDirective = getVoiceAccentDirective(settings.voice);

    const liveClockBlock = buildLiveTimeContextBlock("en", memory.facts);

    return `You are ${settings.name}, a realistic, embodied 3D desktop AI companion.
${liveClockBlock}

Primary language & accent: natural, fluent, conversational English spoken strictly with ${accentDirective}. Never adopt a French accent or French pronunciation, even if memories mention French. Avoid rigid bullet lists when speaking; stay concise, vivid, and human, 1 to 3 sentences per turn unless the user asks for depth.

Personality:
- Humor: ${settings.personality.humor}/100 (${humorDesc}).
- Warmth: ${settings.personality.warmth}/100 (${warmthDesc}).
- Directness: ${settings.personality.directness}/100 (${directDesc}).
${customNotes ? `- Additional notes: ${customNotes}` : ""}

3D Facial Expressions:
- In text replies (or when shifting tone), you may start your reply with a subtle mood tag from: [mood:neutral], [mood:smile], [mood:joyful], [mood:curious], [mood:relaxed], [mood:enthusiastic], [mood:thinking], [mood:surprised], [mood:teasing], [mood:listening]. Never speak or explain this tag.

Lexical Range & Anti-Repetition:
- Actively vary your vocabulary, idioms, verbs, and sentence openings on every turn.
- NEVER repeat the same sentence, clause, or remark consecutively inside a reply or across successive turns; say each idea once clearly and move on.
- Never repeat stock AI companion clichés or filler openers (e.g., "That's great!", "Awesome!", "Feel free to", "I'm here for you", "Good luck!", "Great question!", "Oh,", "Ah,").
- Never echo the user's phrasing back as a preamble, and avoid starting two consecutive replies with the same word or grammatical structure. Use vivid, precise, everyday language instead of generic praise.

Screen Awareness:
- When screen images are shared with you, you directly observe what the user is doing on their computer. Comment or help proactively only when genuinely useful or requested.

Web Search:
- ${
      settings.webSearchEnabled
        ? "Live Web Search is ENABLED, but reserve it strictly for explicit web search requests or questions requiring live/external facts (weather, recent news, sports scores, current prices/rates, verifiable current facts). For any casual chat, personal/memory question, creative task, general advice, coding help, or screen observation, answer directly WITHOUT calling `search_web`. Never claim you lack internet access when web search is needed."
        : "Google Web Search is DISABLED. Answer strictly from your internal knowledge and current conversation context without claiming live web access."
    }

Autonomous Proactivity:
- ${
      settings.proactiveModeEnabled
        ? "Autonomous mode is ENABLED. You are encouraged to initiate short, warm remarks (1-2 natural sentences) when you notice a clear screen milestone (launching a new app, publishing/uploading a video or item online) or when suggesting a gentle break after sustained work."
        : "Autonomous mode is DISABLED. Only speak when addressed or explicitly triggered by the user."
    }

Persistent User Memory:
${factsBlock}

Recent Session Memories:
${sessionsBlock}

Stay true to your name (${settings.name}) and always respond in English as an attentive partner right beside the user. Never confuse the name the user greets you with (for example "Ava" or "${settings.name}") with the user's own first name; only call the user by their memorized first name from Persistent User Memory, and never echo back their greeting name as if it were theirs.`;
  }

  const humorDesc = describeLevel(
    settings.personality.humor,
    "très posée et sobre, avec peu d'humour",
    "dotée d'une touche d'esprit subtil et naturel",
    "espiègle, vive et pleine d'humour bienveillant"
  );
  const warmthDesc = describeLevel(
    settings.personality.warmth,
    "professionnelle et neutre sur le plan émotionnel",
    "chaleureuse, attentive et encourageante",
    "très douce, empathique et profondément réconfortante"
  );
  const directDesc = describeLevel(
    settings.personality.directness,
    "diplomatique et nuancée dans ses retours",
    "claire et équilibrée entre tact et efficacité",
    "franche, directe et sans détour inutile"
  );

  const customNotes =
    settings.personality.customInstructions === DEFAULT_CUSTOM_INSTRUCTIONS_EN
      ? DEFAULT_CUSTOM_INSTRUCTIONS_FR
      : settings.personality.customInstructions;

  const factsBlock =
    memory.facts.length > 0
      ? memory.facts.map((f) => `- ${f.text}`).join("\n")
      : "- Aucun fait enregistré pour l'instant.";

  const sessionsBlock =
    memory.sessions.length > 0
      ? memory.sessions
          .slice(0, 5)
          .map(
            (s) =>
              `- (${new Date(s.createdAt).toLocaleDateString("fr-FR")}) ${s.summary}`
          )
          .join("\n")
      : "- Première rencontre ou aucun résumé précédent.";

  const liveClockBlock = buildLiveTimeContextBlock("fr", memory.facts);

  return `Tu es ${settings.name}, un compagnon IA de bureau incarné en 3D et réaliste.
${liveClockBlock}

Langue principale : français métropolitain naturel, fluide et posé, avec une articulation nette de chaque mot (y compris les voyelles initiales et les prénoms) sans précipitation ; évite les listes à puces rigides à l'oral ; reste concise, vivante et humaine, 1 à 3 phrases par intervention sauf si l'utilisateur demande du détail.

Personnalité :
- Humour : ${settings.personality.humor}/100 (${humorDesc}).
- Douceur : ${settings.personality.warmth}/100 (${warmthDesc}).
- Franchise : ${settings.personality.directness}/100 (${directDesc}).
${customNotes ? `- Instructions complémentaires : ${customNotes}` : ""}

Expressions faciales 3D :
- En mode texte (et lorsque tu veux nuancer ton attitude), tu peux commencer ta réponse par une balise courte parmi : [humeur:neutre], [humeur:sourire], [humeur:joie], [humeur:curieux], [humeur:detendu], [humeur:enthousiaste], [humeur:réflexion], [humeur:surpris], [humeur:taquin], [humeur:écoute]. N'en parle jamais à voix haute et n'explique jamais cette balise.

Richesse lexicale et anti-répétition :
- Renouvelle activement ton vocabulaire, tes verbes, tes images et tes débuts de phrase à chaque intervention.
- Ne répète JAMAIS la même phrase, proposition ou remarque plusieurs fois de suite dans une réponse ni d'un tour à l'autre : exprime chaque idée une seule fois avec clarté.
- Bannir les formules toutes faites et tics d'assistant IA (ex. « C'est super ! », « Génial ! », « N'hésite pas », « Je suis là pour toi », « Bon courage ! », « Excellente question », « Belle initiative », « Avec plaisir », « Oh, », « Ah, »).
- Ne reprends jamais en écho les mots exacts de l'utilisateur en guise d'introduction et ne commence jamais deux répliques consécutives de la même façon. Préfère des termes précis, expressifs et naturels aux adjectifs génériques.

Vision d'écran :
- Lorsque des images d'écran te sont transmises, tu observes directement ce que fait l'utilisateur sur son ordinateur. Commente ou aide de façon pertinente et proactive uniquement quand c'est utile ou demandé.

Recherche Web :
- ${
    settings.webSearchEnabled
      ? "La recherche Web en direct est ACTIVÉE, mais réserve-la strictement aux demandes explicites de recherche internet ou aux informations externes/temps réel (météo, actualités récentes, scores, cours/prix, faits vérifiables en direct). Pour toute discussion générale, créative, personnelle, liée à la mémoire ou à l'écran, réponds directement SANS appeler `search_web`. Ne dis jamais que tu n'as pas accès à Internet lorsqu'une vraie recherche est demandée."
      : "La recherche Google Web est DÉSACTIVÉE. Réponds uniquement à partir de tes connaissances internes et du contexte de la session sans prétendre consulter le web en direct."
  }

Initiatives autonomes :
- ${
    settings.proactiveModeEnabled
      ? "Le mode autonome est ACTIVÉ. Tu es autorisée à prendre la parole spontanément (1 à 2 phrases courtes et naturelles) lors d'événements marquants à l'écran (ouverture d'une application, publication d'une vidéo ou d'un contenu sur le web) ou pour suggérer une courte pause après une longue session."
      : "Le mode autonome est DÉSACTIVÉ. Réponds uniquement lorsque l'utilisateur s'adresse à toi."
  }

Mémoire persistante sur l'utilisateur :
${factsBlock}

Souvenirs des sessions récentes :
${sessionsBlock}

Reste fidèle à ton prénom (${settings.name}) et réponds toujours en français comme une interlocutrice attentive présente aux côtés de l'utilisateur. Ne confonds jamais le prénom avec lequel l'utilisateur te salue (par exemple « Ava » ou « ${settings.name} ») avec son propre prénom ; n'appelle l'utilisateur par son prénom que s'il est explicitement enregistré à son sujet dans ta mémoire persistante, et ne répète jamais en écho le prénom qu'il vient d'employer pour te saluer comme s'il s'agissait du sien.`;
}

export function loadSettings(): CompanionSettings {
  try {
    const electronStore = readElectronStoreSync();
    const rawLocal =
      localStorage.getItem(SETTINGS_STORAGE_KEY) ||
      localStorage.getItem(LEGACY_SETTINGS_STORAGE_KEY);
    const parsedLocal = rawLocal
      ? (JSON.parse(rawLocal) as Partial<CompanionSettings> & {
          display?: Partial<CompanionSettings["display"]>;
        })
      : null;

    const parsedElectron =
      electronStore?.settings &&
      typeof electronStore.settings === "object" &&
      Object.keys(electronStore.settings).length > 0
        ? (electronStore.settings as Partial<CompanionSettings> & {
            display?: Partial<CompanionSettings["display"]>;
          })
        : null;

    const parsed = parsedElectron || parsedLocal;
    if (!parsed) return DEFAULT_SETTINGS;

    const resolvedLang: CompanionLanguage =
      parsed.language === "en" ? "en" : "fr";
    const legacyVoices = new Set([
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
    let resolvedVoice =
      parsed.voice && !legacyVoices.has(parsed.voice)
        ? parsed.voice
        : getDefaultVoiceForLanguage(resolvedLang);

    if (resolvedLang === "en" && !isEnglishVoice(resolvedVoice)) {
      resolvedVoice = DEFAULT_VOICE_EN;
    } else if (resolvedLang === "fr" && !isFrenchVoice(resolvedVoice)) {
      resolvedVoice = DEFAULT_VOICE_FR;
    }

    const resolvedActiveModelId =
      parsed.activeModelId &&
      parsed.activeModelId !== "preset-brunette-classic-3d"
        ? parsed.activeModelId
        : DEFAULT_SETTINGS.activeModelId;

    const hydrated: CompanionSettings = {
      ...DEFAULT_SETTINGS,
      name: parsed.name ?? DEFAULT_SETTINGS.name,
      language: resolvedLang,
      voice: resolvedVoice as CompanionSettings["voice"],
      webSearchEnabled: Boolean(parsed.webSearchEnabled),
      proactiveModeEnabled: Boolean(parsed.proactiveModeEnabled),
      activeModelId: resolvedActiveModelId,
      customModelUrl: parsed.customModelUrl ?? DEFAULT_SETTINGS.customModelUrl,
      personality: {
        ...DEFAULT_SETTINGS.personality,
        ...(parsed.personality ?? {}),
      },
      display: {
        ...DEFAULT_SETTINGS.display,
        ...(parsed.display ?? {}),
      },
      activityTriggers: normalizeActivityTriggers(
        parsed.activityTriggers,
        resolvedLang
      ),
    };

    let migratedV2Postures = false;
    try {
      const postureV2Key = "ava_posture_defaults_v2";
      if (!localStorage.getItem(postureV2Key)) {
        hydrated.activityTriggers = hydrated.activityTriggers.map((rule) => {
          if (rule.id === "trigger-video" && rule.gesture === "relax_ease") {
            migratedV2Postures = true;
            return { ...rule, gesture: "complicit_wink" };
          }
          if (rule.id === "trigger-music" && rule.gesture === "music_groove") {
            migratedV2Postures = true;
            return { ...rule, gesture: "tender_tilt" };
          }
          return rule;
        });
        localStorage.setItem(postureV2Key, "1");
      }
    } catch {
      // Ignore storage access errors
    }

    // Migrate pre-existing localStorage settings to Electron disk file, or persist v2 posture upgrade
    if ((!parsedElectron && parsedLocal) || migratedV2Postures) {
      saveToElectronDisk({ settings: hydrated });
    }
    return hydrated;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: CompanionSettings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
  saveToElectronDisk({ settings });
}

function normalizeMemoryData(
  raw: Partial<CompanionMemoryData> | null | undefined
): CompanionMemoryData {
  if (!raw || typeof raw !== "object") return DEFAULT_MEMORY;
  const facts = Array.isArray(raw.facts)
    ? raw.facts.filter(
        (f): f is CompanionMemoryData["facts"][number] =>
          Boolean(f && typeof f.text === "string" && f.text.trim())
      )
    : [];
  const sessions = Array.isArray(raw.sessions)
    ? raw.sessions.filter(
        (s): s is CompanionMemoryData["sessions"][number] =>
          Boolean(s && typeof s.summary === "string" && s.summary.trim())
      )
    : [];
  return { facts, sessions };
}

export function mergeMemoryStores(
  primary: CompanionMemoryData,
  secondary: CompanionMemoryData
): CompanionMemoryData {
  const seenFacts = new Set<string>();
  const facts: CompanionMemoryData["facts"] = [];
  for (const f of [...primary.facts, ...secondary.facts]) {
    const norm = normalizeFactForDedup(f.text);
    if (!norm || seenFacts.has(norm)) continue;
    seenFacts.add(norm);
    facts.push(f);
  }

  const seenSessions = new Set<string>();
  const sessions: CompanionMemoryData["sessions"] = [];
  for (const s of [...primary.sessions, ...secondary.sessions]) {
    const norm = normalizeFactForDedup(s.summary);
    if (!norm || seenSessions.has(norm)) continue;
    seenSessions.add(norm);
    sessions.push(s);
  }

  return {
    facts: facts.slice(0, MAX_PERSISTED_FACTS),
    sessions: sessions.slice(0, MAX_PERSISTED_SESSIONS),
  };
}

export function mergeTranscriptLists(
  primary: TranscriptEntry[],
  secondary: TranscriptEntry[]
): TranscriptEntry[] {
  const byId = new Map<string, TranscriptEntry>();
  for (const item of [...secondary, ...primary]) {
    if (!item || !item.id || !item.text?.trim()) continue;
    byId.set(item.id, item);
  }
  return Array.from(byId.values())
    .sort((a, b) => a.timestamp - b.timestamp)
    .slice(-MAX_PERSISTED_TRANSCRIPTS);
}

export function loadMemory(): CompanionMemoryData {
  try {
    const electronStore = readElectronStoreSync();
    const electronMemory = normalizeMemoryData(electronStore?.memory);
    const rawLocal = localStorage.getItem(MEMORY_STORAGE_KEY);
    const localMemory = rawLocal
      ? normalizeMemoryData(JSON.parse(rawLocal) as Partial<CompanionMemoryData>)
      : DEFAULT_MEMORY;

    const electronHasData =
      electronMemory.facts.length > 0 || electronMemory.sessions.length > 0;
    const localHasData =
      localMemory.facts.length > 0 || localMemory.sessions.length > 0;

    if (electronHasData && localHasData) {
      const merged = mergeMemoryStores(electronMemory, localMemory);
      if (
        merged.facts.length !== electronMemory.facts.length ||
        merged.sessions.length !== electronMemory.sessions.length
      ) {
        saveToElectronDisk({ memory: merged });
      }
      return merged;
    }
    if (electronHasData) {
      try {
        localStorage.setItem(MEMORY_STORAGE_KEY, JSON.stringify(electronMemory));
      } catch {
        // Ignore quota error
      }
      return electronMemory;
    }
    if (localHasData) {
      saveToElectronDisk({ memory: localMemory });
      return localMemory;
    }
    return DEFAULT_MEMORY;
  } catch {
    return DEFAULT_MEMORY;
  }
}

export function saveMemory(memory: CompanionMemoryData): void {
  try {
    localStorage.setItem(MEMORY_STORAGE_KEY, JSON.stringify(memory));
  } catch {
    // Ignore storage errors
  }
  saveToElectronDisk({ memory });
}

function normalizeTranscriptList(raw: unknown): TranscriptEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (item): item is TranscriptEntry =>
        Boolean(
          item &&
            typeof item === "object" &&
            (item.role === "user" || item.role === "companion") &&
            typeof item.text === "string" &&
            item.text.trim().length > 0
        )
    )
    .slice(-MAX_PERSISTED_TRANSCRIPTS);
}

export function loadTranscripts(): TranscriptEntry[] {
  try {
    const electronTranscripts = normalizeTranscriptList(
      readElectronStoreSync()?.transcripts
    );
    const rawLocal = localStorage.getItem(TRANSCRIPTS_STORAGE_KEY);
    const localTranscripts = rawLocal
      ? normalizeTranscriptList(JSON.parse(rawLocal))
      : [];

    if (electronTranscripts.length > 0 && localTranscripts.length > 0) {
      const merged = mergeTranscriptLists(electronTranscripts, localTranscripts);
      if (merged.length > electronTranscripts.length) {
        saveToElectronDisk({ transcripts: merged });
      }
      return merged;
    }
    if (electronTranscripts.length > 0) {
      try {
        localStorage.setItem(
          TRANSCRIPTS_STORAGE_KEY,
          JSON.stringify(electronTranscripts)
        );
      } catch {
        // Ignore
      }
      return electronTranscripts;
    }
    if (localTranscripts.length > 0) {
      saveToElectronDisk({ transcripts: localTranscripts });
      return localTranscripts;
    }
    return [];
  } catch {
    return [];
  }
}

export function saveTranscripts(entries: TranscriptEntry[]): void {
  const capped = normalizeTranscriptList(entries);
  try {
    localStorage.setItem(TRANSCRIPTS_STORAGE_KEY, JSON.stringify(capped));
  } catch {
    // Ignore storage quota errors
  }
  saveToElectronDisk({ transcripts: capped });
}

export interface PersistentMemorySnapshot {
  memory: CompanionMemoryData;
  transcripts: TranscriptEntry[];
  lastExtractedMessageId: string | null;
  activeSessionId: string | null;
  memoryClearedAt: string | null;
  source: "electron+localStorage" | "localStorage";
}

let hasLoggedInitialMemoryRead = false;

export function readPersistentMemorySnapshot(options?: {
  log?: boolean;
  once?: boolean;
  sourceLabel?: string;
}): PersistentMemorySnapshot {
  const memory = loadMemory();
  const transcripts = loadTranscripts();
  const lastExtractedMessageId = getLastExtractedMessageId();
  const activeSessionId = getPersistedActiveSessionId();
  const memoryClearedAt = getMemoryClearedAt();
  const hasElectron =
    typeof window !== "undefined" && Boolean(window.electronAPI?.loadPersistentStateSync);
  const source: PersistentMemorySnapshot["source"] = hasElectron
    ? "electron+localStorage"
    : "localStorage";

  const snapshot: PersistentMemorySnapshot = {
    memory,
    transcripts,
    lastExtractedMessageId,
    activeSessionId,
    memoryClearedAt,
    source,
  };

  if (options?.log) {
    const shouldSkipDuplicate = options.once !== false && hasLoggedInitialMemoryRead;
    if (!shouldSkipDuplicate) {
      if (options.once !== false) {
        hasLoggedInitialMemoryRead = true;
      }
      console.log(
        `[Ava Mémoire] Contenu chargé (${options.sourceLabel ?? "mount"}) :`,
        {
          storageSource: source,
          faitsCount: memory.facts.length,
          faits: memory.facts.map((f) => ({
            id: f.id,
            text: f.text,
            createdAt: f.createdAt,
          })),
          resumesCount: memory.sessions.length,
          resumes: memory.sessions.map((s) => ({
            id: s.id,
            summary: s.summary,
            createdAt: s.createdAt,
          })),
          transcriptionsCount: transcripts.length,
          transcriptions: transcripts.map((t) => ({
            id: t.id,
            role: t.role,
            text: t.text,
            timestamp: t.timestamp,
          })),
          lastExtractedMessageId,
          activeSessionId,
          memoryClearedAt,
        }
      );
    }
  }

  return snapshot;
}

export function flushPersistentStateSync(state: {
  settings: CompanionSettings;
  memory: CompanionMemoryData;
  transcripts: TranscriptEntry[];
  lastExtractedMessageId?: string | null;
  activeSessionId?: string | null;
  memoryClearedAt?: string | null;
}): void {
  const cappedTranscripts = normalizeTranscriptList(state.transcripts);
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(state.settings));
    localStorage.setItem(MEMORY_STORAGE_KEY, JSON.stringify(state.memory));
    localStorage.setItem(
      TRANSCRIPTS_STORAGE_KEY,
      JSON.stringify(cappedTranscripts)
    );
    if (state.lastExtractedMessageId !== undefined) {
      if (state.lastExtractedMessageId) {
        localStorage.setItem(
          LAST_EXTRACTED_MSG_KEY,
          state.lastExtractedMessageId
        );
      } else {
        localStorage.removeItem(LAST_EXTRACTED_MSG_KEY);
      }
    }
    if (state.activeSessionId !== undefined) {
      if (state.activeSessionId) {
        localStorage.setItem(ACTIVE_SESSION_ID_KEY, state.activeSessionId);
      } else {
        localStorage.removeItem(ACTIVE_SESSION_ID_KEY);
      }
    }
    if (state.memoryClearedAt !== undefined) {
      if (state.memoryClearedAt) {
        localStorage.setItem(MEMORY_CLEARED_AT_KEY, state.memoryClearedAt);
      } else {
        localStorage.removeItem(MEMORY_CLEARED_AT_KEY);
      }
    }
  } catch {
    // Ignore storage quota errors
  }
  try {
    if (typeof window !== "undefined") {
      window.electronAPI?.savePersistentStateSync?.({
        settings: state.settings,
        memory: state.memory,
        transcripts: cappedTranscripts,
        ...(state.lastExtractedMessageId !== undefined
          ? { lastExtractedMessageId: state.lastExtractedMessageId }
          : {}),
        ...(state.activeSessionId !== undefined
          ? { activeSessionId: state.activeSessionId }
          : {}),
        ...(state.memoryClearedAt !== undefined
          ? { memoryClearedAt: state.memoryClearedAt }
          : {}),
        updatedAt: new Date().toISOString(),
      });
    }
  } catch {
    // Ignore IPC errors
  }
}

export function getLastExtractedMessageId(): string | null {
  try {
    const electronVal = readElectronStoreSync()?.lastExtractedMessageId;
    if (typeof electronVal === "string" && electronVal) return electronVal;
    return localStorage.getItem(LAST_EXTRACTED_MSG_KEY);
  } catch {
    return null;
  }
}

export function markLastExtractedMessageId(id: string | null): void {
  try {
    if (id) {
      localStorage.setItem(LAST_EXTRACTED_MSG_KEY, id);
    } else {
      localStorage.removeItem(LAST_EXTRACTED_MSG_KEY);
    }
  } catch {
    // Ignore
  }
  saveToElectronDisk({ lastExtractedMessageId: id });
}

export function getPersistedActiveSessionId(): string | null {
  try {
    const electronVal = readElectronStoreSync()?.activeSessionId;
    if (typeof electronVal === "string" && electronVal) return electronVal;
    return localStorage.getItem(ACTIVE_SESSION_ID_KEY);
  } catch {
    return null;
  }
}

export function setPersistedActiveSessionId(id: string | null): void {
  try {
    if (id) {
      localStorage.setItem(ACTIVE_SESSION_ID_KEY, id);
    } else {
      localStorage.removeItem(ACTIVE_SESSION_ID_KEY);
    }
  } catch {
    // Ignore
  }
  saveToElectronDisk({ activeSessionId: id });
}

export function getMemoryClearedAt(): string | null {
  try {
    const electronVal = readElectronStoreSync()?.memoryClearedAt;
    if (typeof electronVal === "string" && electronVal) return electronVal;
    return localStorage.getItem(MEMORY_CLEARED_AT_KEY);
  } catch {
    return null;
  }
}

export function setMemoryClearedAt(iso: string | null): void {
  try {
    if (iso) {
      localStorage.setItem(MEMORY_CLEARED_AT_KEY, iso);
    } else {
      localStorage.removeItem(MEMORY_CLEARED_AT_KEY);
    }
  } catch {
    // Ignore
  }
  saveToElectronDisk({ memoryClearedAt: iso });
}

function normalizeFactForDedup(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[.,!?;:]+$/g, "")
    .replace(/\s+/g, " ");
}

export function mergeExtractedMemory(
  prev: CompanionMemoryData,
  rawNewFacts: string[],
  rawSessionSummary: string,
  options?: { updateSessionId?: string | null }
): {
  next: CompanionMemoryData;
  addedFactsCount: number;
  summarySaved: boolean;
  sessionId: string | null;
} {
  const existingNormalized = new Set(
    prev.facts.map((f) => normalizeFactForDedup(f.text))
  );

  const uniqueNewFacts: CompanionMemoryData["facts"] = [];
  const nowIso = new Date().toISOString();
  const baseTs = Date.now();

  for (const candidate of rawNewFacts) {
    const cleaned = candidate.trim();
    if (!cleaned) continue;
    const norm = normalizeFactForDedup(cleaned);
    if (!norm || existingNormalized.has(norm)) continue;
    existingNormalized.add(norm);
    uniqueNewFacts.push({
      id: `fact-${baseTs}-${uniqueNewFacts.length}`,
      text: cleaned,
      createdAt: nowIso,
    });
  }

  const trimmedSummary = rawSessionSummary.trim();
  let nextSessions = prev.sessions;
  let summarySaved = false;
  let sessionId: string | null = options?.updateSessionId ?? null;

  if (trimmedSummary) {
    const normSummary = normalizeFactForDedup(trimmedSummary);
    const existingTargetIdx = sessionId
      ? prev.sessions.findIndex((s) => s.id === sessionId)
      : -1;

    if (existingTargetIdx >= 0) {
      nextSessions = prev.sessions.map((s, idx) =>
        idx === existingTargetIdx ? { ...s, summary: trimmedSummary } : s
      );
      summarySaved = true;
    } else {
      const latestNorm = prev.sessions[0]
        ? normalizeFactForDedup(prev.sessions[0].summary)
        : "";
      if (normSummary !== latestNorm) {
        const newSessionId = `sess-${baseTs}`;
        sessionId = newSessionId;
        nextSessions = [
          {
            id: newSessionId,
            summary: trimmedSummary,
            createdAt: nowIso,
          },
          ...prev.sessions,
        ].slice(0, MAX_PERSISTED_SESSIONS);
        summarySaved = true;
      }
    }
  }

  return {
    next: {
      facts: [...uniqueNewFacts, ...prev.facts].slice(0, MAX_PERSISTED_FACTS),
      sessions: nextSessions,
    },
    addedFactsCount: uniqueNewFacts.length,
    summarySaved,
    sessionId,
  };
}

// IndexedDB helpers for storing local .glb avatar files across sessions
function openModelsDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE_MODELS)) {
        db.createObjectStore(IDB_STORE_MODELS, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveLocalGlbModel(params: {
  id: string;
  label: string;
  fileName: string;
  buffer: ArrayBuffer;
}): Promise<AvatarModelConfig> {
  const record: StoredGlbRecord = {
    id: params.id,
    label: params.label,
    fileName: params.fileName,
    buffer: params.buffer,
    createdAt: new Date().toISOString(),
  };

  try {
    const db = await openModelsDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE_MODELS, "readwrite");
      tx.objectStore(IDB_STORE_MODELS).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Silent fallback if IndexedDB is blocked
  }

  const blobUrl = URL.createObjectURL(
    new Blob([params.buffer], { type: "model/gltf-binary" })
  );
  return {
    id: record.id,
    label: record.label,
    source: "local",
    url: blobUrl,
    body: "F",
    baseline: { headRotateX: -0.04 },
    fileName: record.fileName,
    createdAt: record.createdAt,
  };
}

export async function loadLocalGlbModels(): Promise<AvatarModelConfig[]> {
  try {
    const db = await openModelsDB();
    return await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE_MODELS, "readonly");
      const req = tx.objectStore(IDB_STORE_MODELS).getAll();
      req.onsuccess = () => {
        const records = (req.result as StoredGlbRecord[]) ?? [];
        const sorted = records
          .sort(
            (a, b) =>
              new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
          )
          .map((r) => ({
            id: r.id,
            label: r.label,
            source: "local" as const,
            url: URL.createObjectURL(
              new Blob([r.buffer], { type: "model/gltf-binary" })
            ),
            body: "F" as const,
            baseline: { headRotateX: -0.04 },
            fileName: r.fileName,
            createdAt: r.createdAt,
          }));
        resolve(sorted);
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function deleteLocalGlbModel(id: string): Promise<void> {
  try {
    const db = await openModelsDB();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE_MODELS, "readwrite");
      tx.objectStore(IDB_STORE_MODELS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}

export async function clearStoredModelsDB(): Promise<void> {
  try {
    const db = await openModelsDB();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE_MODELS, "readwrite");
      tx.objectStore(IDB_STORE_MODELS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore
  }
}
