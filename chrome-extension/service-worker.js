import { waitForPageChange } from "./page-observer.js";
import { startDesktopBridge } from "./desktop-bridge.js";
import { normalizeAgentBase, resolveFastBrowserSearchGoal, resolveSimpleNavigationGoal, selectFreshBrowserTasks, youtubeShortcutCompletion } from "./queue-utils.js";
const DEFAULT_URL = "https://www.miradge.in";

// Lets the MIRADGE desktop app drive this Chrome (tabs, open, read, click, type) while the app is open.
startDesktopBridge();

// Keep the toolbar action attached to the persistent MIRADGE chat panel.
chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});

async function config() {
  return chrome.storage.local.get(["miradgeUrl", "agentToken", "lastTask"]);
}

function safeUrl(url) {
  try {
    const u = new URL(url);
    return ["http:", "https:"].includes(u.protocol) ? u.toString() : null;
  } catch { return null; }
}

function redactObservedUrl(value) {
  try {
    const url = new URL(String(value || ""));
    url.username = "";
    url.password = "";
    if (/(?:reset|password|token|auth|oauth|session|magic|verify|invite|checkout|payment|order|credential|secret)/i.test(url.pathname)) return url.origin + "/[redacted-sensitive-path]";
    for (const key of [...url.searchParams.keys()]) {
      if (/(?:token|secret|password|passcode|otp|code|state|signature|session|auth|credential|key|nonce|ticket|verification)/i.test(key)) url.searchParams.set(key, "[redacted]");
    }
    if (url.hash) url.hash = "";
    return url.href;
  } catch { return ""; }
}

function redactDiagnosticText(value) {
  return String(value || "").slice(0, 1000)
    .replace(/((?:access[_-]?token|refresh[_-]?token|id[_-]?token|api[_-]?key|client[_-]?secret|password|passcode|otp|authorization|signature)=)[^\s&]+/ig, "$1[redacted]")
    .replace(/Bearer\s+\S+/ig, "Bearer [redacted]");
}

async function setBrandIcon() {
  try {
    const response = await fetch(chrome.runtime.getURL("miradge-icon.png.base64"));
    if (!response.ok) throw new Error("Official MIRADGE icon asset could not be loaded.");
    const encoded = (await response.text()).trim();
    const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const size = 128;
    const canvas = new OffscreenCanvas(size, size);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Toolbar icon canvas is unavailable.");
    context.clearRect(0, 0, size, size);
    context.drawImage(bitmap, 0, 0, size, size);
    bitmap.close();
    await chrome.action.setIcon({ imageData: context.getImageData(0, 0, size, size) });
  } catch (error) {
    console.warn("[MIRADGE Agent] Could not load the official toolbar icon", error);
  }
}

async function badge(text, color = "#c5a85a") {
  try {
    await chrome.action.setBadgeText({ text });
    await chrome.action.setBadgeBackgroundColor({ color });
  } catch {}
}

async function saveStatus(message, taskId = "") {
  await chrome.storage.local.set({ lastTask: { message, taskId, at: new Date().toISOString() } });
}

async function saveConnection(state, message) {
  await chrome.storage.local.set({ connectionHealth: { state, message, checkedAt: new Date().toISOString() } });
}

async function patchTask(base, token, taskId, status, extra = {}) {
  const res = await fetch(base + "/api/agent/tasks", {method:"PATCH",headers:{"Content-Type":"application/json","X-MIRADGE-AGENT-TOKEN":token},body:JSON.stringify({taskId,status,...extra}),redirect:"error"});
  if (!res.ok) { const error=new Error("Agent task status update failed ("+res.status+")."); error.status=res.status; throw error; }
}
const cancelledTaskIds = new Set();
async function assertTaskActive(base,token,taskId) {
  if(cancelledTaskIds.has(taskId)) throw new Error("MIRADGE_TASK_CANCELLED");
  try { await patchTask(base,token,taskId,"executing",{heartbeat:true}); }
  catch(error) { if(error?.status===409){cancelledTaskIds.add(taskId);throw new Error("MIRADGE_TASK_CANCELLED");} throw error; }
}

async function claim(base, token, taskId) {
  const res = await fetch(base + "/api/agent/tasks", {
    method: "PATCH",
    headers: {"Content-Type":"application/json","X-MIRADGE-AGENT-TOKEN":token},
    body: JSON.stringify({taskId,status:"executing"}),
    redirect: "error",
  });
  if (res.status === 409) return false;
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const detail = typeof data.error === "string" ? data.error : "Unknown server error";
    throw new Error("Claim failed (HTTP " + res.status + "): " + detail);
  }
  return true;
}

async function waitForTabReady(tabId, timeoutMs = 15000) {
  const startedAt = Date.now();
  let firstUsableAt = 0;
  let lastState = "loading";
  let lastTransientError = "";
  while (Date.now() - startedAt < timeoutMs) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) throw new Error("Chrome tab " + tabId + " was closed while the page was loading.");
    const url = String(tab.url || "");
    if (!safeUrl(url)) {
      if (tab.status === "complete") throw new Error("The task tab is not an HTTP/HTTPS page: " + (url || "URL unavailable"));
      await new Promise(resolve => setTimeout(resolve, 250));
      continue;
    }
    try {
      // A successful script injection plus a real document body is the
      // readiness signal. Do not require readyState=complete: SPAs, streaming
      // pages and YouTube can keep Chrome/document loading while usable UI exists.
      const probe = await chrome.scripting.executeScript({
        target:{tabId},
        func:()=>({
          readyState:document.readyState,
          url:location.href,
          bodyReady:Boolean(document.body && document.documentElement),
          bodyTextLength:(document.body?.innerText||"").length,
          childCount:document.body?.children?.length||0
        })
      });
      const page = probe?.[0]?.result;
      lastState = page?.readyState || tab.status || "loading";
      if (page?.bodyReady) {
        if (!firstUsableAt) firstUsableAt = Date.now();
        // Allow the first paint / framework hydration to begin, but cap this
        // grace period. A long-lived loading event must not block inspection.
        if (page.readyState !== "loading" || Date.now() - firstUsableAt >= 350) return tab;
      } else {
        firstUsableAt = 0;
      }
    } catch (error) {
      firstUsableAt = 0;
      lastTransientError = error instanceof Error ? error.message : String(error);
      lastState = tab.status || "loading";
      // Navigation can invalidate the execution context briefly; observe again.
    }
    await new Promise(resolve => setTimeout(resolve, 120));
  }
  const latest = await chrome.tabs.get(tabId).catch(() => null);
  throw new Error(
    "The page did not expose an inspectable document within " + timeoutMs + " ms " +
    "(document=" + lastState + ", tab=" + String(latest?.status || "missing") +
    ", url=" + redactObservedUrl(latest?.url || "unavailable") + "). " +
    (lastTransientError ? "Last page-access error: " + lastTransientError : "The page may be stalled or blocking extension access.")
  );
}
async function executeInPage(tabId, fn, args = [], frameId = null) {
  // Execute in the task's owned tab (or its explicitly observed frame) without
  // activating it. This keeps independent browser tasks isolated.
  await waitForTabReady(tabId);
  const target = Number.isInteger(frameId) && frameId >= 0 ? { tabId, frameIds: [frameId] } : { tabId };
  try {
    const result = await chrome.scripting.executeScript({ target, func: fn, args });
    return result?.[0]?.result;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/no active web page|cannot access contents|frame with id|tab cannot be scripted|frame.*not found/i.test(message)) throw error;
    await new Promise((resolve) => setTimeout(resolve, 350));
    await waitForTabReady(tabId);
    const result = await chrome.scripting.executeScript({ target, func: fn, args });
    return result?.[0]?.result;
  }
}

