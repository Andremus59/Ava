const { app, BrowserWindow, desktopCapturer, ipcMain, screen, session } = require("electron");
const fs = require("fs");
const path = require("path");
const iconPath = path.join(__dirname, "..", "src", "assets", "images", "icon.ico");

const {
  safeReadJsonWithBackup,
  safeAtomicWriteJson,
  compileSessionExchangesWithGemini,
  reconcilePersistenceStore,
} = require("./sessionCompiler.cjs");

let mainWindow = null;

function getPersistenceFilePath() {
  const userDataDir = app.getPath("userData");
  return path.join(userDataDir, "ava-persistence.json");
}

function readPersistenceStore() {
  return safeReadJsonWithBackup(getPersistenceFilePath());
}

function writePersistenceStore(patch) {
  try {
    if (!patch || typeof patch !== "object") return false;
    const filePath = getPersistenceFilePath();
    const current = readPersistenceStore();
    const merged = { ...current, ...patch };
    return safeAtomicWriteJson(filePath, merged);
  } catch (err) {
    console.error("Erreur écriture mémoire Electron:", err);
    return false;
  }
}

let hasLoggedStartupMemory = false;

function reconcilePersistenceOnStartup() {
  try {
    const filePath = getPersistenceFilePath();
    const current = readPersistenceStore();
    const reconciled = reconcilePersistenceStore(current);
    if (reconciled.changed) {
      safeAtomicWriteJson(filePath, reconciled.store);
    }
  } catch (err) {
    console.error("Erreur réconciliation mémoire au démarrage:", err);
  }
}

