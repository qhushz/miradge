"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createFileTransfer, safeFileName } = require("./file-transfer.cjs");

test("file names are sanitised and programs are refused", async () => {
  assert.equal(safeFileName("..\\..\\evil/../a<b>.txt"), "ab.txt");
  assert.equal(safeFileName(""), "file");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ft-"));
  const exe = path.join(dir, "x.exe"); fs.writeFileSync(exe, "hi");
  const t = createFileTransfer({ getToken: () => "tok", baseUrl: "https://x", downloadDir: dir, fetchImpl: async () => { throw new Error("must not call"); } });
  await assert.rejects(() => t.sendToPhone(exe), /Programs and scripts/);
});

test("receive saves into the download folder, confirms, and never overwrites", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ft-"));
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push((opts.method || "GET") + " " + url);
    if (url.endsWith("/api/agent/transfer")) return { ok: true, json: async () => ({ files: [{ id: "1", name: "../photo.jpg", size: 3, downloadUrl: "https://files.example/p" }] }) };
    if (url === "https://files.example/p") return { ok: true, arrayBuffer: async () => Buffer.from("abc") };
    return { ok: true, json: async () => ({ ok: true }) };
  };
  const got = [];
  const t = createFileTransfer({ getToken: () => "tok", baseUrl: "https://x", downloadDir: dir, fetchImpl, onReceived: (f) => got.push(f) });
  await t.receiveOnce();
  fs.mkdirSync(dir, { recursive: true });
  assert.equal(path.dirname(got[0]), dir);
  assert.equal(path.basename(got[0]), "photo.jpg");
  assert.ok(calls.some((c) => c.startsWith("DELETE") && c.includes("id=1")));
  await t.receiveOnce();
  assert.equal(fs.readdirSync(dir).length, 2);
});

test("does nothing when signed out", async () => {
  const t = createFileTransfer({ getToken: () => null, baseUrl: "https://x", downloadDir: os.tmpdir(), fetchImpl: async () => { throw new Error("no"); } });
  assert.deepEqual(await t.receiveOnce(), []);
});
