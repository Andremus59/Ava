const { app, BrowserWindow, desktopCapturer, ipcMain, session } = require("electron");
const fs = require("fs");
const path = require("path");

let mainWindow = null;

function getPersistenceFilePath() {
  const userDataDir = app.getPath("userData");
  return path.join(userDataDir, "ava-persistence.json");
}

function readPersistenceStore() {
  try {
    const filePath = getPersistenceFilePath();
    if (!fs.existsSync(filePath)) return {};
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (err) {
    console.error("Erreur lecture mémoire Electron:", err);
    return {};
  }
}

function writePersistenceStore(patch) {
  try {
    if (!patch || typeof patch !== "object") return false;
    const filePath = getPersistenceFilePath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const current = readPersistenceStore();
    const merged = { ...current, ...patch };
    const tmpPath = `${filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(merged, null, 2), "utf8");
    fs.renameSync(tmpPath, filePath);
    return true;
  } catch (err) {
    console.error("Erreur écriture mémoire Electron:", err);
    return false;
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

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 420,
    height: 620,
    frame: false,
    transparent: true,
    hasShadow: false,
    alwaysOnTop: true,
    resizable: true,
    backgroundColor: "#00000000",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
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

  // Fournit l'écran principal lorsque getDisplayMedia() est appelé dans Electron
  session.defaultSession.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({
          types: ["screen"],
        });
        if (!sources || sources.length === 0) {
          return callback({});
        }
        try {
          callback({ video: sources[0], audio: "loopback" });
        } catch {
          callback({ video: sources[0] });
        }
      } catch (err) {
        console.error("Erreur desktopCapturer:", err);
        callback({});
      }
    }
  );

  // Clic-à-travers par défaut au démarrage (forward: true détecte le survol)
  mainWindow.setIgnoreMouseEvents(true, { forward: true });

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

// Recherche web côté Node.js (format exact attendu par clientWebSearch.ts)
ipcMain.handle("search-web", async (_event, query, language = "fr") => {
  const cleanQuery = String(query || "").trim();
  if (!cleanQuery) return { ok: false, contextBlock: "", sources: [] };

  const lang = language === "en" ? "en" : "fr";
  const hl = lang === "fr" ? "fr" : "en-US";
  const gl = lang === "fr" ? "FR" : "US";
  const ceid = lang === "fr" ? "FR:fr" : "US:en";

  const sources = [];
  const snippets = [];

  // 1. Météo en direct via Open-Meteo si la requête porte sur la météo
  if (/\b(m[eé]t[eé]o|temp[eé]rature|quel temps|weather|forecast)\b/i.test(cleanQuery)) {
    try {
      const cityMatch = cleanQuery.match(
        /(?:m[eé]t[eé]o|temp[eé]rature|quel temps|weather|forecast)\s+(?:à|au|aux|en|sur|de|d'|in|for|at)?\s*([a-zA-ZÀ-ÿ\s-]{2,30})/i
      );
      const city = (cityMatch?.[1] || "")
        .replace(/\b(aujourd'hui|demain|ce soir|maintenant|today|tomorrow|now)\b/gi, "")
        .trim();
      if (city) {
        const geoRes = await fetch(
          `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
            city
          )}&count=1&language=${lang}&format=json`
        );
        if (geoRes.ok) {
          const geoData = await geoRes.json();
          const place = geoData?.results?.[0];
          if (place) {
            const wxRes = await fetch(
              `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,apparent_temperature,precipitation,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min&timezone=auto`
            );
            if (wxRes.ok) {
              const wx = await wxRes.json();
              const cur = wx.current;
              const min = wx.daily?.temperature_2m_min?.[0];
              const max = wx.daily?.temperature_2m_max?.[0];
              const line =
                lang === "fr"
                  ? `Météo actuelle à ${place.name} (${place.country || ""}) : ${cur.temperature_2m}°C (ressenti ${cur.apparent_temperature}°C), vent ${cur.wind_speed_10m} km/h, min/max du jour : ${min}°C / ${max}°C.`
                  : `Current weather in ${place.name} (${place.country || ""}): ${cur.temperature_2m}°C (feels like ${cur.apparent_temperature}°C), wind ${cur.wind_speed_10m} km/h, today min/max: ${min}°C / ${max}°C.`;
              snippets.push(`- ${line}`);
              sources.push({
                title: `Open-Meteo — ${place.name}`,
                uri: "https://open-meteo.com/",
              });
            }
          }
        }
      }
    } catch (err) {
      console.error("Erreur Open-Meteo:", err);
    }
  }

  // 2. Google News RSS (actualités récentes sans blocage CORS)
  try {
    const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(
      cleanQuery
    )}&hl=${hl}&gl=${gl}&ceid=${ceid}`;
    const rssRes = await fetch(rssUrl, {
      headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" },
    });
    if (rssRes.ok) {
      const xml = await rssRes.text();
      const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 5);
      for (const match of items) {
        const block = match[1];
        const title = (
          block.match(
            /<title><!\[CDATA\[([\s\S]*?)\]\]><\/title>|<title>([\s\S]*?)<\/title>/
          ) || []
        )
          .slice(1)
          .find(Boolean)
          ?.trim();
        const link = (block.match(/<link>([\s\S]*?)<\/link>/) || [])[1]?.trim();
        const pubDate = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1]?.trim();
        if (title && link) {
          sources.push({ title, uri: link });
          snippets.push(`- ${title}${pubDate ? ` (${pubDate})` : ""}`);
        }
      }
    }
  } catch (err) {
    console.error("Erreur RSS Google News:", err);
  }

  // 3. Wikipedia API (complément factuel)
  try {
    const wikiUrl = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      cleanQuery
    )}&format=json&srlimit=3`;
    const wikiRes = await fetch(wikiUrl, {
      headers: { "User-Agent": "AvaDesktopCompanion/1.0 (local-electron)" },
    });
    if (wikiRes.ok) {
      const data = await wikiRes.json();
      const hits = data?.query?.search || [];
      for (const hit of hits) {
        const title = hit.title;
        const cleanSnippet = String(hit.snippet || "").replace(/<[^>]+>/g, "");
        const url = `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(
          title.replace(/ /g, "_")
        )}`;
        if (sources.length < 6) {
          sources.push({ title: `${title} - Wikipedia`, uri: url });
        }
        snippets.push(`- ${title}: ${cleanSnippet}`);
      }
    }
  } catch (err) {
    console.error("Erreur Wikipedia:", err);
  }

  const contextBlock = snippets.join("\n").trim();
  return {
    ok: contextBlock.length > 0,
    contextBlock,
    sources,
  };
});

app.whenReady().then(() => {
  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});