function logStartupPersistedMemory() {
  if (hasLoggedStartupMemory) return null;
  hasLoggedStartupMemory = true;
  try {
    const filePath = getPersistenceFilePath();
    const loadedStore = readPersistenceStore();
    const facts = Array.isArray(loadedStore?.memory?.facts)
      ? loadedStore.memory.facts
      : [];
    const sessions = Array.isArray(loadedStore?.memory?.sessions)
      ? loadedStore.memory.sessions
      : [];
    const transcripts = Array.isArray(loadedStore?.transcripts)
      ? loadedStore.transcripts
      : [];

    console.log("[Ava Electron] Mémoire persistante lue au démarrage :", {
      fichier: filePath,
      faitsCount: facts.length,
      faits: facts.map((f) => ({
        id: f.id,
        text: f.text,
        createdAt: f.createdAt,
      })),
      resumesCount: sessions.length,
      resumes: sessions.map((s) => ({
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
      lastExtractedMessageId: loadedStore?.lastExtractedMessageId ?? null,
      activeSessionId: loadedStore?.activeSessionId ?? null,
      updatedAt: loadedStore?.updatedAt ?? null,
    });
    return loadedStore;
  } catch (err) {
    console.error(
      "[Ava Electron] Erreur lecture mémoire persistante au démarrage :",
      err
    );
    return null;
  }
}

function readLocalEnvGeminiKey() {
  const direct =
    process.env.VITE_GEMINI_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.API_KEY ||
    "";
  if (direct && direct !== "MY_GEMINI_API_KEY") {
    return String(direct).trim();
  }
  const candidates = [
    path.join(__dirname, "../.env.local"),
    path.join(__dirname, "../.env"),
    path.join(process.cwd(), ".env.local"),
    path.join(process.cwd(), ".env"),
  ];
  for (const envPath of candidates) {
    try {
      if (!fs.existsSync(envPath)) continue;
      const content = fs.readFileSync(envPath, "utf8");
      for (const keyName of ["VITE_GEMINI_API_KEY", "GEMINI_API_KEY", "API_KEY"]) {
        const match = content.match(
          new RegExp(`^\\s*${keyName}\\s*=\\s*(.+?)\\s*$`, "m")
        );
        if (match && match[1]) {
          const cleaned = match[1].replace(/^["']|["']$/g, "").trim();
          if (cleaned && cleaned !== "MY_GEMINI_API_KEY") {
            return cleaned;
          }
        }
      }
    } catch {
      // Ignore unreadable env file
    }
  }
  return "";
}

function resolveInitialWindowBounds() {
  const DEFAULT_WIDTH = 420;
  const DEFAULT_HEIGHT = 620;
  const MIN_WIDTH = 300;
  const MIN_HEIGHT = 380;

  try {
    const saved = readPersistenceStore()?.windowBounds;
    if (saved && typeof saved === "object") {
      const width = Math.max(MIN_WIDTH, Math.round(Number(saved.width) || DEFAULT_WIDTH));
      const height = Math.max(MIN_HEIGHT, Math.round(Number(saved.height) || DEFAULT_HEIGHT));
      const hasPos = Number.isFinite(saved.x) && Number.isFinite(saved.y);
      if (hasPos) {
        const x = Math.round(Number(saved.x));
        const y = Math.round(Number(saved.y));
        const display = screen.getDisplayMatching({ x, y, width, height });
        const area = display?.workArea;
        if (area) {
          const clampedWidth = Math.min(width, area.width);
          const clampedHeight = Math.min(height, area.height);
          const clampedX = Math.max(area.x, Math.min(x, area.x + area.width - 120));
          const clampedY = Math.max(area.y, Math.min(y, area.y + area.height - 120));
          return { x: clampedX, y: clampedY, width: clampedWidth, height: clampedHeight };
        }
        return { x, y, width, height };
      }
      return { width, height };
    }
  } catch {
    // Fallback to default window size
  }
  return { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT };
}

function createWindow() {
  const initialBounds = resolveInitialWindowBounds();

  mainWindow = new BrowserWindow({
    ...initialBounds,
    minWidth: 300,
    minHeight: 380,
    frame: false,
    transparent: true,
    hasShadow: false,
    alwaysOnTop: true,
    resizable: true,
    maximizable: false,
    backgroundColor: "#00000000",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
   icon: iconPath,
  });

  // Autorise le microphone et le partage d'écran
  session.defaultSession.setPermissionRequestHandler(
    (_webContents, permission, callback) => {
      if (permission === "media" || permission === "display-capture") {
        return callback(true);
      }
      callback(false);
    }
  );

  // Fournit l'écran où se trouve l'application lorsque getDisplayMedia() est appelé dans Electron
  session.defaultSession.setDisplayMediaRequestHandler(
    async (request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({
          types: ["screen"],
          thumbnailSize: { width: 0, height: 0 },
        });
        if (!sources || sources.length === 0) {
          return callback({});
        }

        let targetSource = sources[0];
        try {
          const targetDisplay =
            mainWindow && !mainWindow.isDestroyed()
              ? screen.getDisplayMatching(mainWindow.getBounds())
              : screen.getPrimaryDisplay();
          const matched = sources.find(
            (src) =>
              src.display_id &&
              String(src.display_id) === String(targetDisplay.id)
          );
          if (matched) {
            targetSource = matched;
          }
        } catch {
          // Fallback to primary source[0]
        }

        if (request?.audioRequested) {
          try {
            callback({ video: targetSource, audio: "loopback" });
            return;
          } catch {
            // Fallback to video-only below
          }
        }
        callback({ video: targetSource });
      } catch (err) {
        console.error("Erreur desktopCapturer:", err);
        callback({});
      }
    }
  );

  // Clic-à-travers par défaut au démarrage (forward: true détecte le survol)
  mainWindow.setIgnoreMouseEvents(true, { forward: true });

  // Sauvegarde automatique des dimensions et position de la fenêtre
  let boundsSaveTimer = null;
  const scheduleBoundsSave = () => {
    if (boundsSaveTimer) clearTimeout(boundsSaveTimer);
    boundsSaveTimer = setTimeout(() => {
      boundsSaveTimer = null;
      if (mainWindow && !mainWindow.isDestroyed()) {
        writePersistenceStore({ windowBounds: mainWindow.getBounds() });
      }
    }, 350);
  };
  mainWindow.on("resized", scheduleBoundsSave);
  mainWindow.on("moved", scheduleBoundsSave);

  // Compile et sauvegarde automatiquement les échanges non compilés à la fermeture
  let isClosingSafely = false;
  let closeInFlight = false;
  mainWindow.on("close", (event) => {
    if (isClosingSafely) return;
    event.preventDefault();
    if (closeInFlight) return;
    closeInFlight = true;
    if (boundsSaveTimer) {
      clearTimeout(boundsSaveTimer);
      boundsSaveTimer = null;
    }

    const targetWin = mainWindow;
    const latestBounds =
      targetWin && !targetWin.isDestroyed() ? targetWin.getBounds() : undefined;
    let snapshotResolved = false;

    const finalizeAndClose = async (snapshot) => {
      try {
        const current = readPersistenceStore();
        const merged =
          snapshot && typeof snapshot === "object"
            ? { ...current, ...snapshot }
            : current;

        const settings =
          merged.settings && typeof merged.settings === "object"
            ? merged.settings
            : {};
        const compiled = await compileSessionExchangesWithGemini({
          apiKey: readLocalEnvGeminiKey(),
          transcripts: merged.transcripts || [],
          existingMemory: merged.memory || { facts: [], sessions: [] },
          lastExtractedMessageId: merged.lastExtractedMessageId || null,
          companionName: settings.name || "Clara",
          language: settings.language === "en" ? "en" : "fr",
          updateSessionId: merged.activeSessionId || null,
          timeoutMs: 2200,
        });

        safeAtomicWriteJson(getPersistenceFilePath(), {
          ...merged,
          ...(latestBounds ? { windowBounds: latestBounds } : {}),
          memory: compiled.memory,
          transcripts: compiled.transcripts,
          lastExtractedMessageId: compiled.lastExtractedMessageId,
          activeSessionId: compiled.sessionId || merged.activeSessionId || null,
          updatedAt: new Date().toISOString(),
        });
      } catch (err) {
        console.error("Erreur compilation mémoire à la fermeture:", err);
      } finally {
        isClosingSafely = true;
        if (targetWin && !targetWin.isDestroyed()) {
          targetWin.close();
        }
      }
    };

    const snapshotTimeout = setTimeout(() => {
      if (snapshotResolved) return;
      snapshotResolved = true;
      ipcMain.removeListener("session:close-snapshot", onSnapshot);
      void finalizeAndClose(null);
    }, 900);

    const onSnapshot = (_ipcEvent, payload) => {
      if (snapshotResolved) return;
      snapshotResolved = true;
      clearTimeout(snapshotTimeout);
      ipcMain.removeListener("session:close-snapshot", onSnapshot);
      void finalizeAndClose(payload);
    };

    ipcMain.on("session:close-snapshot", onSnapshot);

    try {
      if (
        targetWin &&
        !targetWin.isDestroyed() &&
        !targetWin.webContents.isDestroyed()
      ) {
        targetWin.webContents.send("session:prepare-close");
      } else {
        clearTimeout(snapshotTimeout);
        snapshotResolved = true;
        ipcMain.removeListener("session:close-snapshot", onSnapshot);
        void finalizeAndClose(null);
      }
    } catch {
      clearTimeout(snapshotTimeout);
      snapshotResolved = true;
      ipcMain.removeListener("session:close-snapshot", onSnapshot);
      void finalizeAndClose(null);
    }
  });

  // Charge l'interface compilée avec ?overlay=1
  mainWindow.loadFile(path.join(__dirname, "../dist/index.html"), {
    query: { overlay: "1" },
  });
}

// Persistance disque fiable sous Windows (%APPDATA%/.../ava-persistence.json)
ipcMain.on("storage:load-sync", (event) => {
  event.returnValue = readPersistenceStore();
});

ipcMain.on("storage:save", (_event, patch) => {
  writePersistenceStore(patch);
});

ipcMain.on("storage:save-sync", (event, patch) => {
  event.returnValue = writePersistenceStore(patch);
});

ipcMain.on("env:get-local-gemini-key-sync", (event) => {
  event.returnValue = readLocalEnvGeminiKey();
});

// Gestion du survol (clic-à-travers vs zones interactives)
ipcMain.on("set-ignore-mouse-events", (event, ignore, options) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return;
  if (ignore) {
    win.setIgnoreMouseEvents(true, options || { forward: true });
  } else {
    win.setIgnoreMouseEvents(false);
  }
});

// Déplacement relatif de la fenêtre
ipcMain.on("move-window", (event, deltaX, deltaY) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return;
  const [x, y] = win.getPosition();
  win.setPosition(
    Math.round(x + Number(deltaX || 0)),
    Math.round(y + Number(deltaY || 0))
  );
});

// Déplacement absolu de la fenêtre
ipcMain.on("set-window-position", (event, x, y) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) return;
  win.setPosition(Math.round(Number(x || 0)), Math.round(Number(y || 0)));
});

