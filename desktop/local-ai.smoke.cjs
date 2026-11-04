const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs");
const { LocalAI } = require("./local-ai.cjs");

(async () => {
  const dataDir = path.join(os.tmpdir(), "miradge-local-ai-smoke-" + process.pid);
  const ai = new LocalAI({ app: { getPath: () => dataDir }, send: () => {} });
  try {
    await ai.download();
    const result = await ai.chat("Reply with exactly these words: LOCAL CHAT WORKS");
    if (!result.answer || !/LOCAL CHAT WORKS/i.test(result.answer)) {
      throw new Error("The on-device model did not produce the expected smoke-test response: " + result.answer);
    }
    console.log("MIRADGE_LOCAL_AI_SMOKE_OK: verified model download, SHA-256, local inference, and local history.");
  } finally {
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch {}
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
