import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("image generation provider attempts are abortable and bounded by per-provider and total budgets", async () => {
  const route = await read("../../routes/api/generate-image.ts");
  assert.ok(route.includes("const IMAGE_PROVIDER_TIMEOUT_MS = 25_000"), "each image provider must have a bounded attempt");
  assert.ok(route.includes("const IMAGE_TOTAL_BUDGET_MS = 120_000"), "the full provider cascade must fit within a bounded total budget");
  assert.ok(route.includes("run: (signal: AbortSignal) => Promise<string | null>"), "provider attempts must accept cancellation");
  assert.ok(route.includes("const timer = setTimeout(() => controller.abort(), timeoutMs)"), "timed-out providers must be actively aborted");
  assert.ok(route.includes("const url = await a.run(controller.signal)"), "the abort signal must reach each provider attempt");
  assert.equal((route.match(/signal,/g) ?? []).length, 9, "all nine provider fetches must receive the abort signal");
});

test("normal chat, image, and video responses do not reveal internal provider names", async () => {
  const chat = await read("../../routes/api/chat.ts");
  const image = await read("../../routes/api/generate-image.ts");
  const video = await read("../../routes/api/generate-video.ts");
  assert.ok(chat.includes('"X-Miradge-Provider": `byo-${result.provider}`'), "the BYO-only provider indicator must remain");
  assert.ok(!chat.includes('"X-Miradge-Provider": provider'), "Normal Mode must not expose its internal provider");
  assert.ok(chat.includes('streamMiradge(full, effort, { maxTokens: effort === "smart" ? 4096 : 2048 })'), "Normal chat output must be bounded without changing BYO provider routing");
  assert.ok(image.includes("JSON.stringify({ url })"), "image generation must return the asset without provider metadata");
  assert.ok(video.includes("JSON.stringify({ url })"), "video generation must return the asset without provider metadata");
  assert.ok(!image.includes("JSON.stringify({ url, provider: a.name })"), "image provider names must not appear in public response bodies");
  assert.ok(!video.includes("JSON.stringify({ url, provider: a.name })"), "video provider names must not appear in public response bodies");
});