// Lecture & mise à jour des dimensions/position de la fenêtre (redimensionnement frameless Windows)
ipcMain.on("get-window-bounds-sync", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed()) {
    event.returnValue = null;
    return;
  }
  event.returnValue = win.getBounds();
});

ipcMain.on("set-window-bounds", (event, rawBounds) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed() || !rawBounds || typeof rawBounds !== "object") {
    return;
  }
  const current = win.getBounds();
  const width = Math.max(300, Math.round(Number(rawBounds.width ?? current.width)));
  const height = Math.max(380, Math.round(Number(rawBounds.height ?? current.height)));
  const x = Number.isFinite(rawBounds.x) ? Math.round(Number(rawBounds.x)) : current.x;
  const y = Number.isFinite(rawBounds.y) ? Math.round(Number(rawBounds.y)) : current.y;
  win.setBounds({ x, y, width, height });
});

const ELECTRON_WEATHER_RE =
  /\b(m[eé]t[eé]o|weather|temp[eé]rature|forecast|pr[eé]visions?|quel temps|pluie|rain|soleil|neige|snow|wind|vent)\b/i;

const ELECTRON_GENERAL_NEWS_ONLY_WORDS = new Set([
  "actualite", "actualites", "actualité", "actualités", "actu", "actus",
  "info", "infos", "information", "informations", "nouvelle", "nouvelles",
  "news", "headline", "headlines", "dernier", "derniere", "derniers", "dernieres",
  "dernière", "dernières", "recent", "recente", "recents", "recentes",
  "récent", "récente", "récents", "récentes", "latest", "breaking",
  "jour", "aujourd", "hui", "aujourdhui", "today", "monde", "world",
  "france", "direct", "live", "du", "de", "la", "le", "les", "des",
  "quelles", "quels", "quelle", "quel", "sont", "est", "moi", "donne", "dis"
]);

