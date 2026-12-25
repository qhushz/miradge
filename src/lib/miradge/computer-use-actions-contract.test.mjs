import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { detectAgentIntent } from "./agent-intent.ts";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("Desktop agent exposes real cursor movement and native keyboard shortcuts", async () => {
  const runtime = await read("../../../agent/src/index.ts");
  const route = await read("../../routes/api/agent/step.ts");
  const planner = await read("../../routes/api/agent/plan.ts");
  assert.ok(runtime.includes('z.literal("move")'), "local runtime must validate move actions");
  assert.ok(runtime.includes("await mouse.setPosition({x,y})"), "move must move the real OS cursor");
  assert.ok(runtime.includes("keyboard.type(...desktopKeys(action.key))"), "desktop key actions must support key combinations");
  assert.ok(route.includes('if (name === "move" || name === "click" || name === "double_click")'), "server must validate desktop move coordinates and target context");
  assert.ok(planner.includes("CTRL+L"), "planner must know a browser address-bar shortcut");
});

test("Chrome agent can fill observed form controls without submitting them", async () => {
  const serviceWorker = await read("../../../chrome-extension/service-worker.js");
  const route = await read("../../routes/api/agent/step.ts");
  const planner = await read("../../routes/api/agent/plan.ts");
  assert.ok(serviceWorker.includes('if (action.action === "fill_form")'), "extension must execute fill_form");
  assert.ok(serviceWorker.includes("submitted:false"), "form fill and key press must not submit implicitly");
  assert.ok(serviceWorker.includes("verified:matches"), "form fill must report field-state verification without returning field values");
  assert.ok(serviceWorker.includes("el.dispatchEvent(new Event(\"change\",{bubbles:true}))"), "controlled fields must receive change events");
  assert.ok(route.includes('if (name === "fill_form")'), "server must validate fill fields");
  assert.ok(route.includes('if (!isText(type, 30)) return false'), "every field must carry its actual observed type for sensitive-field checks");
  assert.ok(planner.includes('"action":"fill_form"'), "planner must know the form-fill action");
});

test("Sensitive form fills require approval and file inputs cannot be scripted", async () => {
  const intent = await read("../../lib/miradge/agent-intent.ts");
  const serviceWorker = await read("../../../chrome-extension/service-worker.js");
  assert.ok(intent.includes('if (action === "fill_form")'), "form-fill risk checks must exist");
  assert.ok(intent.includes("api[-_ ]?key"), "API-key fields must be treated as sensitive");
  assert.ok(serviceWorker.includes('el.type === "file"'), "extension must refuse to fake a file upload");
});

test("Desktop and Chrome workers prevent overlapping task polls", async () => {
  const desktopRuntime = await read("../../../agent/src/index.ts");
  const serviceWorker = await read("../../../chrome-extension/service-worker.js");
  assert.ok(desktopRuntime.includes("let pollInFlight = false;"), "desktop runtime must guard concurrent polls");
  assert.ok(serviceWorker.includes("let pollInFlight = false;"), "Chrome worker must guard concurrent polls");
  assert.ok(desktopRuntime.includes("if (pollInFlight || authenticationRejected || Date.now() < nextPollAt) return;"), "desktop runtime must skip overlapping polls and respect rate-limit backoff");
  assert.ok(serviceWorker.includes("if (pollInFlight) { pollRequested = true; return; }"), "Chrome worker must coalesce wake requests that arrive during an active poll");
  assert.ok(serviceWorker.includes("if (pollRequested)"), "Chrome worker must run one follow-up poll after a wake arrives during an active poll");
  assert.ok(desktopRuntime.includes("finally {\n    pollInFlight = false;\n  }"), "desktop poll guard must reset after success or failure");
  assert.ok(serviceWorker.includes("finally {\n    pollInFlight = false;\n    if (pollRequested)"), "Chrome poll guard must reset and service a queued wake after success or failure");
});


test("Browser agent requires approval for social actions and verifies every requested subgoal", async () => {
  const intent = await read("../../lib/miradge/agent-intent.ts");
  const step = await read("../../routes/api/agent/step.ts");
  const worker = await read("../../../chrome-extension/service-worker.js");
  const planner = await read("../../routes/api/agent/plan.ts");
  assert.match(intent, /comment\|like\|react\|follow/, "commenting, liking, reacting, and following must require approval");
  assert.ok(step.includes("every subgoal has been performed"), "planner must verify all parts of a multi-step request");
  assert.ok(step.includes("A click result only proves that a click was dispatched"), "click dispatch must not be treated as outcome verification");
  assert.ok(step.includes("slice(-6).map((item) => String(item).slice(0, 3000))"), "server must bound observation context");
  assert.ok(worker.includes("observations.slice(-6).map((item) => String(item).slice(0, 3000))"), "extension must send compact recent observations");
  assert.ok(!step.includes("content: MIRADGE_SYSTEM_PROMPT"), "agent step calls must not resend the full conversational persona");
  assert.ok(step.includes('streamMiradge(messages, "low", { maxTokens: 512 })'), "step decisions must use low-latency reasoning with bounded planner output");
  assert.ok(planner.includes('streamMiradge(messages, "low", { maxTokens: 512 })'), "initial planning must use low-latency reasoning with bounded planner output");
});

test("YouTube multi-step requests isolate the search query from follow-up actions", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  const intent = await read("../../lib/miradge/agent-intent.ts");
  const searchPattern = /^(?:please\s+)?(?:search|find)\s+(?:on\s+)?youtube\s+(?:for\s+)?(.+?)(?=[,;:]?\s+(?:and\s+)?(?:open|click|play|watch|like|subscribe|comment|share|save|add)\b|[.!?]|$)/i;
  const request = "Search YouTube for yeda yung, open the first result, then stop and tell me what you found.";
  assert.equal(searchPattern.exec(request)?.[1], "yeda yung", "search query must exclude requested follow-up actions");
  assert.ok(worker.includes("youtubeSearch"), "extension must use the parsed search query");
  assert.ok(intent.includes("youtubeSearch"), "intent routing must recognize the explicit YouTube workflow");
});

test("MIRADGE web tasks wake the paired Chrome worker without waiting for the 30-second alarm", async () => {
  const chat = await read("../../components/miradge/Chat.tsx");
  const manifest = JSON.parse(await read("../../../chrome-extension/manifest.json"));
  const bridge = await read("../../../chrome-extension/content-bridge.js");
  assert.ok(chat.includes("wakePairedChromeAgent(data.task.id)"), "task creation paths must request an immediate worker wake");
  assert.ok(manifest.content_scripts?.some((entry) => entry.js?.includes("content-bridge.js")), "extension must inject the wake bridge on MIRADGE");
  assert.ok(bridge.includes('message.source !== "miradge-web"'), "bridge must validate the expected web-app message source");
  assert.ok(bridge.includes("event.origin !== window.location.origin"), "bridge must reject cross-origin messages");
  assert.ok(bridge.includes('type: "pollNow"'), "bridge must wake the existing task poller immediately");
});

test("Natural-language website searches route into computer execution from normal chat", async () => {
  const chat = await read("../../components/miradge/Chat.tsx");
  const intent = /^\s*(?:please\s+)?(?:open|launch|start|click|type|press|scroll|fill|complete|sign ?up|register|log ?in|apply|update|edit|draft|browse|download|take a screenshot|use (?:my )?(?:computer|desktop|browser)|operate (?:my )?(?:computer|desktop|browser)|control (?:my )?(?:computer|desktop)|(?:search|find)\s+(?:on\s+)?(?:https?:\/\/|www\.|[a-z0-9.-]+\.[a-z]{2,}|youtube\b|google\b|gmail\b|instagram\b|facebook\b|reddit\b|linkedin\b|x\b))/i;
  assert.ok(intent.test("Search YouTube for yeda yung and open the first result"), "YouTube search must be treated as browser work");
  assert.ok(intent.test("Search example.com for pricing"), "arbitrary domain searches must be treated as browser work");
  assert.ok(chat.includes("const COMPUTER_ACTION_INTENT"), "Chat must route detected browser tasks through the agent");
});

