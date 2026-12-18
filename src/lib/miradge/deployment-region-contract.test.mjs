import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

test("Vercel functions run close to MIRADGE's Seoul Supabase database", async () => {
  const config = JSON.parse(await readFile(new URL("../../../vercel.json", import.meta.url), "utf8"));
  assert.deepEqual(config.regions, ["icn1"]);
  // Daily at 05:30 IST, plus the 5:30 PM IST slot where credit-limited tasks resume.
  assert.deepEqual(config.crons, [
    { path: "/api/cron", schedule: "0 0 * * *" },
    { path: "/api/cron", schedule: "0 12 * * *" },
  ]);
});
