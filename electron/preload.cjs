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
  searchWeb: (query, language) => {
    return ipcRenderer.invoke("search-web", query, language);
  },
});