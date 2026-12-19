import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");


test("the chat API only creates agent tasks in explicit Cowork mode", async () => {
  const route = await read("../../routes/api/chat.ts");
  assert.ok(route.includes('const agentIntent = mode === "cowork" && !imageSearchQuery ? detectAgentIntent(convo) : null;'), "normal Chat must bypass browser/desktop task routing");
});
test("BYO saved credentials are decrypted concurrently rather than serially", async () => {
  const vault = await read("./vault.server.ts");
  assert.ok(vault.includes("await Promise.all(valid.map(async"), "BYO key resolution must not wait for each saved provider key in sequence");
});

test("BYO chat tries every verified saved provider and never silently uses MIRADGE platform keys", async () => {
  const route = await read("../../routes/api/chat.ts");
  assert.ok(route.includes("streamMiradgeWithUserKeys(requestCredentials, full, effort)"), "BYO chat must pass every compatible verified saved credential to the fallback router");
  assert.ok(!route.includes("const selectedCredential = byoAccess.credentials[0]"), "a single stale or rate-limited first key must not block the user's other saved providers");
});


test("BYO Cowork planning and iterative Chrome execution use only saved user keys with the BYO rate ceiling", async () => {
  const plan = await read("../../routes/api/agent/plan.ts");
  const step = await read("../../routes/api/agent/step.ts");
  const vault = await read("./vault.server.ts");
  assert.ok(plan.includes("resolveByoAccess(request)"), "task planning must resolve the authenticated BYO entitlement");
  assert.ok(plan.includes("streamMiradgeWithUserKeys(byoAccess.credentials, messages, \"low\")"), "BYO planning must use the user's saved provider keys");
  assert.ok(step.includes("resolveByoAccessForUserId(auth.userId)"), "paired device execution must resolve BYO from its authenticated owner");
  assert.ok(step.includes("consumeByoRateLimit(auth.userId)"), "each BYO execution-planning step must use the shared 20/minute ceiling");
  assert.ok(step.includes("streamMiradgeWithUserKeys(byoAccess.credentials, messages, \"low\")"), "Chrome step planning must never silently use MIRADGE platform keys for BYO");
  assert.ok(vault.includes("export async function resolveByoAccessForUserId(userId: string)"), "paired-device BYO lookup must be scoped to the authenticated device owner");
  assert.ok(!plan.includes("BYO_AGENT_NOT_INCLUDED"), "BYO entitlement must no longer be blocked from agent task planning");
});

test("normal chat is the default and Cowork mode is never hidden in existing conversations", async () => {
  const chat = await read("../../components/miradge/Chat.tsx");
  assert.ok(chat.includes('useState<ChatMode>("chat")'), "every page load must start in normal Chat mode");
  assert.ok(!chat.includes('localStorage.getItem("miradge-mode")'), "a stale Cowork preference must not silently hijack later sessions");
  assert.ok(!chat.includes('localStorage.setItem("miradge-mode", chatMode)'), "Cowork mode must not persist invisibly across sessions");
  assert.ok(chat.includes('setChatMode("chat");\n  }, [threadId]);'), "switching conversations must reset to normal Chat mode");
  assert.ok(chat.includes('{!streaming && (\n            <div className="relative z-40 mb-2 flex items-center gap-2 overflow-x-auto') && chat.includes('onClick={() => setChatMode(m)}'), "the Chat/Cowork selector must remain visible in non-empty conversations");
  assert.ok(chat.includes('if (chatMode === "cowork" && imageUrls.length === 0)'), "the agent planner must only run after explicit Cowork selection");
});


test("Normal and BYO share the same authenticated conversation history without importing saved context into BYO", async () => {
  const thread = await read("../../routes/$threadId.tsx");
  const sidebar = await read("../../components/miradge/Sidebar.tsx");
  const route = await read("../../routes/api/chat.ts");

  assert.ok(thread.includes('const persistent = !!user && !loading && !threadId.startsWith("anon-")'));
  assert.ok(sidebar.includes('if (!user) {'));
  assert.ok(!sidebar.includes('BYO conversations stay out of MIRADGE cloud history'));
  assert.ok(route.includes('if (threadId && bearer && byoAccess.kind !== "active")'));
  assert.ok(route.includes('if (bearer && byoAccess.kind !== "active")'));
});

test("Chrome typing recovers from stale frame IDs and verifies the actual focused target", async () => {
  const worker = await read("../../../chrome-extension/service-worker.js");
  assert.ok(worker.includes("let preparedFrameId=action.frameId"));
  assert.ok(worker.includes("prepared=await prepare(undefined)"));
  assert.ok(worker.includes("catch (error) { if(action.frameId===undefined) throw error; }"));
  assert.ok(worker.includes('split(/\\s*>>>\\s*/)'));
  assert.ok(worker.includes('replace(/\\s+/g, " ")') || worker.includes('replace(/\\s+/g," ")'));
  assert.ok(worker.includes("const active=document.activeElement"));
  assert.ok(worker.includes("},[action.selector,action.text],preparedFrameId)"));
  assert.ok(worker.includes('if(el&&description&&!matchesDescription(el,norm(description)))el=null;'), "typing must still reject a stale selector that now points at a differently named field");
  assert.ok(worker.includes("wanted.includes(value)"), "fallback matching should accept a specific observed placeholder contained in a longer target description");
});

test("malformed computer-use planner output recovers with observation, never a guessed action", async () => {
  const route = await read("../../routes/api/agent/step.ts");
  assert.ok(route.includes("const parsedStep = extractStep(output, kind)"));
  assert.ok(route.includes('actions: [{ action: "inspect" }]'));
  assert.ok(route.includes('actions: [{ action: "screenshot" }]'));
});


test("Local Chat stores conversations in the desktop user-data directory and uses local inference", async () => {
  const local = await read("../../../desktop/local-ai.cjs");
  assert.match(local, /app\.getPath\("userData"\)/);
  assert.match(local, /local-chat-history\.json/);
  assert.match(local, /this\.session\.prompt\(prompt/);
  assert.doesNotMatch(local, /fetch\(.*chat|api\/chat/i);
});


test("website chat routes explicit cross-device requests to the selected platform and reports its real executor", async () => {
  const chat = await read("../../components/miradge/Chat.tsx");
  assert.ok(chat.includes("detectRemoteDeviceTarget(text)"), "only an explicit device destination should trigger remote dispatch");
  assert.ok(chat.includes('device.platform === platform'), "chat must match the requested platform");
  assert.ok(chat.includes('fetch("/api/agent/fabric"'), "cross-device chat must use the authenticated device fabric");
  assert.ok(chat.includes("targetDeviceId: target.id"), "the task must be bound to the chosen paired device");
  assert.ok(chat.includes("pollCoworkTask(dispatched.task.id, dispatched.task.title || goal.slice(0, 100), platform)"), "task monitoring must retain the target platform");
  assert.ok(chat.includes("MIRADGE Android phone agent"), "a queued phone task must not be misreported as a Windows task");
});
