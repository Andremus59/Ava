import type {
  ActivityTriggerRule,
  AvatarReactionGesture,
  CompanionLanguage,
  CompanionMood,
  ProactiveCategory,
} from "../types/companion";

const ALLOWED_MOODS = new Set<CompanionMood>([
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

const ALLOWED_GESTURES = new Set<AvatarReactionGesture>([
  "none",
  "music_groove",
  "curious_tilt",
  "relax_ease",
  "enthusiastic_cheer",
  "complicit_wink",
  "action_wide_eyes",
  "tender_tilt",
  "sulky_pout",
  "blow_kiss",
  "nod",
  "thumbup",
  "handup",
]);

export const DEFAULT_ACTIVITY_TRIGGERS_FR: ActivityTriggerRule[] = [
  {
    id: "trigger-music",
    label: "Écoute de musique",
    enabled: true,
    keywords: [
      "spotify",
      "deezer",
      "apple music",
      "youtube music",
      "tidal",
      "soundcloud",
      "qobuz",
      "amazon music",
      "foobar2000",
      "musicbee",
      "aimp",
      "winamp",
    ],
    mood: "joyful",
    gesture: "tender_tilt",
    reactionMode: "visual",
    spokenPrompt:
      "Exprime brièvement ton plaisir de la voir lancer de la musique (1 phrase courte et chaleureuse).",
    cooldownSec: 90,
  },
  {
    id: "trigger-messaging",
    label: "Ouverture de la messagerie",
    enabled: true,
    keywords: [
      "outlook",
      "thunderbird",
      "whatsapp",
      "telegram",
      "discord",
      "messenger",
      "slack",
      "microsoft teams",
      "signal",
      "gmail",
      "boite de reception",
      "courrier",
      "mail",
    ],
    mood: "curious",
    gesture: "curious_tilt",
    reactionMode: "visual",
    spokenPrompt:
      "Glisse une remarque curieuse et complice en 1 phrase courte sur l'ouverture de sa messagerie.",
    cooldownSec: 60,
  },
  {
    id: "trigger-video",
    label: "Visionnage d'une vidéo",
    enabled: true,
    keywords: [
      "youtube",
      "netflix",
      "twitch",
      "prime video",
      "disney+",
      "vlc",
      "mpv",
      "mpc-hc",
      "plex",
      "crunchyroll",
      "vimeo",
      "dailymotion",
      "arte",
    ],
    excludeKeywords: ["youtube studio", "youtube music"],
    mood: "relaxed",
    gesture: "complicit_wink",
    reactionMode: "visual",
    spokenPrompt:
      "Réagis sur un ton posé et détendu en 1 phrase courte pour lui souhaiter un bon visionnage.",
    cooldownSec: 90,
  },
  {
    id: "trigger-social-post",
    label: "Post sur les réseaux sociaux",
    enabled: true,
    keywords: [
      "youtube studio",
      "instagram",
      "tiktok",
      "linkedin",
      "facebook",
      "twitter",
      "x.com",
      "bluesky",
      "threads",
      "mastodon",
      "reddit",
      "buffer",
      "hootsuite",
    ],
    mood: "enthusiastic",
    gesture: "enthusiastic_cheer",
    reactionMode: "speak",
    spokenPrompt:
      "Réagis avec un enthousiasme sincère et chaleureux (1 à 2 phrases courtes) en voyant son activité ou sa publication sur les réseaux sociaux.",
    cooldownSec: 120,
  },
];

export const DEFAULT_ACTIVITY_TRIGGERS_EN: ActivityTriggerRule[] = [
  {
    id: "trigger-music",
    label: "Listening to music",
    enabled: true,
    keywords: [
      "spotify",
      "deezer",
      "apple music",
      "youtube music",
      "tidal",
      "soundcloud",
      "qobuz",
      "amazon music",
      "foobar2000",
      "musicbee",
      "aimp",
      "winamp",
    ],
    mood: "joyful",
    gesture: "tender_tilt",
    reactionMode: "visual",
    spokenPrompt:
      "Briefly share a warm, upbeat remark (1 short sentence) about putting some music on.",
    cooldownSec: 90,
  },
  {
    id: "trigger-messaging",
    label: "Opening messaging / email",
    enabled: true,
    keywords: [
      "outlook",
      "thunderbird",
      "whatsapp",
      "telegram",
      "discord",
      "messenger",
      "slack",
      "microsoft teams",
      "signal",
      "gmail",
      "inbox",
      "mail",
    ],
    mood: "curious",
    gesture: "curious_tilt",
    reactionMode: "visual",
    spokenPrompt:
      "Offer a brief, playfully curious 1-sentence remark upon seeing their messaging app open.",
    cooldownSec: 60,
  },
  {
    id: "trigger-video",
    label: "Watching a video",
    enabled: true,
    keywords: [
      "youtube",
      "netflix",
      "twitch",
      "prime video",
      "disney+",
      "vlc",
      "mpv",
      "mpc-hc",
      "plex",
      "crunchyroll",
      "vimeo",
      "dailymotion",
    ],
    excludeKeywords: ["youtube studio", "youtube music"],
    mood: "relaxed",
    gesture: "complicit_wink",
    reactionMode: "visual",
    spokenPrompt:
      "Offer a calm, relaxed 1-sentence remark wishing them a good watch.",
    cooldownSec: 90,
  },
  {
    id: "trigger-social-post",
    label: "Social media post",
    enabled: true,
    keywords: [
      "youtube studio",
      "instagram",
      "tiktok",
      "linkedin",
      "facebook",
      "twitter",
      "x.com",
      "bluesky",
      "threads",
      "mastodon",
      "reddit",
      "buffer",
      "hootsuite",
    ],
    mood: "enthusiastic",
    gesture: "enthusiastic_cheer",
    reactionMode: "speak",
    spokenPrompt:
      "React with genuine, warm enthusiasm (1-2 short sentences) to their social media activity or post.",
    cooldownSec: 120,
  },
];

export function getDefaultActivityTriggers(
  language: CompanionLanguage
): ActivityTriggerRule[] {
  const source =
    language === "en"
      ? DEFAULT_ACTIVITY_TRIGGERS_EN
      : DEFAULT_ACTIVITY_TRIGGERS_FR;
  return source.map((rule) => ({
    ...rule,
    keywords: [...rule.keywords],
    excludeKeywords: rule.excludeKeywords ? [...rule.excludeKeywords] : undefined,
  }));
}

export function normalizeActivityTriggers(
  raw: unknown,
  language: CompanionLanguage
): ActivityTriggerRule[] {
  if (!Array.isArray(raw)) {
    return getDefaultActivityTriggers(language);
  }
  const normalized: ActivityTriggerRule[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < raw.length; i++) {
    const item = raw[i] as Partial<ActivityTriggerRule> | null | undefined;
    if (!item || typeof item !== "object") continue;

    const id =
      typeof item.id === "string" && item.id.trim()
        ? item.id.trim()
        : `trigger-custom-${i}`;
    if (seenIds.has(id)) continue;
    seenIds.add(id);

    const keywords = Array.isArray(item.keywords)
      ? item.keywords
          .map((k) => String(k || "").trim())
          .filter(Boolean)
          .slice(0, 30)
      : [];

    const excludeKeywords = Array.isArray(item.excludeKeywords)
      ? item.excludeKeywords
          .map((k) => String(k || "").trim())
          .filter(Boolean)
          .slice(0, 15)
      : undefined;

    const mood = ALLOWED_MOODS.has(item.mood as CompanionMood)
      ? (item.mood as CompanionMood)
      : "smile";
    const gesture = ALLOWED_GESTURES.has(item.gesture as AvatarReactionGesture)
      ? (item.gesture as AvatarReactionGesture)
      : "none";
    const reactionMode = item.reactionMode === "speak" ? "speak" : "visual";
    const cooldownSec = Math.max(
      10,
      Math.min(3600, Math.round(Number(item.cooldownSec) || 60))
    );

    normalized.push({
      id,
      label:
        typeof item.label === "string" && item.label.trim()
          ? item.label.trim().slice(0, 60)
          : language === "en"
            ? "Custom trigger"
            : "Déclencheur personnalisé",
      enabled: item.enabled !== false,
      keywords,
      ...(excludeKeywords && excludeKeywords.length > 0
        ? { excludeKeywords }
        : {}),
      mood,
      gesture,
      reactionMode,
      spokenPrompt:
        typeof item.spokenPrompt === "string" && item.spokenPrompt.trim()
          ? item.spokenPrompt.trim().slice(0, 260)
          : undefined,
      cooldownSec,
    });
  }

  return normalized;
}

function normalizeSearchableText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsKeyword(haystack: string, rawKeyword: string): boolean {
  const kw = normalizeSearchableText(rawKeyword).trim();
  if (!kw) return false;
  if (kw.length <= 4 && /^[a-z0-9+.-]+$/.test(kw)) {
    const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(kw)}(?:$|[^a-z0-9])`, "i");
    return re.test(haystack);
  }
  return haystack.includes(kw);
}

export function hasMatchingWindowForRule(
  rule: ActivityTriggerRule,
  windowNames: string[]
): boolean {
  if (!rule.enabled || rule.keywords.length === 0 || windowNames.length === 0) {
    return false;
  }

  for (const rawName of windowNames) {
    const normalizedText = normalizeSearchableText(rawName).trim();
    if (!normalizedText) continue;
    if (
      rule.excludeKeywords?.some((ex) => containsKeyword(normalizedText, ex))
    ) {
      continue;
    }
    if (rule.keywords.some((kw) => containsKeyword(normalizedText, kw))) {
      return true;
    }
  }

  return false;
}

export function matchActivityTriggerRule(
  rules: ActivityTriggerRule[],
  candidateTexts: string[],
  lastTriggeredAtMap: Map<string, number>,
  now = Date.now()
): { rule: ActivityTriggerRule; matchedText: string } | null {
  if (!Array.isArray(rules) || rules.length === 0 || candidateTexts.length === 0) {
    return null;
  }

  for (const rawText of candidateTexts) {
    const normalizedText = normalizeSearchableText(rawText).trim();
    if (!normalizedText) continue;

    for (const rule of rules) {
      if (!rule.enabled || rule.keywords.length === 0) continue;

      const lastAt = lastTriggeredAtMap.get(rule.id);
      if (lastAt !== undefined && now - lastAt < rule.cooldownSec * 1000) {
        continue;
      }

      if (
        rule.excludeKeywords?.some((ex) => containsKeyword(normalizedText, ex))
      ) {
        continue;
      }

      if (rule.keywords.some((kw) => containsKeyword(normalizedText, kw))) {
        return { rule, matchedText: rawText };
      }
    }
  }

  return null;
}

export function getReactionForProactiveCategory(
  category: ProactiveCategory
): { mood: CompanionMood; gesture: AvatarReactionGesture } | null {
  switch (category) {
    case "music_listening":
      return { mood: "joyful", gesture: "tender_tilt" };
    case "messaging_opened":
      return { mood: "curious", gesture: "curious_tilt" };
    case "video_watching":
      return { mood: "relaxed", gesture: "complicit_wink" };
    case "social_post":
    case "web_published":
      return { mood: "enthusiastic", gesture: "enthusiastic_cheer" };
    case "app_opened":
      return { mood: "curious", gesture: "nod" };
    case "milestone":
      return { mood: "smile", gesture: "nod" };
    default:
      return null;
  }
}

const ACTION_SCENE_RE =
  /(?:^|[^a-z0-9])(scene d'action|action scene|film d'action|action movie|combat|poursuite|car chase|chase|explosion|gunfight|fusillade|bataille|battle|boss fight|bagarre|stunt|cascade|fight scene|thriller|avengers|john wick|mission impossible|mad max|fast & furious|fast and furious|bande[- ]annonce|trailer)(?:$|[^a-z0-9])/i;

export function isActionSceneCue(rawText: string): boolean {
  const normalized = normalizeSearchableText(rawText).trim();
  if (!normalized) return false;
  return ACTION_SCENE_RE.test(normalized);
}

const CONVERSATIONAL_KISS_KEYWORDS: Array<{ id: string; re: RegExp }> = [
  { id: "bonjour", re: /(?:^|[^a-z0-9])bonjour(?:$|[^a-z0-9])/i },
  { id: "bonsoir", re: /(?:^|[^a-z0-9])bonsoir(?:$|[^a-z0-9])/i },
  { id: "au revoir", re: /(?:^|[^a-z0-9])au[\s-]+revoir(?:$|[^a-z0-9])/i },
  { id: "adore", re: /(?:^|[^a-z0-9])adore(?:$|[^a-z0-9])/i },
  { id: "merci", re: /(?:^|[^a-z0-9])merci(?:$|[^a-z0-9])/i },
  { id: "super", re: /(?:^|[^a-z0-9])super(?:$|[^a-z0-9])/i },
];

export function matchConversationalPostureTrigger(
  rawText: string,
  lastTriggeredAtMap: Map<string, number>,
  now = Date.now(),
  cooldownMs = 10_000
): {
  gesture: AvatarReactionGesture;
  mood: CompanionMood;
  matchedKeyword: string;
} | null {
  const normalized = normalizeSearchableText(rawText).trim();
  if (!normalized) return null;

  const lastAt = lastTriggeredAtMap.get("posture:blow_kiss");
  if (lastAt !== undefined && now - lastAt < cooldownMs) {
    return null;
  }

  for (const kw of CONVERSATIONAL_KISS_KEYWORDS) {
    if (kw.re.test(normalized)) {
      return {
        gesture: "blow_kiss",
        mood: "smile",
        matchedKeyword: kw.id,
      };
    }
  }

  return null;
}

export function getHoldDurationMsForMood(mood: CompanionMood): number {
  switch (mood) {
    case "relaxed":
    case "joyful":
      return 60_000;
    case "curious":
    case "enthusiastic":
      return 24_000;
    case "teasing":
      return 14_000;
    default:
      return 18_000;
  }
}

export interface ProactiveEpisodeInfo {
  catEp: string;
  ruleId?: string;
}

export function getEpisodeInfoForProactiveCategory(
  category: ProactiveCategory
): ProactiveEpisodeInfo | null {
  switch (category) {
    case "video_watching":
      return { catEp: "cat:video_watching", ruleId: "trigger-video" };
    case "music_listening":
      return { catEp: "cat:music_listening", ruleId: "trigger-music" };
    case "messaging_opened":
      return { catEp: "cat:messaging_opened", ruleId: "trigger-messaging" };
    case "social_post":
    case "web_published":
      return { catEp: "cat:social_post", ruleId: "trigger-social-post" };
    case "app_opened":
      return { catEp: "cat:app_opened" };
    default:
      return null;
  }
}

export function getEpisodeInfoForRuleId(ruleId: string): string | null {
  switch (ruleId) {
    case "trigger-video":
      return "cat:video_watching";
    case "trigger-music":
      return "cat:music_listening";
    case "trigger-messaging":
      return "cat:messaging_opened";
    case "trigger-social-post":
      return "cat:social_post";
    default:
      return null;
  }
}

export function canTriggerProactiveEpisode(params: {
  catEp: string;
  ruleId?: string;
  rules: ActivityTriggerRule[];
  activeEpisodes: Set<string>;
  lastTriggeredAtMap: Map<string, number>;
  now?: number;
  minCategoryCooldownMs?: number;
}): boolean {
  const {
    catEp,
    ruleId,
    rules,
    activeEpisodes,
    lastTriggeredAtMap,
    now = Date.now(),
    minCategoryCooldownMs = 60_000,
  } = params;

  if (activeEpisodes.has(catEp)) return false;
  if (ruleId && activeEpisodes.has(`rule:${ruleId}`)) return false;

  const rule = ruleId ? rules.find((r) => r.id === ruleId) : undefined;
  if (rule && !rule.enabled) return false;

  if (ruleId) {
    const lastRuleAt = lastTriggeredAtMap.get(ruleId);
    const ruleCooldownMs = Math.max(10_000, (rule?.cooldownSec ?? 60) * 1000);
    if (lastRuleAt !== undefined && now - lastRuleAt < ruleCooldownMs) {
      return false;
    }
  }

  const lastCatAt = lastTriggeredAtMap.get(catEp);
  if (lastCatAt !== undefined && now - lastCatAt < minCategoryCooldownMs) {
    return false;
  }

  return true;
}

