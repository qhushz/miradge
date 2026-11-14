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
  assistantSubmit: (message) => ipcRenderer.invoke("assistant:submit", message),
  assistantConfirm: (task) => ipcRenderer.invoke("assistant:confirm", task),
  assistantStatus: () => ipcRenderer.invoke("assistant:status"),
  assistantDownloadModel: () => ipcRenderer.invoke("local-ai:download"),
  assistantToggle: () => ipcRenderer.invoke("assistant:toggle"),
  assistantExpand: (expanded) => ipcRenderer.invoke("assistant:expand", expanded),
  assistantWorkspace: () => ipcRenderer.invoke("assistant:workspace"),
  onAssistantExpanded: (callback) => { const handler = (_event, value) => callback(value); ipcRenderer.on("assistant:expanded", handler); return () => ipcRenderer.removeListener("assistant:expanded", handler); },
  onAssistantCursor: (callback) => { const handler = (_event, point) => callback(point); ipcRenderer.on("assistant:cursor-position", handler); return () => ipcRenderer.removeListener("assistant:cursor-position", handler); },
  voiceStatus: () => ipcRenderer.invoke("voice:status"),
  voiceDownload: () => ipcRenderer.invoke("voice:download"),
  voiceEnableHotkeys: () => ipcRenderer.invoke("voice:enable-hotkeys"),
  voiceDisableHotkeys: () => ipcRenderer.invoke("voice:disable-hotkeys"),
  voiceStartWakeword: () => ipcRenderer.invoke("voice:start-wakeword"),
  voiceStopWakeword: () => ipcRenderer.invoke("voice:stop-wakeword"),
  voiceStartCapture: (mode) => ipcRenderer.invoke("voice:start-capture", mode),
  voiceStopCapture: () => ipcRenderer.invoke("voice:stop-capture"),
  voiceStartTeleprompter: (script) => ipcRenderer.invoke("voice:start-teleprompter", script),
  voiceStopTeleprompter: () => ipcRenderer.invoke("voice:stop-teleprompter"),
  onVoiceEvent: (callback) => { const handler = (_event, value) => callback(value); ipcRenderer.on("assistant:voice-event", handler); return () => ipcRenderer.removeListener("assistant:voice-event", handler); },
  onVoiceTranscript: (callback) => { const handler = (_event, value) => callback(value); ipcRenderer.on("assistant:voice-transcript", handler); return () => ipcRenderer.removeListener("assistant:voice-transcript", handler); },
  onVoiceDictated: (callback) => { const handler = (_event, value) => callback(value); ipcRenderer.on("assistant:voice-dictated", handler); return () => ipcRenderer.removeListener("assistant:voice-dictated", handler); },
  previewLocalTask: (task) => ipcRenderer.invoke("local-agent:preview", task),
  runLocalTask: (task, confirmed = false) => ipcRenderer.invoke("local-agent:run", { task, confirmed }),
  onLocalEvent: (callback) => { const handler = (_event, value) => callback(value); ipcRenderer.on("local-ai:event", handler); return () => ipcRenderer.removeListener("local-ai:event", handler); },
  signIn: () => ipcRenderer.invoke("agent:signIn"),
  signOut: () => ipcRenderer.invoke("agent:signOut"),
  start: () => ipcRenderer.invoke("agent:start"),
  stop: () => ipcRenderer.invoke("agent:stop"),
  status: () => ipcRenderer.invoke("agent:status"),
  openWeb: () => ipcRenderer.invoke("agent:openWeb"),
  onStatus: (callback) => {
    const handler = (_event, status) => callback(status);
    ipcRenderer.on("agent:status", handler);
    return () => ipcRenderer.removeListener("agent:status", handler);
  }
});
