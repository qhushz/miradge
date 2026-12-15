"use strict";
// MIRADGE's own browser. The agent opens, reads, clicks and types in real web pages inside the desktop app,
// so nothing else (no Chrome extension) has to be installed. Same commands as the Chrome extension bridge.
const { pageSnapshot, pageAction } = require("./page-scripts.cjs");

const CHROME_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isWeb = (url) => /^https?:\/\//i.test(String(url || ""));

function createInAppBrowser({ BrowserWindow, session, partition = "persist:miradge-browser", show = true } = {}) {
  const tabs = new Map(); // id -> BrowserWindow
  let nextId = 1;
  let activeId = null;

  function ses() { return session.fromPartition(partition); }

  function configureSession() {
    const s = ses();
    s.setUserAgent(CHROME_UA);
    s.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  }
  let configured = false;

  function info(id) {
    const win = tabs.get(id);
    const wc = win && !win.isDestroyed() ? win.webContents : null;
    return wc ? { id, title: wc.getTitle() || "", url: wc.getURL() || "", active: id === activeId } : null;
  }

  function waitLoaded(wc, timeoutMs = 15000) {
    return new Promise((resolve) => {
      let done = false;
      const finish = () => { if (done) return; done = true; clearTimeout(timer); wc.removeListener("did-stop-loading", finish); wc.removeListener("did-fail-load", finish); resolve(); };
      const timer = setTimeout(finish, timeoutMs);
      if (!wc.isLoading()) return setTimeout(finish, 300);
      wc.once("did-stop-loading", () => setTimeout(finish, 500));
      wc.once("did-fail-load", finish);
    });
  }

  async function createTab(url) {
    if (!configured) { configureSession(); configured = true; }
    const win = new BrowserWindow({
      width: 1200, height: 800, show, title: "MIRADGE Browser", autoHideMenuBar: true,
      webPreferences: { partition, contextIsolation: true, sandbox: true, nodeIntegration: false, autoplayPolicy: "no-user-gesture-required", backgroundThrottling: false }
    });
    const id = nextId++;
    tabs.set(id, win);
    activeId = id;
    const wc = win.webContents;
    wc.setUserAgent(CHROME_UA);
    wc.setWindowOpenHandler(({ url: target }) => {
      if (isWeb(target)) createTab(target).catch(() => {});
      return { action: "deny" };
    });
    wc.on("will-navigate", (event, target) => { if (!isWeb(target)) event.preventDefault(); });
    win.on("focus", () => { activeId = id; });
    win.on("closed", () => { tabs.delete(id); if (activeId === id) activeId = [...tabs.keys()].pop() ?? null; });
    wc.loadURL(url).catch(() => {});
    return id;
  }

  function resolveTab(tabId) {
    const id = Number.isInteger(tabId) ? tabId : activeId;
    const win = id != null ? tabs.get(id) : null;
    if (!win || win.isDestroyed()) throw new Error("There is no open MIRADGE browser tab. Open a website first.");
    return { id, win, wc: win.webContents };
  }

  async function snapshot(wc, maxText = 2500) {
    const url = wc.getURL();
    if (!isWeb(url)) return { title: wc.getTitle() || "", url, note: "The page did not load (no connection or it is blocked).", items: [] };
    try { return (await wc.executeJavaScript("(" + pageSnapshot.toString() + ")(" + JSON.stringify(maxText) + ")", true)) || { title: wc.getTitle(), url, items: [] }; }
    catch { return { title: wc.getTitle() || "", url, note: "The page did not load (no connection or it is blocked).", items: [] }; }
  }

  function runAction(wc, kind, args) {
    return wc.executeJavaScript("(" + pageAction.toString() + ")(" + JSON.stringify(kind) + "," + JSON.stringify(args || {}) + ")", true);
  }

  async function call(cmd, args = {}) {
    switch (cmd) {
      case "tabs": return { tabs: [...tabs.keys()].map(info).filter(Boolean) };
      case "open_url": {
        const url = String(args.url || "");
        if (!isWeb(url)) throw new Error("Only http(s) websites can be opened.");
        let id;
        if (args.newTab === false && activeId != null && tabs.get(activeId) && !tabs.get(activeId).isDestroyed()) { id = activeId; tabs.get(id).webContents.loadURL(url).catch(() => {}); }
        else id = await createTab(url);
        const { win, wc } = resolveTab(id);
        win.show(); win.focus();
        await waitLoaded(wc);
        return { ...(await snapshot(wc)), note: "tab " + id };
      }
      case "switch_tab": {
        let id = null;
        if (Number.isInteger(args.tabId) && tabs.has(args.tabId)) id = args.tabId;
        else if (args.match) {
          const needle = String(args.match).toLowerCase();
          id = [...tabs.keys()].find((k) => { const i = info(k); return i && (i.title.toLowerCase().includes(needle) || i.url.toLowerCase().includes(needle)); }) ?? null;
        }
        if (id == null) throw new Error("No open tab matches that.");
        const { win, wc } = resolveTab(id);
        activeId = id; win.show(); win.focus();
        return { ...(await snapshot(wc)), note: "tab " + id };
      }
      case "close_tab": {
        const { id, win } = resolveTab(args.tabId);
        tabs.delete(id); if (activeId === id) activeId = [...tabs.keys()].pop() ?? null;
        win.destroy();
        return { note: "Closed tab " + args.tabId + "." };
      }
      case "read_page": return snapshot(resolveTab(args.tabId).wc, 6000);
      case "click": {
        const { id, wc } = resolveTab(args.tabId);
        const before = nextId;
        const out = await runAction(wc, "click", args);
        if (!out || out.ok === false) throw new Error(out?.error || "Click failed.");
        if (args.dryRun) return { label: out.label };
        await sleep(700);
        await waitLoaded(wc, 10000);
        const target = nextId > before ? tabs.get(nextId - 1)?.webContents : wc; // a click may have opened a new tab
        if (target && target !== wc) await waitLoaded(target, 10000);
        return { ...(await snapshot(target || wc)), note: "Clicked: " + out.label + " (tab " + (target && target !== wc ? nextId - 1 : id) + ")" };
      }
      case "type": {
        const { wc } = resolveTab(args.tabId);
        const out = await runAction(wc, "type", args);
        if (!out || out.ok === false) throw new Error(out?.error || "Typing failed.");
        if (args.dryRun) return { searchLike: out.searchLike };
        if (args.submit) { await sleep(900); await waitLoaded(wc, 10000); }
        return { ...(await snapshot(wc)), note: "Typed into: " + out.label };
      }
      case "scroll": {
        const { wc } = resolveTab(args.tabId);
        await wc.executeJavaScript("window.scrollBy({top:" + (args.direction === "up" ? -1 : 1) + "*Math.round(innerHeight*0.8),behavior:'instant'})", true);
        await sleep(400);
        return snapshot(wc);
      }
      default: throw new Error("Unknown browser command.");
    }
  }

  return { call, status: () => ({ ready: true, tabs: tabs.size }), closeAll: () => { for (const w of tabs.values()) { try { w.destroy(); } catch {} } tabs.clear(); } };
}

// Uses the optional Chrome extension only when it is connected; otherwise MIRADGE's own browser.
function createBrowserRouter({ extension, inApp }) {
  return {
    async call(cmd, args, opts) {
      if (extension?.isConnected?.()) return extension.call(cmd, args, opts);
      return inApp.call(cmd, args || {}, opts);
    },
    isConnected: () => true,
    status: () => ({ ...(extension?.status?.() || {}), inApp: inApp.status(), extensionConnected: !!extension?.isConnected?.(), ready: true }),
    start: (...a) => extension?.start?.(...a),
    stop: () => { extension?.stop?.(); inApp.closeAll(); }
  };
}

module.exports = { createInAppBrowser, createBrowserRouter };
