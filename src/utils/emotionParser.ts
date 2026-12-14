import type { CompanionMood, CompanionState } from "../types/companion";

export const MOOD_OPTIONS: Array<{
  id: CompanionMood;
  label: string;
  description: string;
}> = [
  { id: "neutral", label: "Neutre", description: "Calme et naturelle" },
  { id: "listening", label: "Écoute", description: "Regard attentif" },
  { id: "thinking", label: "Réflexion", description: "Songeuse" },
  { id: "smile", label: "Sourire", description: "Chaleureuse" },
  { id: "surprised", label: "Surpris", description: "Étonnement vif" },
  { id: "teasing", label: "Taquin", description: "Sourire complice" },
  { id: "joyful", label: "Joie", description: "Radieuse et entraînante" },
  { id: "curious", label: "Curieux", description: "Intéressée et attentive" },
  { id: "relaxed", label: "Détendu", description: "Posée et apaisée" },
  { id: "enthusiastic", label: "Enthousiaste", description: "Vive et rayonnante" },
];

const TAG_REGEX = /\[(?:humeur|mood|emotion|émotion)\s*:\s*([^\]]+)\]/gi;
const PARTIAL_TRAILING_TAG_REGEX =
  /\[(?:humeur|mood|emotion|émotion)(?:\s*:[^\]]*)?$/i;

function normalizeToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function mapTagToMood(rawValue: string): CompanionMood | null {
  const token = normalizeToken(rawValue);
  if (!token) return null;
  if (token.includes("enthousias") || token === "enthusiastic" || token.includes("excit") || token === "thrilled") {
    return "enthusiastic";
  }
  if (token === "joie" || token.includes("joye") || token === "joy" || token === "joyful" || token === "happy") {
    return "joyful";
  }
  if (token.includes("curie") || token === "curious" || token === "intrigued") {
    return "curious";
  }
  if (token.includes("detend") || token.includes("relax") || token.includes("apais") || token === "chill") {
    return "relaxed";
  }
  if (token.includes("souri") || token === "warm" || token === "smile") {
    return "smile";
  }
  if (token.includes("ecout") || token === "listening" || token === "attentive") {
    return "listening";
  }
  if (token.includes("reflex") || token.includes("pens") || token === "thinking") {
    return "thinking";
  }
  if (token.includes("surpr") || token === "amazed" || token === "shocked") {
    return "surprised";
  }
  if (token.includes("taquin") || token.includes("espiegl") || token === "teasing" || token === "playful" || token === "smirk") {
    return "teasing";
  }
  if (token.includes("neutr") || token === "calm") {
    return "neutral";
  }
  return null;
}

/**
 * Extracts the latest emotion tag returned by Gemini and returns clean text
 * suitable for subtitles, transcript history, and TTS playback.
 */
export function parseAndStripEmotionTags(rawText: string): {
  cleanText: string;
  mood: CompanionMood | null;
} {
  let detectedMood: CompanionMood | null = null;

  const stripped = rawText
    .replace(TAG_REGEX, (_match, value: string) => {
      const mapped = mapTagToMood(value);
      if (mapped) {
        detectedMood = mapped;
      }
      return " ";
    })
    .replace(PARTIAL_TRAILING_TAG_REGEX, "")
    // Convert markdown links [label](https://...) to plain label
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi, "$1")
    // Strip numeric grounding citation markers like [1], [1, 2], [1][2]
    .replace(/\s*\[\d+(?:\s*,\s*\d+)*\]/g, "")
    // Strip bare URLs from spoken/subtitle text
    .replace(/\bhttps?:\/\/\S+/gi, "")
    .replace(/\s+([.,!?;:])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();

  return {
    cleanText: stripped,
    mood: detectedMood,
  };
}

/**
 * Resolves the effective 3D facial mood from manual override, session state,
 * and Gemini's most recent emotion tag.
 */
export function resolveCompanionMood(params: {
  manualMood: CompanionMood | null;
  state: CompanionState;
  aiMood: CompanionMood | null;
}): CompanionMood {
  const { manualMood, state, aiMood } = params;
  if (manualMood) return manualMood;

  switch (state) {
    case "listening":
      return "listening";
    case "thinking":
      return "thinking";
    case "speaking":
      return aiMood ?? "smile";
    case "idle":
    default:
      return aiMood ?? "neutral";
  }
}
