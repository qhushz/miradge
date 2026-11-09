import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

test("Turnstile widget uses explicit rendering and exposes actionable diagnostics", async () => {
  const widget = await readFile(new URL("../../components/miradge/TurnstileWidget.tsx", import.meta.url), "utf8");
  assert.ok(widget.includes("challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"));
  assert.ok(widget.includes("sitekey: SITE_KEY"));
  assert.ok(widget.includes('"expired-callback"'));
  assert.ok(widget.includes('"timeout-callback"'));
  assert.ok(widget.includes('"error-callback"'));
  assert.ok(widget.includes("errorCode"));
  assert.ok(widget.includes("describeTurnstileError"));
  assert.ok(widget.includes("110100"));
  assert.ok(widget.includes("110200"));
  assert.ok(widget.includes("200500"));
  assert.ok(widget.includes("return true"));
  assert.ok(widget.includes("script.async = false"));
  assert.ok(widget.includes("script.defer = false"));
  assert.ok(widget.includes('script.removeAttribute("async")'));
  assert.ok(widget.includes('script.removeAttribute("defer")'));
  assert.ok(!widget.includes("script.async = true"));
  assert.ok(!widget.includes("script.defer = true"));
  assert.ok(widget.includes("LOAD_TIMEOUT_MS = 15_000"));
  assert.ok(widget.includes("challenges.cloudflare.com is blocked"));
  assert.ok(!widget.includes("SECRET_KEY"));
});

test("password auth actions pass a verified Turnstile token to Supabase", async () => {
  const page = await readFile(new URL("../../routes/auth.tsx", import.meta.url), "utf8");
  assert.ok(page.includes("captchaToken: token"));
  assert.ok(page.includes("{ captchaToken: token }"));
  assert.ok(page.includes("Complete the Cloudflare security check"));
  assert.ok(page.includes("<TurnstileWidget"));
  assert.ok(page.includes('guardAuthAttempt(mode === "signup" ? "signup" : "signin", "google-oauth")'));
});

test("Turnstile tokens are reset after Supabase auth attempts", async () => {
  const page = await readFile(new URL("../../routes/auth.tsx", import.meta.url), "utf8");
  assert.ok(page.includes('setCaptchaToken("")'));
  assert.ok(page.includes("setCaptchaResetKey((value) => value + 1)"));
});
