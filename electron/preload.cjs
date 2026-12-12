const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  setIgnoreMouseEvents: (ignore, options) => {
    ipcRenderer.send("set-ignore-mouse-events", ignore, options);
  },
  moveWindow: (deltaX, deltaY) => {
    ipcRenderer.send("move-window", deltaX, deltaY);
  },
  setWindowPosition: (x, y) => {
    ipcRenderer.send("set-window-position", x, y);
  },
  getWindowBoundsSync: () => {
    return ipcRenderer.sendSync("get-window-bounds-sync");
  },
  setWindowBounds: (bounds) => {
    ipcRenderer.send("set-window-bounds", bounds);
  },
  searchWeb: (query, language) => {
    return ipcRenderer.invoke("search-web", query, language);
  },
  getOpenWindowsSnapshot: () => {
    return ipcRenderer.invoke("proactive:get-windows-snapshot");
  },
  loadPersistentStateSync: () => {
    return ipcRenderer.sendSync("storage:load-sync");
  },
  savePersistentState: (patch) => {
    ipcRenderer.send("storage:save", patch);
  },
  savePersistentStateSync: (patch) => {
    return ipcRenderer.sendSync("storage:save-sync", patch);
  },
  getLocalGeminiApiKeySync: () => {
    return ipcRenderer.sendSync("env:get-local-gemini-key-sync");
  },
  onPrepareClose: (callback) => {
    const handler = () => callback();
    ipcRenderer.on("session:prepare-close", handler);
    return () => ipcRenderer.removeListener("session:prepare-close", handler);
  },
  sendCloseSnapshot: (snapshot) => {
    ipcRenderer.send("session:close-snapshot", snapshot);
  },
});