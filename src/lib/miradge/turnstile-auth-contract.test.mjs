import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

test("auth flows no longer depend on Cloudflare Turnstile", async () => {
  const page = await readFile(new URL("../../routes/auth.tsx", import.meta.url), "utf8");
  assert.ok(!page.includes("TurnstileWidget"));
  assert.ok(!page.includes("captchaToken"));
  assert.ok(!page.includes("captchaResetKey"));
  assert.ok(!page.includes("Complete the Cloudflare security check"));
});

test("password and Google auth retain server-side rate-limit guards", async () => {
  const page = await readFile(new URL("../../routes/auth.tsx", import.meta.url), "utf8");
  assert.ok(page.includes('guardAuthAttempt("reset", email)'));
  assert.ok(page.includes('guardAuthAttempt("signup", email)'));
  assert.ok(page.includes('guardAuthAttempt("signin", email)'));
  assert.ok(page.includes('guardAuthAttempt(mode === "signup" ? "signup" : "signin", "google-oauth")'));
});

test("auth retains password, age, legal acceptance, email verification and MFA checks", async () => {
  const page = await readFile(new URL("../../routes/auth.tsx", import.meta.url), "utf8");
  assert.ok(page.includes("checkPwnedPassword(password)"));
  assert.ok(page.includes("isAtLeast18(dateOfBirth)"));
  assert.ok(page.includes("Please accept the Terms"));
  assert.ok(page.includes("completeMfaOrEnter()"));
  assert.ok(page.includes("resetPasswordForEmail"));
  assert.ok(page.includes("resend({"));
});
