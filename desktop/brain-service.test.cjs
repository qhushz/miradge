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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "miradge-exec-"));
  const store = createKeyStore({ dir, safeStorage: fakeSafe });
  assert.equal(store.load(), null);
  store.save({ provider: "groq", apiKey: "gsk_supersecretvalue", model: "m1" });
  const disk = fs.readdirSync(dir).map(f => fs.readFileSync(path.join(dir, f), "utf8")).join("|");
  assert.ok(!disk.includes("gsk_supersecretvalue"));
  const loaded = store.load();
  assert.deepEqual({ provider: loaded.provider, model: loaded.model, apiKey: loaded.apiKey }, { provider: "groq", model: "m1", apiKey: "gsk_supersecretvalue" });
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
  assert.equal(result.ok, false);
  assert.equal(result.completed, true);
  assert.equal(result.verified, false);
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

test("project tools: sandboxed read/write/edit/search with backups and protected files", async () => {
  const { createProjectTools } = require("./brain-pro-tools.cjs");
  const root = tmp();
  const t = createProjectTools({ root });
  assert.match(await t.project_tree.execute({}), /empty/);
  await t.project_write.execute({ path: "app/main.py", content: "print('a')\nprint('b')\n" });
  await t.project_write.execute({ path: "app/main.py", content: "print('a')\nprint('c')\n" });
  assert.equal(fs.readdirSync(path.join(root, ".miradge-backup")).length, 1);
  assert.match(await t.project_read.execute({ path: "app/main.py", start_line: 2, end_line: 2 }), /^2: print\('c'\)/);
  assert.match(await t.project_search.execute({ query: "PRINT('C" }), /app\/main\.py:2/);
  await t.project_edit.execute({ path: "app/main.py", find: "print('c')", replace: "print('z')" });
  assert.match(fs.readFileSync(path.join(root, "app/main.py"), "utf8"), /print\('z'\)/);
  await assert.rejects(t.project_edit.execute({ path: "app/main.py", find: "print(", replace: "x(" }), /more than once/);
  await assert.rejects(t.project_edit.execute({ path: "app/main.py", find: "nope", replace: "x" }), /not found/);
  assert.match(await t.project_tree.execute({}), /app\/main\.py/);
  for (const bad of ["../escape.txt", "..\\escape.txt", "/etc/passwd", ".env", "keys/server.pem", ".git/config", "a<b.txt"]) {
    assert.throws(() => t.project_write.validate({ path: bad, content: "x" }), undefined, bad);
  }
  assert.throws(() => t.project_write.validate({ path: "big.txt", content: "x".repeat(60001) }), /60000/);
  assert.ok(!fs.existsSync(path.join(path.dirname(root), "escape.txt")));
});

test("project_run: allow-list, no inline code, no shell, output and failures reported", async () => {
  const { createProjectTools } = require("./brain-pro-tools.cjs");
  const root = tmp(); fs.writeFileSync(path.join(root, "hello.py"), "print(1)");
  const calls = [];
  const { EventEmitter } = require("node:events");
  const spawnImpl = (exe, args, opts) => { calls.push([exe, args, opts.shell, opts.cwd]); const c = new EventEmitter(); c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); setImmediate(() => { c.stdout.emit("data", "hi\n"); c.emit("close", exe === "pytest" ? 1 : 0); }); return c; };
  const t = createProjectTools({ root, spawnImpl, platform: "linux" });
  assert.match(await t.project_run.execute({ program: "python", args: ["hello.py"] }), /exit 0\nhi/);
  assert.deepEqual(calls[0].slice(0, 3), ["python", ["hello.py"], false]);
  await assert.rejects(t.project_run.execute({ program: "pytest" }), /exit 1/);
  for (const bad of [{ program: "bash", args: ["-c", "x"] }, { program: "python", args: ["-c", "print(1)"] }, { program: "python", args: ["../x.py"] }, { program: "python", args: ["missing.py"] }, { program: "git", args: ["push"] }, { program: "npm", args: ["exec", "x"] }, { program: "git", args: ["status", "; rm -rf /"] }, { program: "pip", args: ["download", "x"] }]) {
    assert.throws(() => t.project_run.validate(bad), undefined, JSON.stringify(bad));
  }
  assert.doesNotThrow(() => t.project_run.validate({ program: "git", args: ["commit", "-m", "add feature: hello world"] }));
  const win = createProjectTools({ root, spawnImpl, platform: "win32" });
  await win.project_run.execute({ program: "npm", args: ["test"] });
  assert.deepEqual(calls.at(-1).slice(0, 3), ["npm.cmd", ["test"], true]);
});