const ELECTRON_SEARCH_STOPWORDS = new Set([
  "est", "ce", "que", "tu", "sais", "combien", "de", "du", "des", "un", "une", "le", "la", "les",
  "il", "elle", "on", "nous", "vous", "ils", "elles", "y", "a", "au", "aux", "dans", "sur", "sous",
  "avec", "sans", "pour", "par", "en", "et", "ou", "ni", "mais", "donc", "car", "qui", "quoi",
  "dont", "où", "quand", "comment", "pourquoi", "quel", "quelle", "quels", "quelles",
  "mon", "ma", "mes", "ton", "ta", "tes", "son", "sa", "ses", "notre", "votre", "leur",
  "s", "l", "d", "j", "m", "t", "n", "c", "qu", "te", "me", "se", "si", "plait", "plaît",
  "peux", "pourrais", "veux", "voudrais", "dis", "donne", "moi", "stp", "svp", "fai", "fais",
  "the", "a", "an", "is", "are", "was", "were", "be", "been", "do", "does", "did", "can", "could",
  "would", "should", "what", "which", "who", "whom", "whose", "when", "where", "why", "how",
  "in", "on", "at", "by", "for", "with", "about", "against", "between", "into", "through",
  "to", "from", "of", "and", "or", "but", "you", "your", "me", "my", "there", "here", "many", "much",
  "actualite", "actualites", "actualité", "actualités", "actu", "info", "infos", "nouvelle", "nouvelles",
  "dernier", "dernière", "derniers", "dernières", "récent", "récente", "récents", "récentes",
  "news", "latest", "recent", "today", "aujourd", "hui", "aujourdhui"
]);