test("Chrome browser steps stay bound to the tab opened for the task", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  assert.ok(worker.includes("async function currentTab(preferredTabId = null)"), "worker must support an explicit task tab");
  assert.ok(worker.includes("let activeTabId = Number.isInteger(task.result?.tabId)"), "task tab must survive worker restarts");
  assert.ok(worker.includes("runAction(action, activeTabId)"), "subsequent actions must target the task tab, not whichever tab happens to be focused");
  assert.ok(worker.includes("tabId: activeTabId"), "task progress must persist the selected tab ID");
});

test("Agent step parser tolerates prose and fenced JSON without merging separate objects", async () => {
  const stepRoute = await read("../../routes/api/agent/step.ts");
  assert.ok(stepRoute.includes("const candidates: string[] = []"), "step parser must isolate complete JSON objects");
  assert.ok(stepRoute.includes("for (const candidate of candidates)"), "parser must validate candidate objects independently");
  assert.ok(stepRoute.includes("const done = parsed.done && parsed.actions.length === 0"), "parser must not mark malformed action responses complete");
});


test("Plain YouTube searches finish on verified results without another planner call", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  assert.ok(worker.includes("const shortcutCompletion = youtubeShortcutCompletion({"), "YouTube shortcuts must use the full-goal completion gate");
  assert.ok(worker.includes('const isSearchOnly = shortcutCompletion === "search";'), "search-only goals must use the deterministic fast path");
  assert.ok(worker.includes('const isSearchAndFirstResult = shortcutCompletion === "first-result";'), "first-result shortcuts must only finish when no follow-up remains");
  assert.ok(worker.includes('if (isSearchOnly || isSearchAndFirstResult) {'), "verified search-only and first-result tasks must return without another model step");
  assert.ok(worker.includes('searchUrl.pathname === "/results"'), "completion must require the actual YouTube results route");
});

test("Chrome agent recovers when no normal web page is active", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  assert.ok(worker.includes('const activeTabs = await chrome.tabs.query({active:true})'), "tab recovery must search active tabs across Chrome windows");
  assert.ok(worker.includes('chrome.tabs.create({url:"https://www.google.com/",active:true})'), "tab recovery must open a safe web page when no normal tab exists");
});

test("Browser and desktop step parsing recover from empty non-final model steps", async () => {
  const step = await read("../../routes/api/agent/step.ts");
  assert.ok(step.includes('if (kind === "browser") validActions.push({ action: "inspect" })'), "browser must safely inspect instead of failing on an empty non-final step");
  assert.ok(step.includes('else if (kind === "desktop") validActions.push({ action: "screenshot" })'), "desktop must safely observe instead of failing on an empty non-final step");
  assert.ok(step.includes('validActions.splice(kind === "code" ? 8 : 1)'), "computer executors must never batch multiple model actions");
});


test("Cowork deterministically routes YouTube browser work to the Chrome queue", async () => {
  const intent = detectAgentIntent([
    { role: "user", content: "Search YouTube for Nusrat Ali Fateh Khan and open the first result" },
  ]);
  assert.equal(intent?.kind, "browser", "YouTube search tasks must be claimed by the Chrome extension");
  assert.match(intent?.title ?? "", /Search YouTube/i);
  assert.deepEqual(intent?.instructions.actions, []);
});

test("Cowork reserves native desktop tasks for the desktop executor", async () => {
  const intent = detectAgentIntent([
    { role: "user", content: "Move the cursor to the search box" },
  ]);
  assert.equal(intent?.kind, "desktop", "native cursor tasks must remain on the desktop executor");
});

test("Cowork plan route applies deterministic executor detection before model planning", async () => {
  const route = await read("../../routes/api/agent/plan.ts");
  const detected = route.indexOf("const detectedIntent = detectAgentIntent");
  const modelCall = route.indexOf("streamMiradge(messages, \"low\", { maxTokens: 512 })");
  assert.ok(detected >= 0, "Cowork plan route must reuse deterministic intent detection");
  assert.ok(modelCall > detected, "model planning must be skipped for clearly classified browser/desktop work");
  assert.ok(route.includes("if (!planned)"), "model planning must remain available for ambiguous tasks");
});

test("Cowork timeout identifies the actual executor instead of always blaming Desktop", async () => {
  const chat = await read("../../components/miradge/Chat.tsx");
  assert.ok(chat.includes('task.kind === "browser"'), "pending browser tasks must be identified as Chrome extension work");
  assert.ok(chat.includes('"Chrome extension"'), "browser timeout guidance must name the Chrome extension");
  assert.ok(chat.includes("refresh the MIRADGE tab"), "guidance must explain how to reload the injected wake bridge");
});


test("Chrome waits for an inspectable DOM instead of requiring tab complete", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  assert.ok(/async function waitForTabReady\(tabId, timeoutMs = 15000\)/.test(worker), "worker must expose a bounded readiness wait");
  assert.ok(worker.includes("bodyReady:Boolean(document.body && document.documentElement)"), "readiness must probe the actual document body");
  assert.ok(worker.includes("if (page?.bodyReady)"), "an inspectable DOM must become usable even while the browser reports loading");
  assert.ok(!worker.includes('tab.status === "complete" && safeUrl(tab.url || "")'), "tab complete must not be the only readiness condition");
  assert.ok(worker.includes("await waitForTabReady(tabId);"), "every injected page action must wait for an inspectable document");
  assert.ok(worker.includes('pageStatus:document.readyState === "loading" ? "rendering" : "interactive"'), "page observations must expose live loading/rendering state");
});

test("Chrome browser queue runs three isolated fresh tasks and drops stale work", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  assert.ok(worker.includes("const MAX_CONCURRENT_TASKS = 3"), "worker must allow bounded concurrency across isolated task tabs");
  assert.ok(worker.includes("const activeTaskIds = new Set()"), "worker must deduplicate active tasks locally");
  const queue = await read("../../../chrome-extension/queue-utils.js");
  assert.ok(worker.includes("selectFreshBrowserTasks(data.tasks"), "worker must use the shared fresh-task selector");
  assert.ok(queue.includes("maxAgeMs = 15 * 60 * 1000"), "worker pickup window must match the server's 15-minute expiry");
  assert.ok(worker.includes("const slots = Math.max(0, MAX_CONCURRENT_TASKS - activeTaskIds.size);"), "worker must fill three concurrency slots only when the worker queue is idle");
  assert.ok(worker.includes("void executeTask(base, value.agentToken, task)"), "each claimed task must execute through the normal task runner");
  assert.ok(worker.includes("async function ensureTaskTab(task)") && worker.includes("const taskTab = await chrome.tabs.create({ url: initialUrl, active: activeTaskIds.size <= 1 });"), "the task allocator must clone the user-shared page into independent background tabs when tasks overlap");
  assert.ok(worker.includes('if (action.action === "open_new_tab")'), "explicit new-tab requests must use a dedicated browser action");
  const execution = worker.slice(worker.indexOf("async function executeInPage"), worker.indexOf("function debuggerAttach"));
  assert.ok(!execution.includes("chrome.tabs.update"), "page operations must not steal focus from task-owned tabs");
  assert.ok(worker.includes("const MAX_CONCURRENT_TASKS = 3"), "parallel work must remain bounded");
});

test("MIRADGE page wake bridge can trigger an immediate extension queue poll", async () => {
  const bridge = await read("../../../chrome-extension/content-bridge.js");
  assert.ok(bridge.includes('message.type !== "wake-agent"'), "content bridge must accept the explicit task wake signal");
  assert.ok(bridge.includes('chrome.runtime.sendMessage({ type: "pollNow"'), "wake signal must trigger an immediate queue poll");
});


