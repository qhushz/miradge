"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createLocalTools } = require("./brain-tools.cjs");
const { chooseLocalTier, parseDecision, createLocalLLM, createSwitchingLLM, createCloudLLM } = require("./brain-llm.cjs");
const { createKeyStore, createFileMemory, createBrainService } = require("./brain-service.cjs");

const GB = 1024 ** 3;
const fakeSafe = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from("enc:" + Buffer.from(s).toString("base64")), decryptString: b => Buffer.from(b.toString().slice(4), "base64").toString() };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "brain-"));

test("tools build only grammar commands and reject injection-ish input", async () => {
  const calls = [];
  const agent = { run: async (cmd, opts) => { calls.push([cmd, opts.confirmed]); return { ok: true, message: "ok", screenshot: "BASE64" }; } };
  const tools = createLocalTools(agent);
  assert.equal(await tools.open_app.execute({ app: "vscode" }).then(JSON.parse).then(r => r.message), "ok");
  await tools.web_search.execute({ query: "lofi beats", engine: "youtube" });
  await tools.create_project_file.execute({ name: "a.py", content: "print('hi')\nprint(2)" });
  const shot = JSON.parse(await tools.take_screenshot.execute({}));
  assert.ok(!JSON.stringify(shot).includes("BASE64"));
  assert.deepEqual(calls.map(c => c[0]), ["open vscode", "search lofi beats on youtube", "workspace create file a.py with print('hi')\nprint(2)", "screenshot"]);
  assert.ok(calls.every(c => c[1] === true));
  assert.throws(() => tools.read_project_file.validate({ name: "../secret.txt" }), /plain file name/);
  assert.throws(() => tools.open_app.validate({ app: "x\ny" }), /single line/);
  assert.throws(() => tools.run_python.validate({ file: "a.txt" }), /\.py/);
  assert.throws(() => tools.edit_project_file.validate({ name: "a.py", old_text: "a'b", new_text: "c" }), /quote/);
  assert.throws(() => tools.click_screen.validate({ x: -1, y: 3 }), /coordinates/);
  assert.equal(tools.edit_project_file.validate({ name: "a.py", old_text: "foo", new_text: "bar" }).name, "a.py");
});

test("failed LocalAgent result becomes a tool error", async () => {
  const tools = createLocalTools({ run: async () => ({ ok: false, message: "Python exited with code 1." }) });
  await assert.rejects(tools.run_python.execute({ file: "x.py" }), /code 1/);
});

test("RAM based model chooser", () => {
  assert.equal(chooseLocalTier(4 * GB).id, "chat-0.5b");
  assert.equal(chooseLocalTier(8 * GB).id, "chat-1.5b");
  assert.equal(chooseLocalTier(16 * GB).id, "coder-7b");
  assert.equal(chooseLocalTier(5 * GB).id, "chat-0.5b");
});

test("parseDecision is tolerant and safe", () => {
  const names = ["open_app"];
  assert.deepEqual(parseDecision('{"type":"tool_call","tool":"open_app","args_json":"{\\"app\\":\\"chrome\\"}","say":"Opening"}', names), { type: "tool_call", tool: "open_app", args: { app: "chrome" }, say: "Opening" });
  assert.equal(parseDecision('noise {"type":"final","tool":"none","args_json":"","say":"Hi"} noise', names).say, "Hi");
  assert.equal(parseDecision('{"type":"tool_call","tool":"rm_rf","args_json":"{}","say":"x"}', names).type, "final");
  assert.equal(parseDecision("garbage", names).type, "final");
  assert.deepEqual(parseDecision('{"type":"tool_call","tool":"open_app","args_json":"[1]","say":""}', names).args, {});
});

