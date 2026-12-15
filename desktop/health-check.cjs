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

  if (!browserBridge) add("chrome", "Chrome link", "fail", "The browser bridge did not start.");
  else {
    const b = browserBridge.status();
    if (!b.running) add("chrome", "Chrome link", "fail", "The browser bridge is not running (its port may be taken).");
    else if (!b.connected) add("chrome", "Chrome link", "fail", "The Chrome extension is not connected. Install or update the MIRADGE extension from miradge.in/agent, keep Chrome open, and wait a few seconds.");
    else {
      await check("chrome", "Chrome link", async () => {
        const tabs = await browserBridge.call("tabs", {}, { timeoutMs: 8000 });
        return { status: "pass", message: "Connected. I can see " + (tabs?.tabs?.length ?? 0) + " open tab(s)." };
      });
      await check("chromeperm", "Chrome control allowed", async () => {
        try { await browserBridge.call("read_page", {}, { timeoutMs: 8000 }); return { status: "pass", message: "I can read and click on pages." }; }
        catch (error) {
          const m = String(error?.message || error);
          if (/not allowed/i.test(m)) return { status: "fail", message: m };
          return { status: "warn", message: "Connected, but the current tab can't be read (" + m.slice(0, 80) + "). Try again on a normal website tab." };
        }
      });
    }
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
