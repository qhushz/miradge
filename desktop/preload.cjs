const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("miradgeDesktop", {
  localStatus: () => ipcRenderer.invoke("local-ai:status"),
  localDownload: () => ipcRenderer.invoke("local-ai:download"),
  localChat: (message) => ipcRenderer.invoke("local-ai:chat", message),
  localClear: () => ipcRenderer.invoke("local-ai:clear"),
  localChats: () => ipcRenderer.invoke("local-ai:chats"),
  localNewChat: () => ipcRenderer.invoke("local-ai:new-chat"),
  localSelectChat: (id) => ipcRenderer.invoke("local-ai:select-chat", id),
  localRenameChat: (id, title) => ipcRenderer.invoke("local-ai:rename-chat", { id, title }),
  localDeleteChat: (id) => ipcRenderer.invoke("local-ai:delete-chat", id),
  previewLocalTask: (task) => ipcRenderer.invoke("local-agent:preview", task),
  runLocalTask: (task, confirmed = false) => ipcRenderer.invoke("local-agent:run", { task, confirmed }),
  onLocalEvent: (callback) => { const handler = (_event, value) => callback(value); ipcRenderer.on("local-ai:event", handler); return () => ipcRenderer.removeListener("local-ai:event", handler); },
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
