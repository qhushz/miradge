import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

async function source(path) {
  return readFile(new URL(path, import.meta.url), "utf8");
}

test("Every externally triggerable paid-provider route retains request or resource quota enforcement", async () => {
  const guardedRoutes = [
    ["../../routes/api/chat.ts", ["consumeQuota(request", "quotaResponse("]],
    ["../../routes/api/code.ts", ["consumeQuota(request", "quotaResponse("]],
    ["../../routes/api/run-code.ts", ["consumeQuota(request", "quotaResponse("]],
    ["../../routes/api/generate-image.ts", ['consumeCredit(request, "images")', "quotaResponse("]],
    ["../../routes/api/generate-video.ts", ["consumeQuota(request", 'consumeCredit(request, "videos")', "quotaResponse("]],
    ["../../routes/api/research.ts", ["consumeQuota(request", 'consumeCredit(request, "research")', "quotaResponse("]],
    ["../../routes/api/tts.ts", ["consumeQuota(request", 'consumeCredit(request, "audio_minutes"', "quotaResponse("]],
    ["../../routes/api/realtime.ts", ["consumeQuota(request", 'consumeCredit(request, "audio_minutes"', "quotaResponse("]],
    ["../../routes/api/gmail.ts", ["consumeQuota(request", "quotaResponse("]],
    ["../../routes/api/agent/command.ts", ["consumeQuota(request", "quotaResponse("]],
    ["../../routes/api/agent/plan.ts", ['consumeAgentCredit(request, "requests")', "quotaResponse("]],
    ["../../routes/api/agent/phone-step.ts", ['consumeAgentCredit(request, "cowork")', "quotaResponse("]],
    ["../../routes/api/agent/tasks.ts", ['consumeAgentCredit(request, "cowork")', "quotaResponse("]],
  ];

  for (const [path, requiredMarkers] of guardedRoutes) {
    const text = await source(path);
    for (const marker of requiredMarkers) {
      assert.ok(text.includes(marker), `${path} must retain protection marker: ${marker}`);
    }
  }
});

test("High-cost routes retain fail-closed request metering", async () => {
  const paths = [
    "../../routes/api/chat.ts",
    "../../routes/api/code.ts",
    "../../routes/api/run-code.ts",
    "../../routes/api/generate-video.ts",
    "../../routes/api/research.ts",
    "../../routes/api/tts.ts",
  ];
  for (const path of paths) {
    const text = await source(path);
    assert.ok(text.includes("failClosed: true"), `${path} must fail closed when request metering is unavailable`);
  }
});

test("Vault key verification and multi-key health checks rate-limit provider probes", async () => {
  const verify = await source("../../routes/api/vault.verify.ts");
  const verifyLimit = verify.indexOf("consumeVaultVerifyRateLimit(user.id)");
  const verifyProvider = verify.indexOf("verifyProviderKey(body.provider");
  assert.ok(verifyLimit >= 0, "Vault key verification must consume the server-side probe limit");
  assert.ok(verifyProvider > verifyLimit, "Vault verification must check the limit before calling a provider");

  const health = await source("../../routes/api/vault.health.ts");
  const healthLimit = health.indexOf("consumeVaultVerifyRateLimit(user.id, providerCount, 10)");
  const providerProbes = health.indexOf("Promise.all((credentials ?? []).map");
  assert.ok(healthLimit >= 0, "Vault health must reserve budget based on the number of saved providers");
  assert.ok(providerProbes > healthLimit, "Vault health must limit all probes before starting provider calls");
});

test("Paired agent steps remain owner-bound and capped, with task-level cowork billing", async () => {
  const step = await source("../../routes/api/agent/step.ts");
  assert.ok(step.includes("if (!auth || !auth.device)"), "Execution steps must require a paired agent");
  assert.ok(step.includes('.eq("user_id", auth.userId)'), "Execution steps must be scoped to the task owner");
  assert.ok(step.includes("if (stepCount >= 24)"), "Execution steps must keep the per-task step cap");

  const tasks = await source("../../routes/api/agent/tasks.ts");
  assert.ok(tasks.includes('consumeAgentCredit(request, "cowork")'), "Starting a task must reserve a cowork credit");
  assert.ok(tasks.includes("coworkCharged"), "Task progress must not be charged a second time");
});
