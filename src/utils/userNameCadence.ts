import type {
  CompanionLanguage,
  MemoryFact,
  TranscriptEntry,
} from "../types/companion";

export const USER_FIRST_NAME_INTERVAL_MS = 15 * 60 * 1000;

const INVALID_FIRST_NAME_TOKENS = new Set([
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
  "quoi",
  "demain",
  "quand",
  "plus",
  "tard",
  "back",
  "later",
  "soon",
  "maybe",
  "just",
  "here",
  "there",
  "ready",
  "done",
  "sorry",
  "thanks",
  "merci",
  "mon",
  "ma",
  "mes",
  "ton",
  "ta",
  "tes",
  "son",
  "sa",
  "ses",
  "un",
  "une",
  "le",
  "la",
  "les",
  "the",
  "a",
  "an",
  "mr",
  "mrs",
  "ms",
  "mme",
  "mlle",
  "monsieur",
  "madame",
  "mademoiselle",
  "dr",
  "prof",
  "comment",
  "quel",
  "quelle",
  "what",
  "who",
  "tout",
  "tous",
  "toutes",
  "ca",
  "vous",
  "toi",
  "everyone",
  "all",
  "guys",
  "friend",
  "bonjour",
  "bonsoir",
  "salut",
  "coucou",
  "hello",
  "hi",
  "hey",
  "enchante",
  "enchantee",
  "appelle",
  "suis",
  "est",
  "etre",
  "c'est",
]);

const HONORIFIC_PREFIX_RE =
  /^(?:mr|mrs|ms|miss|m|mme|mlle|monsieur|madame|mademoiselle|dr|prof)\.?\s+/i;

const COMPANION_OR_OTHER_SUBJECT_RE =
  /\b(?:assistant|assistante|compagnon|compagne|avatar|mod[èe]le|model|application|app|logiciel|software|bot|ia|ai|syst[èe]me|system|chien|chat|animal|ami|amie|femme|mari|fils|fille|coll[èe]gue)\b/i;

