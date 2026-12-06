import type { CompanionLanguage, WebSearchSource } from "../types/companion";

export interface ClientFallbackWebSearchResult {
  query: string;
  sources: WebSearchSource[];
  contextBlock: string;
  hasResults: boolean;
  errorDetail?: string;
}

interface ClientSearchSnippet {
  title: string;
  uri: string;
  domain?: string;
  snippet: string;
}

const WEATHER_KEYWORDS_RE =
  /\b(m[ée]t[ée]o|weather|temp[ée]rature|forecast|pr[ée]visions?|pluie|rain|soleil|neige|snow|wind|vent)\b/i;

const NEWS_INTENT_RE =
  /\b(actualit[ée]s?|nouvelles?|news|aujourd['’ ]?hui|today|r[ée]cent(?:e|es|s)?|derni[èe]r(?:e|es|s)?|latest|recent|score|match|r[ée]sultat|election|[ée]lection|prix|price|cours|bilan|2025|2026)\b/i;

const SEARCH_STOPWORDS = new Set([
  "est", "ce", "que", "tu", "sais", "combien", "de", "du", "des", "un", "une", "le", "la", "les",
  "il", "elle", "on", "nous", "vous", "ils", "elles", "y", "a", "au", "aux", "dans", "sur", "sous",
  "avec", "sans", "pour", "par", "en", "et", "ou", "ni", "mais", "donc", "car", "qui", "quoi",
  "dont", "où", "quand", "comment", "pourquoi", "quel", "quelle", "quels", "quelles",
  "mon", "ma", "mes", "ton", "ta", "tes", "son", "sa", "ses", "notre", "votre", "leur",
  "s", "l", "d", "j", "m", "t", "n", "c", "qu", "te", "me", "se", "si", "plait", "plaît",
  "peux", "pourrais", "veux", "voudrais", "dis", "donne", "moi", "stp", "svp",
  "the", "a", "an", "is", "are", "was", "were", "be", "been", "do", "does", "did", "can", "could",
  "would", "should", "what", "which", "who", "whom", "whose", "when", "where", "why", "how",
  "in", "on", "at", "by", "for", "with", "about", "against", "between", "into", "through",
  "to", "from", "of", "and", "or", "but", "you", "your", "me", "my", "there", "here", "many", "much",
  "actualité", "actualités", "actualite", "actualites", "nouvelle", "nouvelles", "info", "infos",
  "dernier", "dernière", "derniers", "dernières", "récent", "récente", "récents", "récentes",
  "news", "latest", "recent", "today", "aujourd", "hui"
]);

function getHostnameLabel(uri: string): string {
  try {
    return new URL(uri).hostname.replace(/^www\./, "");
  } catch {
    return uri;
  }
}

function isCasualGreeting(rawPrompt: string): boolean {
  const normalized = rawPrompt
    .toLowerCase()
    .replace(/['’`´?!.,:;]/g, " ")
    .replace(
      /\b(bonjour|bonsoir|salut|coucou|hey|hello|hi|yo|merci|beaucoup|thanks|thank|you|ok|okay|d accord|super|cool|genial|génial|parfait|au revoir|bye|bonne nuit|clara|ma belle|mon ami|comment|vas|tu|va|ca|ça|allez|vous|aujourd|hui|how|are|doing|today)\b/g,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();
  return normalized.length === 0;
}

function buildClientSearchQuery(rawPrompt: string): string {
  const cleaned = rawPrompt
    .replace(
      /^(peux-tu|est-ce que tu peux|pourrais-tu|fais une?|cherche|recherche|trouve|regarde|v[ée]rifie|dis-moi|donne-moi|raconte-moi|can you|could you|please|search|look up|find|check|tell me|give me)\b[:,.\s-]*/i,
      ""
    )
    .replace(
      /^(quel(?:le)?s?\s+(?:est|sont)\s+|qu'est-ce que\s+|what(?:'s| is| are)\s+|une?\s+|des\s+|les?\s+|la\s+|the\s+|an?\s+)/i,
      ""
    )
    .replace(/^(?:les?\s+|la\s+|l'|du\s+|de\s+la\s+|des\s+|the\s+)/i, "")
    .replace(
      /\b(sur internet|sur le web|sur google|en ligne|aujourd['’ ]?hui|en ce moment|maintenant|r[ée]cent(?:e|es|s)?|on the web|on google|online|today|right now|please|stp|s'il te pla[îi]t)\b/gi,
      " "
    )
    .replace(/[?!.]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  const candidate = cleaned.length >= 3 ? cleaned : rawPrompt.trim();
  return candidate.slice(0, 140);
}

function extractCoreKeywords(query: string): string {
  const words = query
    .toLowerCase()
    .replace(/['’`´]/g, " ")
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !SEARCH_STOPWORDS.has(w));
  if (words.length === 0) return "";
  return words.slice(0, 4).join(" ");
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

function describeWeatherCode(code: number, language: CompanionLanguage): string {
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

function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, {
    ...init,
    signal: controller.signal,
  }).finally(() => window.clearTimeout(timer));
}

async function fetchOpenMeteoWeather(
  rawPrompt: string,
  language: CompanionLanguage,
  errors: string[]
): Promise<ClientSearchSnippet[]> {
  if (!WEATHER_KEYWORDS_RE.test(rawPrompt)) return [];
  const city = extractCityCandidate(rawPrompt);
  if (!city) return [];

  try {
    const geoRes = await fetchWithTimeout(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=${language}`,
      {},
      3400
    );
    if (!geoRes.ok) {
      errors.push(`Open-Meteo HTTP ${geoRes.status}`);
      return [];
    }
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

    const forecastRes = await fetchWithTimeout(
      `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=2`,
      {},
      3400
    );
    if (!forecastRes.ok) {
      errors.push(`Open-Meteo Forecast HTTP ${forecastRes.status}`);
      return [];
    }
    const wx = (await forecastRes.json()) as {
      current?: {
        temperature_2m?: number;
        apparent_temperature?: number;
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
        ? `Live weather for ${placeLabel}: ${cur.temperature_2m}°C (feels like ${cur.apparent_temperature ?? cur.temperature_2m}°C), ${cond}, wind ${cur.wind_speed_10m ?? 0} km/h. Today range: ${min0 ?? "?"}°C to ${max0 ?? "?"}°C, rain chance ${rain0 ?? 0}%.`
        : `Météo en direct à ${placeLabel} : ${cur.temperature_2m}°C (ressenti ${cur.apparent_temperature ?? cur.temperature_2m}°C), ${cond}, vent ${cur.wind_speed_10m ?? 0} km/h. Aujourd'hui : min ${min0 ?? "?"}°C / max ${max0 ?? "?"}°C, risque de pluie ${rain0 ?? 0}%.`;

    return [
      {
        title: `Météo ${placeLabel}`,
        uri: "https://open-meteo.com/",
        domain: "open-meteo.com",
        snippet,
      },
    ];
  } catch (err) {
    errors.push(
      `Open-Meteo: ${err instanceof Error ? err.message : String(err)}`
    );
    return [];
  }
}

async function fetchMediaWikiSearch(
  host: string,
  query: string,
  sortRecent: boolean,
  errors: string[]
): Promise<ClientSearchSnippet[]> {
  try {
    const sortParam = sortRecent ? "&gsrsort=create_timestamp_desc" : "";
    const url = `https://${host}/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}${sortParam}&gsrlimit=3&prop=extracts|info&inprop=url&exintro=1&explaintext=1&exsentences=3&format=json&origin=*`;
    const res = await fetchWithTimeout(
      url,
      {
        headers: {
          // Api-User-Agent avoids Wikimedia 429 blocks when running in Chromium/Electron renderers
          "Api-User-Agent": "ClaraDesktopCompanion/1.0 (desktop-assistant)",
        },
      },
      3600
    );
    if (!res.ok) {
      errors.push(`${host} HTTP ${res.status}`);
      return [];
    }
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
    const out: ClientSearchSnippet[] = [];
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
  } catch (err) {
    errors.push(`${host}: ${err instanceof Error ? err.message : String(err)}`);
    return [];
  }
}

async function fetchDdgInstantAnswer(
  query: string,
  errors: string[]
): Promise<ClientSearchSnippet[]> {
  try {
    const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
    const res = await fetchWithTimeout(url, {}, 3200);
    if (!res.ok) {
      errors.push(`DuckDuckGo HTTP ${res.status}`);
      return [];
    }
    const data = (await res.json()) as {
      Heading?: string;
      AbstractText?: string;
      AbstractURL?: string;
      AbstractSource?: string;
      Answer?: string;
      Definition?: string;
      DefinitionURL?: string;
      RelatedTopics?: Array<{
        Text?: string;
        FirstURL?: string;
        Topics?: Array<{ Text?: string; FirstURL?: string }>;
      }>;
    };

    const out: ClientSearchSnippet[] = [];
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
    } else if (data.Definition?.trim() && data.DefinitionURL?.startsWith("http")) {
      out.push({
        title: data.Heading || "Definition",
        uri: data.DefinitionURL,
        domain: getHostnameLabel(data.DefinitionURL),
        snippet: data.Definition.trim().slice(0, 360),
      });
    }

    if (out.length === 0 && Array.isArray(data.RelatedTopics)) {
      for (const topic of data.RelatedTopics) {
        if (topic.Text?.trim() && topic.FirstURL?.startsWith("http")) {
          out.push({
            title: topic.Text.split(" - ")[0].trim().slice(0, 90),
            uri: topic.FirstURL,
            domain: getHostnameLabel(topic.FirstURL),
            snippet: topic.Text.trim().slice(0, 320),
          });
        } else if (Array.isArray(topic.Topics)) {
          for (const sub of topic.Topics) {
            if (sub.Text?.trim() && sub.FirstURL?.startsWith("http")) {
              out.push({
                title: sub.Text.split(" - ")[0].trim().slice(0, 90),
                uri: sub.FirstURL,
                domain: getHostnameLabel(sub.FirstURL),
                snippet: sub.Text.trim().slice(0, 320),
              });
            }
            if (out.length >= 2) break;
          }
        }
        if (out.length >= 2) break;
      }
    }
    return out;
  } catch (err) {
    errors.push(
      `DuckDuckGo: ${err instanceof Error ? err.message : String(err)}`
    );
    return [];
  }
}

/**
 * CORS-safe real-time web search fallback designed for standalone Electron (file://)
 * and static browser sessions when Gemini's native googleSearch grounding tool fails (e.g. 429 quota).
 * Note: Intentionally avoids endpoints with strict `ACAO: null` (like news.google.com/rss)
 * unless an optional Electron main-process `window.electronAPI.searchWeb` IPC handler is provided.
 */
export async function performClientFallbackWebSearch(
  rawPrompt: string,
  language: CompanionLanguage
): Promise<ClientFallbackWebSearchResult> {
  if (isCasualGreeting(rawPrompt)) {
    return { query: "", sources: [], contextBlock: "", hasResults: false };
  }

  const query = buildClientSearchQuery(rawPrompt);
  if (!query) {
    return { query: "", sources: [], contextBlock: "", hasResults: false };
  }

  // Optional native Electron Node IPC search bridge if exposed by host preload script
  if (typeof window !== "undefined" && window.electronAPI?.searchWeb) {
    try {
      const ipcRes = await window.electronAPI.searchWeb(query, language);
      if (ipcRes?.ok && ipcRes.contextBlock) {
        return {
          query,
          sources: Array.isArray(ipcRes.sources) ? ipcRes.sources : [],
          contextBlock: ipcRes.contextBlock,
          hasResults: true,
        };
      }
    } catch {
      // Fall through to CORS web endpoints
    }
  }

  const errors: string[] = [];
  const isWeatherQuery = WEATHER_KEYWORDS_RE.test(rawPrompt);
  const isNewsQuery = NEWS_INTENT_RE.test(rawPrompt);
  const wikiHost = language === "en" ? "en.wikipedia.org" : "fr.wikipedia.org";
  const wikinewsHost =
    language === "en" ? "en.wikinews.org" : "fr.wikinews.org";

  const runPass = async (searchQuery: string) => {
    const [weatherSnippets, ddgSnippets, wikiSnippets, wikinewsSnippets] =
      await Promise.all([
        fetchOpenMeteoWeather(rawPrompt, language, errors),
        fetchDdgInstantAnswer(searchQuery, errors),
        isWeatherQuery
          ? Promise.resolve([])
          : fetchMediaWikiSearch(wikiHost, searchQuery, false, errors),
        isWeatherQuery
          ? Promise.resolve([])
          : fetchMediaWikiSearch(wikinewsHost, searchQuery, true, errors),
      ]);

    if (isWeatherQuery && weatherSnippets.length > 0) {
      return [...weatherSnippets, ...ddgSnippets.slice(0, 1)];
    }
    if (isNewsQuery && wikinewsSnippets.length > 0) {
      return [
        ...weatherSnippets,
        ...wikinewsSnippets,
        ...ddgSnippets,
        ...wikiSnippets.slice(0, 2),
      ];
    }
    return [
      ...weatherSnippets,
      ...ddgSnippets,
      ...wikiSnippets,
      ...wikinewsSnippets,
    ];
  };

  let combined = await runPass(query);

  if (combined.length === 0) {
    const keywordQuery = extractCoreKeywords(query);
    if (keywordQuery && keywordQuery !== query.toLowerCase()) {
      combined = await runPass(keywordQuery);
    }
  }

  const seen = new Set<string>();
  const deduped: ClientSearchSnippet[] = [];
  for (const item of combined) {
    if (!item.uri || seen.has(item.uri)) continue;
    seen.add(item.uri);
    deduped.push(item);
    if (deduped.length >= 6) break;
  }

  if (deduped.length === 0) {
    return {
      query,
      sources: [],
      contextBlock: "",
      hasResults: false,
      errorDetail: errors[0],
    };
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const sources: WebSearchSource[] = deduped.map((item) => ({
    title: item.title,
    uri: item.uri,
    domain: item.domain || getHostnameLabel(item.uri),
  }));

  const lines = deduped.map(
    (item, idx) =>
      `[${idx + 1}] ${item.title}${item.domain ? ` (${item.domain})` : ""}\n${item.snippet}\nURL: ${item.uri}`
  );

  const contextBlock =
    language === "en"
      ? `[LIVE WEB SEARCH RESULTS — Date: ${todayIso} — Query: "${query}"]\nUse these verified web results to answer concisely and naturally. Never read URLs or bracketed numbers like [1] aloud:\n${lines.join("\n\n")}`
      : `[RÉSULTATS RECHERCHE WEB EN DIRECT — Date : ${todayIso} — Requête : "${query}"]\nAppuie-toi sur ces résultats web vérifiés pour répondre de manière concise et naturelle. Ne dicte jamais les URLs ni de numéros entre crochets comme [1] à voix haute :\n${lines.join("\n\n")}`;

  return {
    query,
    sources,
    contextBlock,
    hasResults: true,
  };
}
