const MIRADGE_PAGE_ORIGINS = new Set([
  'https://miradge-n2zt.vercel.app',
  'http://localhost:3000',
  'http://localhost:5173',
]);

function reply(requestId, payload) {
  window.postMessage({
    source: 'miradge-agent-extension',
    requestId,
    ...payload,
  }, window.location.origin);
}

window.addEventListener('message', async event => {
  if (event.source !== window || event.origin !== window.location.origin) return;
  if (!MIRADGE_PAGE_ORIGINS.has(window.location.origin)) return;

  const message = event.data;
  if (!message || message.source !== 'miradge-web') return;
  if (!message.requestId || typeof message.command !== 'string') return;

  const allowed = new Set(['open_url', 'inspect_tab', 'focus_tab', 'new_tab']);
  if (!allowed.has(message.command)) {
    reply(message.requestId, { ok: false, error: 'Command not allowed by browser bridge.' });
    return;
  }

  const response = await chrome.runtime.sendMessage({
    type: message.command,
    url: message.url,
    tabId: message.tabId,
    active: message.active,
  });

  reply(message.requestId, response || { ok: false, error: 'No response.' });
});

window.postMessage({
  source: 'miradge-agent-extension',
  type: 'ready',
  version: '0.1.0',
}, window.location.origin);