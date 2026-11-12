import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../../server.ts", import.meta.url), "utf8");

test("server CSP blocks eval while preserving required SSR inline scripts", () => {
  assert.match(source, /Content-Security-Policy/);
  assert.match(source, /script-src 'self' 'unsafe-inline' https:\/\/challenges\.cloudflare\.com/);
  assert.match(source, /frame-src 'self' blob: https:\/\/challenges\.cloudflare\.com/);
  assert.match(source, /worker-src 'self' blob: https:\/\/challenges\.cloudflare\.com/);
  assert.doesNotMatch(source, /script-src[^\"\n]*\shttps:\s/);
  assert.doesNotMatch(source, /unsafe-eval/);
  assert.match(source, /object-src 'none'/);
  assert.match(source, /frame-ancestors 'none'/);
  assert.match(source, /upgrade-insecure-requests/);
});