function debuggerAttach(target) {
  return new Promise((resolve, reject) => chrome.debugger.attach(target, "1.3", () => {
    const error = chrome.runtime.lastError;
    if (error) reject(new Error("Chrome debugger could not attach: " + error.message));
    else resolve();
  }));
}
function debuggerSend(target, method, params = {}) {
  return new Promise((resolve, reject) => chrome.debugger.sendCommand(target, method, params, result => {
    const error = chrome.runtime.lastError;
    if (error) reject(new Error(method + " failed: " + error.message));
    else resolve(result || {});
  }));
}
function debuggerDetach(target) {
  return new Promise(resolve => chrome.debugger.detach(target, () => resolve()));
}
async function withDebugger(tabId, callback) {
  const target = { tabId };
  await debuggerAttach(target);
  try { return await callback(target); }
  finally { await debuggerDetach(target); }
}
async function clickAt(tabId, x, y, clickCount = 1) {
  return withDebugger(tabId, async target => {
    await debuggerSend(target, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none", buttons: 0 });
    await debuggerSend(target, "Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount });
    await debuggerSend(target, "Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount });
    return { x, y, clickCount, trustedInput: true };
  });
}
async function hoverAt(tabId, x, y) {
  return withDebugger(tabId, async target => {
    await debuggerSend(target, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none", buttons: 0 });
    return { x, y, trustedInput: true };
  });
}
async function elementBounds(tabId, selector, description, frameId = null) {
  return executeInPage(tabId, (selector, description) => {
    const deepQuery = value => {
      const parts = String(value || "").split(/\s*>>>\s*/);
      let root = document, found = null;
      for (let i = 0; i < parts.length; i += 1) {
        try { found = root.querySelector(parts[i]); } catch { return null; }
        if (!found) return null;
        if (i < parts.length - 1) root = found.shadowRoot;
        if (!root) return null;
      }
      return found;
    };
    let element = selector ? deepQuery(selector) : null;
    if (!element && description) {
      const wanted = String(description).replace(/\s+/g, " ").trim().toLowerCase();
      const candidates = [...document.querySelectorAll("button,a[href],[role=button],[role=link],[role=option],[role=menuitem],input,select,[contenteditable=true]")];
      const matches = candidates.filter(node => {
        const r = node.getBoundingClientRect(), style = getComputedStyle(node);
        if (!r.width || !r.height || style.visibility === "hidden" || style.display === "none" || node.disabled) return false;
        return [node.innerText,node.getAttribute("aria-label"),node.getAttribute("title"),node.getAttribute("placeholder"),node.getAttribute("value")].some(value => String(value || "").replace(/\s+/g," ").trim().toLowerCase() === wanted);
      });
      if (matches.length === 1) element = matches[0];
      else if (matches.length > 1) throw new Error("Target is ambiguous. Inspect the page and choose a unique control.");
    }
    if (!(element instanceof HTMLElement)) throw new Error("Target not found. Inspect the page again.");
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height || getComputedStyle(element).visibility === "hidden") throw new Error("Target is not visible.");
    element.scrollIntoView({ block: "center", inline: "center" });
    const next = element.getBoundingClientRect();
    return { x: next.left + next.width / 2, y: next.top + next.height / 2, width: next.width, height: next.height, text: (element.innerText || element.getAttribute("aria-label") || "").trim().slice(0,160) };
  }, [selector, description], frameId);
}

async function currentTab(preferredTabId = null) {
  if (Number.isInteger(preferredTabId) && preferredTabId > 0) {
    const preferred = await chrome.tabs.get(preferredTabId).catch(() => null);
    if (preferred?.id && safeUrl(preferred.url || "")) return preferred;
  }
  // Prefer the focused tab, but recover when Chrome is on its New Tab page
  // or the task was resumed after its original tab was closed.
  const focusedTabs = await chrome.tabs.query({active:true,lastFocusedWindow:true});
  const focused = focusedTabs.find((tab) => tab?.id && safeUrl(tab.url || ""));
  if (focused) return focused;

  const activeTabs = await chrome.tabs.query({active:true});
  const available = activeTabs.find((tab) => tab?.id && safeUrl(tab.url || ""));
  if (available) return available;

  // Give the planner a real page to inspect instead of failing before it can
  // navigate to the site requested by the user.
  const fallback = await chrome.tabs.create({url:"https://www.google.com/",active:true});
  if (!fallback?.id) throw new Error("Chrome could not create a web page for this task.");
  return fallback;
}

async function downloadItem(downloadId) {
  const id = Number(downloadId);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Invalid Chrome download ID.");
  const matches = await chrome.downloads.search({ id });
  let item = matches[0];
  if (!item) throw new Error("Chrome could not find that download.");

  if (item.state === "in_progress") {
    await new Promise((resolve) => {
      let finished = false;
      let timer;
      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        chrome.downloads.onChanged.removeListener(onChanged);
        resolve();
      };
      const onChanged = (delta) => {
        if (delta.id !== id || (!delta.state && !delta.error)) return;
        if (delta.state?.current === "complete" || delta.state?.current === "interrupted" || delta.error) finish();
      };
      timer = setTimeout(finish, 12000);
      chrome.downloads.onChanged.addListener(onChanged);
    });
    const refreshed = await chrome.downloads.search({ id });
    item = refreshed[0] ?? item;
  }

  const filename = typeof item.filename === "string"
    ? item.filename.split(/[\\/]/).pop()
    : undefined;
  return {
    action: "check_download",
    downloadId: id,
    state: item.state,
    filename,
    bytesReceived: Number(item.bytesReceived || 0),
    totalBytes: Number(item.totalBytes || 0),
    error: item.error || null,
  };
}

async function runAction(action, preferredTabId = null) {
  if (action.action === "list_tabs") {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    return { action: "list_tabs", tabs: tabs.map(tab => ({ id: tab.id, title: String(tab.title || "").slice(0,180), url: redactObservedUrl(tab.url || ""), active: Boolean(tab.active), groupId: tab.groupId })) };
  }
  if (action.action === "switch_tab") {
    const tabId = Number(action.tabId);
    const target = await chrome.tabs.get(tabId).catch(() => null);
    if (!target?.id) throw new Error("Requested tab does not exist.");
    await chrome.tabs.update(tabId, { active: true });
    return { action: "switch_tab", tabId, title: target.title || "", url: redactObservedUrl(target.url || "") };
  }
  if (action.action === "close_tab") {
    const tabId = Number(action.tabId);
    if (!Number.isSafeInteger(tabId) || tabId <= 0) throw new Error("A valid tab ID is required.");
    await chrome.tabs.remove(tabId);
    return { action: "close_tab", tabId, closed: true };
  }
  if (action.action === "group_tabs") {
    const tabIds = [...new Set((Array.isArray(action.tabIds) ? action.tabIds : []).map(Number).filter(Number.isSafeInteger))];
    if (tabIds.length < 2 || tabIds.length > 12) throw new Error("Tab grouping requires 2 to 12 valid tabs.");
    const groupId = await chrome.tabs.group({ tabIds });
    await chrome.tabGroups.update(groupId, { title: String(action.title || "MIRADGE").slice(0,40), color: ["grey","blue","red","yellow","green","pink","purple","cyan","orange"].includes(action.color) ? action.color : "cyan" });
    return { action: "group_tabs", groupId, tabIds };
  }
  if (action.action === "download") {
    const url = safeUrl(String(action.url || ""));
    if (!url) throw new Error("Only HTTP/HTTPS download URLs are allowed.");
    const downloadId = await chrome.downloads.download({ url, saveAs: true, conflictAction: "uniquify" });
    const result = await downloadItem(downloadId);
    return { ...result, action: "download" };
  }
  if (action.action === "check_download") return await downloadItem(action.downloadId);

  if (action.action === "open_new_tab") {
    const url = safeUrl(String(action.url || ""));
    if (!url) throw new Error("A new-tab action must include a verified HTTP/HTTPS destination URL. Do not open a blank Google tab.");
    const tab = await chrome.tabs.create({ url, active: activeTaskIds.size <= 1 });
    if (!tab?.id) throw new Error("Chrome could not open the requested destination in a new tab.");
    return { action: "open_new_tab", tabId: tab.id, url: redactObservedUrl(url) };
  }
  if (action.action === "open") {
    const url = safeUrl(String(action.url || ""));
    if (!url) throw new Error("Unsafe navigation URL.");
    // Reuse this task's isolated tab. Only bring it forward when this is the
    // sole active task; parallel tasks must not steal focus from each other.
    const preferred = Number.isInteger(preferredTabId)
      ? await chrome.tabs.get(preferredTabId).catch(() => null)
      : null;
    const shouldFocus = activeTaskIds.size <= 1;
    let tab = null;
    if (preferred?.id) {
      try {
        tab = await chrome.tabs.update(preferred.id, { url, active: shouldFocus });
      } catch (error) {
        console.warn("[MIRADGE Agent] Existing task tab could not navigate; opening a replacement tab.", error);
      }
    }
    if (!tab?.id) tab = await chrome.tabs.create({ url, active: shouldFocus });
    if (!tab?.id) throw new Error("Chrome could not open the requested website.");
    return { action: "open", url: redactObservedUrl(url), tabId: tab.id };
  }

  const tab = await currentTab(preferredTabId);

  if (action.action === "handle_dialog") {
    return withDebugger(tab.id, async target => {
      await debuggerSend(target, "Page.handleJavaScriptDialog", {
        accept: action.accept === true,
        ...(typeof action.promptText === "string" ? { promptText: action.promptText } : {})
      });
      return { action: "handle_dialog", accepted: action.accept === true };
    });
  }
  if (action.action === "wait_for") {
    const timeout = Math.max(500, Math.min(30000, Number(action.timeoutMs || 10000)));
    return executeInPage(tab.id, async (selector, text, state, timeoutMs) => {
      const start = Date.now(), wantedState = state || "visible";
      while (Date.now() - start < timeoutMs) {
        let element = null;
        if (selector) {
          const parts = String(selector).split(/\s*>>>\s*/); let root = document;
          for (let i=0;i<parts.length;i++) { try { element=root.querySelector(parts[i]); } catch { element=null; } if(!element) break; if(i<parts.length-1) root=element.shadowRoot; if(!root) break; }
        }
        const isVisible = Boolean(element && element.getClientRects().length && getComputedStyle(element).visibility !== "hidden" && getComputedStyle(element).display !== "none");
        const hasText = text ? (document.body?.innerText || "").includes(text) : false;
        const matched = selector ? (wantedState === "hidden" ? !isVisible : isVisible) : (wantedState === "hidden" ? !hasText : hasText);
        if (matched) return { action: "wait_for", matched: true, state: wantedState, elapsedMs: Date.now()-start, textMatched: hasText, selectorMatched: isVisible };
        await new Promise(resolve=>setTimeout(resolve,200));
      }
      throw new Error("Timed out waiting for the requested page state after "+timeoutMs+" ms.");
    }, [action.selector || "", action.text || "", action.state || "visible", timeout], action.frameId);
  }
  if (action.action === "select_option") {
    return executeInPage(tab.id, (selector, label, value) => {
      const parts = String(selector || "").split(/\s*>>>\s*/); let root = document, element = null;
      for(let i=0;i<parts.length;i++){try{element=root.querySelector(parts[i]);}catch{}if(!element)break;if(i<parts.length-1)root=element.shadowRoot;if(!root)break;}
      if (!(element instanceof HTMLSelectElement)) throw new Error("Target is not a native select. Use the observed combobox and choose its visible option.");
      const option = [...element.options].find(item => (value && item.value === value) || (label && item.textContent.trim() === label));
      if (!option || option.disabled) throw new Error("The requested dropdown option was not found or is disabled.");
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,"value")?.set?.call(element,option.value);
      element.dispatchEvent(new Event("input",{bubbles:true})); element.dispatchEvent(new Event("change",{bubbles:true}));
      return { action:"select_option", selectedLabel:option.textContent.trim(), selectedValue:option.value, verified:element.value===option.value };
    }, [action.selector, action.label || "", action.value || ""], action.frameId);
  }
  if (action.action === "click_at" || action.action === "move_to") {
    const screenshotX=Number(action.x),screenshotY=Number(action.y);
    const size=await executeInPage(tab.id,()=>({width:innerWidth,height:innerHeight,devicePixelRatio:window.devicePixelRatio||1}));
    const scale=Math.max(1,Math.min(4,Number(size?.devicePixelRatio)||1));
    const pixelWidth=Number(size?.width)*scale,pixelHeight=Number(size?.height)*scale;
    if(!size||screenshotX<0||screenshotY<0||screenshotX>=pixelWidth||screenshotY>=pixelHeight) {
      throw new Error("Coordinates fall outside the current screenshot viewport. Inspect the page and screenshot again.");
    }
    // CDP mouse events use CSS pixels, while Page.captureScreenshot returns
    // device pixels on HiDPI displays. Convert screenshot pixels to CSS pixels.
    const x=screenshotX/scale,y=screenshotY/scale;
    return action.action==="click_at"
      ? {...await clickAt(tab.id,x,y),screenshotPoint:{x:screenshotX,y:screenshotY},cssPoint:{x,y},devicePixelRatio:scale}
      : {...await hoverAt(tab.id,x,y),screenshotPoint:{x:screenshotX,y:screenshotY},cssPoint:{x,y},devicePixelRatio:scale};
  }
  if (action.action === "hover" || action.action === "double_click") {
    const rect=await elementBounds(tab.id,action.selector,action.targetDescription,action.frameId);
    return action.action==="hover"?hoverAt(tab.id,rect.x,rect.y):clickAt(tab.id,rect.x,rect.y,2);
  }
  if (action.action === "drag") {
    const from=await elementBounds(tab.id,action.sourceSelector,action.sourceDescription,action.frameId);
    const to=await elementBounds(tab.id,action.targetSelector,action.targetDescription,action.frameId);
    return withDebugger(tab.id,async target=>{
      await debuggerSend(target,"Input.dispatchMouseEvent",{type:"mouseMoved",x:from.x,y:from.y,button:"none",buttons:0});
      await debuggerSend(target,"Input.dispatchMouseEvent",{type:"mousePressed",x:from.x,y:from.y,button:"left",buttons:1});
      for(let i=1;i<=16;i++){const ratio=i/16;await debuggerSend(target,"Input.dispatchMouseEvent",{type:"mouseMoved",x:from.x+(to.x-from.x)*ratio,y:from.y+(to.y-from.y)*ratio,button:"left",buttons:1});}
      await debuggerSend(target,"Input.dispatchMouseEvent",{type:"mouseReleased",x:to.x,y:to.y,button:"left",buttons:0});
      return {action:"drag",from:{x:from.x,y:from.y},to:{x:to.x,y:to.y},trustedInput:true};
    });
  }
  if (action.action === "file_upload") {
    const ids=Array.isArray(action.fileIds)?action.fileIds.slice(0,6):[];
    if(!ids.length||ids.some(id=>typeof id!=="string"||!/^[0-9a-f-]{36}$/i.test(id))) throw new Error("File upload requires user-selected attachment IDs.");
    const keys=ids.map(id=>"agentFile_"+id),stored=await chrome.storage.local.get(keys),files=keys.map(key=>stored[key]).filter(Boolean);
    if(files.length!==ids.length) throw new Error("One or more selected files are no longer available on this device. Attach them again.");
    if(files.reduce((sum,file)=>sum+Number(file.size||0),0)>5*1024*1024) throw new Error("Selected uploads exceed the 5 MB task limit.");
    const uploaded=await executeInPage(tab.id,(selector,definitions)=>{
      const parts=String(selector||"").split(/\s*>>>\s*/);let root=document,element=null;
      for(let i=0;i<parts.length;i++){try{element=root.querySelector(parts[i]);}catch{}if(!element)break;if(i<parts.length-1)root=element.shadowRoot;if(!root)break;}
      if(!(element instanceof HTMLInputElement)||element.type!=="file")throw new Error("The observed target is not a file input.");
      if(!element.multiple&&definitions.length>1)throw new Error("This file input accepts only one file.");
      const transfer=new DataTransfer();
      for(const item of definitions){const binary=atob(item.data),bytes=new Uint8Array(binary.length);for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);transfer.items.add(new File([bytes],item.name,{type:item.type||"application/octet-stream"}));}
      element.files=transfer.files;element.dispatchEvent(new Event("input",{bubbles:true}));element.dispatchEvent(new Event("change",{bubbles:true}));
      return {action:"file_upload",files:[...element.files].map(file=>({name:file.name,size:file.size,type:file.type})),verified:[...element.files].length===definitions.length};
    },[action.selector,files.map(file=>({name:file.name,type:file.type,data:String(file.dataUrl||"").split(",")[1]||""}))],action.frameId);
    if(!uploaded?.verified)throw new Error("The website did not confirm all selected files.");
    await chrome.storage.local.remove(keys);return uploaded;
  }
  if (action.action === "inspect_diagnostics") {
    const captured=[];
    return withDebugger(tab.id,async target=>{
      const listener=(source,method,params)=>{
        if(source.tabId!==tab.id)return;
        if(method==="Runtime.consoleAPICalled")captured.push({kind:"console",type:params.type,args:(params.args||[]).slice(0,6).map(a=>redactDiagnosticText(a.value??a.description??a.type))});
        if(method==="Log.entryAdded")captured.push({kind:"log",level:params.entry.level,text:redactDiagnosticText(params.entry.text),url:redactObservedUrl(params.entry.url||"")});
        if(method==="Network.loadingFailed")captured.push({kind:"network_failed",errorText:redactDiagnosticText(params.errorText),requestId:String(params.requestId||"").slice(0,100)});
      };
      chrome.debugger.onEvent.addListener(listener);
      try{await debuggerSend(target,"Runtime.enable");await debuggerSend(target,"Log.enable");await debuggerSend(target,"Network.enable");await new Promise(resolve=>setTimeout(resolve,1200));const resources=await executeInPage(tab.id,()=>performance.getEntriesByType("resource").slice(-60).map(entry=>({name:entry.name,duration:Math.round(entry.duration),transferSize:entry.transferSize||0,initiatorType:entry.initiatorType})));return {action:"inspect_diagnostics",events:captured.slice(-60),resources:resources.map(item=>({...item,name:redactObservedUrl(item.name)}))};}
      finally{chrome.debugger.onEvent.removeListener(listener);}
    });
  }
  if (action.action === "inspect_accessibility") {
    return withDebugger(tab.id, async target => {
      // Chrome scripting frame IDs are numeric extension IDs, while CDP
      // Accessibility.getFullAXTree expects a protocol frame ID string.
      // Keep this snapshot scoped to the main frame; inspect_deep handles child frames.
      if (action.frameId !== undefined) throw new Error("Accessibility snapshots are for the main frame. Use inspect_deep for iframe controls.");
      const tree = await debuggerSend(target, "Accessibility.getFullAXTree");
      const nodes = Array.isArray(tree.nodes) ? tree.nodes : [];
      const snapshot = nodes
        .filter(node => !node.ignored)
        .slice(0, 350)
        .map(node => {
          const properties = {};
          for (const property of (node.properties || [])) {
            const value = property.value && typeof property.value === "object"
              ? (property.value.value ?? property.value.type ?? null)
              : property.value;
            if (value !== null && value !== undefined) properties[property.name] = value;
          }
          return {
            backendDOMNodeId: node.backendDOMNodeId,
            role: node.role?.value || "",
            name: node.name?.value || "",
            description: node.description?.value || "",
            properties
          };
        })
        .filter(node => node.role || node.name || node.backendDOMNodeId);
      return { action: "inspect_accessibility", tabId: tab.id, frameId: action.frameId ?? null, nodes: snapshot };
    });
  }
  if (action.action === "click_accessibility") {
    const backendId = Number(action.backendDOMNodeId);
    if (!Number.isSafeInteger(backendId) || backendId <= 0) throw new Error("Accessibility target must use a backend node ID from the latest page snapshot.");
    return withDebugger(tab.id, async target => {
      await debuggerSend(target, "DOM.enable");
      const pushed = await debuggerSend(target, "DOM.pushNodesByBackendIdsToFrontend", { backendNodeIds: [backendId] });
      const nodeId = pushed.nodeIds?.[0];
      if (!Number.isSafeInteger(nodeId) || nodeId <= 0) throw new Error("The accessibility target is no longer available. Inspect the page again.");
      await debuggerSend(target, "DOM.scrollIntoViewIfNeeded", { nodeId });
      const box = await debuggerSend(target, "DOM.getBoxModel", { nodeId });
      const quad = box.model?.content;
      if (!Array.isArray(quad) || quad.length < 8) throw new Error("The accessibility target has no visible clickable area.");
      const x = (quad[0] + quad[2] + quad[4] + quad[6]) / 4;
      const y = (quad[1] + quad[3] + quad[5] + quad[7]) / 4;
      const metrics = await debuggerSend(target, "Page.getLayoutMetrics");
      const viewport = metrics.cssVisualViewport || metrics.visualViewport || {};
      if (x < 0 || y < 0 || (viewport.clientWidth && x >= viewport.clientWidth) || (viewport.clientHeight && y >= viewport.clientHeight)) {
        throw new Error("The accessibility target is outside the visible viewport. Inspect the page again.");
      }
      await debuggerSend(target, "Input.dispatchMouseEvent", { type: "mouseMoved", x, y, button: "none", buttons: 0 });
      await debuggerSend(target, "Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
      await debuggerSend(target, "Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
      return { action: "click_accessibility", backendDOMNodeId: backendId, x, y, targetDescription: action.targetDescription, dispatched: true };
    });
  }
  if (action.action === "inspect_deep") {
    const frames=await chrome.scripting.executeScript({target:{tabId:tab.id,allFrames:true},func:()=>{
      const visible=element=>{const r=element.getBoundingClientRect(),s=getComputedStyle(element);return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none"&&!element.closest("[aria-hidden=true]");};
      const isSensitiveField=element=>{
        const metadata=[element.type,element.name,element.id,element.getAttribute("autocomplete"),element.getAttribute("aria-label"),element.getAttribute("placeholder"),element.labels?[...element.labels].map(label=>label.innerText).join(" "):"",element.closest("label")?.innerText||""].join(" ");
        return (element instanceof HTMLInputElement&&["password","hidden"].includes(element.type))||/password|passcode|token|secret|otp|one[ -]?time|verification|recovery|authenticator|cvv|cvc|card[ -]?number|security[ -]?code|bank[ -]?account/i.test(metadata);
      };
      const redactObservedUrl=value=>{
        try{
          const url=new URL(String(value||""),location.href);url.username="";url.password="";
          if(/reset|password|token|auth|oauth|session|magic|verify|invite|checkout|payment|order|credential/i.test(url.pathname))return url.origin+"/[redacted-sensitive-path]";
          for(const key of [...url.searchParams.keys()])if(/token|secret|password|passcode|otp|code|state|signature|session|auth|credential|key|nonce|ticket|verification/i.test(key))url.searchParams.set(key,"[redacted]");
          return url.href;
        }catch{return "";}
      };
      const localSelector=element=>{if(element.id)return "#"+CSS.escape(element.id);const tag=element.tagName.toLowerCase(),parent=element.parentElement;if(!parent)return tag;const siblings=[...parent.children].filter(child=>child.tagName===element.tagName);return tag+":nth-of-type("+(siblings.indexOf(element)+1)+")";};
      const localPath=(element,root)=>{const parts=[];let node=element;while(node&&node!==root.host){parts.unshift(localSelector(node));node=node.parentElement;}return parts.join(" > ");};
      const selectorFor=element=>{const root=element.getRootNode();if(root instanceof ShadowRoot)return selectorFor(root.host)+" >>> "+localPath(element,root);const parts=[];let node=element;while(node&&node.nodeType===1){parts.unshift(localSelector(node));if(node.id)break;node=node.parentElement;}return parts.join(" > ");};
      const controls=[],links=[];
      const scan=root=>{for(const element of root.querySelectorAll("button,input,textarea,select,a[href],[role=button],[role=link],[role=combobox],[role=option],[role=menuitem],[contenteditable=true]")){if(!visible(element))continue;const r=element.getBoundingClientRect(),label=(element.labels?[...element.labels].map(x=>x.innerText.trim()).join(" "):"")||(element.closest("label")?.innerText||"").trim();const item={tag:element.tagName,role:element.getAttribute("role")||"",text:(element.innerText||element.getAttribute("aria-label")||element.getAttribute("placeholder")||element.getAttribute("title")||"").trim().replace(/\s+/g," ").slice(0,160),label,ariaLabel:element.getAttribute("aria-label")||"",placeholder:element.getAttribute("placeholder")||"",type:element.getAttribute("type")||"",selector:selectorFor(element),rect:{x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)},disabled:Boolean(element.disabled),value:isSensitiveField(element)?"":(("value"in element)?String(element.value||"").slice(0,120):""),sensitiveValueRedacted:isSensitiveField(element)};if(element instanceof HTMLAnchorElement)links.push({...item,href:redactObservedUrl(element.href),hrefRedacted:redactObservedUrl(element.href)!==element.href});else controls.push(item);}
      for(const host of root.querySelectorAll("*"))if(host.shadowRoot)scan(host.shadowRoot);};
      scan(document);return {url:redactObservedUrl(location.href),title:document.title,text:(document.body?.innerText||"").slice(0,10000),controls:controls.slice(0,180),links:links.slice(0,160),viewport:{width:innerWidth,height:innerHeight,devicePixelRatio:window.devicePixelRatio||1,screenshotWidth:Math.round(innerWidth*(window.devicePixelRatio||1)),screenshotHeight:Math.round(innerHeight*(window.devicePixelRatio||1))}};
    }});
    return {action:"inspect_deep",tabId:tab.id,frames:frames.map(frame=>({...frame.result,frameId:frame.frameId})).filter(frame=>frame.url)};
  }

  if (action.action === "back") {
    await chrome.tabs.goBack(tab.id).catch(()=>{});
    return {action:"back",url:redactObservedUrl(tab.url)};
  }
  if (action.action === "reload") {
    await chrome.tabs.reload(tab.id);
    return {action:"reload",url:redactObservedUrl(tab.url)};
  }
  if (action.action === "scroll") {
    return executeInPage(tab.id,(amount)=>{window.scrollBy({top:amount,left:0,behavior:"instant"});return {scrollY:window.scrollY};},[action.amount]);
  }
  if (action.action === "inspect") {
    const page = await executeInPage(tab.id,()=>{
      const selectorFor=(element)=>{
        const parts=[];
        let node=element;
        while(node&&node.nodeType===1){
          if(node.id){parts.unshift("#"+CSS.escape(node.id));break;}
          const tag=node.tagName.toLowerCase();
          const parent=node.parentElement;
          if(!parent){parts.unshift(tag);break;}
          const siblings=[...parent.children].filter(child=>child.tagName===node.tagName);
          parts.unshift(tag+":nth-of-type("+(siblings.indexOf(node)+1)+")");
          node=parent;
        }
        return parts.join(" > ");
      };
      const isSensitiveField=(element)=>{
        const metadata=[
          element.type,element.name,element.id,element.getAttribute("autocomplete"),
          element.getAttribute("aria-label"),element.getAttribute("placeholder"),
          element.labels?[...element.labels].map(label=>label.innerText).join(" "):"",
          element.closest("label")?.innerText||""
        ].join(" ");
        return (element instanceof HTMLInputElement && ["password","hidden"].includes(element.type)) ||
          /password|passcode|token|secret|otp|one[ -]?time|verification|recovery|authenticator|cvv|cvc|card[ -]?number|security[ -]?code|bank[ -]?account/i.test(metadata);
      };
      const redactObservedUrl=(value)=>{
        try{
          const url=new URL(String(value||""),location.href);
          url.username="";url.password="";
          if(/reset|password|token|auth|oauth|session|magic|verify|invite|checkout|payment|order|credential/i.test(url.pathname))return url.origin+"/[redacted-sensitive-path]";
          for(const key of [...url.searchParams.keys()]){
            if(/token|secret|password|passcode|otp|code|state|signature|session|auth|credential|key|nonce|ticket|verification/i.test(key))url.searchParams.set(key,"[redacted]");
          }
          return url.href;
        }catch{return "";}
      };
      return {
        url:redactObservedUrl(location.href),
        title:document.title,
        readyState:document.readyState,
        pageStatus:document.readyState === "loading" ? "rendering" : "interactive",
        scrollY:Math.round(window.scrollY),
        viewport:{width:window.innerWidth,height:window.innerHeight,devicePixelRatio:window.devicePixelRatio||1,screenshotWidth:Math.round(window.innerWidth*(window.devicePixelRatio||1)),screenshotHeight:Math.round(window.innerHeight*(window.devicePixelRatio||1))},
        loadingIndicators:[...document.querySelectorAll('[aria-busy="true"],[role="progressbar"],ytd-page-manager[loading]')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0}).slice(0,12).map(e=>({tag:e.tagName,role:e.getAttribute("role")||"",label:e.getAttribute("aria-label")||"",text:(e.innerText||"").trim().slice(0,100)})),
        text:(document.body?.innerText || "").slice(0,14000),
        links:[...document.querySelectorAll("a[href]")].filter(a=>{const r=a.getBoundingClientRect(),s=getComputedStyle(a);return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none"&&!a.closest("[aria-hidden=true]")}).slice(0,240).map(a=>({text:(a.innerText||a.textContent||a.getAttribute("aria-label")||a.getAttribute("title")||"").trim().replace(/\s+/g," ").slice(0,180),href:redactObservedUrl(a.href),hrefRedacted:redactObservedUrl(a.href)!==a.href,selector:selectorFor(a),role:a.getAttribute("role")||"link",visible:true,title:a.getAttribute("title")||"",ariaLabel:a.getAttribute("aria-label")||"",nearbyText:(a.parentElement?.innerText||"").trim().replace(/\s+/g," ").slice(0,220)})),
        controls:[...document.querySelectorAll("button,input,textarea,select,[role=button],[role=link],[role=checkbox],[role=radio],[role=combobox],[role=option],[role=menuitem],[contenteditable=true],[tabindex]:not([tabindex='-1'])")]
          .filter(e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=="hidden"&&s.display!=="none"&&!e.closest("[aria-hidden=true]")&&!e.disabled})
          .slice(0,320).map(e=>{
          const linked=(e.labels?[...e.labels].map(label=>(label.innerText||"").trim()).filter(Boolean).join(" "):"") ||
            (e.getAttribute("aria-labelledby")?(document.getElementById(e.getAttribute("aria-labelledby"))?.innerText||"").trim():"") ||
            (e.closest("label")?.innerText||"").trim() ||
            (e.previousElementSibling?.textContent||"").trim().slice(0,120);
          const nearby=(e.parentElement?.innerText||"").trim().replace(/\s+/g," ").slice(0,180);
          return {
          tag:e.tagName,text:(((e.textContent||"").trim()||e.getAttribute("aria-label")||e.getAttribute("placeholder")||e.getAttribute("title")||"").trim().slice(0,180)),
          id:e.id||"",name:e.getAttribute("name")||"",
          type:e instanceof HTMLInputElement ? e.type : e instanceof HTMLTextAreaElement ? "textarea" : e instanceof HTMLSelectElement ? "select" : e instanceof HTMLElement && e.isContentEditable ? "contenteditable" : e.getAttribute("type")||"",
          placeholder:e.getAttribute("placeholder")||"",ariaLabel:e.getAttribute("aria-label")||"",role:e.getAttribute("role")||"",label:linked,nearbyText:nearby,
          value:isSensitiveField(e)?"":(("value" in e && typeof e.value === "string") ? e.value.slice(0,160) : undefined),sensitiveValueRedacted:isSensitiveField(e),visible:true,
          rect:(()=>{const r=e.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}})(),
          disabled:Boolean(e.disabled),readOnly:Boolean(e.readOnly),required:Boolean(e.required),checked:e instanceof HTMLInputElement ? e.checked : undefined,
          options:e instanceof HTMLSelectElement ? [...e.options].slice(0,40).map(option=>({label:(option.textContent||"").trim().slice(0,120),value:option.value,disabled:option.disabled})) : undefined,selector:selectorFor(e)
        }})
      };
    });
    return { ...page, tabId: tab.id };
  }
  if (action.action === "screenshot") {
    const captured = await withDebugger(tab.id,target=>debuggerSend(target,"Page.captureScreenshot",{format:"png",fromSurface:true,captureBeyondViewport:false}));
    return {data:"data:image/png;base64,"+captured.data,tabId:tab.id,capturedUrl:tab.url};
  }
  if (action.action === "click") {
    const target = await executeInPage(tab.id,(selector,description)=>{
      const norm=value=>String(value||"").replace(/\s+/g," ").trim().toLocaleLowerCase();
      const deepQuery=value=>{const parts=String(value||"").split(/\s*>>>\s*/);let root=document,found=null;for(let i=0;i<parts.length;i++){try{found=root.querySelector(parts[i]);}catch{return null;}if(!found)return null;if(i<parts.length-1)root=found.shadowRoot;if(!root)return null;}return found;};
      let el=null;try{el=deepQuery(selector)}catch{}
      const usable=node=>node instanceof HTMLElement&&node.getClientRects().length>0&&!node.matches(":disabled,[aria-disabled='true']")&&getComputedStyle(node).visibility!=="hidden";
      const matchesDescription=(node,wanted)=>[node.innerText,node.getAttribute("aria-label"),node.getAttribute("title"),node.getAttribute("value")].some(value=>norm(value)===wanted||norm(value).includes(wanted));
      if(usable(el)&&norm(description)&&!matchesDescription(el,norm(description)))el=null;
      if(!usable(el)){
        const candidates=[...document.querySelectorAll("button,a[href],[role=button],[role=link],[role=menuitem],[role=option],input[type=button],input[type=submit]")].filter(usable);
        const wanted=norm(description);
        const exact=candidates.filter(node=>[node.innerText,node.getAttribute("aria-label"),node.getAttribute("title"),node.getAttribute("value")].some(value=>norm(value)===wanted));
        const partial=candidates.filter(node=>[node.innerText,node.getAttribute("aria-label"),node.getAttribute("title")].some(value=>wanted&&norm(value).includes(wanted)));
        const matches=exact.length?exact:partial;
        if(matches.length!==1)throw new Error(matches.length?"Target is ambiguous ("+matches.length+" matches). Inspect the page and choose a more specific target.":"Target not found; inspect the current page again.");
        el=matches[0];
      }
      if(!usable(el))throw new Error("Target is no longer visible or enabled; inspect the page again.");
      el.scrollIntoView({block:"center",inline:"center"});
      const rect=el.getBoundingClientRect();
      return {x:rect.left+rect.width/2,y:rect.top+rect.height/2,frameLocal:Boolean(window!==window.top),tag:el.tagName,text:(el.innerText||el.getAttribute("aria-label")||el.getAttribute("value")||"").trim().slice(0,300),href:el instanceof HTMLAnchorElement?el.href:null};
    },[action.selector,action.targetDescription],action.frameId);
    if(!target)throw new Error("Browser click target could not be resolved.");
    let inputResult;
    if(action.frameId!==undefined&&action.frameId!==0){
      inputResult=await executeInPage(tab.id,(selector,description)=>{
        const parts=String(selector||"").split(/\s*>>>\s*/);let root=document,el=null;
        for(let i=0;i<parts.length;i++){try{el=root.querySelector(parts[i]);}catch{}if(!el)break;if(i<parts.length-1)root=el.shadowRoot;if(!root)break;}
        if(!(el instanceof HTMLElement)||!el.getClientRects().length)throw new Error("Frame click target became unavailable.");
        el.click();return {dispatched:true,frameLocal:true};
      },[action.selector,action.targetDescription],action.frameId);
    }else{
      inputResult=await clickAt(tab.id,target.x,target.y);
    }
    return {tag:target.tag,text:target.text,href:redactObservedUrl(target.href),frameLocal:Boolean(target.frameLocal),...inputResult};
  }
    if (action.action === "type") {
    if(typeof action.text!=="string")throw new Error("Typing requires text.");
    const prepare=(frameId)=>executeInPage(tab.id,(selector,description)=>{
      const deepQuery=value=>{const parts=String(value||"").split(/\s*>>>\s*/);let root=document,found=null;for(let i=0;i<parts.length;i++){try{found=root.querySelector(parts[i]);}catch{return null;}if(!found)return null;if(i<parts.length-1)root=found.shadowRoot;if(!root)return null;}return found;};
      const norm=value=>String(value||"").replace(/\s+/g," ").trim().toLocaleLowerCase();
      const matchesDescription=(node,wanted)=>{
        if(!wanted)return false;
        const values=[node.getAttribute("aria-label"),node.getAttribute("placeholder"),node.getAttribute("name"),node.getAttribute("id"),node.getAttribute("title"),node.labels?[...node.labels].map(x=>x.innerText).join(" "):"",node.closest("label")?.innerText]
          .map(norm).filter(Boolean);
        return values.some(value=>value===wanted||value.includes(wanted)||(value.length>=3&&wanted.includes(value)));
      };
      let el=null;try{el=deepQuery(selector)}catch{}
      // Keep the observation-to-action label check to prevent a stale selector
      // from typing into a different field. The symmetric match handles sites
      // whose actual placeholder is shorter than the planner's description.
      if(el&&description&&!matchesDescription(el,norm(description)))el=null;
      // A selector copied from the immediately preceding page observation is
      // stronger evidence than a model-generated description. Do not discard a
      // valid observed editable merely because its placeholder is shorter
      // (for example, "Search" versus "Search YouTube"). The editable-type,
      // visibility and disabled checks below still gate native typing.
      if(!(el instanceof HTMLInputElement||el instanceof HTMLTextAreaElement||el instanceof HTMLElement)){
        const wanted=norm(description);
        const candidates=[...document.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]),textarea,[contenteditable=true],[role=textbox]")].filter(node=>node.getClientRects().length>0&&!node.disabled&&!node.readOnly);
        const matches=candidates.filter(node=>matchesDescription(node,wanted));
        if(matches.length!==1)throw new Error(matches.length?"Editable target is ambiguous; inspect the page again.":"Editable target not found; inspect the page again.");
        el=matches[0];
      }
      if(el.getClientRects().length===0||el.disabled||el.readOnly)throw new Error("Editable target is hidden, disabled, or read-only.");
      if(el instanceof HTMLInputElement){
        if(!["text","email","search","tel","url","password"].includes(el.type))throw new Error("Use the form-fill action for this input type.");
        el.focus();el.select();
      }else if(el instanceof HTMLTextAreaElement){
        el.focus();el.select();
      }else if(el.isContentEditable||el.getAttribute("role")==="textbox"){
        el.focus();
        const selection=window.getSelection(),range=document.createRange();
        range.selectNodeContents(el);selection?.removeAllRanges();selection?.addRange(range);
      }else{
        throw new Error("Typing target is not a supported editable control.");
      }
      return {tag:el.tagName,type:el.getAttribute("type")||"",frameLocal:Boolean(window!==window.top),selected:true};
    },[action.selector,action.targetDescription],frameId);
    let preparedFrameId=action.frameId;
    let prepared=null;
    // A navigation can invalidate the previously observed iframe ID. A stale
    // frame can reject executeScript outright, so catch that failure and retry
    // only in the top frame using the observed label/description.
    try { prepared=await prepare(preparedFrameId); }
    catch (error) { if(action.frameId===undefined) throw error; }
    if(!prepared?.selected&&action.frameId!==undefined){
      preparedFrameId=undefined;
      try { prepared=await prepare(undefined); }
      catch (error) { throw new Error("Typing target could not be prepared after the page changed: "+String(error?.message||error)); }
    }
    if(!prepared?.selected)throw new Error("Typing target could not be prepared. The page or frame changed; inspect the page again.");
    await withDebugger(tab.id,target=>debuggerSend(target,"Input.insertText",{text:action.text}));
    const after=await executeInPage(tab.id,(selector,expectedText)=>{
      const parts=String(selector||"").split(/\s*>>>\s*/);let root=document,el=null;
      for(let i=0;i<parts.length;i++){try{el=root.querySelector(parts[i]);}catch{}if(!el)break;if(i<parts.length-1)root=el.shadowRoot;if(!root)break;}
      // When the selector was stale but the labelled fallback succeeded, the
      // focused editable is the authoritative target for post-input verification.
      if(!el){const active=document.activeElement;el=active instanceof HTMLInputElement||active instanceof HTMLTextAreaElement||active instanceof HTMLElement&& (active.isContentEditable||active.getAttribute("role")==="textbox")?active:null;}
      if(!el)throw new Error("Typing target disappeared after native text input.");
      const actual=("value" in el?el.value:el.textContent)||"";
      return {tag:el.tagName,length:String(actual).length,verified:String(actual)===expectedText};
    },[action.selector,action.text],preparedFrameId);
    if(!after?.verified)throw new Error("Chrome sent the text input, but the page did not retain the exact requested field value.");
    return {tag:prepared.tag,length:after.length,verified:true,method:"native-input"};
  }
    if (action.action === "fill_form") {
    const fields = action.fields;
    if (!Array.isArray(fields) || fields.length < 1 || fields.length > 20) {
      throw new Error("Form fill requires between 1 and 20 observed fields.");
    }
    return executeInPage(tab.id,(definitions)=>{
      const deepQuery=value=>{const parts=String(value||"").split(/\s*>>>\s*/);let root=document,found=null;for(let i=0;i<parts.length;i++){try{found=root.querySelector(parts[i]);}catch{return null;}if(!found)return null;if(i<parts.length-1)root=found.shadowRoot;if(!root)return null;}return found;};

      const targets = definitions.map((field)=>{
        if (!field || typeof field.selector !== "string" || typeof field.targetDescription !== "string") {
          throw new Error("Every form field must include its observed selector and description.");
        }
        let el;
        try { el = deepQuery(field.selector); }
        catch { throw new Error("Invalid selector for " + field.targetDescription); }
        if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement || (el instanceof HTMLElement && el.isContentEditable))) {
          throw new Error("Form control not found for " + field.targetDescription);
        }
        const normalizedDescription = String(field.targetDescription || "").replace(/\s+/g, " ").trim().toLocaleLowerCase();
        const observedName = [
          el.getAttribute("aria-label"),
          el.getAttribute("placeholder"),
          el.getAttribute("name"),
          el.getAttribute("id"),
          el.labels ? [...el.labels].map(label => label.innerText).join(" ") : "",
          el.closest("label")?.innerText || "",
          el.previousElementSibling?.textContent || ""
        ].filter(Boolean).join(" ").replace(/\s+/g, " ").trim().toLocaleLowerCase();
        if (normalizedDescription && observedName &&
            !observedName.includes(normalizedDescription) &&
            !normalizedDescription.includes(observedName)) {
          throw new Error("The observed form target no longer matches " + field.targetDescription + "; inspect the page and map the field again.");
        }
        const actualType = el instanceof HTMLInputElement ? (el.type || "text").toLowerCase() : el instanceof HTMLTextAreaElement ? "textarea" : el instanceof HTMLSelectElement ? "select" : "contenteditable";
        const observedType = typeof field.type === "string" ? field.type.toLowerCase() : "";
        const textLikeTypes = new Set(["text","email","search","tel","url","password"]);
        const compatibleType = !observedType || observedType === actualType ||
          (textLikeTypes.has(observedType) && textLikeTypes.has(actualType));
        if (!compatibleType) {
          throw new Error("The observed field type changed for " + field.targetDescription + " (expected " + observedType + ", found " + actualType + "); inspect the page again.");
        }
        if (el instanceof HTMLInputElement && el.type === "file") {
          throw new Error("Browser security does not allow MIRADGE to set file picker contents.");
        }
        if (el instanceof HTMLInputElement && ["button","submit","reset","image"].includes(el.type)) {
          throw new Error("MIRADGE fills data fields only; it does not change form action buttons.");
        }
        if (el.disabled || ("readOnly" in el && el.readOnly) || el.getClientRects().length === 0) {
          throw new Error("Form control is disabled, read-only, or not visible: " + field.targetDescription);
        }
        return { field, el };
      });
      const results = [];
      for (const {field,el} of targets) {
        el.scrollIntoView({block:"center",inline:"center"});
        el.focus();
        if (el instanceof HTMLInputElement && ["checkbox","radio"].includes(el.type)) {
          if (typeof field.checked !== "boolean") {
            throw new Error("Checkbox/radio needs an explicit checked value: " + field.targetDescription);
          }
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"checked")?.set?.call(el,field.checked);
        } else if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
          if (typeof field.value !== "string") throw new Error("Text/select controls need a string value: " + field.targetDescription);
          const proto = el instanceof HTMLInputElement ? HTMLInputElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLSelectElement.prototype;
          Object.getOwnPropertyDescriptor(proto,"value")?.set?.call(el,field.value);
        } else {
          if (typeof field.value !== "string") throw new Error("Editable text requires a string value: " + field.targetDescription);
          el.textContent = field.value;
        }
        el.dispatchEvent(new InputEvent("input",{bubbles:true,inputType:"insertText",data:typeof field.value==="string"?field.value:null}));
        el.dispatchEvent(new Event("change",{bubbles:true}));
        const matches = el instanceof HTMLInputElement && ["checkbox","radio"].includes(el.type)
          ? el.checked === field.checked
          : typeof field.value === "string" && (el instanceof HTMLElement && el.isContentEditable ? el.textContent === field.value : "value" in el && el.value === field.value);
        results.push({
          targetDescription:field.targetDescription,
          kind:el instanceof HTMLSelectElement ? "select" : el instanceof HTMLInputElement ? el.type : el instanceof HTMLTextAreaElement ? "textarea" : "contenteditable",
          length:typeof field.value==="string" ? field.value.length : 0,
          verified:matches,
          ...(el instanceof HTMLInputElement && ["checkbox","radio"].includes(el.type) ? {checked:el.checked} : {})
        });
      }
      return {action:"fill_form",filled:results.length,fields:results,submitted:false};
    },[fields],action.frameId);
  }
  if (action.action === "press") {
    const raw=String(action.key||"").split("+").map(value=>value.trim().toUpperCase());
    if(!raw.length||raw.length>4||raw.some(value=>!value))throw new Error("Use a supported key or shortcut.");
    const modifiers={CTRL:{key:"Control",code:"ControlLeft",bit:2,vkey:17},CONTROL:{key:"Control",code:"ControlLeft",bit:2,vkey:17},SHIFT:{key:"Shift",code:"ShiftLeft",bit:8,vkey:16},ALT:{key:"Alt",code:"AltLeft",bit:1,vkey:18},META:{key:"Meta",code:"MetaLeft",bit:4,vkey:91},CMD:{key:"Meta",code:"MetaLeft",bit:4,vkey:91},COMMAND:{key:"Meta",code:"MetaLeft",bit:4,vkey:91}};
    const keys={ENTER:["Enter","Enter",13],RETURN:["Enter","Enter",13],TAB:["Tab","Tab",9],ESC:["Escape","Escape",27],ESCAPE:["Escape","Escape",27],BACKSPACE:["Backspace","Backspace",8],DELETE:["Delete","Delete",46],SPACE:[" ","Space",32],LEFT:["ArrowLeft","ArrowLeft",37],RIGHT:["ArrowRight","ArrowRight",39],UP:["ArrowUp","ArrowUp",38],DOWN:["ArrowDown","ArrowDown",40],HOME:["Home","Home",36],END:["End","End",35],PAGEUP:["PageUp","PageUp",33],PAGEDOWN:["PageDown","PageDown",34]};
    const modifierItems=raw.filter(value=>modifiers[value]).map(value=>modifiers[value]);
    const base=raw.filter(value=>!modifiers[value]);
    if(base.length!==1)throw new Error("A shortcut must contain exactly one non-modifier key.");
    const name=base[0];
    let keyInfo=keys[name];
    if(!keyInfo&&/^[A-Z]$/.test(name))keyInfo=[name.toLowerCase(),"Key"+name,name.charCodeAt(0)];
    if(!keyInfo&&/^[0-9]$/.test(name))keyInfo=[name,"Digit"+name,name.charCodeAt(0)];
    if(!keyInfo)throw new Error("Unsupported browser key: "+name);
    return withDebugger(tab.id,async target=>{
      let modifierMask=0;
      for(const modifier of modifierItems){
        modifierMask|=modifier.bit;
        await debuggerSend(target,"Input.dispatchKeyEvent",{type:"rawKeyDown",key:modifier.key,code:modifier.code,windowsVirtualKeyCode:modifier.vkey,nativeVirtualKeyCode:modifier.vkey,modifiers:modifierMask});
      }
      const [key,code,vkey]=keyInfo;
      await debuggerSend(target,"Input.dispatchKeyEvent",{type:"rawKeyDown",key,code,windowsVirtualKeyCode:vkey,nativeVirtualKeyCode:vkey,modifiers:modifierMask});
      if(!modifierMask&&key.length===1){
        await debuggerSend(target,"Input.dispatchKeyEvent",{type:"char",key,code,text:key,unmodifiedText:key,windowsVirtualKeyCode:vkey,nativeVirtualKeyCode:vkey,modifiers:0});
      }else{
        await debuggerSend(target,"Input.dispatchKeyEvent",{type:"keyDown",key,code,windowsVirtualKeyCode:vkey,nativeVirtualKeyCode:vkey,modifiers:modifierMask});
      }
      await debuggerSend(target,"Input.dispatchKeyEvent",{type:"keyUp",key,code,windowsVirtualKeyCode:vkey,nativeVirtualKeyCode:vkey,modifiers:modifierMask});
      for(const modifier of modifierItems.reverse()){
        modifierMask&=~modifier.bit;
        await debuggerSend(target,"Input.dispatchKeyEvent",{type:"keyUp",key:modifier.key,code:modifier.code,windowsVirtualKeyCode:modifier.vkey,nativeVirtualKeyCode:modifier.vkey,modifiers:modifierMask});
      }
      return {action:"press",key:action.key,trustedInput:true};
    });
  }
  
  throw new Error("Unsupported browser action: " + String(action?.action || "unknown") + ". Re-inspect the page and choose a supported action.");
}

