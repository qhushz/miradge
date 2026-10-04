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
    if (message?.type === "open_url" || message?.type === "new_tab") {
      const url = String(message.url || "about:blank");
      if (!valid(url) && url !== "about:blank") return { ok: false, error: "Only http and https URLs are allowed." };
      const tab = await chrome.tabs.create({ url, active: message.active !== false });
      return { ok: true, result: { tabId: tab.id, url } };
    }

    if (message?.type === "focus_tab") {
      const tabId = Number(message.tabId);
      if (!Number.isInteger(tabId) || tabId < 0) return { ok: false, error: "Valid tabId required." };
      const tab = await chrome.tabs.get(tabId);
      if (tab.windowId !== undefined) await chrome.windows.update(tab.windowId, { focused: true });
      await chrome.tabs.update(tabId, { active: true });
      return { ok: true, result: { tabId } };
    }

    if (message?.type === "inspect_tab") {
      const requested = Number(message.tabId);
      const tabId = Number.isInteger(requested) && requested >= 0
        ? requested
        : (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
      if (tabId === undefined) return { ok: false, error: "No active tab found." };
      const tab = await chrome.tabs.get(tabId);
      return {
        ok: true,
        result: {
          tabId: tab.id ?? null,
          windowId: tab.windowId ?? null,
          url: tab.url ?? null,
          title: tab.title ?? null,
          active: Boolean(tab.active),
        },
      };
    }

    return { ok: false, error: "Unknown command." };
  })().then(sendResponse).catch(error => sendResponse({ ok:false, error: error?.message || "Open failed." }));
  return true;
});
