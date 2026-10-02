const ORIGINS = new Set([
  "https://miradge-n2zt.vercel.app",
  "http://localhost:3000",
  "http://localhost:5173"
]);

window.addEventListener("message", async event => {
  if (event.source !== window || event.origin !== window.location.origin) return;
  if (!ORIGINS.has(window.location.origin)) return;
  const message = event.data;
  if (!message || message.source !== "miradge-web" || !message.requestId) return;
  if (message.command !== "open_url") return;

  try {
    const response = await chrome.runtime.sendMessage({
      type: "open_url",
      url: message.url,
      active: message.active
    });
    window.postMessage({
      source: "miradge-agent-extension",
      requestId: message.requestId,
      ...response
    }, window.location.origin);
  } catch (error) {
    window.postMessage({
      source: "miradge-agent-extension",
      requestId: message.requestId,
      ok: false,
      error: error?.message || "Extension command failed."
    }, window.location.origin);
  }
});
