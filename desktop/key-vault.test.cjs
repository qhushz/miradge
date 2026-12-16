"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createKeyStore } = require("./brain-service.cjs");
const { createSwitchingLLM, PROVIDERS, detectProvider, classifyKeyError } = require("./brain-llm.cjs");

const safe = { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from(Buffer.from(s).toString("base64")), decryptString: (b) => Buffer.from(b.toString(), "base64").toString() };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "vault-"));

test("vault stores unlimited keys, also several for one provider, and never shows secrets", () => {
  const dir = tmp();
  const store = createKeyStore({ dir, safeStorage: safe });
  const a = store.save({ provider: "groq", apiKey: "gsk_first_key_value_1", label: "main" });
  const b = store.save({ provider: "groq", apiKey: "gsk_second_key_value_2" });
  const c = store.save({ provider: "mistral", apiKey: "mistral_key_value_3" });
  assert.equal(new Set([a, b, c]).size, 3);
  assert.equal(store.save({ provider: "groq", apiKey: "gsk_first_key_value_1", label: "renamed" }), a); // same key is not duplicated
  const list = store.list();
  assert.equal(list.length, 3);
  assert.equal(list[0].label, "renamed");
  assert.ok(!JSON.stringify(list).includes("gsk_first_key_value_1"));
  assert.equal(list[0].tail, "…ue_1");
  const disk = fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("|");
  assert.ok(!disk.includes("gsk_first_key_value_1"));
});

test("remove, reorder and clear", () => {
  const store = createKeyStore({ dir: tmp(), safeStorage: safe });
  const ids = ["aaaaaaaa1", "bbbbbbbb2", "cccccccc3"].map((k) => store.save({ provider: "openai", apiKey: "sk-" + k }));
  assert.equal(store.move(ids[2], "up"), true);
  assert.deepEqual(store.list().map((k) => k.id), [ids[0], ids[2], ids[1]]);
  assert.equal(store.move(ids[0], "up"), false);
  assert.equal(store.remove(ids[2]), true);
  assert.equal(store.remove("missing"), false);
  assert.equal(store.count(), 2);
  store.remove(ids[0]); store.remove(ids[1]);
  assert.equal(store.load(), null);
});

test("custom provider needs a safe https address", () => {
  const store = createKeyStore({ dir: tmp(), safeStorage: safe });
  assert.throws(() => store.save({ provider: "custom", apiKey: "custom_key_12345", baseUrl: "not a url" }), /full API address/);
  assert.throws(() => store.save({ provider: "custom", apiKey: "custom_key_12345", baseUrl: "http://evil.example.com/v1" }), /https/);
  assert.throws(() => store.save({ provider: "custom", apiKey: "custom_key_12345", baseUrl: "https://user:pw@example.com/v1" }), /credentials/);
  store.save({ provider: "custom", apiKey: "custom_key_12345", baseUrl: "https://api.example.com/v1/", model: "m" });
  assert.equal(store.load().baseUrl, "https://api.example.com/v1");
});

test("an old single saved key is upgraded into the vault", () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, "brain-provider.enc"), safe.encryptString("gsk_legacy_key_value"));
  fs.writeFileSync(path.join(dir, "brain-provider.json"), JSON.stringify({ provider: "groq", model: "" }));
  const store = createKeyStore({ dir, safeStorage: safe });
  assert.equal(store.load().apiKey, "gsk_legacy_key_value");
  assert.ok(!fs.existsSync(path.join(dir, "brain-provider.enc")));
  assert.equal(createKeyStore({ dir, safeStorage: safe }).count(), 1);
});

test("providers: many, with known key prefixes", () => {
  assert.ok(Object.keys(PROVIDERS).length >= 15);
  for (const id of ["openai", "anthropic", "gemini", "deepseek", "mistral", "groq", "cerebras", "openrouter", "xai", "together", "custom"]) assert.ok(PROVIDERS[id], id);
  assert.equal(detectProvider("xai-abcdefgh", "openai"), "xai");
  assert.equal(detectProvider("csk-abcdefgh", "openai"), "cerebras");
  assert.equal(detectProvider("sk-or-abcdefgh", "openai"), "openrouter");
});

test("failover: a dead key is skipped, the next key answers, and the dead key is parked", async () => {
  const marks = [];
  const tried = [];
  const configs = [{ id: "k1", apiKey: "a" }, { id: "k2", apiKey: "b" }, { id: "k3", apiKey: "c" }];
  const llm = createSwitchingLLM({
    getConfig: () => configs[0], getConfigs: () => configs, isOnline: () => true,
    onKeyResult: (id, ok, msg, cd) => marks.push([id, ok, cd > 0]),
    cloudFactory: (cfg) => async () => { tried.push(cfg.id); if (cfg.id === "k1") throw new Error("401 invalid api key"); if (cfg.id === "k2") throw new Error("429 rate limit"); return { type: "final", say: "from " + cfg.id }; }
  });
  assert.equal((await llm({})).say, "from k3");
  assert.deepEqual(tried, ["k1", "k2", "k3"]);
  assert.deepEqual(marks, [["k1", false, true], ["k2", false, true], ["k3", true, false]]);
});

test("failover: all keys failing reports it; network-only failure uses the local model; stop is respected", async () => {
  const configs = [{ id: "k1", apiKey: "a" }, { id: "k2", apiKey: "b" }];
  const dead = createSwitchingLLM({ getConfig: () => configs[0], getConfigs: () => configs, isOnline: () => true, localLLM: async () => ({ say: "local" }), cloudFactory: () => async () => { throw new Error("401 invalid api key"); } });
  await assert.rejects(dead({}), /All 2 saved keys failed/);
  const net = createSwitchingLLM({ getConfig: () => configs[0], getConfigs: () => configs, isOnline: () => true, localLLM: async () => ({ say: "local" }), cloudFactory: () => async () => { throw new Error("fetch failed"); } });
  assert.equal((await net({})).say, "local");
  const ctl = new AbortController(); ctl.abort();
  await assert.rejects(createSwitchingLLM({ getConfig: () => configs[0], getConfigs: () => configs, isOnline: () => true, cloudFactory: () => async () => ({}) })({ signal: ctl.signal }), /Stopped/);
  assert.equal(classifyKeyError("429 Too Many Requests").kind, "limit reached");
});

test("parked keys go to the back of the line until they recover", () => {
  const store = createKeyStore({ dir: tmp(), safeStorage: safe });
  const a = store.save({ provider: "openai", apiKey: "sk-aaaaaaaa1" });
  const b = store.save({ provider: "openai", apiKey: "sk-bbbbbbbb2" });
  store.markResult(a, false, "429", 60_000);
  assert.deepEqual(store.loadAll().map((k) => k.id), [b, a]);
  assert.deepEqual(store.loadAll(Date.now() + 61_000).map((k) => k.id), [a, b]);
  store.markResult(a, true);
  assert.deepEqual(store.loadAll().map((k) => k.id), [a, b]);
});
