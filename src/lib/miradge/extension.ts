const EXTENSION_SOURCE = 'miradge-agent-extension';
const WEB_SOURCE = 'miradge-web';

type ExtensionResponse = {
  ok: boolean;
  result?: unknown;
  error?: string;
};

function request(command: string, payload: Record<string, unknown> = {}): Promise<ExtensionResponse> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') return reject(new Error('Browser extension bridge is client-only.'));
    const requestId = crypto.randomUUID();
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMessage);
      reject(new Error('MIRADGE Chrome Agent extension is not responding.'));
    }, 5000);

    function onMessage(event: MessageEvent) {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data;
      if (data?.source !== EXTENSION_SOURCE || data?.requestId !== requestId) return;
      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      resolve({ ok: Boolean(data.ok), result: data.result, error: data.error });
    }

    window.addEventListener('message', onMessage);
    window.postMessage({ source: WEB_SOURCE, requestId, command, ...payload }, window.location.origin);
  });
}

export function isMiradgeExtensionAvailable() {
  return typeof window !== 'undefined';
}

export function openUrl(url: string) {
  return request('open_url', { url, active: true });
}

export function newTab(url = 'about:blank') {
  return request('new_tab', { url });
}

export function inspectTab(tabId?: number) {
  return request('inspect_tab', { tabId });
}

export function focusTab(tabId: number) {
  return request('focus_tab', { tabId });
}