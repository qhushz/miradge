"use strict";
// One-button self-check: tests each dependency the agent needs and says, in plain words, what is wrong and how to fix it.
const withTimeout = (promise, ms, message) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms))]);

async function runHealthCheck({ brainService, browserBridge, isOnline = () => true, voiceStatus = null, timeoutMs = 25000 }) {
  const results = [];
  const add = (id, label, status, message) => results.push({ id, label, status, message });
  const check = async (id, label, fn) => {
    try { const r = await withTimeout(Promise.resolve(fn()), timeoutMs, "Timed out."); add(id, label, r.status, r.message); }
    catch (error) { add(id, label, "fail", String(error?.message || error).slice(0, 220)); }
  };

  const online = Boolean(isOnline());
  add("internet", "Internet", online ? "pass" : "fail", online ? "Connected." : "No internet. Only the offline brain works, and it cannot plan multi-step tasks.");

  const status = brainService.status();
  add("key", "Your AI key", status.hasKey ? "pass" : "fail", status.hasKey ? "Saved (" + status.provider + ")." : "No key saved. Open settings (gear) and paste a key from OpenAI, Anthropic, Gemini, Groq, DeepSeek or OpenRouter.");

  if (status.hasKey && online) await check("keytest", "AI key works", async () => {
    const t = await brainService.testKey();
    return { status: t.ok ? "pass" : "fail", message: t.ok ? "The provider accepted the key." : t.message };
  });
  else add("keytest", "AI key works", "skip", status.hasKey ? "Skipped: no internet." : "Skipped: no key.");

  add("offline", "Offline brain", status.localReady ? "pass" : "warn", status.localReady ? "Ready." : "Not installed. Only needed without internet.");

  if (!browserBridge) add("chrome", "Browser", "fail", "The built-in browser did not start.");
  else {
    const b = browserBridge.status();
    add("chrome", "Browser", "pass", "MIRADGE's own browser is ready" + (b.extensionConnected ? " (Chrome extension also connected)." : ". The Chrome extension is optional."));
  }

  if (typeof voiceStatus === "function") {
    try {
      const v = voiceStatus() || {};
      add("voice", "Voice", v.ready ? "pass" : "warn", v.ready ? "Speech model ready." : "Speech model not set up yet (first-time download).");
      if (v.wakeEnabled) add("wake", "Wake word", v.lastHeard ? "pass" : "warn", v.lastHeard ? 'Last heard: "' + String(v.lastHeard).slice(0, 60) + '".' : "Enabled, but nothing heard yet. Check your microphone is the Windows default input and not muted.");
      else add("wake", "Wake word", "skip", "Off. Turn on 'Hey MIRADGE' in the assistant.");
    } catch { add("voice", "Voice", "warn", "Could not read voice status."); }
  }

  const failed = results.filter((r) => r.status === "fail").length;
  const warned = results.filter((r) => r.status === "warn").length;
  return { at: Date.now(), ok: failed === 0, failed, warned, results };
}

module.exports = { runHealthCheck };