async function ensureTaskTab(task) {
  const savedId = Number.isInteger(task.result?.tabId) ? Number(task.result.tabId) : null;
  const sourceId = Number.isInteger(task.instructions?.tabId) ? Number(task.instructions.tabId) : null;
  if (savedId && (activeTaskIds.size <= 1 || savedId !== sourceId)) {
    const saved = await chrome.tabs.get(savedId).catch(() => null);
    if (saved?.id && safeUrl(saved.url || "")) return saved.id;
  }

  const source = sourceId ? await chrome.tabs.get(sourceId).catch(() => null) : null;
  const sourceUrl = safeUrl(source?.url || "");
  // A lone task can operate in the tab the user explicitly shared. As soon
  // as tasks overlap, each receives its own tab cloned from that starting URL.
  if (activeTaskIds.size <= 1 && source?.id && sourceUrl) return source.id;
  if (activeTaskIds.size <= 1) {
    const current = await currentTab();
    if (current?.id && safeUrl(current.url || "")) return current.id;
  }

  const initialUrl = sourceUrl || "https://www.google.com/";
  const taskTab = await chrome.tabs.create({ url: initialUrl, active: activeTaskIds.size <= 1 });
  if (!Number.isInteger(taskTab?.id)) throw new Error("Chrome could not allocate an isolated tab for this task.");
  return taskTab.id;
}

