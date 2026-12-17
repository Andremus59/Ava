import type { FunctionDeclaration, Type } from "@google/genai";
import type { CompanionLanguage } from "../types/companion";

export interface UserLocationInfo {
  label: string;
  timeZone: string;
  isMultiZoneCountryDefault?: boolean;
  sourceFact?: string;
}

export interface ResolvedTimeInfo {
  ok: boolean;
  locationLabel: string;
  timeZone: string;
  dateIso: string;
  weekday: string;
  time24: string;
  timeWithSeconds: string;
  utcOffset: string;
  formattedFr: string;
  formattedEn: string;
  isMultiZoneCountryDefault?: boolean;
  error?: string;
}

interface LocationZoneEntry {
  aliases: string[];
  labelFr: string;
  labelEn: string;
  timeZone: string;
  isMultiZoneCountryDefault?: boolean;
}

/**
 * Specific cities/regions are evaluated before broad country names so e.g.
 * "Vancouver, Canada" or "Los Angeles, USA" maps to its exact city timezone.
 */
const LOCATION_TIMEZONE_ENTRIES: LocationZoneEntry[] = [
  // French overseas territories (important for French speakers)
  { aliases: ["la reunion", "reunion", "saint denis"], labelFr: "La Réunion", labelEn: "Réunion", timeZone: "Indian/Reunion" },
  { aliases: ["guadeloupe", "pointe a pitre", "basse terre"], labelFr: "Guadeloupe", labelEn: "Guadeloupe", timeZone: "America/Guadeloupe" },
  { aliases: ["martinique", "fort de france"], labelFr: "Martinique", labelEn: "Martinique", timeZone: "America/Martinique" },
  { aliases: ["guyane", "guyane francaise", "cayenne"], labelFr: "Guyane", labelEn: "French Guiana", timeZone: "America/Cayenne" },
  { aliases: ["mayotte", "mamoudzou"], labelFr: "Mayotte", labelEn: "Mayotte", timeZone: "Indian/Mayotte" },
  { aliases: ["nouvelle caledonie", "new caledonia", "noumea"], labelFr: "Nouvelle-Calédonie", labelEn: "New Caledonia", timeZone: "Pacific/Noumea" },
  { aliases: ["polynesie", "polynesie francaise", "tahiti", "papeete"], labelFr: "Polynésie française", labelEn: "French Polynesia", timeZone: "Pacific/Tahiti" },

  // Canada (city/province first)
  { aliases: ["vancouver", "colombie britannique", "british columbia", "victoria bc"], labelFr: "Vancouver, Canada", labelEn: "Vancouver, Canada", timeZone: "America/Vancouver" },
  { aliases: ["calgary", "edmonton", "alberta", "banff"], labelFr: "Alberta, Canada", labelEn: "Alberta, Canada", timeZone: "America/Edmonton" },
  { aliases: ["winnipeg", "manitoba"], labelFr: "Manitoba, Canada", labelEn: "Manitoba, Canada", timeZone: "America/Winnipeg" },
  { aliases: ["halifax", "nouvelle ecosse", "nova scotia"], labelFr: "Halifax, Canada", labelEn: "Halifax, Canada", timeZone: "America/Halifax" },
  { aliases: ["montreal", "quebec", "laval", "gatineau", "sherbrooke", "trois rivieres", "toronto", "ottawa", "ontario"], labelFr: "Québec / Est du Canada", labelEn: "Quebec / Eastern Canada", timeZone: "America/Toronto" },
  { aliases: ["canada"], labelFr: "Canada (Heure de l'Est / Toronto)", labelEn: "Canada (Eastern / Toronto)", timeZone: "America/Toronto", isMultiZoneCountryDefault: true },

  // United States (city/state first)
  { aliases: ["los angeles", "san francisco", "california", "californie", "seattle", "las vegas", "san diego", "portland", "oregon", "silicon valley"], labelFr: "Côte Ouest USA (Pacifique)", labelEn: "US West Coast (Pacific)", timeZone: "America/Los_Angeles" },
  { aliases: ["denver", "colorado", "phoenix", "arizona", "salt lake city", "utah"], labelFr: "Montagnes USA (Denver)", labelEn: "US Mountain (Denver)", timeZone: "America/Denver" },
  { aliases: ["chicago", "texas", "dallas", "houston", "austin", "minneapolis", "nouvelle orleans", "new orleans"], labelFr: "Centre USA (Chicago)", labelEn: "US Central (Chicago)", timeZone: "America/Chicago" },
  { aliases: ["honolulu", "hawaii", "hawai"], labelFr: "Hawaï, USA", labelEn: "Hawaii, USA", timeZone: "Pacific/Honolulu" },
  { aliases: ["anchorage", "alaska"], labelFr: "Alaska, USA", labelEn: "Alaska, USA", timeZone: "America/Anchorage" },
  { aliases: ["new york", "nyc", "manhattan", "boston", "miami", "floride", "florida", "washington", "atlanta", "philadelphie", "philadelphia"], labelFr: "Côte Est USA (New York)", labelEn: "US East Coast (New York)", timeZone: "America/New_York" },
  { aliases: ["etats unis", "etats-unis", "usa", "united states", "amerique", "america", "us"], labelFr: "États-Unis (Côte Est / New York)", labelEn: "United States (Eastern / New York)", timeZone: "America/New_York", isMultiZoneCountryDefault: true },

  // Australia (city first)
  { aliases: ["perth", "western australia"], labelFr: "Perth, Australie", labelEn: "Perth, Australia", timeZone: "Australia/Perth" },
  { aliases: ["brisbane", "gold coast", "queensland"], labelFr: "Brisbane, Australie", labelEn: "Brisbane, Australia", timeZone: "Australia/Brisbane" },
  { aliases: ["adelaide"], labelFr: "Adélaïde, Australie", labelEn: "Adelaide, Australia", timeZone: "Australia/Adelaide" },
  { aliases: ["sydney", "melbourne", "canberra"], labelFr: "Sydney / Melbourne, Australie", labelEn: "Sydney / Melbourne, Australia", timeZone: "Australia/Sydney" },
  { aliases: ["australie", "australia"], labelFr: "Australie (Sydney)", labelEn: "Australia (Sydney)", timeZone: "Australia/Sydney", isMultiZoneCountryDefault: true },

  // Europe
  { aliases: ["paris", "lyon", "marseille", "toulouse", "nice", "nantes", "strasbourg", "bordeaux", "lille", "rennes", "montpellier", "france", "metropole"], labelFr: "France", labelEn: "France", timeZone: "Europe/Paris" },
  { aliases: ["bruxelles", "brussels", "anvers", "antwerp", "liege", "gand", "charleroi", "belgique", "belgium"], labelFr: "Belgique", labelEn: "Belgium", timeZone: "Europe/Brussels" },
  { aliases: ["geneve", "geneva", "lausanne", "zurich", "berne", "bern", "bale", "basel", "suisse", "switzerland"], labelFr: "Suisse", labelEn: "Switzerland", timeZone: "Europe/Zurich" },
  { aliases: ["luxembourg"], labelFr: "Luxembourg", labelEn: "Luxembourg", timeZone: "Europe/Luxembourg" },
  { aliases: ["monaco", "monte carlo"], labelFr: "Monaco", labelEn: "Monaco", timeZone: "Europe/Monaco" },
  { aliases: ["andorre", "andorra"], labelFr: "Andorre", labelEn: "Andorra", timeZone: "Europe/Andorra" },
  { aliases: ["londres", "london", "manchester", "birmingham", "edimbourg", "edinburgh", "glasgow", "angleterre", "england", "ecosse", "scotland", "royaume uni", "royaume-uni", "united kingdom", "uk", "grande bretagne", "great britain"], labelFr: "Royaume-Uni", labelEn: "United Kingdom", timeZone: "Europe/London" },
  { aliases: ["dublin", "cork", "irlande", "ireland"], labelFr: "Irlande", labelEn: "Ireland", timeZone: "Europe/Dublin" },
  { aliases: ["madrid", "barcelone", "barcelona", "valence", "valencia", "seville", "malaga", "bilbao", "espagne", "spain"], labelFr: "Espagne", labelEn: "Spain", timeZone: "Europe/Madrid" },
  { aliases: ["tenerife", "canaries", "canary islands", "las palmas"], labelFr: "Îles Canaries", labelEn: "Canary Islands", timeZone: "Atlantic/Canary" },
  { aliases: ["lisbonne", "lisbon", "porto", "faro", "portugal"], labelFr: "Portugal", labelEn: "Portugal", timeZone: "Europe/Lisbon" },
  { aliases: ["rome", "roma", "milan", "milano", "turin", "naples", "florence", "venise", "venice", "italie", "italy"], labelFr: "Italie", labelEn: "Italy", timeZone: "Europe/Rome" },
  { aliases: ["berlin", "munich", "munchen", "francfort", "frankfurt", "hambourg", "hamburg", "cologne", "stuttgart", "allemagne", "germany"], labelFr: "Allemagne", labelEn: "Germany", timeZone: "Europe/Berlin" },
  { aliases: ["amsterdam", "rotterdam", "utrecht", "la haye", "the hague", "pays bas", "pays-bas", "netherlands", "hollande", "holland"], labelFr: "Pays-Bas", labelEn: "Netherlands", timeZone: "Europe/Amsterdam" },
  { aliases: ["vienne", "vienna", "salzbourg", "autriche", "austria"], labelFr: "Autriche", labelEn: "Austria", timeZone: "Europe/Vienna" },
  { aliases: ["varsovie", "warsaw", "cracovie", "krakow", "pologne", "poland"], labelFr: "Pologne", labelEn: "Poland", timeZone: "Europe/Warsaw" },
  { aliases: ["prague", "praha", "republique tcheque", "tchequie", "czech republic", "czechia"], labelFr: "Tchéquie", labelEn: "Czechia", timeZone: "Europe/Prague" },
  { aliases: ["budapest", "hongrie", "hungary"], labelFr: "Hongrie", labelEn: "Hungary", timeZone: "Europe/Budapest" },
  { aliases: ["athenes", "athens", "thessalonique", "grece", "greece"], labelFr: "Grèce", labelEn: "Greece", timeZone: "Europe/Athens" },
  { aliases: ["bucarest", "bucharest", "roumanie", "romania"], labelFr: "Roumanie", labelEn: "Romania", timeZone: "Europe/Bucharest" },
  { aliases: ["sofia", "bulgarie", "bulgaria"], labelFr: "Bulgarie", labelEn: "Bulgaria", timeZone: "Europe/Sofia" },
  { aliases: ["stockholm", "goteborg", "suede", "sweden"], labelFr: "Suède", labelEn: "Sweden", timeZone: "Europe/Stockholm" },
  { aliases: ["oslo", "bergen", "norvege", "norway"], labelFr: "Norvège", labelEn: "Norway", timeZone: "Europe/Oslo" },
  { aliases: ["copenhague", "copenhagen", "danemark", "denmark"], labelFr: "Danemark", labelEn: "Denmark", timeZone: "Europe/Copenhagen" },
  { aliases: ["helsinki", "finlande", "finland"], labelFr: "Finlande", labelEn: "Finland", timeZone: "Europe/Helsinki" },
  { aliases: ["reykjavik", "islande", "iceland"], labelFr: "Islande", labelEn: "Iceland", timeZone: "Atlantic/Reykjavik" },
  { aliases: ["kiev", "kyiv", "ukraine"], labelFr: "Ukraine", labelEn: "Ukraine", timeZone: "Europe/Kyiv" },
  { aliases: ["moscou", "moscow", "saint petersbourg", "russie", "russia"], labelFr: "Russie (Moscou)", labelEn: "Russia (Moscow)", timeZone: "Europe/Moscow", isMultiZoneCountryDefault: true },
  { aliases: ["istanbul", "ankara", "izmir", "antalya", "turquie", "turkey", "turkiye"], labelFr: "Turquie", labelEn: "Turkey", timeZone: "Europe/Istanbul" },

  // Africa
  { aliases: ["casablanca", "rabat", "marrakech", "tanger", "fes", "agadir", "maroc", "morocco"], labelFr: "Maroc", labelEn: "Morocco", timeZone: "Africa/Casablanca" },
  { aliases: ["alger", "algiers", "oran", "constantine", "algerie", "algeria"], labelFr: "Algérie", labelEn: "Algeria", timeZone: "Africa/Algiers" },
  { aliases: ["tunis", "sfax", "sousse", "tunisie", "tunisia"], labelFr: "Tunisie", labelEn: "Tunisia", timeZone: "Africa/Tunis" },
  { aliases: ["dakar", "saint louis", "senegal"], labelFr: "Sénégal", labelEn: "Senegal", timeZone: "Africa/Dakar" },
  { aliases: ["abidjan", "yamoussoukro", "cote d ivoire", "cote divoire", "ivory coast"], labelFr: "Côte d'Ivoire", labelEn: "Ivory Coast", timeZone: "Africa/Abidjan" },
  { aliases: ["douala", "yaounde", "cameroun", "cameroon"], labelFr: "Cameroun", labelEn: "Cameroon", timeZone: "Africa/Douala" },
  { aliases: ["bamako", "mali"], labelFr: "Mali", labelEn: "Mali", timeZone: "Africa/Bamako" },
  { aliases: ["ouagadougou", "burkina faso", "burkina"], labelFr: "Burkina Faso", labelEn: "Burkina Faso", timeZone: "Africa/Ouagadougou" },
  { aliases: ["cotonou", "porto novo", "benin"], labelFr: "Bénin", labelEn: "Benin", timeZone: "Africa/Porto-Novo" },
  { aliases: ["lome", "togo"], labelFr: "Togo", labelEn: "Togo", timeZone: "Africa/Lome" },
  { aliases: ["niamey", "niger"], labelFr: "Niger", labelEn: "Niger", timeZone: "Africa/Niamey" },
  { aliases: ["conakry", "guinee", "guinea"], labelFr: "Guinée", labelEn: "Guinea", timeZone: "Africa/Conakry" },
  { aliases: ["libreville", "gabon"], labelFr: "Gabon", labelEn: "Gabon", timeZone: "Africa/Libreville" },
  { aliases: ["kinshasa", "lubumbashi", "rdc", "republique democratique du congo"], labelFr: "RD Congo (Kinshasa)", labelEn: "DR Congo (Kinshasa)", timeZone: "Africa/Kinshasa" },
  { aliases: ["brazzaville", "congo"], labelFr: "Congo", labelEn: "Congo", timeZone: "Africa/Brazzaville" },
  { aliases: ["antananarivo", "tananarive", "nosy be", "madagascar"], labelFr: "Madagascar", labelEn: "Madagascar", timeZone: "Indian/Antananarivo" },
  { aliases: ["port louis", "ile maurice", "maurice", "mauritius"], labelFr: "Île Maurice", labelEn: "Mauritius", timeZone: "Indian/Mauritius" },
  { aliases: ["le caire", "cairo", "alexandrie", "egypte", "egypt"], labelFr: "Égypte", labelEn: "Egypt", timeZone: "Africa/Cairo" },
  { aliases: ["johannesburg", "cape town", "le cap", "durban", "afrique du sud", "south africa"], labelFr: "Afrique du Sud", labelEn: "South Africa", timeZone: "Africa/Johannesburg" },
  { aliases: ["lagos", "abuja", "nigeria"], labelFr: "Nigeria", labelEn: "Nigeria", timeZone: "Africa/Lagos" },
  { aliases: ["nairobi", "mombasa", "kenya"], labelFr: "Kenya", labelEn: "Kenya", timeZone: "Africa/Nairobi" },

  // Asia & Middle East
  { aliases: ["bangkok", "phuket", "chiang mai", "pattaya", "koh samui", "krabi", "hua hin", "thailande", "thailand"], labelFr: "Thaïlande", labelEn: "Thailand", timeZone: "Asia/Bangkok" },
  { aliases: ["tokyo", "osaka", "kyoto", "yokohama", "nagoya", "sapporo", "fukuoka", "okinawa", "japon", "japan"], labelFr: "Japon", labelEn: "Japan", timeZone: "Asia/Tokyo" },
  { aliases: ["seoul", "busan", "incheon", "coree du sud", "coree", "south korea", "korea"], labelFr: "Corée du Sud", labelEn: "South Korea", timeZone: "Asia/Seoul" },
  { aliases: ["pekin", "beijing", "shanghai", "shenzhen", "canton", "guangzhou", "chengdu", "chine", "china"], labelFr: "Chine", labelEn: "China", timeZone: "Asia/Shanghai" },
  { aliases: ["taipei", "kaohsiung", "taiwan"], labelFr: "Taïwan", labelEn: "Taiwan", timeZone: "Asia/Taipei" },
  { aliases: ["hong kong", "hongkong"], labelFr: "Hong Kong", labelEn: "Hong Kong", timeZone: "Asia/Hong_Kong" },
  { aliases: ["singapour", "singapore"], labelFr: "Singapour", labelEn: "Singapore", timeZone: "Asia/Singapore" },
  { aliases: ["hanoi", "ho chi minh", "saigon", "da nang", "vietnam", "viet nam"], labelFr: "Viêt Nam", labelEn: "Vietnam", timeZone: "Asia/Ho_Chi_Minh" },
  { aliases: ["phnom penh", "siem reap", "cambodge", "cambodia"], labelFr: "Cambodge", labelEn: "Cambodia", timeZone: "Asia/Phnom_Penh" },
  { aliases: ["vientiane", "luang prabang", "laos"], labelFr: "Laos", labelEn: "Laos", timeZone: "Asia/Vientiane" },
  { aliases: ["bali", "denpasar", "ubud"], labelFr: "Bali, Indonésie", labelEn: "Bali, Indonesia", timeZone: "Asia/Makassar" },
  { aliases: ["jakarta", "indonesie", "indonesia"], labelFr: "Indonésie (Jakarta)", labelEn: "Indonesia (Jakarta)", timeZone: "Asia/Jakarta" },
  { aliases: ["kuala lumpur", "penang", "malaisie", "malaysia"], labelFr: "Malaisie", labelEn: "Malaysia", timeZone: "Asia/Kuala_Lumpur" },
  { aliases: ["manille", "manila", "cebu", "philippines"], labelFr: "Philippines", labelEn: "Philippines", timeZone: "Asia/Manila" },
  { aliases: ["mumbai", "bombay", "new delhi", "delhi", "bangalore", "bengaluru", "chennai", "hyderabad", "kolkata", "inde", "india"], labelFr: "Inde", labelEn: "India", timeZone: "Asia/Kolkata" },
  { aliases: ["karachi", "lahore", "islamabad", "pakistan"], labelFr: "Pakistan", labelEn: "Pakistan", timeZone: "Asia/Karachi" },
  { aliases: ["dubai", "abu dhabi", "abou dabi", "sharjah", "emirats arabes unis", "emirats", "uae", "united arab emirates"], labelFr: "Émirats arabes unis", labelEn: "United Arab Emirates", timeZone: "Asia/Dubai" },
  { aliases: ["riyad", "riyadh", "djeddah", "jeddah", "arabie saoudite", "saudi arabia"], labelFr: "Arabie saoudite", labelEn: "Saudi Arabia", timeZone: "Asia/Riyadh" },
  { aliases: ["doha", "qatar"], labelFr: "Qatar", labelEn: "Qatar", timeZone: "Asia/Qatar" },
  { aliases: ["tel aviv", "jerusalem", "haifa", "israel"], labelFr: "Israël", labelEn: "Israel", timeZone: "Asia/Jerusalem" },
  { aliases: ["amman", "jordanie", "jordan"], labelFr: "Jordanie", labelEn: "Jordan", timeZone: "Asia/Amman" },
  { aliases: ["beyrouth", "beirut", "liban", "lebanon"], labelFr: "Liban", labelEn: "Lebanon", timeZone: "Asia/Beirut" },

  // Latin America & Caribbean
  { aliases: ["cancun"], labelFr: "Cancún, Mexique", labelEn: "Cancún, Mexico", timeZone: "America/Cancun" },
  { aliases: ["mexico", "ciudad de mexico", "guadalajara", "monterrey", "mexique"], labelFr: "Mexique", labelEn: "Mexico", timeZone: "America/Mexico_City" },
  { aliases: ["sao paulo", "rio de janeiro", "brasilia", "bresil", "brazil"], labelFr: "Brésil", labelEn: "Brazil", timeZone: "America/Sao_Paulo", isMultiZoneCountryDefault: true },
  { aliases: ["buenos aires", "cordoba", "argentine", "argentina"], labelFr: "Argentine", labelEn: "Argentina", timeZone: "America/Argentina/Buenos_Aires" },
  { aliases: ["bogota", "medellin", "colombie", "colombia"], labelFr: "Colombie", labelEn: "Colombia", timeZone: "America/Bogota" },
  { aliases: ["santiago", "chili", "chile"], labelFr: "Chili", labelEn: "Chile", timeZone: "America/Santiago" },
  { aliases: ["lima", "cusco", "perou", "peru"], labelFr: "Pérou", labelEn: "Peru", timeZone: "America/Lima" },
  { aliases: ["havana", "la havane", "cuba"], labelFr: "Cuba", labelEn: "Cuba", timeZone: "America/Havana" },
  { aliases: ["saint domingue", "santo domingo", "punta cana", "republique dominicaine", "dominican republic"], labelFr: "République dominicaine", labelEn: "Dominican Republic", timeZone: "America/Santo_Domingo" },

  // Oceania
  { aliases: ["auckland", "wellington", "christchurch", "nouvelle zelande", "new zealand"], labelFr: "Nouvelle-Zélande", labelEn: "New Zealand", timeZone: "Pacific/Auckland" },
];