test("describe_screen needs a key, internet and a vision provider; builds the right request", async () => {
  const { createVisionTool } = require("./brain-pro-tools.cjs");
  const shot = "data:image/png;base64,QUJD";
  const seen = [];
  const mk = (cfg, over = {}) => createVisionTool({ captureScreen: async () => shot, getConfig: () => cfg, isOnline: () => true, fetchImpl: async (url, init) => { seen.push([url, JSON.parse(init.body), init.headers]); return { ok: true, json: async () => url.includes("anthropic") ? { content: [{ text: "A code editor." }] } : { choices: [{ message: { content: "A browser." } }] } }; }, ...over }).describe_screen;
  await assert.rejects(mk(null).execute({ question: "what is this?" }), /API key/);
  await assert.rejects(mk({ provider: "openai", apiKey: "sk-x1234567" }, { isOnline: () => false }).execute({ question: "q" }), /internet/);
  await assert.rejects(mk({ provider: "groq", apiKey: "gsk_x1234567" }).execute({ question: "q" }), /cannot see images/);
  assert.equal(await mk({ provider: "openai", apiKey: "sk-x1234567" }).execute({ question: "what is open?" }), "A browser.");
  assert.equal(seen[0][1].messages[0].content[1].image_url.url, shot);
  assert.equal(await mk({ provider: "anthropic", apiKey: "sk-ant-12345678" }).execute({ question: "what is open?" }), "A code editor.");
  assert.equal(seen[1][1].messages[0].content[0].source.data, "QUJD");
  assert.equal(seen[1][2]["x-api-key"], "sk-ant-12345678");
  assert.equal(mk(null).risk, "write");
  assert.throws(() => mk(null).validate({ question: "  " }), /required/);
});

