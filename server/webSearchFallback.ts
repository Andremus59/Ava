export interface WebSearchSource {
  title: string;
  uri: string;
  domain?: string;
}

export interface FallbackWebSearchResult {
  query: string;
  sources: WebSearchSource[];
  contextBlock: string;
  hasResults: boolean;
}

interface SearchSnippet {
  title: string;
  uri: string;
  domain?: string;
  snippet: string;
  publishedAt?: string;
}

function getHostnameLabel(uri: string): string {
  try {
    return new URL(uri).hostname.replace(/^www\./, "");
  } catch {
    return uri;
  }
}

const WEATHER_KEYWORDS_RE =
  /\b(m[ée]t[ée]o|weather|temp[ée]rature|forecast|pr[ée]visions?|pluie|rain|soleil|neige|snow|wind|vent)\b/i;

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCharCode(code) : "";
    })
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const NEWS_INTENT_RE =
  /\b(actualit[ée]s?|nouvelles?|news|aujourd[' ]?hui|today|r[ée]cent(?:e|es|s)?|derni[èe]r(?:e|es|s)?|latest|recent|score|match|r[ée]sultat|election|[ée]lection|prix|price|cours|bilan|2025|2026|2027)\b/i;

const STRONG_WEATHER_INTENT_RE =
  /\b(m[ée]t[ée]o|weather|temp[ée]rature|forecast|pr[ée]visions?|quel\s+temps|va[- ]t[- ]il\s+pleuvoir|risque\s+de\s+pluie|climat\s+[àa])\b/i;

const EXPLICIT_WEB_SEARCH_RE =
  /\b(cherche(?:r)?\s+(?:sur\s+)?(?:internet|le\s+web|google|en\s+ligne)|recherche(?:r)?\s+(?:sur\s+)?(?:internet|le\s+web|google|en\s+ligne)|fais\s+une\s+recherche|regarde\s+(?:sur\s+)?(?:internet|le\s+web|google|en\s+ligne)|v[ée]rifie(?:r)?\s+(?:sur\s+)?(?:internet|le\s+web|google|en\s+ligne)|trouve(?:r)?\s+sur\s+(?:internet|le\s+web|google)|search\s+(?:the\s+web|online|google|for)|look\s+(?:it\s+)?up\s+online|google\s+(?:this|that|for))\b/i;

const SCREEN_CONTEXT_QUERY_RE =
  /\b(mon\s+[ée]cran|sur\s+l['’ ]?[ée]cran|[àa]\s+l['’ ]?[ée]cran|ce\s+que\s+tu\s+vois|tu\s+vois\s+(?:quoi|ça|ce)|cette\s+fen[êe]tre|cet\s+[ée]cran|capture|screenshot|my\s+screen|on\s+(?:the\s+)?screen|what\s+(?:do\s+)?you\s+see|this\s+window)\b/i;

const PERSONAL_OR_CREATIVE_CHAT_RE =
  /\b(tu\s+te\s+souviens|te\s+rappelles|tu\s+sais\s+sur\s+moi|mon\s+pr[ée]nom|parle[- ]moi\s+de\s+toi|comment\s+(?:vas[- ]tu|tu\s+vas|ça\s+va)|raconte[- ]moi\s+(?:une\s+)?(?:blague|histoire|blagues)|[ée]cris[- ]moi|invente[- ]moi|imagine|po[èe]me|chanson|r[ée]dige|traduis|traduire|mon\s+code|ce\s+code|cette\s+erreur|do\s+you\s+remember|about\s+me|tell\s+me\s+a\s+(?:joke|story)|write\s+(?:a|me)|translate|my\s+code|this\s+error)\b/i;

const LIVE_NEWS_TRIGGER_RE =
  /\b(actualit[ée]s?|actus?|derni[èe]res?\s+(?:infos?|nouvelles?)|nouvelles?\s+du\s+jour|infos?\s+du\s+jour|breaking\s+news|latest\s+news|today['’ ]?s\s+news|headlines?|r[ée]sultats?\s+(?:du|de\s+la|des)|score\s+du|qui\s+a\s+gagn[ée]|classement\s+(?:de|du|des)|[ée]lections?|date\s+de\s+sortie)\b/i;

const LIVE_FINANCE_TRIGGER_RE =
  /\b(cours\s+(?:du|de\s+l['’]|des)|prix\s+(?:du|de\s+l['’]|des)|combien\s+co[ûu]te|taux\s+de\s+change|bitcoin|ethereum|crypto(?:monnaie)?|cac\s*40|nasdaq|s&p\s*500|bourse|stock\s+price|exchange\s+rate)\b/i;

const EXTERNAL_INFO_LOOKUP_RE =
  /\b(infos?\s+(?:sur|[àa]\s+propos)|renseignements?\s+sur|horaires?\s+(?:de|du|d['’])|adresse\s+(?:de|du|d['’])|v[ée]rifie(?:r)?\s+(?:si|le|la|les|l['’]|quand|quel|qui))\b/i;

const REALTIME_TEMPORAL_CUE_RE =
  /\b(aujourd['’ ]?hui|en\s+ce\s+moment|actuellement|cette\s+semaine|ce\s+mois[- ]ci|cette\s+ann[ée]e|en\s+direct|hier\s+soir|demain|2025|2026|2027|right\s+now|currently|current|latest|today|this\s+week|this\s+month|this\s+year|yesterday|tomorrow|live)\b/i;

const QUESTION_SYNTAX_RE =
  /(?:^\s*(?:qui|quel(?:le)?s?|combien|quand|o[ùu]|est[- ]ce\s+que|dis[- ]moi|donne[- ]moi|v[ée]rifie|trouve|who|what|when|where|how\s+(?:much|many)|which|tell\s+me|check|find)\b|\?)/i;

const EXTERNAL_FACT_ROLE_RE =
  /\b(pr[ée]sident|premier\s+ministre|prime\s+minister|ministre|minister|maire|mayor|pape|pope|chancelier|chancellor|roi|king|reine|queen|pdg|ceo|horaires?|schedule|opening\s+hours|adresse|address|num[ée]ro|sortie|release\s+date|gagnant|winner|vainqueur|champion|m[ée]dailles?|d[ée]c[èe]s|match|tournoi|coupe|championnat|m[ée]t[ée]o|weather|temp[ée]rature)\b/i;

const PERSONAL_CONVERSATIONAL_SUBJECT_RE =
  /\b(tu|toi|te|ta|ton|tes|je|moi|me|ma|mon|mes|on|nous|vous|vas[- ]tu|tu\s+vas|fais[- ]tu|tu\s+fais|ma\s+journ[ée]e|ta\s+journ[ée]e|how\s+are\s+you|your\s+day)\b/i;

function isCasualGreeting(rawPrompt: string): boolean {
  const normalized = rawPrompt
    .toLowerCase()
    .replace(/['’`´?!.,:;]/g, " ")
    .replace(
      /\b(bonjour|bonsoir|salut|coucou|hey|hello|hi|yo|merci|beaucoup|thanks|thank|you|ok|okay|d accord|super|cool|genial|génial|parfait|au revoir|bye|bonne nuit|clara|ava|ma belle|mon ami|comment|vas|tu|va|ca|ça|allez|vous|aujourd|hui|how|are|doing|today)\b/g,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();
  return normalized.length === 0;
}

export function shouldTriggerWebSearch(
  rawPrompt: string,
  options?: { hasScreenContext?: boolean }
): boolean {
  const trimmed = rawPrompt.trim();
  if (!trimmed || isCasualGreeting(trimmed)) return false;

  if (EXPLICIT_WEB_SEARCH_RE.test(trimmed)) {
    return true;
  }

  if (SCREEN_CONTEXT_QUERY_RE.test(trimmed)) {
    return false;
  }

  if (STRONG_WEATHER_INTENT_RE.test(trimmed)) {
    return true;
  }

  if (
    LIVE_NEWS_TRIGGER_RE.test(trimmed) ||
    LIVE_FINANCE_TRIGGER_RE.test(trimmed) ||
    EXTERNAL_INFO_LOOKUP_RE.test(trimmed)
  ) {
    return true;
  }

  if (PERSONAL_OR_CREATIVE_CHAT_RE.test(trimmed)) {
    return false;
  }

  if (
    options?.hasScreenContext &&
    /\b(code|erreur|error|bug|texte|text|image|page|fen[êe]tre|window|bouton|button|ligne|line|fichier|file)\b/i.test(
      trimmed
    )
  ) {
    return false;
  }

  if (QUESTION_SYNTAX_RE.test(trimmed)) {
    if (EXTERNAL_FACT_ROLE_RE.test(trimmed)) {
      return true;
    }
    if (
      REALTIME_TEMPORAL_CUE_RE.test(trimmed) &&
      !PERSONAL_CONVERSATIONAL_SUBJECT_RE.test(trimmed)
    ) {
      return true;
    }
  }

  return false;
}

const SEARCH_STOPWORDS = new Set([
  "est", "ce", "que", "tu", "sais", "combien", "de", "du", "des", "un", "une", "le", "la", "les",
  "il", "elle", "on", "nous", "vous", "ils", "elles", "y", "a", "au", "aux", "dans", "sur", "sous",
  "avec", "sans", "pour", "par", "en", "et", "ou", "ni", "mais", "donc", "car", "qui", "quoi",
  "dont", "ou", "où", "quand", "comment", "pourquoi", "quel", "quelle", "quels", "quelles",
  "mon", "ma", "mes", "ton", "ta", "tes", "son", "sa", "ses", "notre", "votre", "leur",
  "s", "l", "d", "j", "m", "t", "n", "c", "qu", "te", "me", "se", "si", "plait", "plaît",
  "peux", "pourrais", "veux", "voudrais", "dis", "donne", "moi", "stp", "svp",
  "the", "a", "an", "is", "are", "was", "were", "be", "been", "do", "does", "did", "can", "could",
  "would", "should", "what", "which", "who", "whom", "whose", "when", "where", "why", "how",
  "in", "on", "at", "by", "for", "with", "about", "against", "between", "into", "through",
  "to", "from", "of", "and", "or", "but", "you", "your", "me", "my", "there", "here", "many", "much"
]);

export function extractCoreKeywords(query: string): string {
  const words = query
    .toLowerCase()
    .replace(/['’`´]/g, " ")
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !SEARCH_STOPWORDS.has(w));
  if (words.length === 0) return "";
  return words.slice(0, 4).join(" ");
}

export function buildSearchQuery(rawPrompt: string): string {
  const cleaned = rawPrompt
    .replace(
      /^(peux-tu|est-ce que tu peux|pourrais-tu|fais une?|cherche|recherche|trouve|regarde|v[ée]rifie|dis-moi|donne-moi|raconte-moi|can you|could you|please|search|look up|find|check|tell me|give me)\b[:,.\s-]*/i,
      ""
    )
    .replace(
      /^(quel(?:le)?s?\s+(?:est|sont)\s+|qu'est-ce que\s+|what(?:'s| is| are)\s+|une?\s+|des\s+|les?\s+|la\s+|the\s+|an?\s+)/i,
      ""
    )
    .replace(
      /^(?:les?\s+|la\s+|l'|du\s+|de\s+la\s+|des\s+|the\s+)/i,
      ""
    )
    .replace(
      /\b(sur internet|sur le web|sur google|en ligne|aujourd[' ]?hui|en ce moment|maintenant|r[ée]cent(?:e|es|s)?|on the web|on google|online|today|right now|please|stp|s'il te pla[îi]t)\b/gi,
      " "
    )
    .replace(/[?!.]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  const candidate = cleaned.length >= 3 ? cleaned : rawPrompt.trim();
  return candidate.slice(0, 140);
}

function extractCityCandidate(rawPrompt: string): string | null {
  const prepMatch = rawPrompt.match(
    /(?:^|[\s'’.,?!:;])(?:[àa]|in|at|for|pour|sur|de|of)\s+([A-ZÀ-ÖØ-Ýa-zà-öø-ÿ][A-ZÀ-ÖØ-Ýa-zà-öø-ÿ' -]{1,36})(?=$|[\s?!.,:;])/i
  );
  if (prepMatch?.[1]) {
    const cleaned = prepMatch[1]
      .replace(
        /\b(aujourd['’ ]?hui|aujourd|hui|demain|ce soir|ce matin|cette semaine|en ce moment|maintenant|actuellement|today|tomorrow|tonight|right now|now|currently|please|weather|m[ée]t[ée]o)\b/gi,
        ""
      )
      .replace(/[-'\s]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned.length >= 2) return cleaned;
  }

  const capMatch = rawPrompt.match(
    /(?:^|[\s'’.,?!:;])([A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ' -]{2,28}(?:\s+[A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ' -]{2,20})?)(?=$|[\s?!.,:;])/
  );
  if (capMatch?.[1]) {
    const word = capMatch[1]
      .replace(/\b(aujourd['’ ]?hui|aujourd|hui|demain|today|tomorrow)\b/gi, "")
      .replace(/\s+/g, " ")
      .trim();
    if (
      word.length >= 2 &&
      !/^(Quel|Quelle|Quels|Quelles|What|How|Tell|M[ée]t[ée]o|Weather|Aujourd|Today|Demain|Tomorrow)$/i.test(
        word
      )
    ) {
      return word;
    }
  }
  return null;
}

function describeWeatherCode(code: number, language: "fr" | "en"): string {
  const isEn = language === "en";
  if (code === 0) return isEn ? "Clear sky" : "Ciel dégagé";
  if (code <= 3) return isEn ? "Partly cloudy" : "Partiellement nuageux";
  if (code <= 48) return isEn ? "Foggy" : "Brouillard";
  if (code <= 57) return isEn ? "Drizzle" : "Bruine";
  if (code <= 67) return isEn ? "Rain" : "Pluie";
  if (code <= 77) return isEn ? "Snow" : "Neige";
  if (code <= 82) return isEn ? "Rain showers" : "Averses";
  if (code <= 86) return isEn ? "Snow showers" : "Averses de neige";
  if (code >= 95) return isEn ? "Thunderstorm" : "Orage";
  return isEn ? "Variable" : "Variable";
}

async function fetchOpenMeteoWeather(
  rawPrompt: string,
  language: "fr" | "en"
): Promise<SearchSnippet[]> {
  if (!WEATHER_KEYWORDS_RE.test(rawPrompt)) return [];
  const city = extractCityCandidate(rawPrompt);
  if (!city) return [];

  try {
    const geoRes = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=${language}`,
      { signal: AbortSignal.timeout(3000) }
    );
    if (!geoRes.ok) return [];
    const geoJson = (await geoRes.json()) as {
      results?: Array<{
        name: string;
        country?: string;
        latitude: number;
        longitude: number;
      }>;
    };
    const place = geoJson.results?.[0];
    if (!place) return [];

    const forecastRes = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=2`,
      { signal: AbortSignal.timeout(3000) }
    );
    if (!forecastRes.ok) return [];
    const wx = (await forecastRes.json()) as {
      current?: {
        temperature_2m?: number;
        apparent_temperature?: number;
        precipitation?: number;
        weather_code?: number;
        wind_speed_10m?: number;
      };
      daily?: {
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
        precipitation_probability_max?: number[];
      };
    };

    const cur = wx.current;
    if (!cur || typeof cur.temperature_2m !== "number") return [];

    const cond = describeWeatherCode(cur.weather_code ?? 0, language);
    const min0 = wx.daily?.temperature_2m_min?.[0];
    const max0 = wx.daily?.temperature_2m_max?.[0];
    const rain0 = wx.daily?.precipitation_probability_max?.[0];
    const placeLabel = place.country
      ? `${place.name}, ${place.country}`
      : place.name;

    const snippet =
      language === "en"
        ? `Live weather for ${placeLabel}: ${cur.temperature_2m}°C (feels like ${cur.apparent_temperature ?? cur.temperature_2m}°C), ${cond}, wind ${cur.wind_speed_10m ?? 0} km/h. Today range: ${min0 ?? "?"}°C to ${max0 ?? "?"}°C, precipitation probability ${rain0 ?? 0}%.`
        : `Météo en direct à ${placeLabel} : ${cur.temperature_2m}°C (ressenti ${cur.apparent_temperature ?? cur.temperature_2m}°C), ${cond}, vent ${cur.wind_speed_10m ?? 0} km/h. Aujourd'hui : min ${min0 ?? "?"}°C / max ${max0 ?? "?"}°C, risque de pluie ${rain0 ?? 0}%.`;

    return [
      {
        title: `Météo ${placeLabel}`,
        uri: "https://open-meteo.com/",
        domain: "open-meteo.com",
        snippet,
      },
    ];
  } catch {
    return [];
  }
}

async function fetchGoogleNewsRss(
  query: string,
  language: "fr" | "en"
): Promise<SearchSnippet[]> {
  try {
    const localeParams =
      language === "en"
        ? "hl=en-US&gl=US&ceid=US:en"
        : "hl=fr&gl=FR&ceid=FR:fr";
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&${localeParams}`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": "ClaraDesktopCompanion/1.0",
      },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)];
    const results: SearchSnippet[] = [];

    for (const match of items.slice(0, 5)) {
      const block = match[1];
      const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/);
      const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/);
      const dateMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/);
      const sourceMatch = block.match(/<source[^>]*>([\s\S]*?)<\/source>/);

      const title = titleMatch ? decodeXmlEntities(titleMatch[1]) : "";
      const uri = linkMatch ? decodeXmlEntities(linkMatch[1]) : "";
      const pubDate = dateMatch ? decodeXmlEntities(dateMatch[1]) : "";
      const publisher = sourceMatch ? decodeXmlEntities(sourceMatch[1]) : "";

      if (
        !title ||
        !uri ||
        (!uri.startsWith("https://") && !uri.startsWith("http://"))
      ) {
        continue;
      }

      const cleanTitle =
        publisher && title.endsWith(` - ${publisher}`)
          ? title.slice(0, -(` - ${publisher}`).length).trim()
          : title;

      results.push({
        title: cleanTitle || title,
        uri,
        domain: publisher || getHostnameLabel(uri),
        snippet: pubDate ? `${title} — ${pubDate}` : title,
        publishedAt: pubDate || undefined,
      });
    }
    return results;
  } catch {
    return [];
  }
}

async function fetchWikipediaSearch(
  query: string,
  language: "fr" | "en"
): Promise<SearchSnippet[]> {
  try {
    const wikiHost =
      language === "en" ? "en.wikipedia.org" : "fr.wikipedia.org";
    const url = `https://${wikiHost}/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=3&prop=extracts|info&inprop=url&exintro=1&explaintext=1&exsentences=3&format=json&origin=*`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": "ClaraDesktopCompanion/1.0 (desktop-assistant)",
        "Api-User-Agent": "ClaraDesktopCompanion/1.0 (desktop-assistant)",
      },
      signal: AbortSignal.timeout(3200),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            title?: string;
            fullurl?: string;
            extract?: string;
            index?: number;
          }
        >;
      };
    };
    const pages = Object.values(json.query?.pages ?? {}).sort(
      (a, b) => (a.index ?? 99) - (b.index ?? 99)
    );
    const out: SearchSnippet[] = [];
    for (const p of pages) {
      if (!p.title || !p.fullurl || !p.extract?.trim()) continue;
      out.push({
        title: p.title,
        uri: p.fullurl,
        domain: getHostnameLabel(p.fullurl),
        snippet: p.extract.trim().slice(0, 420),
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchWikinewsSearch(
  query: string,
  language: "fr" | "en"
): Promise<SearchSnippet[]> {
  try {
    const host = language === "en" ? "en.wikinews.org" : "fr.wikinews.org";
    const url = `https://${host}/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrsort=create_timestamp_desc&gsrlimit=3&prop=extracts|info&inprop=url&exintro=1&explaintext=1&exsentences=3&format=json&origin=*`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": "ClaraDesktopCompanion/1.0 (desktop-assistant)",
        "Api-User-Agent": "ClaraDesktopCompanion/1.0 (desktop-assistant)",
      },
      signal: AbortSignal.timeout(3200),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as {
      query?: {
        pages?: Record<
          string,
          {
            title?: string;
            fullurl?: string;
            extract?: string;
            index?: number;
          }
        >;
      };
    };
    const pages = Object.values(json.query?.pages ?? {}).sort(
      (a, b) => (a.index ?? 99) - (b.index ?? 99)
    );
    const out: SearchSnippet[] = [];
    for (const p of pages) {
      if (!p.title || !p.fullurl || !p.extract?.trim()) continue;
      out.push({
        title: p.title,
        uri: p.fullurl,
        domain: getHostnameLabel(p.fullurl),
        snippet: p.extract.trim().slice(0, 420),
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchDdgInstantAnswer(
  query: string
): Promise<SearchSnippet[]> {
  try {
    const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": "ClaraDesktopCompanion/1.0",
      },
      signal: AbortSignal.timeout(2600),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      Heading?: string;
      AbstractText?: string;
      AbstractURL?: string;
      AbstractSource?: string;
      Answer?: string;
    };

    const out: SearchSnippet[] = [];
    if (data.AbstractText?.trim() && data.AbstractURL?.startsWith("http")) {
      out.push({
        title: data.Heading || data.AbstractSource || "DuckDuckGo",
        uri: data.AbstractURL,
        domain: getHostnameLabel(data.AbstractURL),
        snippet: data.AbstractText.trim().slice(0, 420),
      });
    } else if (data.Answer?.trim()) {
      const ddgUri = `https://duckduckgo.com/?q=${encodeURIComponent(query)}`;
      out.push({
        title: data.Heading || "Instant Answer",
        uri: ddgUri,
        domain: "duckduckgo.com",
        snippet: data.Answer.trim().slice(0, 300),
      });
    }
    return out;
  } catch {
    return [];
  }
}

export async function performFallbackWebSearch(
  rawPrompt: string,
  language: "fr" | "en"
): Promise<FallbackWebSearchResult> {
  if (isCasualGreeting(rawPrompt)) {
    return { query: "", sources: [], contextBlock: "", hasResults: false };
  }

  const query = buildSearchQuery(rawPrompt);
  if (!query) {
    return { query: "", sources: [], contextBlock: "", hasResults: false };
  }

  const isWeatherQuery = WEATHER_KEYWORDS_RE.test(rawPrompt);
  const isNewsQuery = NEWS_INTENT_RE.test(rawPrompt);

  const runSearchPass = async (searchQuery: string) => {
    const [
      weatherSnippets,
      ddgSnippets,
      wikiSnippets,
      newsSnippets,
      wikinewsSnippets,
    ] = await Promise.all([
      fetchOpenMeteoWeather(rawPrompt, language),
      fetchDdgInstantAnswer(searchQuery),
      isWeatherQuery
        ? Promise.resolve([])
        : fetchWikipediaSearch(searchQuery, language),
      fetchGoogleNewsRss(searchQuery, language),
      isWeatherQuery
        ? Promise.resolve([])
        : fetchWikinewsSearch(searchQuery, language),
    ]);

    const mergedNews =
      newsSnippets.length > 0 ? newsSnippets : wikinewsSnippets;

    return isWeatherQuery && weatherSnippets.length > 0
      ? [...weatherSnippets, ...mergedNews.slice(0, 2)]
      : isNewsQuery && mergedNews.length > 0
        ? [
            ...weatherSnippets,
            ...mergedNews,
            ...ddgSnippets,
            ...wikiSnippets.slice(0, 1),
          ]
        : [
            ...weatherSnippets,
            ...ddgSnippets,
            ...wikiSnippets,
            ...mergedNews,
          ];
  };

  let combined = await runSearchPass(query);

  if (combined.length === 0) {
    const keywordQuery = extractCoreKeywords(query);
    if (keywordQuery && keywordQuery !== query.toLowerCase()) {
      combined = await runSearchPass(keywordQuery);
    }
  }

  const seen = new Set<string>();
  const deduped: SearchSnippet[] = [];
  for (const item of combined) {
    if (!item.uri || seen.has(item.uri)) continue;
    seen.add(item.uri);
    deduped.push(item);
    if (deduped.length >= 6) break;
  }

  if (deduped.length === 0) {
    return { query, sources: [], contextBlock: "", hasResults: false };
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const sources: WebSearchSource[] = deduped.map((item) => ({
    title: item.title,
    uri: item.uri,
    domain: item.domain || getHostnameLabel(item.uri),
  }));

  const lines = deduped.map(
    (item, idx) =>
      `[${idx + 1}] ${item.title}${item.domain ? ` (${item.domain})` : ""}${item.publishedAt ? ` (${item.publishedAt})` : ""}\n${item.snippet}\nURL: ${item.uri}`
  );

  const contextBlock =
    language === "en"
      ? `[LIVE WEB SEARCH RESULTS — Date: ${todayIso} — Query: "${query}"]\nUse these verified real-time web results to answer concisely and naturally. Never read URLs or bracketed numbers like [1] aloud:\n${lines.join("\n\n")}`
      : `[RÉSULTATS RECHERCHE WEB EN DIRECT — Date : ${todayIso} — Requête : "${query}"]\nAppuie-toi sur ces résultats web vérifiés pour répondre de manière concise et naturelle. Ne dicte jamais les URLs ni de numéros entre crochets comme [1] à voix haute :\n${lines.join("\n\n")}`;

  return {
    query,
    sources,
    contextBlock,
    hasResults: true,
  };
}