test("Approval pauses preserve the exact server-persisted action and browser tab for safe resume", async () => {
  const step = await read("../../routes/api/agent/step.ts");
  const worker = await read("../../../chrome-extension/service-worker.js");
  assert.ok(step.includes("tabId?: number"), "task result must type the persisted Chrome tab ID");
  assert.ok(step.includes("...(taskResult ?? {})"), "approval and completion updates must retain existing task execution state");
  assert.ok(step.includes("pendingActions: requiresApproval ? step.actions : []"), "only approval-gated actions may be stored for resume");
  const pause = worker.slice(worker.indexOf("if (step.requiresApproval)"), worker.indexOf("if (step.done && actions.length === 0)", worker.indexOf("if (step.requiresApproval)")));
  assert.ok(pause.includes("pendingActions payload"), "extension must treat the step route as the owner of persisted approval state");
  assert.ok(!pause.includes("patchTask("), "extension must not write the approval state a second time");
  assert.ok(!pause.includes("pendingActions: []"), "extension must not erase the exact action waiting for user approval");
});


test("Chrome page execution retains the task tab without stealing focus", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  assert.ok(worker.includes("if (page?.bodyReady)"), "readiness must be based on an inspectable document");
  assert.ok(worker.includes("if (Number.isInteger(result?.tabId)) activeTabId = result.tabId"), "observed actions must retain their tab ID");
  assert.ok(worker.includes("failedAt: new Date().toISOString()"), "failed tasks must retain diagnostic execution context");
  const execution = worker.slice(worker.indexOf("async function executeInPage"), worker.indexOf("function debuggerAttach"));
  assert.ok(!execution.includes("chrome.tabs.update"), "page script execution must never activate or steal focus from the owned tab");
  assert.ok(worker.includes('if (action.action === "switch_tab")'), "only an explicit tab-switch action may activate a user tab");
});


test("Deterministic Chrome actions retain and persist their own task tab", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  assert.ok(worker.includes("const result=await runAction(action,activeTabId)"), "each deterministic action must target the task's retained tab");
  assert.ok(worker.includes("if(Number.isInteger(result?.tabId)) activeTabId=result.tabId"), "open and inspect actions must update the retained tab ID");
  assert.ok(worker.includes("tabId:activeTabId"), "task progress and completion must persist the correct tab ID");
});

test("Normal chat overlaps global memory retrieval with project context loading", async () => {
  const chat = await read("../../routes/api/chat.ts");
  const memoryStart = chat.indexOf("const globalMemoryPromise = (async () =>");
  const projectStart = chat.indexOf("if (threadId && bearer && byoAccess.kind !== \"active\")");
  const fileStart = chat.indexOf("const globalFilePromise = (async () =>");
  const awaitStart = chat.indexOf("await Promise.all([\n          globalMemoryPromise");
  assert.ok(memoryStart >= 0 && projectStart > memoryStart, "global memory fetch must start before project context is awaited");
  assert.ok(fileStart > projectStart, "global files must preserve the existing no-project-context fallback");
  assert.ok(awaitStart > fileStart, "both independent context reads must be joined before prompt assembly");
});

test("Chrome waits for adaptive post-action page observation instead of a fixed 150ms pause", async () => {
  const observer = await read("../../../chrome-extension/page-observer.js");
  const worker = await read("../../../chrome-extension/service-worker.js");
  assert.ok(observer.includes("minimumMs"), "page observer must allow dynamic controls time to render");
  assert.ok(observer.includes("stableSamples >= 1"), "page observer must wait for a stable visible state");
  assert.ok(observer.includes("timeoutMs"), "page observer must use a bounded wait");
  assert.ok(worker.includes("waitForPageChange("), "every browser interaction must use adaptive post-action observation");
  assert.ok(worker.includes("scrollY:Math.round(window.scrollY)"), "page snapshots must include scroll position");
  assert.ok(!worker.includes("await new Promise((resolve) => setTimeout(resolve, 150));"), "fixed 150ms post-action wait must be removed");
});

test("Chrome side panel supports microphone voice commands with an explicit Run action", async () => {
  const html = await read("../../../chrome-extension/sidepanel.html");
  const script = await read("../../../chrome-extension/sidepanel.js");
  const manifest = JSON.parse(await read("../../../chrome-extension/manifest.json"));
  assert.ok(html.includes('id="mic"'), "side panel must expose a microphone control");
  assert.ok(script.includes("window.SpeechRecognition||window.webkitSpeechRecognition"), "voice input must use the browser speech recognition API");
  assert.ok(script.includes('el("mic").addEventListener("click",toggleVoice)'), "microphone control must start and stop voice capture");
  assert.ok(script.includes('note("Voice captured. Review the command, then press Run task.")'), "voice capture must be reviewable before execution");
  assert.ok(script.includes('el("send").addEventListener("click",submit)'), "voice commands must use the same real task submission path as typed commands");
  assert.equal(manifest.version, "0.7.0", "expanded browser and side-panel release must increment extension version");
});


test("Chrome opens ordinary website requests in the current tab and requires a URL for new tabs", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  const route = await read("../../routes/api/agent/step.ts");
  assert.ok(worker.includes('const url = safeUrl(String(action.url || ""));') && worker.includes("A new-tab action must include a verified HTTP/HTTPS destination URL"), "new-tab execution must never silently open Google");
  assert.ok(route.includes('if (name === "open_new_tab" && isText(action.url, 2048))'), "new-tab actions must carry a validated destination URL");
  assert.ok(route.includes("DEFAULT NAVIGATION: when the user says open, go to, take me to, send me to, or visit a website, navigate the EXISTING task tab with open(url)."), "planner must prefer current-tab navigation unless a new tab is explicitly requested");
  assert.ok(route.includes("Only use open_new_tab(url) when the user explicitly asks for a new/another/separate tab."), "planner must reserve new tabs for explicit user intent");
});


test("Chrome inspection exposes enough live page context for accurate target selection", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  assert.ok(worker.includes(".slice(0,240).map(a=>"), "inspection must expose a broader set of visible links");
  assert.ok(worker.includes(".slice(0,320).map(e=>"), "inspection must expose a broader set of visible controls");
  assert.ok(worker.includes("nearbyText:"), "link and control observations must include nearby context");
  assert.ok(worker.includes(".slice(0,14000)"), "page text snapshot must cover more than a small header slice");
});

test("Browser click, typing and shortcuts use trusted Chrome input events with exact readback", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  assert.ok(worker.includes("inputResult=await clickAt(tab.id,target.x,target.y)"), "top-frame click must use Chrome's trusted mouse input path");
  assert.ok(worker.includes('debuggerSend(target,"Input.insertText",{text:action.text})'), "typing must use Chrome's native text insertion path");
  assert.ok(worker.includes('"Input.dispatchKeyEvent"'), "keyboard shortcuts must use Chrome's trusted keyboard event path");
  assert.ok(worker.includes("if(!after?.verified)throw new Error"), "typing must fail when a live readback does not exactly match the requested text");
});

test("Chrome click and type recover from stale selectors using unique visible accessible names", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  assert.ok(worker.includes("const exact=candidates.filter"), "click must try exact accessible-name/text matching when a selector is stale");
  assert.ok(worker.includes("if(matches.length!==1)"), "ambiguous semantic targets must fail safely instead of clicking a random control");
  assert.ok(worker.includes("Editable target is ambiguous"), "typing must reject ambiguous fallback matches");
  assert.ok(worker.includes("verified:String(actual)===expectedText"), "native typing must report whether the actual control value exactly matches the requested text");
});

test("Browser completion requires a second fresh page inspection and backend does not prematurely close browser tasks", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  const step = await read("../../routes/api/agent/step.ts");
  assert.ok(worker.includes("let finalVerificationPending = false"), "worker must track the final verification pass");
  assert.ok(worker.includes("FINAL VERIFICATION REQUIRED"), "worker must inspect again after a planner done proposal");
  assert.ok(worker.includes("Completed and final page checked"), "completion status must identify the final inspection");
  assert.ok(step.includes("step.done && kind !== \"browser\" ? \"completed\" : \"executing\""), "server must leave browser task open for extension-side final verification");
});

