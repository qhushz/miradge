// MIRADGE desktop bridge: lets the MIRADGE desktop app drive this Chrome (tabs, open, read, click, type).
// It only talks to the app on this PC (127.0.0.1) and only runs commands the app sends while it is open.
const PORTS = [11436, 11437, 11438, 11439, 11440, 11441];
const HEADERS = { "x-miradge-ext": "1", "content-type": "application/json" };
let base = null;
let running = false;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function findBase() {
  for (const port of PORTS) {
    try {
      const response = await fetch("http://127.0.0.1:" + port + "/ext/ping", { headers: HEADERS, signal: AbortSignal.timeout(800) });
      if (response.ok && (await response.json())?.app === "miradge") return "http://127.0.0.1:" + port;
    } catch { /* try the next port */ }
  }
  return null;
}

// ---- functions injected into pages (must be self-contained) ----
function pageSnapshot(maxText) {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && s.opacity !== "0";
  };
  document.querySelectorAll("[data-miradge-i]").forEach((el) => el.removeAttribute("data-miradge-i"));
  const selector = 'a[href],button,input:not([type=hidden]),textarea,select,[role=button],[role=link],[role=tab],[role=menuitem],[role=searchbox],[role=combobox],[contenteditable=""],[contenteditable="true"],summary';
  const inViewFirst = [...document.querySelectorAll(selector)].filter(visible);
  inViewFirst.sort((a, b) => {
    const ay = a.getBoundingClientRect().top, by = b.getBoundingClientRect().top;
    const av = ay >= 0 && ay < innerHeight ? 0 : 1, bv = by >= 0 && by < innerHeight ? 0 : 1;
    return av - bv || ay - by;
  });
  const items = inViewFirst.slice(0, 60).map((el, i) => {
    el.setAttribute("data-miradge-i", String(i));
    const tag = el.tagName.toLowerCase();
    const type = tag === "input" ? (el.getAttribute("type") || "text") : "";
    const raw = type === "password" ? "password field" : (el.getAttribute("aria-label") || el.innerText || el.value || el.getAttribute("placeholder") || el.getAttribute("title") || el.getAttribute("alt") || "");
    const item = { i, tag, type, text: String(raw).replace(/\s+/g, " ").trim().slice(0, 100) };
    if (tag === "a" && el.href) item.href = el.href.slice(0, 160);
    return item;
  });
  return { title: document.title, url: location.href, text: (document.body ? document.body.innerText : "").slice(0, maxText), items };
}

// One self-contained function: Chrome serializes only this function into the page, so helpers live inside it.
function pageAction(kind, args) {
  const label = (el) => String(el.getAttribute("aria-label") || el.innerText || el.value || el.getAttribute("placeholder") || el.getAttribute("title") || el.getAttribute("alt") || "").replace(/\s+/g, " ").trim();
  const find = () => {
    if (typeof args.index === "number") return document.querySelector('[data-miradge-i="' + args.index + '"]');
    const wanted = String(args.text || "").trim().toLowerCase();
    if (!wanted) return null;
    const all = [...document.querySelectorAll('a[href],button,input:not([type=hidden]),textarea,select,[role=button],[role=link],[role=tab],[role=menuitem],[role=searchbox],[contenteditable=""],[contenteditable="true"]')];
    const seen = all.filter((el) => { const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1; });
    return seen.find((el) => label(el).toLowerCase() === wanted) || seen.find((el) => label(el).toLowerCase().includes(wanted)) || null;
  };
  const el = find();
  if (!el) return { ok: false, error: "I couldn't find that item on the page. Read the page again and pick an index." };
  if (kind === "click") {
    const name = label(el).slice(0, 100) || el.tagName.toLowerCase();
    if (args.dryRun) return { ok: true, label: name };
    el.scrollIntoView({ block: "center", inline: "center" });
    if (typeof el.focus === "function") el.focus();
    el.click();
    return { ok: true, label: name };
  }
  const tag = el.tagName.toLowerCase();
  const type = (el.getAttribute("type") || "").toLowerCase();
  if (type === "password") return { ok: false, error: "I never type into password fields." };
  if (!(tag === "input" || tag === "textarea" || el.isContentEditable)) return { ok: false, error: "That item is not a text field." };
  const searchLike = type === "search" || el.getAttribute("role") === "searchbox" || /^(q|query|search|search_query|k)$/i.test(el.getAttribute("name") || "") || /search/i.test(el.getAttribute("aria-label") || el.getAttribute("placeholder") || "") || Boolean(el.closest("[role=search]"));
  const name = label(el).slice(0, 100) || tag;
  if (args.dryRun) return { ok: true, searchLike, label: name };
  el.scrollIntoView({ block: "center" });
  el.focus();
  if (el.isContentEditable) {
    document.execCommand("selectAll", false);
    document.execCommand("insertText", false, args.value);
  } else {
    const proto = tag === "textarea" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, args.value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
  if (args.submit) {
    const opts = { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true };
    el.dispatchEvent(new KeyboardEvent("keydown", opts));
    el.dispatchEvent(new KeyboardEvent("keypress", opts));
    el.dispatchEvent(new KeyboardEvent("keyup", opts));
    const form = el.form || el.closest("form");
    if (form && typeof form.requestSubmit === "function") { try { form.requestSubmit(); } catch (error) { /* the key events may already have submitted */ } }
  }
  return { ok: true, searchLike, label: name };
}

// ---- tab helpers ----
async function waitForTab(tabId, timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) return null;
    if (tab.status === "complete") { await sleep(500); return chrome.tabs.get(tabId).catch(() => tab); }
    await sleep(250);
  }
  return chrome.tabs.get(tabId).catch(() => null);
}

