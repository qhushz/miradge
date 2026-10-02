const ALLOWED_ORIGINS = new Set([
  "https://miradge-n2zt.vercel.app",
  "http://localhost:3000",
  "http://localhost:5173"
]);

function valid(url) {
  try { const u = new URL(url); return u.protocol === "http:" || u.protocol === "https:"; }
  catch { return false; }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!sender.tab || !ALLOWED_ORIGINS.has(sender.origin)) {
    sendResponse({ ok: false, error: "Unauthorized sender." });
    return;
  }
  (async () => {
    if (message?.type !== "open_url") return { ok: false, error: "Unknown command." };
    const url = String(message.url || "");
    if (!valid(url)) return { ok: false, error: "Only http and https URLs are allowed." };
    const tab = await chrome.tabs.create({ url, active: message.active !== false });
    return { ok: true, result: { tabId: tab.id, url } };
  })().then(sendResponse).catch(error => sendResponse({ ok:false, error: error?.message || "Open failed." }));
  return true;
});