test("YouTube first-result shortcut checks visible title relevance before opening a video", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  assert.ok(worker.includes("const queryTerms = query.toLocaleLowerCase()"), "YouTube shortcut must tokenize the requested query");
  assert.ok(worker.includes("const score = queryTerms.length ? matched / queryTerms.length : 0"), "YouTube shortcut must score visible title relevance");
  assert.ok(worker.includes("videoCandidates[0].score > videoCandidates[1].score"), "YouTube shortcut must reject tied or ambiguous top candidates");
});


test("Screenshot coordinate actions compensate for high-DPI browser viewports", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  const route = await read("../../routes/api/agent/step.ts");
  assert.ok(worker.includes("devicePixelRatio:window.devicePixelRatio||1"), "page observations must expose device scaling");
  assert.ok(worker.includes("const x=screenshotX/scale,y=screenshotY/scale"), "visual mouse actions must convert screenshot pixels into CSS pixels");
  assert.ok(worker.includes("screenshotWidth") && worker.includes("screenshotHeight"), "planner observations must expose screenshot pixel dimensions");
  assert.ok(route.includes("pixel coordinates measured from the latest screenshot image"), "planner must use screenshot pixel coordinates rather than guessing CSS units");
});

test("Accessibility snapshots do not confuse Chrome frame IDs with DevTools protocol frame IDs", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  const route = await read("../../routes/api/agent/step.ts");
  assert.ok(worker.includes('if (action.frameId !== undefined) throw new Error("Accessibility snapshots are for the main frame.'), "AX snapshots must not pass numeric chrome.scripting frame IDs to the CDP protocol");
  assert.ok(worker.includes('debuggerSend(target, "Accessibility.getFullAXTree")'), "main-frame AX snapshots must use the default CDP frame context");
  assert.ok(route.includes('if (name === "inspect_accessibility") return action.frameId === undefined;'), "server validation must reject unsupported AX frame IDs");
  assert.ok(route.includes("Use inspect_deep on complex sites, open Shadow DOM components, or embedded frames"), "the planner must direct iframe controls through the frame-aware DOM inspection path");
  assert.ok(worker.includes('target:{tabId:tab.id,allFrames:true}'), "inspect_deep must inspect every accessible frame, not only the main document");
});

test("Browser observations redact credential, OTP, recovery and sensitive URL values", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  const panel = await read("../../../chrome-extension/sidepanel.js");
  assert.ok(worker.includes("const isSensitiveField="), "browser page observations must classify sensitive editable controls");
  assert.ok(worker.includes("sensitiveValueRedacted:isSensitiveField(e)"), "browser inspector must mark redacted input values");
  assert.ok(worker.includes("const redactObservedUrl="), "browser inspection must sanitize URLs before sending them to the planner");
  assert.ok(worker.includes("[redacted-sensitive-path]"), "sensitive token-bearing URL paths must not be exposed");
  assert.ok(worker.includes("url.searchParams.set(key,\"[redacted]\")"), "sensitive URL query values must be redacted");
  assert.ok(panel.includes("const isSensitiveField=e=>"), "side panel page context must use the same sensitive-field policy");
  assert.ok(panel.includes("sensitiveValueRedacted:isSensitiveField(e)"), "side panel task context must not serialize sensitive field values");
});

test("Chrome Agent exposes a real accessibility tree and grounded AX clicks", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  const route = await read("../../routes/api/agent/step.ts");
  assert.ok(worker.includes('"Accessibility.getFullAXTree"'), "inspection must use the browser accessibility protocol");
  assert.ok(worker.includes('"DOM.pushNodesByBackendIdsToFrontend"'), "AX clicks must resolve the observed backend node ID");
  assert.ok(worker.includes('"DOM.getBoxModel"'), "AX clicks must ground their mouse target in the rendered element bounds");
  assert.ok(worker.includes('action === "inspect_accessibility"'), "the browser worker must expose the AX snapshot action");
  assert.ok(worker.includes('action === "click_accessibility"'), "the browser worker must expose an AX-targeted click");
  assert.ok(route.includes('name === "click_accessibility"'), "server validation must restrict AX clicks to observed numeric node IDs");
  assert.ok(!worker.includes("value: node.value?.value ||"), "AX snapshots must not persist raw field values");
});

test("Desktop workspace file tools reject symlink escapes and sensitive credential files", async () => {
  const runtime = await read("../../../agent/src/index.ts");
  assert.ok(runtime.includes("async function safeExistingWorkspacePath"), "file reads must resolve physical paths before accessing data");
  assert.ok(runtime.includes("async function safeWorkspaceWritePath"), "file writes must resolve physical parent paths");
  assert.ok(runtime.includes("entry.isSymbolicLink()"), "file writes must reject symbolic link targets");
  assert.ok(runtime.includes("assertInsideWorkspace"), "resolved paths must remain under the actual workspace root");
  assert.ok(runtime.includes("function assertSafeWorkspacePath"), "desktop file tools must check sensitive path names before read/write");
  assert.ok(runtime.includes("\\.env") && runtime.includes("private[-_.]?key"), "environment and private-key files must be blocked");
  assert.ok(runtime.includes("blockedExtensions") && runtime.includes("kdbx"), "private key stores and password vault files must be blocked");
  assert.ok(runtime.includes("if(entry.isSymbolicLink()) continue") || runtime.includes("if (entry.isSymbolicLink()) continue"), "directory listings must not expose symlink targets");
  assert.ok(runtime.includes("assertSafeWorkspacePath(path.relative(root, target))"), "file reads must also block a symlink resolved to a sensitive path");
  assert.ok(runtime.includes("assertSafeWorkspacePath(path.relative(root, resolved))"), "directory traversal and writes must apply sensitive-path checks after resolving symlinks");

});

test("Concurrent Chrome tasks clone the shared starting page into independent task tabs", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  assert.ok(worker.includes("async function ensureTaskTab(task)"), "all browser task execution paths must allocate a task-owned tab");
  assert.ok(worker.includes("if (activeTaskIds.size <= 1 && source?.id && sourceUrl) return source.id"), "a single task may preserve the user's exact active page");
  assert.ok(worker.includes("const taskTab = await chrome.tabs.create({ url: initialUrl, active: activeTaskIds.size <= 1 });"), "overlapping tasks must clone the supplied page URL into separate tabs");
  assert.ok(worker.includes("const slots = Math.max(0, MAX_CONCURRENT_TASKS - activeTaskIds.size);"), "the worker must refill free task slots while other tabs are still active");
});

test("Saved browser workflows record only safe actions and replay with per-step verification", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  const panel = await read("../../../chrome-extension/sidepanel.js");
  const taskRoute = await read("../../routes/api/agent/tasks.ts");
  assert.ok(worker.includes("async function recordWorkflowAction"), "the browser worker must record task actions when recording is armed");
  assert.ok(worker.includes("async function finalizeWorkflowRecording"), "a workflow must only persist after verified task completion");
  assert.ok(worker.includes("async function replayRecordedWorkflow"), "saved workflows must replay without re-planning every action");
  assert.ok(worker.includes("workflow.steps[i]?.expectedUrl"), "each replayed action must be checked against its expected URL");
  assert.ok(worker.includes("Every recorded action was re-observed"), "the final workflow result must be based on fresh observations");
  assert.ok(worker.includes("const sensitive ="), "sensitive targets must never be stored in a reusable workflow");
  assert.ok(panel.includes("async function toggleWorkflowRecording"), "the side panel must expose local workflow recording");
  assert.ok(panel.includes("async function renderSavedWorkflows"), "the panel must show locally saved verified workflows");
  assert.ok(panel.includes("async function submitSavedWorkflow"), "the panel must submit replay tasks");
  assert.ok(taskRoute.includes("Invalid saved workflow reference"), "the backend must validate workflow references");
});

test("Browser form filling rejects an old selector that now points at a differently named field", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  assert.ok(worker.includes("const normalizedDescription = String(field.targetDescription"), "form filling must normalize the observed field description");
  assert.ok(worker.includes("The observed form target no longer matches"), "form filling must stop when a selector now identifies a different field");
});