function decodeSearchEntities(raw) {
  return String(raw || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getSafeDomain(uri) {
  try {
    return new URL(uri).hostname.replace(/^www\./, "");
  } catch {
    return uri;
  }
}

function unwrapBingNewsUrl(rawLink) {
  try {
    const u = new URL(rawLink);
    const target = u.searchParams.get("url");
    if (target && (target.startsWith("https://") || target.startsWith("http://"))) {
      return target;
    }
  } catch {
    // Keep original
  }
  return rawLink;
}

function isElectronGreeting(rawPrompt) {
  const normalized = String(rawPrompt || "")
    .toLowerCase()
    .replace(/['’`´?!.,:;]/g, " ")
    .replace(
      /\b(bonjour|bonsoir|salut|coucou|hey|hello|hi|yo|merci|beaucoup|thanks|thank|you|ok|okay|d accord|super|cool|genial|génial|parfait|au revoir|bye|bonne nuit|clara|ava|comment|vas|tu|va|ca|ça|allez|vous|aujourd|hui|how|are|doing|today)\b/g,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();
  return normalized.length === 0;
}

function cleanElectronSearchQuery(rawPrompt) {
  const cleaned = String(rawPrompt || "")
    .replace(
      /^(peux-tu|est-ce que tu peux|pourrais-tu|fais une?|cherche|recherche|trouve|regarde|v[ée]rifie|dis-moi|donne-moi|raconte-moi|me donner|me dire|can you|could you|please|search|look up|find|check|tell me|give me)\b[:,.\s-]*/i,
      ""
    )
    .replace(
      /^(quel(?:le)?s?\s+(?:est|sont)\s+|qu'est-ce que\s+|what(?:'s| is| are)\s+|une?\s+|des\s+|les?\s+|la\s+|the\s+|an?\s+)/i,
      ""
    )
    .replace(/^(?:me\s+(?:donner|dire|trouver|chercher)\s+|les?\s+|la\s+|l'|du\s+|de\s+la\s+|des\s+|the\s+)/i, "")
    .replace(
      /\b(sur internet|sur le web|sur google|en ligne|aujourd['’ ]?hui|en ce moment|maintenant|on the web|on google|online|today|right now|please|stp|s'il te pla[îi]t)\b/gi,
      " "
    )
    .replace(/[?!.]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  const candidate = cleaned.length >= 2 ? cleaned : String(rawPrompt || "").trim();
  return candidate.slice(0, 140);
}

function extractElectronCoreKeywords(query) {
  const words = String(query || "")
    .toLowerCase()
    .replace(/['’`´]/g, " ")
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !ELECTRON_SEARCH_STOPWORDS.has(w));
  return words.slice(0, 5).join(" ");
}

function isGeneralNewsHeadlineQuery(rawPrompt, cleanedQuery) {
  const tokens = `${rawPrompt} ${cleanedQuery}`
    .toLowerCase()
    .replace(/['’`´?!.,:;]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  if (tokens.length === 0) return false;
  const hasNewsSignal = tokens.some((w) =>
    ["actualite", "actualites", "actualité", "actualités", "actu", "actus", "info", "infos", "nouvelle", "nouvelles", "news", "headlines", "titre", "titres"].includes(w)
  );
  if (!hasNewsSignal) return false;
  const specificTokens = tokens.filter(
    (w) => !ELECTRON_GENERAL_NEWS_ONLY_WORDS.has(w) && !ELECTRON_SEARCH_STOPWORDS.has(w)
  );
  return specificTokens.length === 0;
}

function extractElectronCityCandidate(rawPrompt) {
  const normalizedPrompt = String(rawPrompt || "")
    .replace(/\b(aujourd['’ ]?hui|demain|ce soir|ce matin|cette semaine|en ce moment|maintenant|actuellement|today|tomorrow|tonight|right now|now|currently|s'il te pla[îi]t|stp|please)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  const prepMatch = normalizedPrompt.match(
    /(?:^|[\s'’.,?!:;])(?:[àa]|in|at|for|pour|sur|de|du|des|of)\s+([A-ZÀ-ÖØ-Ýa-zà-öø-ÿ][A-ZÀ-ÖØ-Ýa-zà-öø-ÿ' -]{1,34})(?=$|[\s?!.,:;])/i
  );
  if (prepMatch?.[1]) {
    const cleaned = prepMatch[1]
      .replace(/\b(weather|m[eé]t[eé]o|temps|climat|france)\b/gi, "")
      .replace(/[-'\s]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned.length >= 2) return cleaned;
  }

  const capMatch = normalizedPrompt.match(
    /(?:^|[\s'’.,?!:;])([A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ' -]{2,26}(?:\s+[A-ZÀ-ÖØ-Ý][a-zà-öø-ÿ' -]{2,20})?)(?=$|[\s?!.,:;])/
  );
  if (capMatch?.[1]) {
    const word = capMatch[1].replace(/\s+/g, " ").trim();
    if (
      word.length >= 2 &&
      !/^(Quel|Quelle|Quels|Quelles|What|How|Tell|M[eé]t[eé]o|Weather|Dis|Donne|Peux)$/i.test(word)
    ) {
      return word;
    }
  }
  return null;
}

function describeElectronWeatherCode(code, lang) {
  const isEn = lang === "en";
  if (code === 0) return isEn ? "Clear sky" : "Ciel dégagé";
  if (code <= 3) return isEn ? "Partly cloudy" : "Partiellement nuageux";
  if (code <= 48) return isEn ? "Foggy" : "Brouillard";
  if (code <= 57) return isEn ? "Drizzle" : "Bruine";
  if (code <= 67) return isEn ? "Rain" : "Pluie";
  if (code <= 77) return isEn ? "Snow" : "Neige";
  if (code <= 82) return isEn ? "Rain showers" : "Averses";
  if (code <= 86) return isEn ? "Snow showers" : "Averses de neige";
  if (code >= 95) return isEn ? "Thunderstorm" : "Orage";
  return "Variable";
}

async function fetchElectronOpenMeteo(rawPrompt, lang) {
  if (!ELECTRON_WEATHER_RE.test(rawPrompt)) return [];
  const city = extractElectronCityCandidate(rawPrompt);
  if (!city) return [];

  try {
    const geoRes = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=${lang}&format=json`,
      { signal: AbortSignal.timeout(3500) }
    );
    if (!geoRes.ok) return [];
    const geoData = await geoRes.json();
    const place = geoData?.results?.[0];
    if (!place) return [];

    const wxRes = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=2`,
      { signal: AbortSignal.timeout(3500) }
    );
    if (!wxRes.ok) return [];
    const wx = await wxRes.json();
    const cur = wx.current;
    if (!cur || typeof cur.temperature_2m !== "number") return [];

    const cond = describeElectronWeatherCode(cur.weather_code ?? 0, lang);
    const min0 = wx.daily?.temperature_2m_min?.[0];
    const max0 = wx.daily?.temperature_2m_max?.[0];
    const rain0 = wx.daily?.precipitation_probability_max?.[0];
    const placeLabel = place.country ? `${place.name}, ${place.country}` : place.name;

    const snippet =
      lang === "fr"
        ? `Météo actuelle à ${placeLabel} : ${cur.temperature_2m}°C (ressenti ${cur.apparent_temperature ?? cur.temperature_2m}°C), ${cond}, vent ${cur.wind_speed_10m ?? 0} km/h. Aujourd'hui : min ${min0 ?? "?"}°C / max ${max0 ?? "?"}°C, risque de pluie ${rain0 ?? 0}%.`
        : `Current weather in ${placeLabel}: ${cur.temperature_2m}°C (feels like ${cur.apparent_temperature ?? cur.temperature_2m}°C), ${cond}, wind ${cur.wind_speed_10m ?? 0} km/h. Today: min ${min0 ?? "?"}°C / max ${max0 ?? "?"}°C, rain chance ${rain0 ?? 0}%.`;

    return [
      {
        title: lang === "fr" ? `Météo ${placeLabel}` : `Weather ${placeLabel}`,
        uri: "https://open-meteo.com/",
        domain: "open-meteo.com",
        snippet,
      },
    ];
  } catch (err) {
    console.error("Erreur Open-Meteo:", err);
    return [];
  }
}

async function fetchElectronBingNews(query, lang, isTopHeadlines) {
  try {
    const mkt = lang === "fr" ? "fr-FR" : "en-US";
    const url = isTopHeadlines
      ? `https://www.bing.com/news/search?q=&format=rss&mkt=${mkt}`
      : `https://www.bing.com/news/search?q=${encodeURIComponent(query)}&format=rss&mkt=${mkt}`;
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 5);
    const out = [];
    for (const match of items) {
      const block = match[1];
      const title = decodeSearchEntities((block.match(/<title>([\s\S]*?)<\/title>/) || [])[1]);
      const rawLink = decodeSearchEntities((block.match(/<link>([\s\S]*?)<\/link>/) || [])[1]);
      const uri = unwrapBingNewsUrl(rawLink);
      const desc = decodeSearchEntities((block.match(/<description>([\s\S]*?)<\/description>/) || [])[1]);
      const pubDate = decodeSearchEntities((block.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1]);
      const publisher = decodeSearchEntities((block.match(/<News:Source>([\s\S]*?)<\/News:Source>/) || [])[1]);
      if (!title || !uri || (!uri.startsWith("https://") && !uri.startsWith("http://"))) continue;
      out.push({
        title,
        uri,
        domain: publisher || getSafeDomain(uri),
        snippet: desc ? `${desc.slice(0, 280)}${pubDate ? ` (${pubDate})` : ""}` : title,
      });
    }
    return out;
  } catch (err) {
    console.error("Erreur Bing News RSS:", err);
    return [];
  }
}

async function fetchElectronGoogleNews(query, lang, isTopHeadlines) {
  try {
    const hl = lang === "fr" ? "fr" : "en-US";
    const gl = lang === "fr" ? "FR" : "US";
    const ceid = lang === "fr" ? "FR:fr" : "US:en";
    const url = isTopHeadlines
      ? `https://news.google.com/rss?hl=${hl}&gl=${gl}&ceid=${ceid}`
      : `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=${hl}&gl=${gl}&ceid=${ceid}`;
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 5);
    const out = [];
    for (const match of items) {
      const block = match[1];
      const title = decodeSearchEntities((block.match(/<title>([\s\S]*?)<\/title>/) || [])[1]);
      const uri = decodeSearchEntities((block.match(/<link>([\s\S]*?)<\/link>/) || [])[1]);
      const pubDate = decodeSearchEntities((block.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1]);
      const publisher = decodeSearchEntities((block.match(/<source[^>]*>([\s\S]*?)<\/source>/) || [])[1]);
      if (!title || !uri || (!uri.startsWith("https://") && !uri.startsWith("http://"))) continue;
      const cleanTitle =
        publisher && title.endsWith(` - ${publisher}`)
          ? title.slice(0, -(` - ${publisher}`).length).trim()
          : title;
      out.push({
        title: cleanTitle || title,
        uri,
        domain: publisher || getSafeDomain(uri),
        snippet: pubDate ? `${cleanTitle || title} (${pubDate})` : (cleanTitle || title),
      });
    }
    return out;
  } catch (err) {
    console.error("Erreur Google News RSS:", err);
    return [];
  }
}

async function fetchElectronDdgInstant(query) {
  try {
    const res = await fetch(
      `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`,
      {
        headers: { "User-Agent": "ClaraDesktopCompanion/1.0" },
        signal: AbortSignal.timeout(3000),
      }
    );
    if (!res.ok) return [];
    const data = await res.json();
    const out = [];
    if (data?.AbstractText?.trim() && data?.AbstractURL?.startsWith("http")) {
      out.push({
        title: data.Heading || data.AbstractSource || "DuckDuckGo",
        uri: data.AbstractURL,
        domain: getSafeDomain(data.AbstractURL),
        snippet: data.AbstractText.trim().slice(0, 380),
      });
    } else if (data?.Answer?.trim()) {
      out.push({
        title: data.Heading || "DuckDuckGo",
        uri: `https://duckduckgo.com/?q=${encodeURIComponent(query)}`,
        domain: "duckduckgo.com",
        snippet: String(data.Answer).trim().slice(0, 300),
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchElectronWikipedia(query, lang) {
  try {
    const host = lang === "en" ? "en.wikipedia.org" : "fr.wikipedia.org";
    const url = `https://${host}/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=2&prop=extracts|info&inprop=url&exintro=1&explaintext=1&exsentences=3&format=json&origin=*`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": "AvaDesktopCompanion/1.0 (local-electron)",
        "Api-User-Agent": "AvaDesktopCompanion/1.0 (local-electron)",
      },
      signal: AbortSignal.timeout(3200),
    });
    if (!res.ok) return [];
    const json = await res.json();
    const pages = Object.values(json?.query?.pages || {}).sort(
      (a, b) => (a.index ?? 99) - (b.index ?? 99)
    );
    const out = [];
    for (const p of pages) {
      if (!p?.title || !p?.fullurl || !p?.extract?.trim()) continue;
      out.push({
        title: p.title,
        uri: p.fullurl,
        domain: getSafeDomain(p.fullurl),
        snippet: p.extract.trim().slice(0, 380),
      });
    }
    return out;
  } catch (err) {
    console.error("Erreur Wikipedia:", err);
    return [];
  }
}

// Recherche web côté Node.js (format exact attendu par clientWebSearch.ts)
ipcMain.handle("search-web", async (_event, rawPrompt, language = "fr") => {
  const input = String(rawPrompt || "").trim();
  if (!input || isElectronGreeting(input)) {
    return { ok: false, contextBlock: "", sources: [] };
  }

  const lang = language === "en" ? "en" : "fr";
  const cleanedQuery = cleanElectronSearchQuery(input);
  const coreKeywords = extractElectronCoreKeywords(cleanedQuery) || cleanedQuery;
  const isWeather = ELECTRON_WEATHER_RE.test(input);
  const isGeneralNews = isGeneralNewsHeadlineQuery(input, cleanedQuery);

  let combined = [];

  if (isWeather) {
    const [wx, bingNews] = await Promise.all([
      fetchElectronOpenMeteo(input, lang),
      fetchElectronBingNews(coreKeywords, lang, false),
    ]);
    combined = wx.length > 0 ? [...wx, ...bingNews.slice(0, 1)] : bingNews;
  } else if (isGeneralNews) {
    const [topGoogle, topBing] = await Promise.all([
      fetchElectronGoogleNews("", lang, true),
      fetchElectronBingNews("", lang, true),
    ]);
    combined = [...topGoogle, ...topBing];
  } else {
    const searchQ = coreKeywords || cleanedQuery;
    const [bingNews, googleNews, ddg] = await Promise.all([
      fetchElectronBingNews(searchQ, lang, false),
      fetchElectronGoogleNews(searchQ, lang, false),
      fetchElectronDdgInstant(searchQ),
    ]);
    combined = [...bingNews, ...googleNews, ...ddg];

    if (combined.length === 0 && cleanedQuery !== searchQ) {
      const [bingAlt, googleAlt] = await Promise.all([
        fetchElectronBingNews(cleanedQuery, lang, false),
        fetchElectronGoogleNews(cleanedQuery, lang, false),
      ]);
      combined = [...bingAlt, ...googleAlt];
    }

    if (combined.length < 2) {
      const wiki = await fetchElectronWikipedia(searchQ, lang);
      combined = [...combined, ...wiki];
    }
  }

  const seen = new Set();
  const deduped = [];
  for (const item of combined) {
    if (!item?.uri || seen.has(item.uri)) continue;
    seen.add(item.uri);
    deduped.push(item);
    if (deduped.length >= 6) break;
  }

  if (deduped.length === 0) {
    return { ok: false, contextBlock: "", sources: [] };
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const sources = deduped.map((item) => ({
    title: item.title,
    uri: item.uri,
    domain: item.domain || getSafeDomain(item.uri),
  }));

  const formattedLines = deduped.map(
    (item, idx) =>
      `[${idx + 1}] ${item.title}${item.domain ? ` (${item.domain})` : ""}\n${item.snippet}\nURL: ${item.uri}`
  );

  const displayQuery = isGeneralNews
    ? (lang === "fr" ? "Actualités du jour" : "Today's headlines")
    : (coreKeywords || cleanedQuery);

  const contextBlock =
    lang === "en"
      ? `[LIVE WEB SEARCH RESULTS — Date: ${todayIso} — Query: "${displayQuery}"]\nUse these verified real-time web results to answer concisely and naturally. Only report facts supported by these results; if they do not answer the specific question, say so honestly without inventing:\n${formattedLines.join("\n\n")}`
      : `[RÉSULTATS RECHERCHE WEB EN DIRECT — Date : ${todayIso} — Requête : "${displayQuery}"]\nAppuie-toi sur ces résultats web vérifiés en direct pour répondre de manière concise et naturelle. Ne rapporte que des faits étayés par ces résultats et, s'ils ne répondent pas exactement à la question, dis-le honnêtement sans inventer :\n${formattedLines.join("\n\n")}`;

  return {
    ok: true,
    contextBlock,
    sources,
  };
});

const IGNORED_PROACTIVE_WINDOWS = new Set([
  "",
  "task switching",
  "program manager",
  "windows input experience",
  "msctfime ui",
  "default ime",
  "nvidia geforce overlay",
  "amd software",
]);

ipcMain.handle("proactive:get-windows-snapshot", async () => {
  try {
    const sources = await desktopCapturer.getSources({
      types: ["window"],
      thumbnailSize: { width: 0, height: 0 },
    });
    const ownTitle =
      mainWindow && !mainWindow.isDestroyed()
        ? String(mainWindow.getTitle() || "").trim().toLowerCase()
        : "";
    const windows = [];
    const seen = new Set();
    for (const src of sources || []) {
      const name = String(src?.name || "").trim();
      const lower = name.toLowerCase();
      if (!name || IGNORED_PROACTIVE_WINDOWS.has(lower)) continue;
      if (ownTitle && lower === ownTitle) continue;
      if (seen.has(lower)) continue;
      seen.add(lower);
      windows.push({
        id: String(src.id || name),
        name: name.slice(0, 140),
      });
      if (windows.length >= 16) break;
    }
    return { ok: true, windows };
  } catch (err) {
    console.error("[Ava Proactif] Erreur lecture fenêtres Windows:", err);
    return { ok: false, windows: [] };
  }
});

app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");

app.whenReady().then(() => {
  reconcilePersistenceOnStartup();
  logStartupPersistedMemory();
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});