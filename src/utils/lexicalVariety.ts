import type { CompanionLanguage, TranscriptEntry } from "../types/companion";

const STOPWORDS_FR = new Set([
  "alors",
  "apres",
  "après",
  "assez",
  "aussi",
  "autre",
  "autres",
  "avant",
  "avec",
  "avoir",
  "bien",
  "cette",
  "comme",
  "dans",
  "deja",
  "déjà",
  "depuis",
  "deux",
  "donc",
  "elle",
  "elles",
  "encore",
  "entre",
  "etait",
  "était",
  "etre",
  "être",
  "faire",
  "fait",
  "faut",
  "ici",
  "juste",
  "leur",
  "leurs",
  "mais",
  "meme",
  "même",
  "merci",
  "moins",
  "mon",
  "nous",
  "parce",
  "peut",
  "peux",
  "plus",
  "pour",
  "quand",
  "quel",
  "quelle",
  "quels",
  "quelles",
  "quoi",
  "rien",
  "sans",
  "sera",
  "sont",
  "sous",
  "suis",
  "sur",
  "temps",
  "toujours",
  "tous",
  "tout",
  "toute",
  "toutes",
  "tres",
  "très",
  "trop",
  "vers",
  "veux",
  "voir",
  "vous",
  "vrai",
  "vraiment",
]);

const STOPWORDS_EN = new Set([
  "about",
  "after",
  "also",
  "always",
  "around",
  "back",
  "because",
  "been",
  "before",
  "being",
  "could",
  "does",
  "doing",
  "done",
  "even",
  "from",
  "good",
  "have",
  "here",
  "into",
  "just",
  "keep",
  "know",
  "like",
  "look",
  "make",
  "more",
  "much",
  "need",
  "nice",
  "only",
  "other",
  "over",
  "really",
  "right",
  "some",
  "something",
  "still",
  "such",
  "take",
  "than",
  "that",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "thing",
  "things",
  "think",
  "this",
  "those",
  "time",
  "very",
  "want",
  "well",
  "were",
  "what",
  "when",
  "where",
  "which",
  "while",
  "with",
  "would",
  "your",
  "youre",
]);

const STYLE_ANGLES_FR = [
  "Privilégie des verbes d'action précis et vivants plutôt que des adjectifs passe-partout.",
  "Entre directement dans le vif du sujet avec une tournure fraîche, sans interjection d'ouverture.",
  "Varie ta syntaxe : alterne phrase brève expressive et remarque nuancée au lexique soutenu ou imagé.",
  "Emploie une image parlante, une métaphore légère ou un synonyme inattendu mais naturel.",
  "Adopte un ton vif, précis et complice, en renouvelant complètement tes formules de transition.",
  "Formule ta réaction sous un angle original (curiosité ciblée, clin d'œil subtil ou constat concret).",
];

const STYLE_ANGLES_EN = [
  "Prefer crisp, specific action verbs over generic filler adjectives.",
  "Jump straight into the core idea with a fresh opener—skip conversational throat-clearing.",
  "Vary your cadence: mix a punchy short line with a nuanced, idiomatic follow-up.",
  "Use a vivid image, subtle metaphor, or unexpectedly exact word choice that still feels natural.",
  "Keep the tone lively and perceptive while completely refreshing your transition phrases.",
  "Frame your reply from a fresh angle—an incisive question, playful observation, or concrete detail.",
];

