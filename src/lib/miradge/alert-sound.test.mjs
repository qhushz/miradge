import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import test from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../../");
const soundFiles = [
  "part-1.b64",
  "part-2.b64",
  "part-3.b64",
  "part-4.b64",
  "part-5.b64",
];

test("MIRADGE's user-provided alert sound remains complete and decodable", () => {
  const encoded = soundFiles
    .map((file) => readFileSync(resolve(root, "public/alert-sound", file), "utf8").trim())
    .join("");
  assert.equal(encoded.length, 13400);

  const audio = Buffer.from(encoded, "base64");
  assert.equal(audio.length, 10048);
  assert.equal(audio.subarray(0, 3).toString("ascii"), "ID3");
  assert.equal(
    createHash("sha256").update(audio).digest("hex"),
    "97abfefe7aa7d2843b6d907f4af86a48d42be71f214b4ed1ba75e1583b7b5ee0",
    "alert asset bytes must match the normalized five-second playback source",
  );
});
