import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

test("Vercel functions run close to MIRADGE's Seoul Supabase database", async () => {
  const config = JSON.parse(await readFile(new URL("../../../vercel.json", import.meta.url), "utf8"));
  assert.deepEqual(config.regions, ["icn1"]);
  assert.deepEqual(config.crons, [{ path: "/api/cron", schedule: "0 0 * * *" }]);
});