export function extractRepetitivePatterns(
  recentReplies: string[],
  language: CompanionLanguage
): {
  repeatedWords: string[];
  recentOpeners: string[];
} {
  const sample = recentReplies
    .map((r) => r.trim())
    .filter(Boolean)
    .slice(-6);
  if (sample.length === 0) {
    return { repeatedWords: [], recentOpeners: [] };
  }

  const stopwords = language === "en" ? STOPWORDS_EN : STOPWORDS_FR;
  const wordCounts = new Map<string, number>();
  const openerSet = new Set<string>();

  for (const reply of sample) {
    const firstWords = reply
      .replace(/^[\s«"'(]+/, "")
      .split(/\s+/)
      .slice(0, 3)
      .join(" ")
      .replace(/[,:;!?.…]+$/g, "")
      .trim();
    if (firstWords.length >= 2) {
      openerSet.add(firstWords);
    }

    const tokens = reply
      .toLowerCase()
      .replace(/['’`]/g, " ")
      .replace(/[^\p{L}\s-]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !stopwords.has(w));

    const seenInReply = new Set<string>();
    for (const tok of tokens) {
      if (seenInReply.has(tok)) continue;
      seenInReply.add(tok);
      wordCounts.set(tok, (wordCounts.get(tok) ?? 0) + 1);
    }
  }

  const repeatedWords = Array.from(wordCounts.entries())
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([word]) => word);

  return {
    repeatedWords,
    recentOpeners: Array.from(openerSet).slice(-4),
  };
}

export function buildLexicalVarietyInstruction(
  transcripts: TranscriptEntry[],
  language: CompanionLanguage
): string {
  const companionReplies = transcripts
    .filter((t) => t.role === "companion" && t.text.trim().length > 0)
    .map((t) => t.text.trim());

  const angles = language === "en" ? STYLE_ANGLES_EN : STYLE_ANGLES_FR;
  const angle = angles[companionReplies.length % angles.length];
  const { repeatedWords, recentOpeners } = extractRepetitivePatterns(
    companionReplies,
    language
  );

  if (language === "en") {
    const parts = [`[Lexical Variety Cue — ${angle}]`];
    if (recentOpeners.length > 0) {
      parts.push(
        `Do NOT open with any of these recent starters: ${recentOpeners.map((o) => `"${o}"`).join(", ")}.`
      );
    }
    if (repeatedWords.length > 0) {
      parts.push(
        `Avoid reusing these recently repeated words (pick fresh synonyms instead): ${repeatedWords.join(", ")}.`
      );
    }
    return parts.join(" ");
  }

  const parts = [`[Variation lexicale — ${angle}]`];
  if (recentOpeners.length > 0) {
    parts.push(
      `Ne commence PAS ta phrase par ces amorces récentes : ${recentOpeners.map((o) => `« ${o} »`).join(", ")}.`
    );
  }
  if (repeatedWords.length > 0) {
    parts.push(
      `Évite de réutiliser ces mots déjà revenus récemment (choisis des synonymes ou tournures variées) : ${repeatedWords.join(", ")}.`
    );
  }
  return parts.join(" ");
}

/**
 * Collapses immediate consecutive duplicate sentences (e.g., if a model stutters
 * or repeats the exact same phrase 2-4 times in a single reply) while keeping
 * natural non-duplicate content and leading mood tags intact.
 */
export function deduplicateRepeatedSentences(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) return "";

  const tagMatch = trimmed.match(/^(\[(?:mood|humeur)\s*:\s*[^\]]+\]\s*)/i);
  const leadingTag = tagMatch?.[1] ?? "";
  const body = leadingTag ? trimmed.slice(leadingTag.length).trim() : trimmed;
  if (!body) return leadingTag.trim();

  // Split into sentences retaining trailing punctuation
  const segments = body.match(/[^.!?…\n]+[.!?…]*|\n+/g);
  if (!segments || segments.length <= 1) return trimmed;

  const normalizeKey = (s: string) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\p{L}\p{N}\s]/gu, "")
      .replace(/\s+/g, " ")
      .trim();

  const deduped: string[] = [];
  let prevKey = "";

  for (const seg of segments) {
    if (/^\n+$/.test(seg)) {
      deduped.push(seg);
      continue;
    }
    const cleanSeg = seg.trim();
    if (!cleanSeg) continue;
    const key = normalizeKey(cleanSeg);
    if (key.length >= 6 && key === prevKey) {
      continue;
    }
    prevKey = key;
    deduped.push(cleanSeg);
  }

  const rebuilt = deduped
    .join(" ")
    .replace(/\s*\n+\s*/g, "\n")
    .trim();
  return leadingTag ? `${leadingTag.trim()} ${rebuilt}` : rebuilt;
}

