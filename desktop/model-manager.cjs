"use strict";
// Downloads an offline model chosen by RAM tier. The expected SHA-256 and size are read from the
// model host's own file listing over HTTPS, and the download is discarded unless both match.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { pipeline } = require("node:stream/promises");
const { Readable, Transform } = require("node:stream");
const { LOCAL_TIERS, chooseLocalTier } = require("./brain-llm.cjs");

const HOST = "https://huggingface.co";

function createModelManager({ modelsDir, fetchImpl = globalThis.fetch, onProgress = () => {}, totalRam }) {
  const pathFor = tier => path.join(modelsDir, tier.file);
  let busy = false;

  async function expectedFor(tier) {
    const res = await fetchImpl(HOST + "/api/models/" + tier.repo + "/tree/main");
    if (!res.ok) throw new Error("Could not read the model list (HTTP " + res.status + ").");
    const entry = (await res.json()).find(f => f.path === tier.file);
    const sha = entry?.lfs?.oid, size = entry?.lfs?.size ?? entry?.size;
    if (!/^[a-f0-9]{64}$/.test(sha || "") || !Number.isFinite(size)) throw new Error("The model host did not provide a checksum, so I won't install it.");
    return { sha, size };
  }

  return {
    recommended: () => chooseLocalTier(totalRam),
    installed: () => LOCAL_TIERS.filter(t => fs.existsSync(pathFor(t))),
    // Best installed model that this PC's RAM can run (falls back to smaller ones).
    bestInstalledPath(maxTier = chooseLocalTier(totalRam)) {
      const start = LOCAL_TIERS.findIndex(t => t.id === maxTier.id);
      const t = LOCAL_TIERS.slice(start).find(x => fs.existsSync(pathFor(x)));
      return t ? pathFor(t) : null;
    },
    async download(tier = chooseLocalTier(totalRam)) {
      if (busy) throw new Error("A model is already downloading.");
      busy = true;
      const temp = pathFor(tier) + ".download";
      try {
        fs.mkdirSync(modelsDir, { recursive: true });
        onProgress({ progress: 0, message: "Checking " + tier.label + "…" });
        const { sha, size } = await expectedFor(tier);
        const res = await fetchImpl(HOST + "/" + tier.repo + "/resolve/main/" + tier.file, { redirect: "follow" });
        if (!res.ok || !res.body) throw new Error("Model download failed (HTTP " + res.status + ").");
        const hash = crypto.createHash("sha256");
        let got = 0;
        const meter = new Transform({ transform(chunk, _e, cb) { got += chunk.length; hash.update(chunk); onProgress({ progress: Math.min(99, Math.round(got / size * 100)), message: "Downloading " + tier.label + "…" }); cb(null, chunk); } });
        await pipeline(Readable.fromWeb(res.body), meter, fs.createWriteStream(temp));
        if (got !== size || hash.digest("hex") !== sha) throw new Error("The download failed its integrity check and was discarded.");
        fs.renameSync(temp, pathFor(tier));
        onProgress({ progress: 100, message: tier.label + " is ready." });
        return tier;
      } catch (error) { try { fs.rmSync(temp, { force: true }); } catch {} throw error; }
      finally { busy = false; }
    }
  };
}

module.exports = { createModelManager };
