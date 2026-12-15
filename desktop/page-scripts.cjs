"use strict";
// Page-side scripts shared by the built-in MIRADGE browser and the optional Chrome extension.
// Each function is self-contained: it is serialized into the page, so it may not use anything outside itself.
// chrome-extension/desktop-bridge.js carries an identical copy; page-scripts.test.cjs fails if they drift apart.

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

module.exports = { pageSnapshot, pageAction };