test("Reusable workflow recording removes query secrets and excludes consequential page actions", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  assert.ok(worker.includes("url.search = \"\""), "workflow URLs must not persist query parameters");
  assert.ok(worker.includes("url.hash = \"\""), "workflow URLs must not persist hash fragments");
  assert.ok(worker.includes('const sensitive = /\\b(send|submit|pay'), "workflow recording must reject sensitive action names and target labels");
  assert.ok(worker.includes("/(?:reset|password|token|auth|oauth|session|magic|verify|invite|checkout|payment"), "workflow recording must reject sensitive URL path patterns");
  assert.ok(worker.includes('const expectedBeforeUrl = workflowUrl(workflow.steps[i]?.beforeUrl || "")'), "replay must verify each recorded precondition");
});

test("Browser click and typing reject stale selectors that point to a different named control", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  assert.ok(worker.includes("if(usable(el)&&norm(description)&&!matchesDescription(el,norm(description)))"), "click must not accept a visible selector match that conflicts with the observed name");
  assert.ok(worker.includes("if(el&&description&&!matchesDescription(el,norm(description)))el=null"), "typing must reject stale selectors that now identify a different field");
  assert.ok(worker.includes("wanted.includes(value)"), "fallback matching accepts a specific observed label within a longer description");
});
test("Browser action results and diagnostics redact sensitive URLs and tokens", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  const sidePanel = await read("../../../chrome-extension/sidepanel.js");
  assert.ok(worker.includes("function redactObservedUrl(value)"), "browser actions must share one URL redaction function");
  for (const value of [
    "url: redactObservedUrl(tab.url || \"\")",
    "url: redactObservedUrl(target.url || \"\")",
    "url: redactObservedUrl(url)",
    "href:redactObservedUrl(target.href)",
    "url:redactObservedUrl(tab.url)",
  ]) assert.ok(worker.includes(value), "model-facing browser results must redact " + value);
  assert.ok(worker.includes("redactDiagnosticText(params.entry.text)"), "browser console/log diagnostics must mask credential-like values");
  assert.ok(worker.includes("name:redactObservedUrl(item.name)"), "network resource names must redact token-bearing query strings");
  assert.ok(sidePanel.includes("const isSensitiveField=e=>"), "the side panel must detect credential-like fields before sharing active-tab context");
  assert.ok(sidePanel.includes("href:redactObservedUrl(a.href)"), "active-tab link context must not expose signed URLs");
});

test("Chrome Agent v2 exposes native visual mouse actions and page diagnostics", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  const route = await read("../../routes/api/agent/step.ts");
  const manifest = JSON.parse(await read("../../../chrome-extension/manifest.json"));
  for (const action of ["hover","double_click","click_at","move_to","drag","wait_for","select_option","handle_dialog","inspect_deep","inspect_diagnostics","list_tabs","switch_tab","close_tab","group_tabs","file_upload"]) {
    assert.ok(worker.includes('action === "' + action + '"'), action + " must have an executor");
    assert.ok(route.includes('name === "' + action + '"') || route.includes('"' + action + '"'), action + " must be accepted by server validation");
  }
  assert.ok(manifest.permissions.includes("debugger"), "visual coordinate and native input actions require the debugger permission");
  assert.ok(manifest.permissions.includes("tabGroups"), "multi-tab grouping requires tabGroups permission");
  assert.ok(worker.includes("Page.captureScreenshot"), "screenshots must not activate or steal focus from the task tab");
  assert.ok(worker.includes("Input.dispatchMouseEvent"), "visual hover/click/drag must use trusted browser input events");
  assert.ok(worker.includes("const MAX_CONCURRENT_TASKS = 3"), "isolated browser tabs must support bounded parallel tasks");
  const queue = await read("../../../chrome-extension/queue-utils.js");
  assert.ok(queue.includes("maxAgeMs = 15 * 60 * 1000"), "extension pickup age must match the backend's 15-minute task window");
});

test("Chrome Agent side panel defaults to MIRADGE obsidian and antique-gold branding", async () => {
  const css = await read("../../../chrome-extension/sidepanel.css");
  const script = await read("../../../chrome-extension/sidepanel.js");
  const html = await read("../../../chrome-extension/sidepanel.html");
  assert.ok(css.includes("--accent:#C5A85A") && css.includes("--accent-rgb:197,168,90"), "side panel default accent must use MIRADGE antique gold");
  assert.ok(css.includes("--chat-bg:#050505") && css.includes("--surface:#0D0D0D"), "side panel default surfaces must use the obsidian palette");
  assert.ok(script.includes('DEFAULT_APPEARANCE={accent:"#C5A85A",chat:"#050505",surface:"#0D0D0D"}'), "the first-run theme and reset action must match the brand palette");
  assert.ok(html.includes('id="accent-color" type="color" value="#C5A85A"'), "the visible picker must reflect the persisted first-run accent");
});

test("Chrome side panel background refresh never locks the task composer", async () => {
  const script = await read("../../../chrome-extension/sidepanel.js");
  const start = script.indexOf("async function refresh()");
  const end = script.indexOf("async function loadTasks()", start);
  const refresh = script.slice(start, end);
  assert.ok(refresh.includes("if(busy||refreshing)return"), "background refresh must have its own in-flight guard");
  assert.ok(refresh.includes("refreshing=true") && refresh.includes("refreshing=false"), "refresh must track its own lifecycle");
  assert.ok(!refresh.includes("busy=true") && !refresh.includes("busy=false"), "polling must not block new user submissions");
});

test("Chrome side panel supports persistent accent, chat background and local-only attachments", async () => {
  const html = await read("../../../chrome-extension/sidepanel.html");
  const script = await read("../../../chrome-extension/sidepanel.js");
  const css = await read("../../../chrome-extension/sidepanel.css");
  assert.ok(html.includes('id="accent-color"'), "users must be able to select a custom accent");
  assert.ok(html.includes('id="chat-color"'), "users must be able to change the chat background");
  assert.ok(html.includes('id="surface-color"'), "users must be able to change message surfaces");
  assert.ok(script.includes('chrome.storage.local.set({appearance:next})'), "appearance preferences must persist on the device");
  assert.ok(script.includes('chrome.storage.local.set(entries)'), "selected attachments must be staged locally");
  assert.ok(script.includes("fileAttachments:files.map"), "task metadata must identify the selected local attachments");
  assert.ok(!script.includes("dataUrl:file.dataUrl") || script.includes("entries[fileById(id)]"), "file bytes must be staged locally rather than included in task API instructions");
  assert.ok(css.includes("--accent") && css.includes("--chat-bg"), "panel colors must be driven by user-selected theme variables");
});

test("A stale executing task is failed once and refunds its reserved cowork credit", async () => {
  const tasks = await read("../../routes/api/agent/tasks.ts");
  assert.ok(tasks.includes("staleExecutionBefore = new Date(Date.now() - 60 * 60 * 1000)"), "executing tasks need a bounded no-progress recovery window");
  assert.ok(tasks.includes('.eq("status", "executing")'), "recovery must only affect tasks still executing");
  assert.ok(tasks.includes('.lt("updated_at", staleExecutionBefore)'), "recovery must use the last observed progress time");
  assert.ok(tasks.includes('status: "failed"'), "an abandoned execution must become visibly failed rather than stay running forever");
  assert.ok(tasks.includes("billing.coworkCharged === true"), "only tasks that actually reserved a cowork credit may be refunded");
  assert.ok(tasks.includes('await refundCredit(request, "cowork")'), "the winning stale-task transition must refund its cowork credit");
  assert.ok(tasks.includes('.select("id,result")'), "the refund must be based on rows atomically transitioned by this request");
});