function workflowUrl(value) {
  try {
    const url = new URL(String(value || ""));
    if (!["http:", "https:"].includes(url.protocol)) return "";
    url.search = "";
    url.hash = "";
    if (/(?:reset|password|token|auth|oauth|session|magic|verify|invite|checkout|payment|order|cart|credential)/i.test(url.pathname)) return "";
    return url.origin + url.pathname;
  } catch { return ""; }
}

function workflowAction(action) {
  if (!action || typeof action !== "object") return null;
  const sensitive = /\b(send|submit|pay|payment|purchase|buy|checkout|delete|remove|publish|post|book|booking|reserve|follow|subscribe|like|transfer|confirm|approve|share|invite|upload|download|sign|login|logout|password|credential|otp)\b/i;
  const targetText = [action.targetDescription, action.sourceDescription, action.selector, action.sourceSelector, action.url].filter(Boolean).join(" ");
  if (sensitive.test(targetText)) return null;
  if (action.action === "open") {
    const url = workflowUrl(action.url);
    return url ? { action: "open", url } : null;
  }
  if (["back", "reload"].includes(action.action)) return { action: action.action };
  if (action.action === "click" && typeof action.selector === "string" && typeof action.targetDescription === "string") {
    return { action: "click", selector: action.selector.slice(0, 500), targetDescription: action.targetDescription.slice(0, 200) };
  }
  if (action.action === "scroll" && Number.isFinite(action.amount)) {
    return { action: "scroll", amount: Math.max(-3000, Math.min(3000, action.amount)) };
  }
  if (action.action === "wait_for" && typeof action.selector === "string") {
    return { action: "wait_for", selector: action.selector.slice(0, 500), state: action.state === "hidden" ? "hidden" : "visible", timeoutMs: Math.max(500, Math.min(30000, Number(action.timeoutMs || 10000))) };
  }
  // Never store typed values, form contents, credentials, file IDs, downloads,
  // accessibility node IDs, coordinates, dialog decisions, or keyboard input.
  return null;
}

