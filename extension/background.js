const ALLOWED_ORIGINS = new Set([
  'https://miradge-n2zt.vercel.app',
  'http://localhost:3000',
  'http://localhost:5173',
]);

function isAllowedUrl(url) {
  try {
    const parsed = new URL(url);
    return ['http:', 'https:'].includes(parsed.protocol);
  } catch { return false; }
}

async function openUrl(url, active = true) {
  if (!isAllowedUrl(url)) throw new Error('Only http and https URLs are allowed.');
  const tab = await chrome.tabs.create({ url, active });
  return { tabId: tab.id, url: tab.pendingUrl || tab.url || url };
}

async function inspectTab(tabId) {
  const tab = await chrome.tabs.get(tabId);
  return { tabId, url: tab.url || '', title: tab.title || '' };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!sender.tab || !sender.origin || !ALLOWED_ORIGINS.has(sender.origin)) {
    sendResponse({ ok: false, error: 'Unauthorized sender.' });
    return;
  }

  (async () => {
    switch (message?.type) {
      case 'open_url':
        return { ok: true, result: await openUrl(message.url, message.active !== false) };
      case 'inspect_tab':
        return { ok: true, result: await inspectTab(message.tabId ?? sender.tab.id) };
      case 'focus_tab':
        await chrome.tabs.update(message.tabId ?? sender.tab.id, { active: true });
        return { ok: true };
      case 'new_tab':
        return { ok: true, result: await openUrl(message.url || 'about:blank', true) };
      default:
        return { ok: false, error: 'Unknown MIRADGE command.' };
    }
  })().then(sendResponse).catch(error => sendResponse({ ok: false, error: error?.message || 'Command failed.' }));

  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.set({ miradgeAgentInstalled: true, installedAt: Date.now() });
});