test("User approval refreshes an agent task pickup window without rewriting creation history", async () => {
  const tasks = await read("../../routes/api/agent/tasks.ts");
  assert.ok(tasks.includes('.in("status", ["pending", "planning"]).lt("updated_at", staleBefore)'), "only pending work not updated in the pickup window should expire");
  assert.ok(tasks.includes('.gte("updated_at", new Date(Date.now() - 15 * 60 * 1000).toISOString())'), "paired devices must claim recently refreshed tasks");
  assert.ok(tasks.includes('.order("updated_at", { ascending: false })'), "recently approved tasks must be prioritized in the device queue");
  assert.ok(tasks.includes('.select("status,result,updated_at,target_device_id")'), "the claim guard must use the last refreshed state timestamp");
  assert.ok(tasks.includes("currentTask?.updated_at &&"), "paired-device claim must reject tasks whose last state update is stale");
  const patch = tasks.slice(tasks.indexOf("async function patchTask"), tasks.indexOf("return Response.json({ task: data })", tasks.indexOf("async function patchTask")));
  assert.ok(patch.includes("updated_at: new Date().toISOString()"), "user approval must refresh the timestamp used by device pickup");
  assert.ok(!patch.includes("update.created_at ="), "approval must preserve original task creation history");
});

test("Browser task attachments are scoped to the user's selected IDs and stale pending tasks expire", async () => {
  const tasks = await read("../../routes/api/agent/tasks.ts");
  const step = await read("../../routes/api/agent/step.ts");
  const approvals = await read("./agent-intent.ts");
  assert.ok(tasks.includes("fileIds.some(id => typeof id !== \"string\""), "task creation must validate attachment IDs");
  assert.ok(tasks.includes("status: \"cancelled\""), "unclaimed expired tasks must be closed instead of staying pending forever");
  assert.ok(step.includes("unauthorizedUpload"), "planner uploads must be restricted to IDs attached to that exact task");
  assert.ok(approvals.includes('"file_upload"'), "upload actions must require user approval");
  assert.ok(approvals.includes('"handle_dialog"'), "JavaScript dialog handling must require approval");
});

test("Bundled desktop agent source has one valid entrypoint and no duplicated executor blocks", async () => {
  const runtime = await read("../../../agent/src/index.ts");
  for (const declaration of [
    "async function inspectDesktopWindow",
    "function desktopUiAutomationScript",
    "async function invokeDesktopControl",
    "async function setDesktopControlValue",
    "async function runDesktop(",
    "async function runIterativeDesktop",
    "async function execute(task",
    "async function poll()",
  ]) {
    assert.equal(runtime.split(declaration).length - 1, 1, declaration + " must appear exactly once");
  }
  const end = 'setInterval(() => { poll().catch((error) => console.error("[MIRADGE agent connection]", error)); }, POLL_MS);';
  assert.equal(runtime.trimEnd().slice(-end.length), end, "the desktop runtime must end at one clean polling entrypoint");
  assert.ok(!runtime.includes("POLL_MS);) { throw"), "no PowerShell helper fragments may be appended after the runtime entrypoint");
});

test("Windows desktop agent uses a real accessibility tree for button and text-field recognition", async () => {
  const runtime = await read("../../../agent/src/index.ts");
  const route = await read("../../routes/api/agent/step.ts");
  const approvals = await read("./agent-intent.ts");
  assert.ok(runtime.includes("AutomationElement]::FromHandle"), "desktop inspection must attach to the observed native window handle");
  assert.ok(runtime.includes("FindAll([System.Windows.Automation.TreeScope]::Descendants"), "desktop inspection must enumerate UI Automation descendants");
  assert.ok(runtime.includes("ControlType.Button") && runtime.includes("ControlType.Edit"), "desktop snapshots must expose actionable buttons and editable fields");
  assert.ok(runtime.includes("InvokePattern]::Pattern") && runtime.includes("ValuePattern]::Pattern"), "desktop actions must invoke native controls and set supported text fields semantically");
  assert.ok(runtime.includes("$current.IsPassword") && runtime.includes("isPassword"), "desktop snapshots must flag password controls without returning values");
  assert.ok(runtime.includes("$null = $items.Add") && runtime.includes("$null = $matches.Add"), "PowerShell UIA collection indices must not corrupt JSON output");
  assert.ok(route.includes('name === "inspect_desktop"') && route.includes('name === "click_control"') && route.includes('name === "set_control_value"'), "server validation must accept only the structured desktop accessibility actions");
  assert.ok(approvals.includes('action === "set_control_value" && a.isPassword === true'), "password fields discovered by UI Automation must require approval");
});

test("Windows desktop UI Automation validates handles before native interaction", async () => {
  const runtime = await read("../../../agent/src/index.ts");
  const guard = 'if ([string]::IsNullOrWhiteSpace([string]$payload.handle) -or [string]$payload.handle -notmatch \'^[0-9a-fA-F]{1,16}$\') { throw \'Invalid observed window handle.\' }';
  assert.ok(runtime.includes(guard), "PowerShell UI Automation must use a complete quoted handle-validation expression");
  assert.ok(runtime.includes("async function assertObservedWindow"), "native window actions must require a current observed window");
  assert.ok(runtime.includes("await assertObservedWindow(handle)"), "window focus and inspection must validate the observed handle");
  assert.ok(runtime.includes("await assertObservedWindow(action.handle)"), "UIA invoke/value operations must validate the observed handle");
  assert.ok(runtime.includes('targetDescription: z.string().min(1).max(200)'), "local typing and key actions must retain their observed target descriptions");
});

test("Windows installer is published to the public mirror only after a verified main-branch build", async () => {
  const workflow = await read("../../../.github/workflows/windows-desktop-release.yml");
  const desktopPackage = JSON.parse(await read("../../../desktop/package.json"));
  const version = desktopPackage.version;
  assert.ok(workflow.includes("if: github.event_name == 'push' && github.ref == 'refs/heads/main'"), "publishing must run only after a successful push to main");
  const smokeIndex = workflow.indexOf("name: Install and launch smoke test");
  const publishIndex = workflow.indexOf("name: Publish verified installer directly from the Windows build");
  assert.ok(smokeIndex >= 0 && publishIndex > smokeIndex, "publishing must happen only after installer installation and launch smoke tests");
  assert.equal((workflow.match(/PUBLIC_RELEASE_REPO: qhushz\/miradge-downloads/g) || []).length, 1, "publishing and anonymous verification must share the public downloads repository setting");
  assert.doesNotMatch(workflow, /PUBLIC_RELEASE_REPO: qhushz\/miradge\s/, "the private source repository must never be used for the public installer URL");
  assert.ok(workflow.includes("secrets.MIRADGE_RELEASES_TOKEN"), "publishing must use a dedicated token for the public downloads repository");
  assert.ok(workflow.includes("gh repo create") && workflow.includes("--public") && workflow.includes("--add-readme"), "the release job must initialize the public downloads repository if it does not exist");
  assert.ok(workflow.includes("gh api \"repos/$PUBLIC_RELEASE_REPO\" --jq '.visibility'") && workflow.includes('test "$VISIBILITY" = "public"'), "the pipeline must reject a private downloads repository");
  assert.ok(workflow.includes("gh release create") && workflow.includes("gh release upload"), "the pipeline must create or update the public versioned release");
  assert.ok(workflow.includes("curl -L -sS") && workflow.includes("'%{http_code}'") && workflow.includes('test "$STATUS" = "200"'), "the installer URL must be anonymously verified before publishing the manifest");
  assert.ok(workflow.includes('require("./desktop/package.json").version') || workflow.includes("require('./desktop/package.json').version"), "the release version must come from desktop/package.json");
  assert.ok(workflow.includes('filename:"MIRADGE-Setup-"+process.env.VERSION+".exe"'), "the manifest filename must be derived from the verified release version");
  assert.ok(workflow.includes('export VERSION URL') && workflow.includes("url:process.env.URL"), "the manifest must use only the anonymously verified public URL");
  assert.ok(workflow.includes("git push origin HEAD:main"), "the verified manifest update must be committed to main");
  assert.ok(workflow.includes("no Actions artifact storage") && !workflow.includes("actions/upload-artifact"), "publishing must not depend on exhausted Actions artifact storage");
  assert.ok(workflow.includes("MIRADGE-Setup-$VERSION.exe"), "the installer filename must match the package version");
  assert.ok(!workflow.includes('https://github.com/$($env:GITHUB_REPOSITORY)/releases/download/'), "the public manifest must not point at the private source repository");
  assert.ok(version === "1.0.11", "the current desktop package version must be the intended 1.0.11 release");
});