function workflowObservationSignature(page) {
  if (!page || typeof page !== "object") return "";
  return JSON.stringify({
    url: workflowUrl(page.url),
    title: String(page.title || "").slice(0, 180),
    text: String(page.text || "").replace(/\s+/g, " ").slice(0, 1400),
    scrollY: page.scrollY,
    controls: (page.controls || []).slice(0, 80).map(item => [item.tag,item.role,item.text,item.label,item.value,item.checked,item.disabled]),
    links: (page.links || []).slice(0, 60).map(item => [item.text,workflowUrl(item.href),item.visible])
  });
}

async function recordWorkflowAction(task, action, before, after) {
  if (task.instructions?.workflowId) return;
  const definition = workflowAction(action);
  if (!definition || !before?.url || !after?.url) return;
  const startUrl = workflowUrl(before.url);
  const expectedUrl = workflowUrl(after.url);
  if (!startUrl || !expectedUrl) return;
  if (definition.action === "click" && workflowObservationSignature(before) === workflowObservationSignature(after)) return;
  const stored = await chrome.storage.local.get("workflowRecording");
  const recording = stored.workflowRecording;
  if (!recording || typeof recording.id !== "string") return;
  if (recording.taskId && recording.taskId !== task.id) return;
  const steps = Array.isArray(recording.steps) ? recording.steps.slice(0, 40) : [];
  if (steps.length >= 40) return;
  steps.push({
    action: definition,
    beforeUrl: workflowUrl(before.url),
    expectedUrl,
    recordedAt: new Date().toISOString()
  });
  await chrome.storage.local.set({
    workflowRecording: {
      ...recording,
      taskId: task.id,
      startUrl: workflowUrl(recording.startUrl || startUrl) || startUrl,
      origin: recording.origin || new URL(startUrl).origin,
      steps
    }
  });
}