const COMPANION_FACT_NAME_PATTERNS: RegExp[] = [
  /\b(?:l['’]?assistant(?:e)?|le\s+compagnon|la\s+compagne|le\s+mod[èe]le|l['’]?avatar|l['’]?application|l['’]?app|l['’]?ia|the\s+assistant|the\s+companion|the\s+app|the\s+ai|elle|il|she|he)\s+(?:s['’]appelle|se\s+pr[ée]nomme|est\s+appel[ée]e?|is\s+(?:named|called))\s+([^\n]+)/i,
  /\b(?:l['’]utilisateur|utilisateur|user)\s+(?:l['’]|la\s+|le\s+)?appelle\s+(?:l['’]?assistant(?:e)?|le\s+compagnon|l['’]?application|l['’]?ia)?\s*([^\n]+)/i,
  /\b(?:pr[ée]nom|nom)\s+(?:de\s+l['’]?assistant(?:e)?|du\s+compagnon|de\s+l['’]?application|de\s+l['’]?ia)\s*(?:est|:)\s*([^\n]+)/i,
];

const USER_EXPLICIT_FACT_PATTERNS: RegExp[] = [
  // French — explicit user subject required
  /\b(?:l['’]utilisateur|utilisateur|utilisatrice)\s+s['’]appelle\s+([^\n]+)/i,
  /\b(?:l['’]utilisateur|utilisateur|utilisatrice)\s+se\s+pr[ée]nomme\s+([^\n]+)/i,
  /\b(?:le\s+)?pr[ée]nom\s+de\s+l['’]utilisateur\s*(?:est|:)\s*([^\n]+)/i,
  /\b(?:l['’]utilisateur|utilisateur|utilisatrice)\s+(?:aime|souhaite|pr[ée]f[èe]re)\s+(?:qu['’]on\s+l['’]appelle|[êe]tre\s+appel[ée]e?)\s+([^\n]+)/i,
  /\bje\s+m['’]appelle\s+([^\n]+)/i,

  // English — explicit user subject required
  /\b(?:the\s+)?user(?:'s|’s)?\s+(?:first\s+)?name\s*(?:is|:)\s*([^\n]+)/i,
  /\b(?:the\s+)?user\s+(?:is\s+(?:named|called)|goes\s+by)\s+([^\n]+)/i,
  /\b(?:the\s+)?user\s+prefers?\s+to\s+be\s+called\s+([^\n]+)/i,
  /\bmy\s+(?:first\s+)?name\s+is\s+([^\n]+)/i,
];

const USER_SHORTHAND_FACT_PATTERNS: RegExp[] = [
  /^(?:pr[ée]nom(?:\s+de\s+l['’]utilisateur)?)\s*(?:est|:)\s*([^\n]+)/i,
  /^(?:user\s+)?(?:first\s+name|name)\s*:\s*([^\n]+)/i,
  /^son\s+pr[ée]nom\s+est\s+([^\n]+)/i,
];

function normalizeFolded(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function cleanCandidateFirstName(
  rawSegment: string,
  excludedFoldedNames?: Set<string>
): string | null {
  const withoutHonorific = rawSegment
    .replace(/^[\s:,"'«»(“”]+/, "")
    .replace(HONORIFIC_PREFIX_RE, "")
    .trim();
  if (!withoutHonorific) return null;

  // Stop before trailing clauses/punctuation and take the first name token (keeps hyphenated names like Jean-Luc)
  const clause = withoutHonorific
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
  if (!/[A-Za-zÀ-ÖØ-öø-ÿ]/.test(firstToken)) {
    return null;
  }

  const folded = normalizeFolded(firstToken);
  if (!folded || INVALID_FIRST_NAME_TOKENS.has(folded)) {
    return null;
  }
  if (excludedFoldedNames?.has(folded)) {
    return null;
  }

  // Normalize casing only if all-lowercase or all-uppercase; preserve user/mixed casing like "Jean-Luc" or "McCoy"
  if (
    firstToken === firstToken.toLowerCase() ||
    firstToken === firstToken.toUpperCase()
  ) {
    return firstToken
      .split("-")
      .map((part) =>
        part
          ? part.charAt(0).toLocaleUpperCase() +
            part.slice(1).toLocaleLowerCase()
          : part
      )
      .join("-");
  }
  return firstToken;
}

export function extractAddressedCompanionNamesFromTranscripts(
  transcripts: TranscriptEntry[]
): string[] {
  if (!Array.isArray(transcripts) || transcripts.length === 0) return [];

  const found = new Set<string>();
  const greetingRe =
    /(?:^|[\s,!.?«"(])(?:bonjour|bonsoir|salut|coucou|hello|hi|hey)\s+([A-ZÀ-ÖØ-Ýa-zà-öø-ÿ'-]{2,24})(?=$|[\s,!.?…»")])/gi;

  for (const entry of transcripts) {
    if (entry.role !== "user" || !entry.text) continue;
    greetingRe.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = greetingRe.exec(entry.text)) !== null) {
      const candidate = cleanCandidateFirstName(match[1]);
      if (candidate) {
        found.add(candidate);
      }
    }
  }
  return Array.from(found);
}

function buildExcludedCompanionFoldedSet(
  facts: MemoryFact[],
  companionName?: string,
  knownCompanionNames: string[] = []
): Set<string> {
  const excluded = new Set<string>(["ava"]);
  if (companionName?.trim()) {
    excluded.add(normalizeFolded(companionName));
  }
  for (const name of knownCompanionNames) {
    if (name?.trim()) {
      excluded.add(normalizeFolded(name));
    }
  }

  for (const fact of facts) {
    const text = fact?.text?.trim();
    if (!text) continue;
    for (const pattern of COMPANION_FACT_NAME_PATTERNS) {
      const match = text.match(pattern);
      if (!match?.[1]) continue;
      const companionCandidate = cleanCandidateFirstName(match[1]);
      if (companionCandidate) {
        excluded.add(normalizeFolded(companionCandidate));
      }
    }
  }
  return excluded;
}

export function extractUserFirstNameFromFacts(
  facts: MemoryFact[],
  companionName?: string,
  knownCompanionNames: string[] = []
): string | null {
  if (!Array.isArray(facts) || facts.length === 0) return null;

  const excludedNames = buildExcludedCompanionFoldedSet(
    facts,
    companionName,
    knownCompanionNames
  );

  // Pass 1: Explicit user-attributed facts across all memory items
  for (const fact of facts) {
    const text = fact?.text?.trim();
    if (!text) continue;
    for (const pattern of USER_EXPLICIT_FACT_PATTERNS) {
      const match = text.match(pattern);
      if (!match?.[1]) continue;
      const candidate = cleanCandidateFirstName(match[1], excludedNames);
      if (candidate) {
        return candidate;
      }
    }
  }

  // Pass 2: Shorthand label facts only when not describing an assistant/companion/other person
  for (const fact of facts) {
    const text = fact?.text?.trim();
    if (!text || COMPANION_OR_OTHER_SUBJECT_RE.test(text)) continue;
    for (const pattern of USER_SHORTHAND_FACT_PATTERNS) {
      const match = text.match(pattern);
      if (!match?.[1]) continue;
      const candidate = cleanCandidateFirstName(match[1], excludedNames);
      if (candidate) {
        return candidate;
      }
    }
  }

  return null;
}

export function containsUserFirstName(
  text: string,
  firstName: string
): boolean {
  const cleanText = text.trim();
  const cleanName = firstName.trim();
  if (!cleanText || !cleanName) return false;

  const foldedText = normalizeFolded(cleanText);
  const foldedName = normalizeFolded(cleanName);
  if (!foldedName) return false;

  const boundaryPattern = new RegExp(
    `(?:^|[^\\p{L}\\p{N}_-])${escapeRegExp(foldedName)}(?=$|[^\\p{L}\\p{N}_-])`,
    "u"
  );
  return boundaryPattern.test(foldedText);
}

export interface UserFirstNameCadenceParams {
  firstName: string | null;
  language: CompanionLanguage;
  lastUsedAt: number | null;
  now?: number;
  intervalMs?: number;
}

export function buildUserFirstNameCadenceInstruction({
  firstName,
  language,
  lastUsedAt,
  now = Date.now(),
  intervalMs = USER_FIRST_NAME_INTERVAL_MS,
}: UserFirstNameCadenceParams): string {
  const cleanName = firstName?.trim();
  if (!cleanName) return "";

  const isEn = language === "en";

  if (lastUsedAt === null) {
    return isEn
      ? `[User Name Cadence — User's memorized first name: ${cleanName}] Session opening rule: address the user directly in the 2nd person by calling them "${cleanName}" clearly and naturally in your VERY FIRST sentence (e.g. "Hi ${cleanName}, ..."). Pronounce "${cleanName}" cleanly without hesitation or distortion, never talk about "${cleanName}" in the 3rd person, and never echo the name the user used to greet you.`
      : `[Cadence prénom — Prénom mémorisé de l'utilisateur : ${cleanName}] Ouverture de session : adresse-toi directement à l'utilisateur à la 2e personne en l'appelant « ${cleanName} » dès ta TOUTE PREMIÈRE phrase (ex. « Bonjour ${cleanName} »). Prononce clairement son prénom (${cleanName}) sans hésitation ni déformation, ne parle jamais de lui à la 3e personne et ne reprends jamais en écho le prénom qu'il vient d'employer pour te saluer.`;
  }

  const elapsed = Math.max(0, now - lastUsedAt);
  if (elapsed < intervalMs) {
    return isEn
      ? `[User Name Cadence] You have already called the user by their first name ("${cleanName}") within the last 15 minutes. Do NOT say or write their first name in this reply.`
      : `[Cadence prénom] Tu as déjà appelé l'utilisateur par son prénom (« ${cleanName} ») il y a moins de 15 minutes. N'emploie PAS son prénom dans cette réponse.`;
  }

  return isEn
    ? `[User Name Cadence — User's memorized first name: ${cleanName}] At least 15 minutes have elapsed since you last called them "${cleanName}". Address the user directly using "${cleanName}" cleanly once in this reply, then avoid repeating it for another 15 minutes.`
    : `[Cadence prénom — Prénom mémorisé de l'utilisateur : ${cleanName}] Au moins 15 minutes se sont écoulées depuis la dernière fois : adresse-toi directement à l'utilisateur en prononçant clairement son prénom « ${cleanName} » une fois dans cette réponse, puis n'y reviens pas avant 15 minutes.`;
}