test("Desktop installer preserves the local agent ESM package boundary", async () => {
  const prepare = await read("../../../desktop/prepare-agent.cjs");
  const workflow = await read("../../../.github/workflows/windows-desktop-release.yml");
  const agentPackage = JSON.parse(await read("../../../agent/package.json"));
  assert.equal(agentPackage.type, "module", "the local agent must remain ESM because it uses top-level await");
  assert.ok(prepare.includes('fs.copyFileSync(agentPackage, path.join(destinationRoot, "package.json"))'), "desktop packaging must copy the agent package metadata beside the bundled src folder");
  assert.ok(prepare.includes("metadata.type !== \"module\""), "packaging must fail fast if the agent package is not ESM");
  const handshake = await read("../../../desktop/agent-auth.smoke.cjs");
  assert.ok(workflow.includes("agent-auth.smoke.cjs"), "Windows CI must execute the bundled agent handshake smoke test");
  assert.ok(handshake.includes('agentPackage.type !== "module"'), "the bundled handshake test must reject CommonJS packaging for the top-level-await agent");
});

test("Windows desktop agent calls the canonical host so pairing Authorization survives redirects", async () => {
  const main = await read("../../../desktop/main.cjs");
  assert.ok(main.includes('const BASE_URL = "https://www.miradge.in";'), "desktop API calls must use the canonical www host");
  const agent = await read("../../../agent/src/index.ts");
  assert.ok(agent.includes('redirect: "error"'), "the desktop agent must fail closed instead of following a redirect that can strip Authorization");
  assert.ok(!main.includes('const BASE_URL = "https://miradge.in";'), "desktop API calls must not cross the apex-to-www 308 redirect");
});

test("Local Chat answers greetings instantly and bounds model generation time", async () => {
  const local = await read("../../../desktop/local-ai.cjs");
  assert.ok(local.includes("instantReply(prompt)"), "common greetings must bypass slow model inference");
  assert.ok(local.includes("responseTimeoutMs = 90_000"), "local generation must have a finite timeout suitable for slower CPU-only devices");
  assert.ok(local.includes("signal: abortController.signal"), "timed-out generation must be abortable");
  assert.ok(local.includes("maxTokens: 96"), "offline replies should have a bounded response budget");
  const main = await read("../../../desktop/main.cjs");
  assert.ok(main.includes("localAI.warm()"), "an installed local model should warm in the background at startup");
});

test("Local Chat restores native history without replaying old generations", async () => {
  const local = await read("../../../desktop/local-ai.cjs");
  assert.ok(local.includes("this.session.setChatHistory(savedSession)"), "saved llama.cpp chat history must be restored directly");
  assert.ok(local.includes("this.session.getChatHistory()"), "native session history must be persisted for later restoration");
  assert.ok(!local.includes("const prior = this.history.slice(-MAX_HISTORY)"), "startup must not regenerate every saved answer");
});

test("Windows release verifies a real bearer-token handshake for the bundled desktop agent", async () => {
  const workflow = await read("../../../.github/workflows/windows-desktop-release.yml");
  const smoke = await read("../../../desktop/agent-auth.smoke.cjs");
  assert.ok(workflow.includes("agent-auth.smoke.cjs"), "Windows release must run the authenticated agent handshake smoke test");
  assert.ok(smoke.includes('request.headers.authorization === "Bearer " + token'), "the smoke server must verify the exact bearer token");
  assert.ok(smoke.includes("MIRADGE_AGENT_STATUS:connected"), "the smoke test must wait for a successful agent handshake");
});

test("Desktop app reports connected only after the local agent authenticates with MIRADGE", async () => {
  const main = await read("../../../desktop/main.cjs");
  const runtime = await read("../../../agent/src/index.ts");
  const html = await read("../../../desktop/index.html");
  const spawnHandler = main.slice(main.indexOf('child.on("spawn"'), main.indexOf('child.on("error"'));
  assert.ok(spawnHandler.includes('agentStatus = "starting"'), "process spawn must remain Starting until an API handshake succeeds");
  assert.ok(!spawnHandler.includes('agentStatus = "running"'), "process spawn must never be treated as authenticated connectivity");
  assert.ok(main.includes("MIRADGE_AGENT_STATUS:"), "Electron must consume an explicit local-runtime status marker");
  assert.ok(main.includes('status === "connected"') && main.includes('status === "error"'), "Electron must show both authenticated and failed connection states");
  assert.ok(runtime.includes('reportRuntimeStatus("connected")'), "the runtime must report Connected after both authenticated task queue requests succeed");
  assert.ok(runtime.includes('reportRuntimeStatus("error"'), "API authentication/network failures must be shown instead of silently remaining connected");
  assert.ok(runtime.includes('void poll().catch'), "a startup connection error must not crash the runtime before retrying");
  assert.ok(html.includes("Connected · MIRADGE authenticated this PC"), "desktop UI must clearly distinguish authenticated connection from process startup");

  assert.ok(main.includes('const { pathToFileURL } = require("node:url")'), "Electron must use the Node URL helper for Windows module paths");
  assert.ok(main.includes("pathToFileURL(tsxLoader).href"), "the bundled tsx loader must be passed to --import as a file URL on Windows");
  const workflow = await read("../../../.github/workflows/windows-desktop-release.yml");
  assert.ok(workflow.includes("$loaderUrl = ([System.Uri]::new($loader)).AbsoluteUri"), "Windows CI must convert the bundled loader path into a file URI");
  const handshake = await read("../../../desktop/agent-auth.smoke.cjs");
  assert.ok(handshake.includes('["--import", loaderUrl, entry]'), "the auth smoke test must launch the bundled agent with the file-URL loader");
});

test("Desktop Agent supports native mouse gestures, windows, clipboard and workspace files", async () => {
  const runtime = await read("../../../agent/src/index.ts");
  const route = await read("../../routes/api/agent/step.ts");
  const approvals = await read("./agent-intent.ts");
  for (const action of ["double_click","drag","scroll","wait","list_windows","focus_window","clipboard_read","clipboard_write","file_list","file_read","file_write"]) {
    assert.ok(runtime.includes('action: z.literal("' + action + '")'), action + " must be validated by the local executor");
    assert.ok(route.includes('name === "' + action + '"') || route.includes('"' + action + '"'), action + " must be validated by the server");
  }
  assert.ok(runtime.includes("safeWorkspaceDirectory(action.path || \".\")"), "desktop file access must remain inside the MIRADGE Workspace");
  assert.ok(runtime.includes("safeExistingWorkspacePath(action.path)"), "file reads must resolve symlinks before opening files");
  assert.ok(runtime.includes("MIRADGEWindowApi"), "native window enumeration/focus must use a Windows window manager");
  assert.ok(approvals.includes('"clipboard_read"') && approvals.includes('"file_write"'), "clipboard reads and file writes must require approval");
});


test("Paired-device queue polling batches desktop and code work and avoids per-poll cleanup writes", async () => {
  const tasks = await read("../../routes/api/agent/tasks.ts");
  const runtime = await read("../../../agent/src/index.ts");
  assert.ok(tasks.includes('url.searchParams.get("kinds")?.split(",")'), "task history must accept a validated multi-kind queue filter");
  assert.ok(tasks.includes("query.in(\"kind\", kinds)"), "the database query must fetch multiple executor kinds in one round trip");
  assert.ok(tasks.includes("if (!auth.device)"), "stale-task cleanup must not run on every paired-device poll");
  assert.ok(runtime.includes("/api/agent/tasks?status=pending&kinds=desktop,code"), "desktop and code tasks must share one queue request");
  assert.ok(!runtime.includes("/api/agent/tasks?status=pending&kind=desktop"), "desktop polling must not make a separate desktop request");
  assert.ok(!runtime.includes("/api/agent/tasks?status=pending&kind=code"), "desktop polling must not make a separate code request");
});

