const LOCAL_AGENT = "http://127.0.0.1:48731";

async function openUrl(url) {
  const parsed = new URL(url);
  if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Only web URLs are allowed.");
  await chrome.tabs.create({ url: parsed.href, active: true });
}

chrome.commands.onCommand.addListener(async (command) => {
  if (command === "open-youtube") await openUrl("https://www.youtube.com/");
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "miradge.openUrl") return;
  openUrl(String(message.url))
    .then(() => sendResponse({ ok: true }))
    .catch((error) => sendResponse({ ok: false, error: error instanceof Error ? error.message : "Open failed" }));
  return true;
});

// Local-agent health check. This does not grant the agent permission to act;
// the extension only accepts explicit open-url commands from the MIRADGE extension UI.
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.set({ installedAt: new Date().toISOString() });
});

console.log("MIRADGE Chrome Agent ready", LOCAL_AGENT);