async function finalizeWorkflowRecording(taskId, verified) {
  const stored = await chrome.storage.local.get(["workflowRecording", "savedWorkflows"]);
  const recording = stored.workflowRecording;
  if (!recording || recording.taskId !== taskId) return;
  await chrome.storage.local.remove("workflowRecording");
  const steps = Array.isArray(recording.steps) ? recording.steps.slice(0, 40) : [];
  if (!verified || !steps.length || !workflowUrl(recording.startUrl)) return;
  const workflow = {
    id: recording.id,
    name: String(recording.name || "Saved workflow").slice(0, 80),
    origin: String(recording.origin || ""),
    startUrl: workflowUrl(recording.startUrl),
    endUrl: workflowUrl(steps[steps.length - 1]?.expectedUrl || recording.startUrl),
    steps,
    createdAt: new Date().toISOString(),
    verified: true
  };
  const previous = Array.isArray(stored.savedWorkflows) ? stored.savedWorkflows : [];
  await chrome.storage.local.set({
    savedWorkflows: [workflow, ...previous.filter(item => item?.id !== workflow.id)].slice(0, 20)
  });
}

async function replayRecordedWorkflow(base, token, task, workflow) {
  if (!workflow || workflow.verified !== true || !Array.isArray(workflow.steps) || workflow.steps.length < 1 || workflow.steps.length > 40) {
    throw new Error("Saved workflow is missing, unverified, or too large to replay.");
  }
  const startUrl = workflowUrl(workflow.startUrl);
  const expectedEndUrl = workflowUrl(workflow.endUrl);
  if (!startUrl || !expectedEndUrl) throw new Error("Saved workflow contains an invalid starting or ending URL.");
  const steps = workflow.steps.map(step => workflowAction(step?.action));
  if (steps.some(step => !step)) throw new Error("Saved workflow contains an unsupported or unsafe action.");
  const tab = await chrome.tabs.create({ url: startUrl, active: activeTaskIds.size <= 1 });
  if (!Number.isInteger(tab?.id)) throw new Error("Chrome could not allocate a tab for this saved workflow.");
  let activeTabId = tab.id;
  const observations = [];
  const firstPage = await runAction({ action: "inspect" }, activeTabId);
  if (workflowUrl(firstPage?.url) !== startUrl) throw new Error("Saved workflow did not open its verified starting page.");
  observations.push("Workflow start: " + JSON.stringify({ url: firstPage.url, title: firstPage.title }));
  await patchTask(base, token, task.id, "executing", {
    result: {
      executor: "chrome-extension",
      workflowId: workflow.id,
      summary: "Replaying " + String(workflow.name || "saved workflow"),
      observations: observations.slice(-20),
      stepCount: 0,
      tabId: activeTabId,
      verified: false
    }
  });
  task.result = { ...(task.result || {}), observations, tabId: activeTabId, stepCount: 0 };
  for (let i = 0; i < steps.length; i += 1) {
    await assertTaskActive(base,token,task.id);
    const action = steps[i];
    const before = await runAction({ action: "inspect" }, activeTabId);
    const expectedBeforeUrl = workflowUrl(workflow.steps[i]?.beforeUrl || "");
    if (!expectedBeforeUrl || workflowUrl(before?.url) !== expectedBeforeUrl) {
      throw new Error("Saved workflow starting state changed before step " + (i + 1) + ". Re-record this workflow.");
    }
    const result = await runAction(action, activeTabId);
    if (Number.isInteger(result?.tabId)) activeTabId = result.tabId;
    const after = await waitForPageChange(() => runAction({ action: "inspect" }, activeTabId), before, action.action);
    const expectedUrl = workflowUrl(workflow.steps[i]?.expectedUrl || "");
    if (expectedUrl && workflowUrl(after?.url) !== expectedUrl) {
      throw new Error("Saved workflow diverged after step " + (i + 1) + ": expected " + expectedUrl + " but observed " + String(after?.url || "no URL"));
    }
    if (action.action === "click" && workflowObservationSignature(before) === workflowObservationSignature(after)) {
      throw new Error("Saved workflow click did not produce an observable page change at step " + (i + 1) + ". Re-record this workflow.");
    }
    observations.push(
      "WORKFLOW STEP " + (i + 1) + ": " + JSON.stringify({ action, result, observedUrl: after?.url, title: after?.title })
    );
    await patchTask(base, token, task.id, "executing", {
      result: {
        executor: "chrome-extension",
        workflowId: workflow.id,
        summary: "Replayed step " + (i + 1) + " of " + steps.length,
        observations: observations.slice(-20),
        stepCount: i + 1,
        tabId: activeTabId,
        verified: false
      }
    });
    task.result = { ...(task.result || {}), observations, tabId: activeTabId, stepCount: i + 1 };
  }
  await assertTaskActive(base,token,task.id);
  const finalPage = await runAction({ action: "inspect" }, activeTabId);
  if (workflowUrl(finalPage?.url) !== expectedEndUrl) throw new Error("Saved workflow final page did not match its recorded verified destination.");
  observations.push("WORKFLOW FINAL VERIFICATION: " + JSON.stringify({ url: finalPage.url, title: finalPage.title }));
  await patchTask(base, token, task.id, "completed", {
    result: {
      executor: "chrome-extension",
      workflowId: workflow.id,
      summary: "Replayed and verified " + String(workflow.name || "saved workflow"),
      observations: observations.slice(-20),
      stepCount: steps.length,
      tabId: activeTabId,
      verified: true,
      verification: "Every recorded action was re-observed and the final URL matched the saved verified destination."
    },
    completed_at: new Date().toISOString()
  });
  await badge("OK", "#4ade80");
  await saveStatus("Replayed workflow: " + String(workflow.name || "saved workflow"), task.id);
  task.result = { ...(task.result || {}), observations, tabId: activeTabId, stepCount: steps.length };
}