test("Desktop agent uses a conservative polling interval and backs off on HTTP 429", async () => {
  const runtime = await read("../../../agent/src/index.ts");
  assert.ok(runtime.includes("?? 3000"), "default desktop polling must be reduced from the aggressive 1.5-second interval");
  assert.ok(runtime.includes("let pollBackoffMs = 0") && runtime.includes("let nextPollAt = 0"), "rate-limit backoff must survive between poll ticks");
  assert.ok(runtime.includes("if (pollInFlight || authenticationRejected || Date.now() < nextPollAt) return"), "polling must respect in-flight work and retry deadlines");
  assert.ok(runtime.includes("status === 429"), "HTTP 429 must be distinguished from other connection errors");
  assert.ok(runtime.includes("Math.min(60_000"), "rate-limit backoff must be capped to a bounded interval");
  assert.ok(runtime.includes('response.headers.get("retry-after")'), "the runtime must respect an explicit server Retry-After hint");
});


test("Paired-device heartbeats are throttled to avoid turning queue polls into repeated writes", async () => {
  const tasks = await read("../../routes/api/agent/tasks.ts");
  assert.ok(tasks.includes("Date.now() - 30_000"), "device heartbeats must have a 30-second minimum update interval");
  assert.ok(tasks.includes('.or("last_seen_at.is.null,last_seen_at.lt." + heartbeatBefore)'), "heartbeat updates must be conditional and preserve first-time null heartbeats");
  assert.ok(tasks.includes("if (!auth.device)"), "stale-task maintenance must remain outside the paired-device polling path");
});


test("Malformed browser or desktop planner actions cannot produce false task completion", async () => {
  const step = await read("../../routes/api/agent/step.ts");
  assert.ok(step.includes("const rejectedActionCount = parsed.actions.length - validActions.length"), "the parser must count rejected actions");
  assert.ok(step.includes("const done = parsed.done && parsed.actions.length === 0"), "done=true is valid only when the model returned no actions");
  assert.ok(step.includes("if (!done && validActions.length === 0)"), "malformed or empty non-final steps must recover with a safe observation");
  assert.ok(step.includes("rejectedActionCount > 0"), "the planner must receive actionable feedback when its output is rejected");
});
test("Chrome side panel keeps initial page context below the paired-device API limit", async () => {
  const panel = await read("../../../chrome-extension/sidepanel.js");
  const tasks = await read("../../routes/api/agent/tasks.ts");
  assert.ok(panel.includes("JSON.stringify(results?.[0]?.result||{}).slice(0,10000)"), "initial tab context must leave headroom below the server limit");
  assert.ok(tasks.includes("instructions.pageContext.length > 12000"), "server must retain its hard page-context limit");
});

test("Chrome executor names an unsupported browser action in its failure trace", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  assert.ok(worker.includes('String(action?.action || "unknown")'), "unsupported actions must be named in the persisted failure trace");
});

test("Desktop agent pauses polling after a 401 and explains how to re-pair", async () => {
  const runtime = await read("../../../agent/src/index.ts");
  assert.ok(runtime.includes("let authenticationRejected = false"), "desktop runtime must remember rejected authentication");
  assert.ok(runtime.includes("authenticationRejected || Date.now() < nextPollAt"), "401 must stop repeated background polling");
  assert.ok(runtime.includes("status === 401"), "desktop runtime must distinguish rejected credentials");
  assert.ok(runtime.includes("create a fresh token, and connect this PC again"), "desktop UI must tell the user the recovery action");
  assert.ok(runtime.includes("payload.error"), "API error responses must be surfaced instead of hidden");
});

test("MIRADGE Local Chat initializes its on-device runtime before the renderer loads", async () => {
  const main = await read("../../../desktop/main.cjs");
  const preload = await read("../../../desktop/preload.cjs");
  const local = await read("../../../desktop/local-ai.cjs");
  const ready = main.indexOf("app.whenReady().then(() => {");
  const initialize = main.indexOf("localAI = new LocalAI({", ready);
  const window = main.indexOf("createWindow();", ready);
  assert.ok(ready >= 0 && initialize > ready && window > initialize, "LocalAI must be initialized after Electron is ready and before the renderer can invoke IPC");
  assert.ok(main.includes('sendAssistantEvent("local-ai:event", event)'), "local model download/status events must reach both desktop renderers");
  assert.ok(main.includes("for (const target of [windowRef, notchWindow, studioWindow])"), "local model events must also reach the floating assistant renderer");
  assert.ok(preload.includes('ipcRenderer.invoke("local-ai:chat", message)'), "renderer chat must call the local IPC handler");
  assert.ok(preload.includes('ipcRenderer.on("local-ai:event", handler)'), "renderer must receive local model progress events");
  assert.ok(main.includes('ipcMain.handle("local-ai:chat"'), "local chat must be handled inside the Electron main process");
  assert.ok(!local.includes("fetch(") || local.includes("fetch(MODEL_URL"), "the only network request in local AI must be the explicit first-time model download");
  assert.ok(local.includes("MODEL_SHA256") && local.includes("hash.digest(\"hex\")"), "downloaded model bytes must be SHA-256 verified before installation");
});


test("agent planner streams cancel upstream generation after the output cap", async () => {
  const plan = await read("../../routes/api/agent/plan.ts");
  const step = await read("../../routes/api/agent/step.ts");
  const driver = await read("./driver.server.ts");
  assert.ok(plan.includes('await reader.cancel("Agent planner output limit reached.")'), "initial planner must cancel an oversized upstream stream");
  assert.ok(step.includes('await reader.cancel("Agent planner output limit reached.")'), "step planner must cancel an oversized upstream stream");
  assert.ok(driver.includes("options: { maxTokens?: number }"), "agent planner calls must support a bounded token budget");
  assert.ok(driver.includes("max_tokens: maxTokens"), "the provider request must enforce the planner token budget");
});


test("Chrome API calls use the canonical host, reject redirects, and keep resumed tasks visible", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  const panel = await read("../../../chrome-extension/sidepanel.js");
  const tasks = await read("../../routes/api/agent/tasks.ts");
  assert.ok(worker.includes('const DEFAULT_URL = "https://www.miradge.in"'), "Chrome worker must use the canonical production host");
  assert.equal((worker.match(/redirect: "error"/g) ?? []).length, 4, "all Chrome API calls must fail closed on cross-host redirects");
  assert.ok(panel.includes("const base=normalizeAgentBase(c.miradgeUrl)"), "side-panel API and approval links must normalize saved apex URLs");
  assert.ok(worker.includes("selectFreshBrowserTasks(data.tasks"), "browser pickup must use the tested queue selector");
  assert.ok(tasks.includes('.order("updated_at", { ascending: false })'), "paired-device queues must prioritize recently approved or updated tasks");
});


test("YouTube shortcut cannot mark a multi-action request complete after opening the first result", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  const queue = await read("../../../chrome-extension/queue-utils.js");
  assert.ok(worker.includes("youtubeShortcutCompletion({"), "YouTube shortcut must use the tested completion gate");
  assert.ok(worker.includes("(?:like|subscribe|comment|share|save|follow)"), "YouTube search parsing must preserve follow-up actions");
  assert.ok(queue.includes("afterFirstResult"), "completion gate must account for actions after opening the first result");
});


test("planner routes research actions only through the desktop executor", async () => {
  const planner = await read("../../routes/api/agent/plan.ts");
  assert.ok(planner.includes('choose kind "desktop"'), "research tasks must target the runtime that implements those actions");
  assert.ok(planner.includes('Never return kind "browser" or kind "code" with research actions.'), "research schemas must not be sent to incompatible executors");
});


test("agent planner rejects research actions routed to incompatible or mixed executors", async () => {
  const planner = await read("../../routes/api/agent/plan.ts");
  assert.ok(planner.includes("const invalidServerActionPlan = hasServerAction"), "planner must validate the executor kind before inserting a task");
  assert.ok(planner.includes('planned.kind !== "desktop"'), "server actions must never be routed to Chrome or the code executor");
  assert.ok(planner.includes("new Set(serverActionTypes).size > 1"), "research action plans must not mix incompatible actions");
});
