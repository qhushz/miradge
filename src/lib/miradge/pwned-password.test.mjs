import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { checkPwnedPassword } from "./pwned-password.ts";

const knownPasswordSuffix = "1E4C9B93F3F0682250B6CF8331B7EE68FD8";

test("Pwned Passwords check sends only a five-character hash prefix and finds breached passwords", async () => {
  let requestedUrl = "";
  let options;
  const result = await checkPwnedPassword("password", async (input, init) => {
    requestedUrl = String(input);
    options = init;
    return new Response(`${knownPasswordSuffix}:123\r\n00000000000000000000000000000000000:0\r\n`, {
      status: 200,
      headers: { "content-type": "text/plain" },
    });
  });

  assert.equal(requestedUrl, "https://api.pwnedpasswords.com/range/5BAA6");
  assert.equal(requestedUrl.split("/").at(-1).length, 5);
  assert.equal(options?.method, "GET");
  assert.equal(options?.credentials, "omit");
  assert.equal(options?.cache, "no-store");
  assert.equal(options?.referrerPolicy, "no-referrer");
  assert.equal(options?.headers?.["Add-Padding"], "true");
  assert.equal(result.status, "pwned");
  if (result.status === "pwned") assert.equal(result.count, 123);
});

test("Pwned Passwords check ignores synthetic zero-count entries", async () => {
  const result = await checkPwnedPassword("password", async () =>
    new Response(`${knownPasswordSuffix}:0\r\n00000000000000000000000000000000000:0\r\n`, { status: 200 }),
  );
  assert.deepEqual(result, { status: "not_found" });
});

test("Pwned Passwords check distinguishes upstream and network failures", async () => {
  const http = await checkPwnedPassword("password", async () => new Response("", { status: 503 }));
  assert.deepEqual(http, { status: "unavailable", reason: "http" });

  const network = await checkPwnedPassword("password", async () => {
    throw new Error("offline");
  });
  assert.deepEqual(network, { status: "unavailable", reason: "network" });
});

test("signup and password reset check breached-password data before updating Auth", async () => {
  const auth = await readFile(new URL("../../routes/auth.tsx", import.meta.url), "utf8");
  const reset = await readFile(new URL("../../routes/reset-password.tsx", import.meta.url), "utf8");

  assert.ok(auth.includes("checkPwnedPassword(password)"));
  assert.ok(auth.indexOf("checkPwnedPassword(password)") < auth.indexOf("supabase.auth.signUp("));
  assert.ok(reset.includes("checkPwnedPassword(password)"));
  assert.ok(reset.indexOf("checkPwnedPassword(password)") < reset.indexOf("supabase.auth.updateUser({ password })"));
});