function normalizeForMatch(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’`´]/g, " ")
    .replace(/[^a-z0-9/+\s_-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function isValidIanaTimeZone(tz: string): boolean {
  if (!tz || typeof tz !== "string") return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function getSafeDeviceTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && isValidIanaTimeZone(tz)) return tz;
  } catch {
    // Ignore
  }
  return "UTC";
}

function findEntryInText(
  rawText: string,
  language: CompanionLanguage = "fr"
): { label: string; timeZone: string; isMultiZoneCountryDefault?: boolean } | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  // Direct IANA timezone string (e.g., "Asia/Bangkok", "America/New_York")
  const ianaMatch = trimmed.match(/\b([A-Za-z_]+\/[A-Za-z_]+(?:\/[A-Za-z_]+)?)\b/);
  if (ianaMatch?.[1] && isValidIanaTimeZone(ianaMatch[1])) {
    return {
      label: ianaMatch[1],
      timeZone: ianaMatch[1],
    };
  }

  const normalized = normalizeForMatch(trimmed);
  if (!normalized) return null;

  // Match aliases longest-first so specific cities/regions override broad country defaults
  let bestMatch: {
    aliasLen: number;
    entry: LocationZoneEntry;
  } | null = null;

  for (const entry of LOCATION_TIMEZONE_ENTRIES) {
    for (const alias of entry.aliases) {
      const normAlias = normalizeForMatch(alias);
      if (!normAlias) continue;
      const pattern = new RegExp(`(?:^|\\s|-)${escapeRegExp(normAlias)}(?:$|\\s|-)`, "i");
      if (pattern.test(normalized)) {
        if (!bestMatch || normAlias.length > bestMatch.aliasLen) {
          bestMatch = { aliasLen: normAlias.length, entry };
        }
      }
    }
  }

  if (!bestMatch) return null;
  const e = bestMatch.entry;
  return {
    label: language === "en" ? e.labelEn : e.labelFr,
    timeZone: e.timeZone,
    isMultiZoneCountryDefault: e.isMultiZoneCountryDefault,
  };
}

const RESIDENCE_CUE_RE =
  /\b(vit|vis|habite|habites|r[ée]side|demeure|install[ée]|d[ée]m[ée]nag[ée]|pays|ville|fuseau|heure\s+locale|chez\s+(?:lui|elle|moi|toi)|lives?|living|resides?|located|based\s+in|moved\s+to|home\s*town|country|city|timezone|time\s*zone)\b/i;

const NEGATED_RESIDENCE_RE =
  /\b(vacances|voyage|visit[ée]|r[êe]ve\s+d|aimerait\s+(?:aller|visiter)|souhaite\s+visiter|vacation|travel(?:ed|led|ing)?|visited|wants\s+to\s+visit|dream\s+of\s+visiting)\b/i;

export function extractUserLocationFromFacts(
  facts: Array<{ text: string } | string> | undefined,
  language: CompanionLanguage = "fr"
): UserLocationInfo | null {
  if (!Array.isArray(facts) || facts.length === 0) return null;

  const texts = facts
    .map((f) => (typeof f === "string" ? f : f?.text ?? "").trim())
    .filter(Boolean);

  // Pass 1 (newest first): facts with an explicit residence/location cue and no travel-only negation
  for (let i = texts.length - 1; i >= 0; i--) {
    const fact = texts[i];
    if (!RESIDENCE_CUE_RE.test(fact) || NEGATED_RESIDENCE_RE.test(fact)) {
      continue;
    }
    const found = findEntryInText(fact, language);
    if (found) {
      return {
        ...found,
        sourceFact: fact,
      };
    }
  }

  // Pass 2 (newest first): facts mentioning residence even if phrasing also mentions relocation/travel,
  // or user nationality/country origin phrasing like "L'utilisateur est en France" / "User is in Thailand"
  const USER_IN_LOCATION_RE =
    /\b(utilisateur|user|il|elle|est\s+(?:en|au|aux|[àa])|is\s+in|from)\b/i;
  for (let i = texts.length - 1; i >= 0; i--) {
    const fact = texts[i];
    if (!RESIDENCE_CUE_RE.test(fact) && !USER_IN_LOCATION_RE.test(fact)) {
      continue;
    }
    if (NEGATED_RESIDENCE_RE.test(fact)) continue;
    const found = findEntryInText(fact, language);
    if (found) {
      return {
        ...found,
        sourceFact: fact,
      };
    }
  }

  return null;
}

function getTimeZoneOffsetLabel(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "shortOffset",
    }).formatToParts(date);
    const tzPart = parts.find((p) => p.type === "timeZoneName")?.value;
    if (tzPart) {
      return tzPart.replace("GMT", "UTC");
    }
  } catch {
    // Ignore
  }
  return timeZone;
}

export function formatTimeForTimeZone(
  timeZone: string,
  locationLabel: string,
  options?: { isMultiZoneCountryDefault?: boolean; now?: Date }
): ResolvedTimeInfo {
  const now = options?.now ?? new Date();
  const safeTz = isValidIanaTimeZone(timeZone) ? timeZone : "UTC";

  const dateIso = new Intl.DateTimeFormat("en-CA", {
    timeZone: safeTz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);

  const time24 = new Intl.DateTimeFormat("en-GB", {
    timeZone: safeTz,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(now);

  const timeWithSeconds = new Intl.DateTimeFormat("en-GB", {
    timeZone: safeTz,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(now);

  const weekdayFr = new Intl.DateTimeFormat("fr-FR", {
    timeZone: safeTz,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(now);

  const weekdayEn = new Intl.DateTimeFormat("en-US", {
    timeZone: safeTz,
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(now);

  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: safeTz,
    weekday: "long",
  }).format(now);

  const utcOffset = getTimeZoneOffsetLabel(now, safeTz);
  const label = locationLabel || safeTz;

  const [hh, mm] = time24.split(":");
  const hourFr = `${Number(hh)}h${mm}`;

  const formattedFr = `${hourFr} (${time24}), le ${weekdayFr} [${label} — ${safeTz}, ${utcOffset}]`;
  const formattedEn = `${time24} on ${weekdayEn} [${label} — ${safeTz}, ${utcOffset}]`;

  return {
    ok: true,
    locationLabel: label,
    timeZone: safeTz,
    dateIso,
    weekday,
    time24,
    timeWithSeconds,
    utcOffset,
    formattedFr,
    formattedEn,
    isMultiZoneCountryDefault: options?.isMultiZoneCountryDefault,
  };
}

const HOME_QUERY_RE =
  /^(?:|chez\s+moi|mon\s+pays|ma\s+ville|ici|maintenant|l[àa]\s+o[ùu]\s+je\s+vis|home|my\s+country|my\s+city|my\s+place|where\s+i\s+live|user(?:_|\s*)location|local|current)$/i;

export function resolveTimeForLocation(
  locationQuery?: string,
  options?: {
    language?: CompanionLanguage;
    facts?: Array<{ text: string } | string>;
    fallbackTimeZone?: string;
    fallbackLocationLabel?: string;
  }
): ResolvedTimeInfo {
  const lang: CompanionLanguage = options?.language === "en" ? "en" : "fr";
  const rawQuery = (locationQuery || "").trim();

  if (!rawQuery || HOME_QUERY_RE.test(normalizeForMatch(rawQuery))) {
    const memorized = extractUserLocationFromFacts(options?.facts, lang);
    if (memorized) {
      return formatTimeForTimeZone(memorized.timeZone, memorized.label, {
        isMultiZoneCountryDefault: memorized.isMultiZoneCountryDefault,
      });
    }
    const fallbackTz =
      options?.fallbackTimeZone && isValidIanaTimeZone(options.fallbackTimeZone)
        ? options.fallbackTimeZone
        : getSafeDeviceTimeZone();
    const fallbackLabel =
      options?.fallbackLocationLabel ||
      (lang === "en" ? "User local timezone" : "Fuseau horaire local de l'utilisateur");
    return formatTimeForTimeZone(fallbackTz, fallbackLabel);
  }

  const matched = findEntryInText(rawQuery, lang);
  if (matched) {
    return formatTimeForTimeZone(matched.timeZone, matched.label, {
      isMultiZoneCountryDefault: matched.isMultiZoneCountryDefault,
    });
  }

  // Fallback check if location query contains phrases like "chez l'utilisateur"
  if (/\b(chez|utilisateur|user|home|local|moi)\b/i.test(rawQuery)) {
    const memorized = extractUserLocationFromFacts(options?.facts, lang);
    if (memorized) {
      return formatTimeForTimeZone(memorized.timeZone, memorized.label, {
        isMultiZoneCountryDefault: memorized.isMultiZoneCountryDefault,
      });
    }
  }

  const fallbackTz =
    options?.fallbackTimeZone && isValidIanaTimeZone(options.fallbackTimeZone)
      ? options.fallbackTimeZone
      : getSafeDeviceTimeZone();
  return {
    ...formatTimeForTimeZone(
      fallbackTz,
      options?.fallbackLocationLabel || fallbackTz
    ),
    ok: false,
    error:
      lang === "en"
        ? `Could not resolve timezone for "${rawQuery}".`
        : `Impossible de déterminer le fuseau horaire pour « ${rawQuery} ».`,
  };
}

export async function resolveTimeForLocationAsync(
  locationQuery?: string,
  options?: {
    language?: CompanionLanguage;
    facts?: Array<{ text: string } | string>;
    fallbackTimeZone?: string;
    fallbackLocationLabel?: string;
  }
): Promise<ResolvedTimeInfo> {
  const syncResult = resolveTimeForLocation(locationQuery, options);
  if (syncResult.ok) return syncResult;

  const cleanQuery = (locationQuery || "").trim();
  if (!cleanQuery) return syncResult;

  const lang: CompanionLanguage = options?.language === "en" ? "en" : "fr";
  try {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cleanQuery)}&count=1&language=${lang}&format=json`;
    const res = await fetch(url, { signal: AbortSignal.timeout(2600) });
    if (res.ok) {
      const json = (await res.json()) as {
        results?: Array<{
          name?: string;
          country?: string;
          timezone?: string;
        }>;
      };
      const first = json.results?.[0];
      if (first?.timezone && isValidIanaTimeZone(first.timezone)) {
        const label = first.country
          ? `${first.name || cleanQuery}, ${first.country}`
          : first.name || cleanQuery;
        return formatTimeForTimeZone(first.timezone, label);
      }
    }
  } catch {
    // Fallback to sync result
  }
  return syncResult;
}

