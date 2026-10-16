import assert from "node:assert/strict";
import test from "node:test";

import { decryptMcpSecret, encryptMcpSecret } from "./mcp.server.ts";

const KEY_NAMES = [
  "SUPABASE_SECRET_KEY_2",
  "SUPABASE_SERVICE_ROLE_KEY_2",
  "SUPABASE_SECRET_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
];

async function withKeys(
  values: Record<string, string>,
  action: () => Promise<void>,
): Promise<void> {
  const previous = Object.fromEntries(KEY_NAMES.map((key) => [key, process.env[key]]));
  for (const key of KEY_NAMES) delete process.env[key];
  Object.assign(process.env, values);
  try {
    await action();
  } finally {
    for (const key of KEY_NAMES) {
      const value = previous[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("MCP credentials round-trip with the active Supabase _2 key", async () => {
  await withKeys({ SUPABASE_SECRET_KEY_2: "active-project-secret" }, async () => {
    const encrypted = await encryptMcpSecret("connector-token");
    assert.equal(await decryptMcpSecret(encrypted), "connector-token");
  });
});

test("MCP credentials encrypted with the legacy key survive adding an active _2 key", async () => {
  let legacyEncrypted = "";
  await withKeys({ SUPABASE_SECRET_KEY: "legacy-project-secret" }, async () => {
    legacyEncrypted = await encryptMcpSecret("existing-connector-token");
  });
  await withKeys({
    SUPABASE_SECRET_KEY_2: "active-project-secret",
    SUPABASE_SECRET_KEY: "legacy-project-secret",
  }, async () => {
    assert.equal(await decryptMcpSecret(legacyEncrypted), "existing-connector-token");
  });
});