async function runIterativeBrowser(base, token, task) {
  const goal = String(task.instructions?.goal || task.title || "").slice(0, 24000);
  const observations = Array.isArray(task.result?.observations) ? [...task.result.observations] : [];
  if (observations.length === 0 && typeof task.instructions?.pageContext === "string" && task.instructions.pageContext.trim()) {
    observations.push("ACTIVE TAB CONTEXT AT TASK START:\\n" + task.instructions.pageContext.slice(0, 12000));
  }
  let screenshotData = typeof task.result?.screenshotData === "string" ? task.result.screenshotData : undefined;
  const startingStep = Number(task.result?.stepCount || 0);
  let plannerFormatRecoveryCount = 0;
  let finalVerificationPending = false;
  let activeTabId = await ensureTaskTab(task);

  // Persist the selected task tab so recovery and approval resume the same
  // isolated browser context instead of attaching to a later active tab.
  if (!Number.isInteger(task.result?.tabId) || Number(task.result.tabId) !== activeTabId) {
    await patchTask(base, token, task.id, "executing", {
      result: {
        executor: "chrome-extension",
        summary: "Preparing an isolated browser tab",
        observations: observations.slice(-20),
        stepCount: startingStep,
        pendingActions: [],
        tabId: activeTabId,
        verified: false,
      },
    });
  }

  // Plain "open <site>" requests need no AI planner or page inspection.
  // Navigate immediately, then verify the actual Chrome tab URL before marking done.
  const simpleNavigationUrl = startingStep === 0 && observations.length === 0
    ? resolveSimpleNavigationGoal(goal)
    : null;
  if (simpleNavigationUrl) {
    const opened = await runAction({ action: "open", url: simpleNavigationUrl }, activeTabId);
    activeTabId = Number.isInteger(opened?.tabId) ? opened.tabId : activeTabId;
    const actualTab = await chrome.tabs.get(activeTabId).catch(() => null);
    const expectedUrl = new URL(simpleNavigationUrl);
    let actualHostname = "";
    try { actualHostname = new URL(String(actualTab?.url || "")).hostname; } catch {}
    const verified = Boolean(actualTab?.id && actualHostname === expectedUrl.hostname);
    if (!verified) throw new Error("Chrome navigation was issued, but the destination tab URL could not be verified.");
    await patchTask(base, token, task.id, "completed", {
      result: {
        executor: "chrome-extension",
        summary: "Opened and verified " + expectedUrl.hostname,
        actions: [opened],
        observations: ["Destination hostname confirmed from Chrome tab state: " + actualHostname],
        stepCount: 1,
        tabId: activeTabId,
        verified: true,
        verification: "Exact simple navigation intent; destination hostname confirmed in Chrome tab state."
      },
      completed_at: new Date().toISOString()
    });
    await badge("OK", "#4ade80");
    await saveStatus("Opened: " + expectedUrl.hostname, task.id);
    return;
  }

  // Exact one-shot web/YouTube searches can go straight to the search URL.
  // Verify the browser's resulting URL/query before claiming task completion.
  const fastSearch = startingStep === 0 && observations.length === 0
    ? resolveFastBrowserSearchGoal(goal)
    : null;
  if (fastSearch) {
    const opened = await runAction({ action: "open", url: fastSearch.url }, activeTabId);
    activeTabId = Number.isInteger(opened?.tabId) ? opened.tabId : activeTabId;
    const actualTab = await chrome.tabs.get(activeTabId).catch(() => null);
    let actualUrl = null;
    try { actualUrl = new URL(String(actualTab?.url || "")); } catch {}
    const verified = Boolean(
      actualTab?.id && actualUrl &&
      (fastSearch.provider === "youtube"
        ? actualUrl.hostname.endsWith("youtube.com") && actualUrl.pathname === "/results" && actualUrl.searchParams.get("search_query") === fastSearch.query
        : actualUrl.hostname === "www.google.com" && actualUrl.pathname === "/search" && actualUrl.searchParams.get("q") === fastSearch.query)
    );
    if (!verified) throw new Error("Search navigation was issued, but the actual Chrome URL did not verify the requested provider and query.");
    const providerLabel = fastSearch.provider === "youtube" ? "YouTube" : "Google";
    await patchTask(base, token, task.id, "completed", {
      result: {
        executor: "chrome-extension",
        summary: providerLabel + " search opened and verified for: " + fastSearch.query,
        actions: [opened],
        observations: ["Verified " + providerLabel + " search URL and exact query in Chrome tab state."],
        stepCount: 1,
        tabId: activeTabId,
        verified: true,
        verification: "Exact single-search intent; destination hostname, path, and query verified from Chrome tab state."
      },
      completed_at: new Date().toISOString()
    });
    await badge("OK", "#4ade80");
    await saveStatus(providerLabel + " search: " + fastSearch.query, task.id);
    return;
  }

  // Fast deterministic entry for explicit YouTube searches: skip the homepage
  // and open the real results URL in one browser action. The next model step
  // inspects the live results and chooses the first matching video.
  const youtubeSearch = /^(?:please\s+)?(?:(?:open|go to|visit)\s+)?youtube(?:\.com)?\s+(?:and\s+)?(?:search|find)\s+(?:for\s+)?(.+?)(?=\s+(?:(?:and|then|than)\s+)?(?:search it\s+and\s+)?(?:open|click|play|watch)\s+(?:the\s+)?(?:1st|first|top)\b|\s+(?:(?:and|then|than)\s+)(?:like|subscribe|comment|share|save|follow)\b|[.!?]|$)/i.exec(goal);
  if (startingStep === 0 && observations.length === 0 && youtubeSearch?.[1]) {
    const query = youtubeSearch[1].replace(/[.!?]+$/, "").trim();
    if (query) {
      const url = "https://www.youtube.com/results?search_query=" + encodeURIComponent(query);
      const opened = await runAction({ action: "open", url }, activeTabId);
      activeTabId = Number.isInteger(opened?.tabId) ? opened.tabId : activeTabId;
      const inspectStartedAt = Date.now();
      let inspected = await runAction({ action: "inspect" }, activeTabId);
      // YouTube is a client-rendered SPA. Wait briefly for actual video anchors;
      // the results URL can load before the result list is populated.
      while (
        Date.now() - inspectStartedAt < 8000 &&
        !(Array.isArray(inspected?.links) && inspected.links.some((link) => {
          try {
            const target = new URL(String(link?.href || ""));
            return link.visible !== false && target.hostname.endsWith("youtube.com") && target.pathname === "/watch" && target.searchParams.has("v");
          } catch { return false; }
        }))
      ) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        inspected = await runAction({ action: "inspect" }, activeTabId);
      }
      observations.push("STEP 1: Opened the YouTube search results URL for " + query +
        "\nACTION: open\nRESULT: " + JSON.stringify(opened) +
        "\nPOST-ACTION OBSERVATION: " + JSON.stringify(inspected));
      const searchUrl = (() => { try { return new URL(String(inspected?.url || "")); } catch { return null; } })();
      const searchVerified = Boolean(
        searchUrl &&
        searchUrl.hostname.includes("youtube.com") &&
        searchUrl.pathname === "/results" &&
        searchUrl.searchParams.get("search_query") === query
      );
      const remainingGoal = goal.slice(youtubeSearch[0].length)
        .replace(/^[\s,;:.!?]+/, "")
        .replace(/^(?:(?:and|then|than)\s+)?/i, "")
        .trim();
            const wantsFirstResult = /^(?:(?:and|then|than)\s+)?(?:search it\s+and\s+)?(?:open|click|play|watch)\s+(?:the\s+)?(?:1st|first|top)\s+(?:results?|resulst|video)\b/i.test(remainingGoal);
      let firstResultVerified = false;
      if (searchVerified && wantsFirstResult) {
        const queryTerms = query.toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter((term) => term.length > 2);
        const videoCandidates = Array.isArray(inspected?.links)
          ? inspected.links.flatMap((link) => {
              try {
                const target = new URL(String(link?.href || ""));
                if (link.visible === false || !target.hostname.endsWith("youtube.com") || target.pathname !== "/watch" || !target.searchParams.has("v")) return [];
                const title = String(link.text || link.nearbyText || "").replace(/\s+/g, " ").trim();
                const normalized = title.toLocaleLowerCase();
                const matched = queryTerms.filter((term) => normalized.includes(term)).length;
                const score = queryTerms.length ? matched / queryTerms.length : 0;
                return title ? [{ ...link, title, score }] : [];
              } catch { return []; }
            })
          : [];
        videoCandidates.sort((a, b) => b.score - a.score);
        const firstVideo = videoCandidates[0]?.score >= 0.25 &&
          (videoCandidates.length === 1 || videoCandidates[0].score > videoCandidates[1].score)
          ? videoCandidates[0]
          : null;
        if (firstVideo?.href) {
          const openedVideo = await runAction({ action: "open", url: firstVideo.href }, activeTabId);
          activeTabId = Number.isInteger(openedVideo?.tabId) ? openedVideo.tabId : activeTabId;
          await new Promise((resolve) => setTimeout(resolve, 500));
          const videoPage = await runAction({ action: "inspect" }, activeTabId);
          let videoUrl = null;
          try { videoUrl = new URL(String(videoPage?.url || "")); } catch {}
          firstResultVerified = Boolean(videoUrl && videoUrl.hostname.endsWith("youtube.com") && videoUrl.pathname === "/watch" && videoUrl.searchParams.has("v"));
          observations.push("STEP 2: Opened first YouTube result\\nACTION: open\\nRESULT: " + JSON.stringify(openedVideo) + "\\nPOST-ACTION OBSERVATION: " + JSON.stringify(videoPage));
        }
      }
      const shortcutCompletion = youtubeShortcutCompletion({
        searchVerified,
        wantsFirstResult,
        firstResultVerified,
        remainingGoal,
      });
      const isSearchOnly = shortcutCompletion === "search";
      const isSearchAndFirstResult = shortcutCompletion === "first-result";
      await patchTask(base, token, task.id, (isSearchOnly || isSearchAndFirstResult) ? "completed" : "executing", {
        result: {
          executor: "chrome-extension",
          summary: isSearchAndFirstResult ? "First YouTube result opened and verified" : isSearchOnly ? "YouTube search results opened and verified" : "Opened YouTube search results",
          observations: observations.slice(-20),
          stepCount: 1,
          pendingActions: [],
          tabId: activeTabId,
          verified: isSearchOnly || isSearchAndFirstResult,
        },
        ...((isSearchOnly || isSearchAndFirstResult) ? { completed_at: new Date().toISOString() } : {}),
      });
      await saveStatus(isSearchAndFirstResult ? "Opened first YouTube result: " + query : isSearchOnly ? "YouTube search ready: " + query : "Searching YouTube: " + query, task.id);
      if (isSearchOnly || isSearchAndFirstResult) {
        await badge("OK", "#4ade80");
        return;
      }
    }
  }

  for (let stepNumber = Math.max(startingStep, observations.length ? 1 : 0); stepNumber < 24; stepNumber += 1) {
    await assertTaskActive(base,token,task.id);
    const payload = {
      taskId: task.id,
      goal,
      // Keep the model context small and recent; older page dumps add latency
      // without helping the next decision.
      observations: observations.slice(-6).map((item) => String(item).slice(0, 3000)),
      ...(screenshotData ? { screenshotData } : {}),
    };
    const response = await fetch(base + "/api/agent/step", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-MIRADGE-AGENT-TOKEN": token },
      body: JSON.stringify(payload),
      redirect: "error",
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 422 && plannerFormatRecoveryCount < 1) {
        plannerFormatRecoveryCount += 1;
        const recoveredPage = await runAction({ action: "inspect" }, activeTabId);
        observations.push(
          "SAFE PLANNER RECOVERY: the previous planner response was not valid for the browser executor. " +
          "Re-inspected the current page before asking MIRADGE to plan again.\n" +
          JSON.stringify(recoveredPage),
        );
        await saveStatus("Recovering browser plan after an invalid step", task.id);
        continue;
      }
      throw new Error(data.error || "MIRADGE could not plan the next browser action.");
    }
    const step = data.step || {};
    const actions = Array.isArray(step.actions) ? step.actions : [];

    if (step.requiresApproval) {
      // /api/agent/step already persisted awaiting_user_approval, the exact
      // pendingActions payload, observations, stepCount, and tabId atomically.
      // Do not PATCH the task again: that could overwrite pendingActions or
      // attempt an invalid duplicate state transition.
      await badge("APP", "#eab308");
      await saveStatus("Waiting for approval: " + task.title, task.id);
      return;
    }
    if (step.done && actions.length === 0) {
      if (!finalVerificationPending) {
        const finalPage = await runAction({ action: "inspect" }, activeTabId);
        observations.push(
          "FINAL VERIFICATION REQUIRED: the planner proposed completion. This is a fresh inspection performed after that proposal. Re-check every requested subgoal against this page state; if any result is missing or ambiguous, continue acting.\n" +
          JSON.stringify(finalPage),
        );
        finalVerificationPending = true;
        await saveStatus("Checking the final page state before confirming completion", task.id);
        continue;
      }
      await patchTask(base, token, task.id, "completed", {
        result: {
          executor: "chrome-extension",
          summary: String(step.summary || "Task completed after a final page inspection."),
          observations: observations.slice(-20),
          stepCount: stepNumber,
          pendingActions: [],
          tabId: activeTabId,
          verified: true,
          verification: "Planner proposed completion, then a fresh page inspection was supplied for final confirmation.",
        },
        completed_at: new Date().toISOString(),
      });
      await badge("OK", "#4ade80");
      await finalizeWorkflowRecording(task.id, true);
      await saveStatus("Completed and final page checked: " + task.title, task.id);
      return;
    }
    if (actions.length !== 1) throw new Error("MIRADGE returned an invalid browser step.");

    const action = actions[0];
    finalVerificationPending = false;
    const beforeObservation = action.action !== "inspect" && action.action !== "screenshot"
      ? await runAction({ action: "inspect" }, activeTabId)
      : null;
    const result = await runAction(action, activeTabId);
    if (Number.isInteger(result?.tabId)) activeTabId = result.tabId;
    let postObservation = null;
    if (action.action !== "inspect" && action.action !== "screenshot") {
      // Observe until the page has reacted and its visible state settles.
      // This adapts to navigation, SPA rendering and autocomplete instead of
      // assuming every site finishes within one fixed 150ms delay.
      postObservation = await waitForPageChange(
        () => runAction({ action: "inspect" }, activeTabId),
        beforeObservation,
        action.action,
      );
      if (beforeObservation && postObservation) {
        await recordWorkflowAction(task, action, beforeObservation, postObservation);
      }
    }
    const safeResult = result && typeof result === "object" && "data" in result
      ? { ...result, data: undefined, screenshotCaptured: true }
      : result;
    if (action.action === "screenshot" && result && typeof result.data === "string") {
      const candidate = result.data;
      screenshotData =
        candidate.length <= 6 * 1024 * 1024 &&
        /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(candidate)
          ? candidate
          : undefined;
    }
    observations.push(
      "STEP " + (stepNumber + 1) + ": " + String(step.summary || "") +
      "\nACTION: " + String(action.action) +
      "\nRESULT: " + JSON.stringify(safeResult) +
      "\nPOST-ACTION OBSERVATION: " + JSON.stringify(postObservation),
    );
    await patchTask(base, token, task.id, "executing", {
      result: {
        executor: "chrome-extension",
        summary: String(step.summary || ""),
        observations: observations.slice(-20),
        stepCount: stepNumber + 1,
        pendingActions: [],
        tabId: activeTabId,
        verified: false,
      },
    });
    await saveStatus("Observed " + String(action.action), task.id);
  }
  throw new Error("Browser agent stopped after 24 steps without verifying the goal.");
}