/**
 * Generates a fresh, live clock block anchored to the real UTC time, the host
 * device's local timezone, and the user's memorized residence country/city if known.
 */
export function buildLiveTimeContextBlock(
  language: CompanionLanguage,
  facts?: Array<{ text: string } | string>,
  options?: { clientTimeZone?: string }
): string {
  const now = new Date();
  const utcInfo = formatTimeForTimeZone("UTC", "UTC", { now });
  const deviceTz =
    options?.clientTimeZone && isValidIanaTimeZone(options.clientTimeZone)
      ? options.clientTimeZone
      : getSafeDeviceTimeZone();
  const deviceInfo = formatTimeForTimeZone(deviceTz, deviceTz, { now });
  const userLoc = extractUserLocationFromFacts(facts, language);
  const userLocInfo = userLoc
    ? formatTimeForTimeZone(userLoc.timeZone, userLoc.label, {
        isMultiZoneCountryDefault: userLoc.isMultiZoneCountryDefault,
        now,
      })
    : null;

  if (language === "en") {
    const lines = [
      `[LIVE CLOCK & TIMEZONE REFERENCE]`,
      `- Current UTC date & time: ${utcInfo.dateIso} ${utcInfo.time24} UTC.`,
      `- Host device timezone (${deviceInfo.timeZone}, ${deviceInfo.utcOffset}): ${deviceInfo.time24} (${deviceInfo.dateIso}).`,
    ];
    if (userLocInfo) {
      lines.push(
        `- User's memorized location (${userLocInfo.locationLabel} — ${userLocInfo.timeZone}, ${userLocInfo.utcOffset}): ${userLocInfo.formattedEn}.${
          userLocInfo.isMultiZoneCountryDefault
            ? " (Note: multiple timezones exist in this country; clarify the user's city if needed.)"
            : ""
        }`
      );
    }
    lines.push(
      `- Rule: NEVER guess or invent the time. Always state the exact live time from this reference (adding elapsed minutes if a call continues) or call \`get_current_time\` when available.`
    );
    return lines.join("\n");
  }

  const lines = [
    `[HORLOGE EN DIRECT ET FUSEAU HORAIRE]`,
    `- Date et heure UTC actuelles : ${utcInfo.dateIso} à ${utcInfo.time24} UTC.`,
    `- Heure locale de l'appareil (${deviceInfo.timeZone}, ${deviceInfo.utcOffset}) : ${deviceInfo.formattedFr}.`,
  ];
  if (userLocInfo) {
    lines.push(
      `- Pays / ville mémorisé(e) où vit l'utilisateur (${userLocInfo.locationLabel} — ${userLocInfo.timeZone}, ${userLocInfo.utcOffset}) : ${userLocInfo.formattedFr}.${
        userLocInfo.isMultiZoneCountryDefault
          ? " (Note : ce pays couvre plusieurs fuseaux horaires ; précise-le si sa ville exacte n'est pas enregistrée.)"
          : ""
      }`
    );
  }
  lines.push(
    `- Règle impérative : N'invente JAMAIS l'heure. Donne toujours l'heure exacte issue de cette horloge en direct (ou appelle \`get_current_time\` si disponible en session vocale).`
  );
  return lines.join("\n");
}

export function buildGetCurrentTimeTool(TypeEnum: typeof Type): FunctionDeclaration {
  return {
    name: "get_current_time",
    description:
      "Get the exact real-time current local time and date for the user's memorized country/city ('user_location' / 'chez moi') or for any specified city, country, or IANA timezone. Always call this tool whenever the user asks what time it is or asks for the current date/time anywhere.",
    parameters: {
      type: TypeEnum.OBJECT,
      properties: {
        location: {
          type: TypeEnum.STRING,
          description:
            "City, country, or IANA timezone (e.g. 'Thailand', 'Paris', 'Montreal', 'Asia/Tokyo'). Pass 'user_location' or omit when the user asks what time it is where they live.",
        },
      },
    },
  };
}
