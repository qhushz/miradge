const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("miradgeDesktop", {
  pair: (token) => ipcRenderer.invoke("agent:pair", token),
  start: () => ipcRenderer.invoke("agent:start"),
  stop: () => ipcRenderer.invoke("agent:stop"),
  status: () => ipcRenderer.invoke("agent:status"),
  openPairing: () => ipcRenderer.invoke("agent:openPairing"),
  openWeb: () => ipcRenderer.invoke("agent:openWeb"),
  clearPairing: () => ipcRenderer.invoke("agent:clearPairing"),
  onStatus: (callback) => {
    const handler = (_event, status) => callback(status);
    ipcRenderer.on("agent:status", handler);
    return () => ipcRenderer.removeListener("agent:status", handler);
  }
});