test("click_element scales vision coordinates to the screen; dev tools stay inside the workspace", async () => {
  const { createVisionTool, createDevTools } = require("./brain-pro-tools.cjs");
  const png = Buffer.alloc(32); png.writeUInt32BE(0x89504e47, 0); png.writeUInt32BE(1000, 16); png.writeUInt32BE(500, 20);
  const shot = "data:image/png;base64," + png.toString("base64");
  const clicks = [];
  const mk = (reply) => createVisionTool({ captureScreen: async () => shot, getConfig: () => ({ provider: "openai", apiKey: "sk-test-12345678" }), isOnline: () => true, getScreenSize: () => ({ w: 2000, h: 1000 }), click: async (x, y, d) => clicks.push([x, y, d]), fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: reply } }] }) }) }).click_element;
  assert.match(await mk('Sure: {"found":true,"x":100,"y":50}').execute({ description: "Save button", double: false }), /200,100/);
  assert.deepEqual(clicks, [[200, 100, false]]);
  await assert.rejects(mk('{"found":false}').execute({ description: "x" }), /couldn't find/);
  await assert.rejects(mk("no idea").execute({ description: "x" }), /couldn't find/);
  const launched = [];
  const dev = createDevTools({ root: tmp(), platform: "win32", spawnImpl: (exe, args, o) => { launched.push([exe, args, o.shell]); return { on() {}, unref() {} }; } });
  await dev.open_in_vscode.execute({});
  await dev.open_terminal.execute({ folder: "site" });
  assert.equal(launched[0][0], "code.cmd"); assert.equal(launched[0][2], true);
  assert.equal(launched[1][0], "cmd.exe"); assert.match(launched[1][1].at(-1), /site'$/);
  assert.throws(() => dev.open_terminal.validate({ folder: "../x" }), /inside/);
  assert.throws(() => dev.open_terminal.validate({ folder: "a&calc" }), /unsupported/);
});

test("providers: Anthropic uses the /v1 messages endpoint and keys are auto-detected by prefix", async () => {
  const { PROVIDERS, detectProvider, createCloudLLM } = require("./brain-llm.cjs");
  assert.equal(detectProvider("sk-ant-abc12345", "openai"), "anthropic");
  assert.equal(detectProvider("sk-or-v1-abc12345", "openai"), "openrouter");
  assert.equal(detectProvider("gsk_abc12345", "openai"), "groq");
  assert.equal(detectProvider("AIzaSyAbc12345", "openai"), "gemini");
  assert.equal(detectProvider("sk-abc12345", "deepseek"), "deepseek");
  assert.ok(PROVIDERS.gemini && PROVIDERS.deepseek);
  const urls = [];
  const fetchImpl = async (url) => { urls.push(url); return { ok: true, json: async () => ({ content: [{ type: "text", text: "ok" }] }) }; };
  const llm = createCloudLLM({ provider: "anthropic", apiKey: "sk-ant-abc12345" }, fetchImpl);
  await llm({ system: "s", messages: [{ role: "user", content: "hi" }], tools: [] });
  assert.equal(urls[0], "https://api.anthropic.com/v1/messages");
});

test("provider errors explain what went wrong", async () => {
  const { createCloudLLM } = require("./brain-llm.cjs");
  const fetchImpl = async () => ({ ok: false, status: 401, json: async () => ({ error: { message: "bad key" } }) });
  const llm = createCloudLLM({ provider: "openai", apiKey: "sk-abc12345" }, fetchImpl);
  await assert.rejects(() => llm({ system: "s", messages: [{ role: "user", content: "hi" }], tools: [] }), /401.*rejected.*bad key/);
});


test("service executes a structured plan and records a verifiable local execution trace", async () => {
  const { createExecutionLedger } = require("./execution-ledger.cjs");
  const dir = tmp();
  const ledger = createExecutionLedger({ file: path.join(dir, "execution-ledger.jsonl") });
  const ran = [];
  const replies = [
    JSON.stringify({ type: "tool_call", tool: "execute_plan", args_json: JSON.stringify({
      summary: "Read project files",
      steps: [{ id: "list_files", tool: "list_project_files", args: {}, reason: "Inspect the workspace" }]
    }), say: "Checking the workspace." }),
    JSON.stringify({ type: "final", tool: "none", args_json: "", say: "I checked the workspace." })
  ];
  const service = createBrainService({
    localAgent: { run: async command => { ran.push(command); return { ok: true, message: "README.md" }; } },
    keys: { load: () => null },
    isOnline: () => false,
    executionLedger: ledger,
    getLocalGenerate: async () => async () => replies.shift()
  });
  const result = await service.ask("Check my project files.");
  assert.equal(result.ok, true);
  assert.deepEqual(ran, ["workspace list files"]);
  assert.equal(ledger.verify().ok, true);
  const events = service.recentExecution(20);
  assert.ok(events.some(row => row.event === "execution.plan.accepted"));
  assert.ok(events.some(row => row.event === "execution.step.read-complete"));
});


test("service refuses to execute when the persisted execution ledger is corrupt", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "miradge-ledger-corrupt-"));
  const file = path.join(dir, "execution-ledger.jsonl");
  const seed = require("./execution-ledger.cjs").createExecutionLedger({ file });
  seed.startRun("seed");
  seed.endRun({ ok: true });
  fs.appendFileSync(file, '{"tampered":true}\\n');
  const ledger = require("./execution-ledger.cjs").createExecutionLedger({ file });
  let executed = false;
  const service = createBrainService({
    localAgent: { run: async () => { executed = true; return "should not run"; } },
    keys: { load: () => null },
    isOnline: () => false,
    executionLedger: ledger,
    getLocalGenerate: async () => async () => { throw new Error("model should not be called"); }
  });
  await assert.rejects(service.ask("open youtube"), /integrity check failed/);
  assert.equal(executed, false);
});


test("execution mode persists and corrupt settings fail closed to Guide", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "miradge-mode-"));
  const executionModeFile = path.join(dir, "execution-mode.json");
  const options = {
    localAgent: { run: async () => "unused" },
    keys: { load: () => null },
    isOnline: () => false,
    executionModeFile
  };
  const first = createBrainService(options);
  assert.equal(first.status().executionMode, "drive");
  first.setExecutionMode("dry-run");
  const second = createBrainService(options);
  assert.equal(second.status().executionMode, "dry-run");
  fs.writeFileSync(executionModeFile, "not-json");
  const corrupted = createBrainService(options);
  assert.equal(corrupted.status().executionMode, "guide");
});
