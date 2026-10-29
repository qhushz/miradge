import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("Cost-bearing routes fail closed when request metering is unavailable", async () => {
  const quota = await read("./quota.server.ts");
  assert.match(quota, /options: \{ failClosed\?: boolean \} = \{\}/);
  assert.match(quota, /if \(options\.failClosed\)[\s\S]*?allowed: false,[\s\S]*?reason: "service_unavailable"/);
  assert.match(quota, /if \(requestCredit\.reason === "service_unavailable"\)[\s\S]*?if \(options\.failClosed\)[\s\S]*?return \{\s*allowed: true/);
  assert.match(quota, /if \(q\.reason === "service_unavailable"\)[\s\S]*?status: 503/);

  for (const path of [
    "../../routes/api/chat.ts",
    "../../routes/api/code.ts",
    "../../routes/api/run-code.ts",
    "../../routes/api/research.ts",
    "../../routes/api/generate-video.ts",
    "../../routes/api/tts.ts",
  ]) {
    const route = await read(path);
    assert.match(
      route,
      /consumeQuota\(request, \{ failClosed: true \}\)/,
      path + " must reserve request quota before starting paid provider work"
    );
  }
});

test("Image generation retains its dedicated image-credit gate", async () => {
  const route = await read("../../routes/api/generate-image.ts");
  assert.match(route, /consumeCredit\(request, "images"\)/);
  assert.match(route, /if \(!credit\.allowed\)/);
});
