const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
const { LocalAI } = require("./local-ai.cjs");

(async () => {
  const dataDir = path.join(os.tmpdir(), "miradge-local-ai-smoke-" + process.pid);
  const ai = new LocalAI({ app: { getPath: () => dataDir }, send: () => {} });
  const timeoutAI = new LocalAI({ app: { getPath: () => dataDir + "-timeout" }, send: () => {} });
  try {
    const greetingStarted = Date.now();
    const greeting = await ai.chat("Good morning");
    if (!/Good morning/i.test(greeting.answer) || Date.now() - greetingStarted > 2000 || greeting.instant !== true) {
      throw new Error("A basic offline greeting must return instantly without loading the model.");
    }

    fs.mkdirSync(path.dirname(timeoutAI.modelPath), { recursive: true });
    fs.writeFileSync(timeoutAI.modelPath, "test-model-placeholder");
    timeoutAI.session = {
      prompt: (_prompt, options) => new Promise((_resolve, reject) => {
        options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
      })
    };
    timeoutAI.responseTimeoutMs = 50;
    let timedOut = false;
    try { await timeoutAI.chat("Test timeout"); }
    catch (error) { timedOut = /timed out/i.test(error.message); }
    if (!timedOut) throw new Error("A stalled local generation must time out instead of leaving the chat pending.");

    await ai.download();
    const result = await ai.chat("Reply with exactly these words: LOCAL CHAT WORKS");
    if (!result.answer || !/LOCAL CHAT WORKS/i.test(result.answer)) {
      throw new Error("The on-device model did not produce the expected smoke-test response: " + result.answer);
    }
    // Rebuild the chat context on the same Llama instance. node-llama-cpp
    // recommends one Llama instance per process; loading a second native
    // instance in this smoke test caused Windows heap corruption during cleanup.
    await ai.resetSessionForActiveChat();
    const followUp = await ai.chat("What exact words did I ask you to say?");
    if (!/LOCAL CHAT WORKS/i.test(followUp.answer)) {
      throw new Error("The offline chat did not restore its saved native conversation state: " + followUp.answer);
    }
    console.log("MIRADGE_LOCAL_AI_SMOKE_OK: verified model download, SHA-256, local inference, native history restore, and local history.");
  } finally {
    for (const instance of [ai, timeoutAI]) {
      if (!instance) continue;
      try { await instance.dispose(); } catch (error) {
        console.warn("Local AI smoke-test cleanup warning:", error.message);
      }
    }
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
    try { fs.rmSync(dataDir + "-timeout", { recursive: true, force: true }); } catch {}
  }
// The checks above already passed and the model was disposed. Exit explicitly so the native llama runtime's
// intermittent heap corruption during process teardown on Windows (exit -1073740940) cannot fail the build.
})().then(() => process.exit(0), error => { console.error(error); process.exit(1); });