async function activeTabId(explicit) {
  if (Number.isInteger(explicit)) return explicit;
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab) throw new Error("There is no active Chrome tab.");
  return tab.id;
}

function scriptable(url) {
  return /^https?:/i.test(String(url || ""));
}

async function snapshot(tabId, maxText = 2500) {
  const tab = await chrome.tabs.get(tabId);
  if (!scriptable(tab.url)) return { title: tab.title || "", url: tab.url || "", note: "This page type (browser or store page) cannot be read.", items: [] };
  try {
    const [result] = await chrome.scripting.executeScript({ target: { tabId }, func: pageSnapshot, args: [maxText] });
    return result?.result || { title: tab.title || "", url: tab.url || "", items: [] };
  } catch (error) {
    if (/cannot access|permission|host/i.test(String(error?.message))) throw error;
    return { title: tab.title || "", url: tab.url || "", note: "The page did not load (no connection or it is blocked).", items: [] };
  }
}

async function run(cmd, args) {
  switch (cmd) {
    case "tabs": {
      const tabs = await chrome.tabs.query({});
      return { tabs: tabs.slice(0, 40).map((t) => ({ id: t.id, title: t.title || "", url: t.url || "", active: t.active && t.highlighted })) };
    }
    case "open_url": {
      const url = String(args.url || "");
      if (!scriptable(url)) throw new Error("Only http(s) websites can be opened.");
      const tab = args.newTab === false ? await chrome.tabs.update(await activeTabId(args.tabId), { url, active: true }) : await chrome.tabs.create({ url, active: true });
      if (tab.windowId != null) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
      await waitForTab(tab.id);
      return { ...(await snapshot(tab.id)), note: "tab " + tab.id };
    }
    case "switch_tab": {
      let tab = null;
      if (Number.isInteger(args.tabId)) tab = await chrome.tabs.get(args.tabId).catch(() => null);
      else if (args.match) {
        const needle = String(args.match).toLowerCase();
        tab = (await chrome.tabs.query({})).find((t) => String(t.title || "").toLowerCase().includes(needle) || String(t.url || "").toLowerCase().includes(needle)) || null;
      }
      if (!tab) throw new Error("No open tab matches that.");
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
      return { ...(await snapshot(tab.id)), note: "tab " + tab.id };
    }
    case "close_tab": { await chrome.tabs.remove(args.tabId); return { note: "Closed tab " + args.tabId + "." }; }
    case "read_page": return snapshot(await activeTabId(args.tabId), 6000);
    case "click": {
      const tabId = await activeTabId(args.tabId);
      const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: pageAction, args: ["click", args] });
      const out = res?.result;
      if (!out || out.ok === false) throw new Error(out?.error || "Click failed.");
      if (args.dryRun) return { label: out.label };
      await sleep(700);
      // A click may open a new tab (e.g. target=_blank): follow it if it just appeared.
      const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
      const current = tabs[0]?.id ?? tabId;
      await waitForTab(current, 10000);
      return { ...(await snapshot(current)), note: "Clicked: " + out.label };
    }
    case "type": {
      const tabId = await activeTabId(args.tabId);
      const [res] = await chrome.scripting.executeScript({ target: { tabId }, func: pageAction, args: ["type", args] });
      const out = res?.result;
      if (!out || out.ok === false) throw new Error(out?.error || "Typing failed.");
      if (args.dryRun) return { searchLike: out.searchLike };
      if (args.submit) { await sleep(900); await waitForTab(tabId, 10000); }
      return { ...(await snapshot(tabId)), note: "Typed into: " + out.label };
    }
    case "scroll": {
      const tabId = await activeTabId(args.tabId);
      await chrome.scripting.executeScript({ target: { tabId }, func: (dir) => window.scrollBy({ top: (dir === "up" ? -1 : 1) * Math.round(innerHeight * 0.8), behavior: "instant" }), args: [args.direction] });
      await sleep(400);
      return snapshot(tabId);
    }
    default: throw new Error("Unknown browser command.");
  }
}

async function post(path, body) {
  await fetch(base + path, { method: "POST", headers: HEADERS, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
}

async function handle(command) {
  try { await post("/ext/result", { id: command.id, ok: true, data: await run(command.cmd, command.args || {}) }); }
  catch (error) {
    let message = String(error?.message || error);
    if (/cannot access|permission|host/i.test(message)) message = "Desktop control is not allowed in Chrome yet. Click the MIRADGE extension icon and choose 'Allow desktop control'.";
    await post("/ext/result", { id: command.id, ok: false, error: message.slice(0, 300) }).catch(() => {});
  }
}

async function loop() {
  if (running) return;
  running = true;
  try {
    for (;;) {
      try {
        if (!base) base = await findBase();
        if (!base) { await sleep(5000); continue; }
        const response = await fetch(base + "/ext/poll", { headers: HEADERS, signal: AbortSignal.timeout(30000) });
        if (response.status === 204) continue;
        if (!response.ok) throw new Error("poll failed");
        handle(await response.json());
      } catch { base = null; await sleep(3000); }
    }
  } finally { running = false; }
}

export function startDesktopBridge() {
  loop();
  // The browser can stop an idle extension worker; an alarm wakes it so the bridge reconnects.
  chrome.alarms?.create("miradge-desktop-bridge", { periodInMinutes: 0.5 });
  chrome.alarms?.onAlarm.addListener((alarm) => { if (alarm.name === "miradge-desktop-bridge") loop(); });
}