async function executeTask(base, token, task) {
  if (!(await claim(base,token,task.id))) return;
  await badge("RUN");
  await saveStatus("Running: "+task.title,task.id);
  cancelledTaskIds.delete(task.id);
  const leaseHeartbeat=setInterval(()=>{void patchTask(base,token,task.id,"executing",{heartbeat:true}).catch(error=>{
    if(error?.status===409) cancelledTaskIds.add(task.id);
    else console.warn("[MIRADGE Agent] Task lease heartbeat failed",error);
  });},5_000);

  const actions=Array.isArray(task.instructions?.actions)?task.instructions.actions.slice(0,40):[];
  const results=[];
  let activeTabId = Number.isInteger(task.result?.tabId) ? Number(task.result.tabId) : null;
  try{
    await assertTaskActive(base,token,task.id);
    if (typeof task.instructions?.workflowId === "string" && task.instructions.workflowId) {
      const saved = await chrome.storage.local.get("savedWorkflows");
      const workflow = (Array.isArray(saved.savedWorkflows) ? saved.savedWorkflows : [])
        .find(item => item?.id === task.instructions.workflowId);
      if (!workflow) throw new Error("Saved workflow not found on this Chrome device. Record it again on this device.");
      await replayRecordedWorkflow(base, token, task, workflow);
      return;
    }
    if(actions.length===0 && typeof task.instructions?.goal==="string" && task.instructions.goal.trim()){
      await runIterativeBrowser(base,token,task);
      return;
    }
    activeTabId = await ensureTaskTab(task);
    for(const action of actions){
      await assertTaskActive(base,token,task.id);
      const result=await runAction(action,activeTabId);
      if(Number.isInteger(result?.tabId)) activeTabId=result.tabId;
      results.push(result);
      await patchTask(base,token,task.id,"executing",{result:{
        executor:"chrome-extension",
        actions:results,
        tabId:activeTabId,
        verified:false,
        updatedAt:new Date().toISOString()
      }});
      await saveStatus("Executed "+action.action,task.id);
    }
    await patchTask(base,token,task.id,"completed",{result:{executor:"chrome-extension",actions:results,tabId:activeTabId,verified:true}});
    await badge("OK","#4ade80");
    await saveStatus("Completed: "+task.title,task.id);
  }catch(error){
    if(error?.message==="MIRADGE_TASK_CANCELLED" || error?.status===409 || cancelledTaskIds.has(task.id)) {
      await finalizeWorkflowRecording(task.id,false).catch(()=>{});
      await badge("STOP","#d97706"); await saveStatus("Cancelled: "+task.title,task.id); return;
    }
    try {
      await finalizeWorkflowRecording(task.id, false);
      const detail = error instanceof Error ? error.message : "Execution failed";
      await patchTask(base,token,task.id,"failed",{error:detail,result:{
        executor:"chrome-extension",
        actions:results,
        observations: Array.isArray(task.result?.observations) ? task.result.observations.slice(-10) : [],
        tabId: activeTabId,
        failedAt: new Date().toISOString(),
        verified:false
      }});
    } catch (statusError) {
      console.error("[MIRADGE Agent] Could not persist task failure", statusError);
    }
    await badge("ERR","#ef4444");
    await saveStatus("Failed: "+task.title,task.id);
  } finally {
    clearInterval(leaseHeartbeat);
    cancelledTaskIds.delete(task.id);
  }
}

let pollInFlight = false;
let pollRequested = false;
const activeTaskIds = new Set();
const MAX_CONCURRENT_TASKS = 3;

async function poll(){
  // Serialize only queue reads. Each claimed task then runs independently in
  // its own tab; the server-side pending->executing transition is the atomic
  // cross-device claim guard.
  if (pollInFlight) { pollRequested = true; return; }
  pollInFlight = true;
  try {
    const value = await config();
    if (!value.agentToken) {
      await badge("");
      await saveConnection("disconnected", "No pairing token saved.");
      return;
    }
    const base = normalizeAgentBase(value.miradgeUrl || DEFAULT_URL);
    try {
      const res = await fetch(base + "/api/agent/tasks?status=pending&kind=browser", {
        headers: { "X-MIRADGE-AGENT-TOKEN": value.agentToken },
        cache: "no-store",
        redirect: "error",
      });
      if (!res.ok) {
        const message = "Task check failed (HTTP " + res.status + ").";
        await badge("!", "#ef4444");
        await saveConnection("error", message);
        return;
      }
      const data = await res.json();
      await saveConnection("connected", "MIRADGE reached this Chrome agent successfully.");
      const slots = Math.max(0, MAX_CONCURRENT_TASKS - activeTaskIds.size);
      const nextTasks = selectFreshBrowserTasks(data.tasks, { activeIds: activeTaskIds, slots });
      if (!nextTasks.length) {
        await badge(activeTaskIds.size ? String(Math.min(9, activeTaskIds.size)) : "•");
        return;
      }
      for (const task of nextTasks) {
        activeTaskIds.add(task.id);
        void executeTask(base, value.agentToken, task)
          .catch(error => console.error("[MIRADGE Agent] Task runner failed", task.id, error))
          .finally(() => {
            activeTaskIds.delete(task.id);
            void poll();
          });
      }
      await badge(String(Math.min(9, activeTaskIds.size)));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Network request failed.";
      await badge("!", "#ef4444");
      await saveConnection("error", message);
      console.debug("[MIRADGE Agent]", error);
    }
  } finally {
    pollInFlight = false;
    if (pollRequested) {
      pollRequested = false;
      void poll();
    }
  }
}

chrome.runtime.onMessage.addListener((message,_sender,sendResponse)=>{
  if(message?.type==="pollNow"){poll().then(()=>sendResponse({ok:true})).catch(e=>sendResponse({ok:false,error:String(e)}));return true;}
  if(message?.type==="openUrl"){
    const url=safeUrl(String(message.url||""));
    if(!url){sendResponse({ok:false,error:"Only http/https URLs are allowed."});return;}
    chrome.tabs.create({url,active:true}).then(()=>sendResponse({ok:true})).catch(e=>sendResponse({ok:false,error:String(e)}));
    return true;
  }
});
chrome.alarms.onAlarm.addListener((alarm)=>{if(alarm.name==="miradge-poll")void poll();});
async function ensurePollAlarm(){await chrome.alarms.create("miradge-poll",{periodInMinutes:0.5});}
chrome.runtime.onInstalled.addListener(()=>{void setBrandIcon();void ensurePollAlarm();});
chrome.runtime.onStartup.addListener(()=>{void setBrandIcon();void ensurePollAlarm();void poll();});
void setBrandIcon();
void ensurePollAlarm();
void poll();