test("local LLM passes a grammar and the tool catalog to the model", async () => {
  let seen;
  const llm = createLocalLLM({ generate: async (prompt, opts) => { seen = { prompt, opts }; return '{"type":"final","tool":"none","args_json":"","say":"Hey!"}'; } });
  const out = await llm({ system: "SYS", messages: [{ role: "user", content: "hi" }, { role: "assistant", content: "ok", toolCall: { tool: "open_app", args: { app: "x" } } }], tools: [{ name: "open_app", description: "Open", parameters: { properties: {} } }] });
  assert.equal(out.say, "Hey!");
  assert.deepEqual(seen.opts.grammarSchema.properties.tool.enum, ["none", "open_app"]);
  assert.match(seen.prompt, /\[called open_app/);
});

test("switching: cloud when online with key, local when offline or on network error, key errors surface", async () => {
  const cfg = { provider: "openai", apiKey: "sk-test-12345678" };
  const modes = [];
  const local = async () => ({ type: "final", say: "local" });
  const mk = (over) => createSwitchingLLM({ getConfig: () => cfg, isOnline: () => true, localLLM: local, onMode: m => modes.push(m), cloudFactory: () => async () => ({ type: "final", say: "cloud" }), ...over });
  assert.equal((await mk({})({})).say, "cloud");
  assert.equal((await mk({ isOnline: () => false })({})).say, "local");
  assert.equal((await mk({ getConfig: () => null })({})).say, "local");
  assert.equal((await mk({ cloudFactory: () => async () => { throw new Error("fetch failed"); } })({})).say, "local");
  await assert.rejects(mk({ cloudFactory: () => async () => { throw new Error("401 invalid api key"); } })({}), /401/);
  await assert.rejects(mk({ localLLM: null, getConfig: () => null })({}), /No online key/);
  assert.deepEqual(modes, ["online", "offline", "offline", "offline"]);
  assert.throws(() => createCloudLLM({ provider: "nope", apiKey: "x" }), /API key/);
});

test("key store keeps the key encrypted on disk and never in the metadata", () => {
  const dir = tmp();
  const store = createKeyStore({ dir, safeStorage: fakeSafe });
  assert.equal(store.load(), null);
  store.save({ provider: "groq", apiKey: "gsk_supersecretvalue", model: "m1" });
  const disk = fs.readdirSync(dir).map(f => fs.readFileSync(path.join(dir, f), "utf8")).join("|");
  assert.ok(!disk.includes("gsk_supersecretvalue"));
  assert.deepEqual(store.load(), { provider: "groq", model: "m1", apiKey: "gsk_supersecretvalue" });
  assert.throws(() => store.save({ provider: "bad", apiKey: "gsk_supersecretvalue" }), /provider/);
  assert.throws(() => store.save({ provider: "groq", apiKey: "short" }), /valid/);
  assert.throws(() => createKeyStore({ dir: tmp(), safeStorage: { ...fakeSafe, isEncryptionAvailable: () => false } }).save({ provider: "groq", apiKey: "gsk_supersecretvalue" }), /unavailable/);
  store.clear();
  assert.equal(store.load(), null);
});

test("file memory remembers, dedupes and clears", () => {
  const file = path.join(tmp(), "m.json");
  const m = createFileMemory(file);
  m.remember(["likes lofi"]); m.remember(["likes lofi", "uses vscode"]);
  assert.deepEqual(m.recall(), ["likes lofi", "uses vscode"]);
  m.clear();
  assert.deepEqual(m.recall(), []);
});

test("service end to end: offline model runs a multi-step task with approval", async () => {
  const ran = [];
  const agent = { run: async cmd => { ran.push(cmd); return { ok: true, message: "done " + cmd }; } };
  const keys = { load: () => null, save() {}, clear() {} };
  const replies = [
    '{"type":"tool_call","tool":"list_project_files","args_json":"{}","say":"Checking your projects."}',
    '{"type":"tool_call","tool":"create_project_file","args_json":"{\\"name\\":\\"hello.py\\",\\"content\\":\\"print(1)\\"}","say":"Writing it."}',
    '{"type":"final","tool":"none","args_json":"","say":"All set, boss."}'
  ];
  const events = [];
  const service = createBrainService({
    localAgent: agent, keys, isOnline: () => false,
    getLocalGenerate: async () => async () => replies.shift(),
    send: (channel, payload) => { events.push(channel); if (channel === "brain:approval") setImmediate(() => service.approve(payload.id, true)); }
  });
  assert.equal(service.status().hasKey, false);
  assert.equal(service.status().localReady, true);
  const result = await service.ask("make hello.py");
  assert.equal(result.ok, true);
  assert.deepEqual(ran, ["workspace list files", "workspace create file hello.py with print(1)"]);
  assert.ok(events.includes("brain:approval") && events.includes("brain:mode"));
  assert.equal(service.status().mode, "offline");
});

test("service: denied approval stops the action; a second ask while running is refused", async () => {
  const ran = [];
  const keys = { load: () => null };
  const replies = ['{"type":"tool_call","tool":"press_key","args_json":"{\\"key\\":\\"enter\\"}","say":"Pressing."}', '{"type":"final","tool":"none","args_json":"","say":"Okay, skipped."}'];
  let release;
  const gate = new Promise(r => { release = r; });
  const service = createBrainService({
    localAgent: { run: async c => { ran.push(c); return { ok: true, message: "x" }; } }, keys, isOnline: () => false,
    getLocalGenerate: async () => async () => { await gate; return replies.shift(); },
    send: (channel, p) => { if (channel === "brain:approval") setImmediate(() => service.approve(p.id, false)); }
  });
  const first = service.ask("press enter");
  await assert.rejects(service.ask("again"), /still working/);
  release();
  await first;
  assert.deepEqual(ran, []);
});

test("every command the tools build is accepted by the real LocalAgent grammar", async () => {
  const { parseLocalCommand } = require("./local-agent.cjs");
  const cmds = [];
  const tools = createLocalTools({ run: async c => { cmds.push(c); return { ok: true }; } });
  const samples = {
    open_app: { app: "chrome" }, open_website: { url: "example.com" }, web_search: { query: "node tutorials", engine: "google" },
    take_screenshot: {}, list_project_files: {}, read_project_file: { name: "a.py" },
    create_project_file: { name: "a.py", content: "x = 1" }, edit_project_file: { name: "a.py", old_text: "x = 1", new_text: "x = 2" },
    undo_last_edit: {}, create_note: { name: "Ideas", content: "ship it" }, run_python: { file: "a.py" },
    type_text: { text: "hello" }, press_key: { key: "ctrl+s" }, scroll: { direction: "down", amount: 4 }, click_screen: { x: 10, y: 20 }
  };
  assert.deepEqual(Object.keys(samples).sort(), Object.keys(tools).sort());
  for (const [name, args] of Object.entries(samples)) await tools[name].execute(args);
  for (const c of cmds) assert.doesNotThrow(() => parseLocalCommand(c), c);
});

test("model manager verifies the host checksum and discards bad downloads", async () => {
  const { createModelManager } = require("./model-manager.cjs");
  const crypto = require("node:crypto");
  const tier = require("./brain-llm.cjs").LOCAL_TIERS.find(t => t.id === "chat-1.5b");
  const body = Buffer.from("fake-gguf-bytes");
  const sha = crypto.createHash("sha256").update(body).digest("hex");
  const mkFetch = (oid, bytes) => async url => url.includes("/api/models/")
    ? { ok: true, json: async () => [{ path: tier.file, lfs: { oid, size: body.length } }] }
    : { ok: true, body: new Response(bytes).body };
  const dir = tmp(); const seen = [];
  const mgr = createModelManager({ modelsDir: dir, fetchImpl: mkFetch(sha, body), onProgress: p => seen.push(p.progress), totalRam: 8 * GB });
  assert.equal(mgr.recommended().id, "chat-1.5b");
  assert.equal(mgr.bestInstalledPath(), null);
  await mgr.download();
  assert.ok(mgr.bestInstalledPath().endsWith(tier.file));
  assert.equal(seen.at(-1), 100);
  const dir2 = tmp();
  const bad = createModelManager({ modelsDir: dir2, fetchImpl: mkFetch("0".repeat(64), body), totalRam: 8 * GB });
  await assert.rejects(bad.download(), /integrity/);
  assert.deepEqual(fs.readdirSync(dir2), []);
  const nohash = createModelManager({ modelsDir: tmp(), fetchImpl: async () => ({ ok: true, json: async () => [] }), totalRam: 8 * GB });
  await assert.rejects(nohash.download(), /checksum/);
});

test("local API server: loopback auth, completions, streaming, rejects browsers", async () => {
  const { createLocalApiServer } = require("./local-api-server.cjs");
  const srv = createLocalApiServer({ getGenerate: async () => async prompt => "echo:" + prompt.includes("USER: hi") });
  const port = await srv.start(0);
  const base = "http://127.0.0.1:" + port;
  const auth = { authorization: "Bearer " + srv.token, "content-type": "application/json" };
  try {
    assert.equal((await fetch(base + "/v1/models")).status, 401);
    assert.equal((await fetch(base + "/v1/models", { headers: { ...auth, origin: "https://evil.example" } })).status, 403);
    assert.equal((await fetch(base + "/v1/models", { headers: auth })).status, 200);
    const r = await fetch(base + "/v1/chat/completions", { method: "POST", headers: auth, body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }) });
    assert.equal((await r.json()).choices[0].message.content, "echo:true");
    const s = await fetch(base + "/v1/chat/completions", { method: "POST", headers: auth, body: JSON.stringify({ stream: true, messages: [{ role: "user", content: "hi" }] }) });
    const text = await s.text();
    assert.match(text, /echo:true/); assert.match(text, /\[DONE\]/);
    assert.equal((await fetch(base + "/v1/chat/completions", { method: "POST", headers: auth, body: "{bad" })).status, 400);
    assert.equal((await fetch(base + "/nope", { headers: auth })).status, 404);
  } finally { await srv.stop(); }
});

test("spoken yes/no can answer the oldest pending approval", async () => {
  const replies = ['{"type":"tool_call","tool":"press_key","args_json":"{\\"key\\":\\"enter\\"}","say":"Pressing."}', '{"type":"final","tool":"none","args_json":"","say":"Done."}'];
  const ran = [];
  const service = createBrainService({
    localAgent: { run: async c => { ran.push(c); return { ok: true }; } }, keys: { load: () => null }, isOnline: () => false,
    getLocalGenerate: async () => async () => replies.shift(),
    send: ch => { if (ch === "brain:approval") setImmediate(() => { assert.equal(service.hasPendingApproval(), true); service.answerLatest(true); }); }
  });
  await service.ask("press enter");
  assert.deepEqual(ran, ["press enter"]);
  assert.equal(service.answerLatest(true), false);
});
