import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("BYO chat mode is explicit and never silently falls back to platform chat", async () => {
  const route = await read("../../routes/api/chat.ts");
  // Server-side profile state, not a browser-supplied mode, selects credentials.
  assert.match(route, /\.select\("ai_mode"\)/);
  assert.match(route, /aiMode = profile\.ai_mode === "byo" \? "byo" : "normal"/);
  assert.doesNotMatch(route, /body\.aiMode/);
  assert.match(route, /BYO_ACCESS_REQUIRED/);
  const limiterPosition = route.indexOf("const allowed = await consumeByoRateLimit(authData.user.id)");
  const vaultResolutionPosition = route.indexOf('const byoAccess = aiMode === "byo" ? await resolveByoAccess(request)');
  assert.ok(limiterPosition >= 0 && vaultResolutionPosition >= 0 && limiterPosition < vaultResolutionPosition,
    "BYO rate limiting must run before vault entitlement/key resolution");
  assert.match(route, /BYO_RATE_LIMIT_UNAVAILABLE/);
  assert.match(route, /streamMiradgeWithUserKeys\(requestCredentials, full, effort\)/);
  assert.match(route, /if \(byoAccess\.kind === "active"\)[\s\S]*?streamMiradgeWithUserKeys/);
  assert.match(route, /BYO_PROVIDER_FAILED/);
});


test("BYO Cowork execution is covered by the active pass and per-step request limiter", async () => {
  const plan = await read("../../routes/api/agent/plan.ts");
  const step = await read("../../routes/api/agent/step.ts");
  const tasks = await read("../../routes/api/agent/tasks.ts");
  assert.match(plan, /consumeAgentCredit\(request, "requests"\)/);
  assert.match(plan, /resolveByoAccess\(request\)/);
  assert.match(plan, /streamMiradgeWithUserKeys\(byoAccess\.credentials, messages, "low"\)/);
  assert.match(step, /resolveByoAccessForUserId\(auth\.userId\)/);
  assert.match(step, /consumeByoRateLimit\(auth\.userId\)/);
  assert.match(step, /streamMiradgeWithUserKeys\(byoAccess\.credentials, messages, "low"\)/);
  assert.match(tasks, /consumeAgentCredit\(request, "cowork"\)/);
});

test("Profile AI Mode preference is persisted server-side for both modes", async () => {
  const settings = await read("../../routes/settings.tsx");
  const migration = await read("../../../supabase/migrations/20261027140000_profiles_ai_mode.sql");
  assert.match(settings, /\.from\("profiles"\)\.update\(\{ ai_mode: "normal"/);
  assert.match(settings, /\.from\("profiles"\)\.update\(\{ ai_mode: "byo"/);
  assert.match(settings, /\.select\("ai_mode"\)\.single\(\)/);
  assert.match(migration, /add column if not exists ai_mode text not null default 'normal'/i);
  assert.match(migration, /insert into public\.profiles \(id, email\)[\s\S]*?from auth\.users as u[\s\S]*?on conflict \(id\) do nothing/i);
  assert.match(migration, /create trigger miradge_on_auth_user_created_profile[\s\S]*?after insert on auth\.users/i);
  assert.match(migration, /security definer[\s\S]*?set search_path = ''/i);
});

test("Vault endpoints authenticate users and scope credential operations to that user", async () => {
  const keysRoute = await read("../../routes/api/vault.keys.ts");
  const verifyRoute = await read("../../routes/api/vault.verify.ts");
  const vault = await read("./vault.server.ts");

  assert.match(keysRoute, /authenticatedVaultUser\(request\)/);
  assert.match(keysRoute, /\.eq\("user_id", user\.id\)/);
  assert.match(keysRoute, /_user_id: user\.id/);
  assert.doesNotMatch(keysRoute, /select\([^\n]*api_key|select\([^\n]*secret/i);

  assert.match(verifyRoute, /authenticatedVaultUser\(request\)/);
  assert.match(verifyRoute, /consumeVaultVerifyRateLimit\(user\.id\)/);
  assert.match(verifyRoute, /rateAllowed === null/);
  assert.match(verifyRoute, /rateAllowed\)\s*\{/);
  assert.match(verifyRoute, /saveVerifiedVaultKey\(user\.id, body\.provider, apiKey\)/);

  assert.match(vault, /\.eq\("user_id", userId\)/);
  assert.match(vault, /_user_id: userId/);
  assert.match(vault, /return user \? resolveByoAccessForUserId\(user\.id\)/);
  assert.match(vault, /miradge_vault_get_secret/);
});

test("Vault verification limiter migration denies direct client access and limits function execution to service role", async () => {
  const migration = await read("../../../supabase/migrations/20261027120000_miradge_vault_verify_rate_limit.sql");
  assert.match(migration, /enable row level security/i);
  assert.match(migration, /revoke all on table public\.miradge_vault_verify_limits from public, anon, authenticated/i);
  assert.match(migration, /security definer set search_path = ''/i);
  assert.match(migration, /revoke all on function public\.miradge_consume_vault_verify_rate\(uuid,integer\) from public, anon, authenticated/i);
  assert.match(migration, /grant execute on function public\.miradge_consume_vault_verify_rate\(uuid,integer\) to service_role/i);
  assert.match(migration, /greatest\(1, least\(coalesce\(_limit, 5\), 10\)\)/);
});

test("Vault health endpoint checks only the authenticated user's saved credentials", async () => {
  const route = await read("../../routes/api/vault.health.ts");
  assert.match(route, /authenticatedVaultUser\(request\)/);
  assert.match(route, /consumeVaultVerifyRateLimit\(user\.id, providerCount, 10\)/);
  assert.match(route, /\.eq\("user_id", user\.id\)/);
  assert.match(route, /miradge_vault_get_secret/);
  assert.match(route, /verifyProviderKey\(provider, apiKey\)/);
  assert.match(route, /Cache-Control.*no-store/);
  assert.doesNotMatch(route, /console\.(log|warn|error).*apiKey/i);
});

test("BYO failover is restricted to user-saved credentials and never platform keys", async () => {
  const driver = await read("./driver.server.ts");
  const vault = await read("./vault.server.ts");
  assert.match(driver, /streamMiradgeWithUserKeys/);
  assert.match(driver, /streamMiradgeWithUserKey\(credential\.provider, credential\.apiKey, byoMessages/);
  assert.match(driver, /function boundByoConversation/);
  assert.match(driver, /messages\.slice\(-16\)/);
  assert.match(driver, /remainingChars = 32_000/);
  assert.match(driver, /MIRADGE did not (?:fall back to|use) its own API keys/);
  assert.match(vault, /credentials: ByoCredential\[\]/);
  assert.match(vault, /\.order\("updated_at", \{ ascending: false \}\)/);
});

test("Vault health verifies real model generation instead of model-list access", async () => {
  const vault = await read("./vault.server.ts");
  assert.match(vault, /model: config\.model/);
  assert.match(vault, /stream: false/);
  assert.match(vault, /configured model did not generate a usable reply/);
  assert.doesNotMatch(vault, /useModelListProbe/);
});

test("Razorpay payment replay is accepted only for the original captured payment", async () => {
  const migration = await read("../../../supabase/migrations/20261029114000_miradge_payment_webhook_replay_integrity.sql");
  assert.match(migration, /create or replace function public\.miradge_activate_byo_pass/i);
  assert.match(migration, /if _payment\.status = 'paid' then[\s\S]*?_payment\.razorpay_payment_id is distinct from _payment_id/i);
  assert.match(migration, /_amount_paid is distinct from _payment\.amount_paise/i);
  assert.match(migration, /_currency is distinct from _payment\.currency/i);
  assert.match(migration, /BYO payment replay does not match the original payment/i);
  assert.match(migration, /'already_activated', true[\s\S]*?'expires_at', _payment\.expires_at/i);
  assert.match(migration, /revoke all on function public\.miradge_activate_byo_pass\(text, text, integer, text\)[\s\S]*?from public, anon, authenticated/i);
  assert.match(migration, /grant execute on function public\.miradge_activate_byo_pass\(text, text, integer, text\)[\s\S]*?to service_role/i);
});

test("BYO vision fallback selects every saved vision-capable provider", async () => {
  const route = await read("../../routes/api/chat.ts");
  const driver = await read("./driver.server.ts");
  assert.ok(route.includes('byoAccess.credentials.some((credential) => ["openai", "gemini", "openrouter"].includes(credential.provider))'));
  assert.ok(route.includes('byoAccess.credentials.filter((credential) => ["openai", "gemini", "openrouter"].includes(credential.provider))'));
  assert.ok(route.includes("streamMiradgeWithUserKeys(requestCredentials, full, effort)"));
  assert.ok(driver.includes("const controllers = credentials.map(() => new AbortController())"));
});


test("Standard plan checkout is account-bound and only activates from the signed payment webhook", async () => {
  const checkout = await read("../../routes/api/plan.checkout.ts");
  const webhook = await read("../../routes/api/webhooks.razorpay.ts");
  const migration = await read("../../../supabase/migrations/20261106130000_miradge_standard_plan_payment_fulfillment.sql");
  const pricing = await read("../../routes/pricing.tsx");

  assert.match(checkout, /supabaseAdmin\.auth\.getUser\(token\)/);
  assert.match(checkout, /miradge_user_id: authData\.user\.id/);
  assert.match(checkout, /miradge_plan: plan/);
  assert.match(checkout, /from\("miradge_plan_payments"\)\.insert/);
  assert.match(checkout, /amount: config\.amount/);
  assert.match(webhook, /validSignature\(rawBody, signature, secret\)/);
  assert.match(webhook, /miradge_activate_plan_payment/);
  assert.match(migration, /_amount_paid is distinct from _payment\.amount_paise/);
  assert.match(migration, /_payment\.razorpay_payment_id is distinct from _payment_id/);
  assert.match(migration, /interval '24 hours'/);
  assert.match(migration, /interval '7 days'/);
  assert.match(migration, /interval '1 month'/);
  assert.match(pricing, /\/api\/plan\/checkout/);
  assert.doesNotMatch(pricing, /window\.open\(href/);
});

test("Authenticated credit metering cannot fall back to the guest legacy quota", async () => {
  const credits = await read("./credits.server.ts");
  assert.match(credits, /resource === "requests" && id\.userId === null/);
  assert.match(credits, /id\.userId === null \? legacyConsume\(request, id, units, resource\) : unavailable\(resource\)/);
  assert.match(credits, /Signed-in users must read the same subscription-backed wallet/);
  assert.match(credits, /if \(id\.userId !== null\) return null/);
});


test("BYO credit exemption is scoped to authenticated BYO requests and explicit Cowork agent tasks", async () => {
  const credits = await read("./credits.server.ts");
  const chat = await read("../../routes/api/chat.ts");
  const start = credits.indexOf("export async function consumeCredit");
  const agentStart = credits.indexOf("export async function consumeAgentCredit", start);
  const end = credits.indexOf("export async function peekCredits", agentStart);
  assert.ok(start >= 0 && agentStart > start && end > agentStart, "generic and agent-specific credit-metering functions must be present");
  const genericMetering = credits.slice(start, agentStart);
  const agentMetering = credits.slice(agentStart, end);
  assert.doesNotMatch(genericMetering, /miradge_byo_passes|miradge_consume_byo_rate/,
    "generic billable routes must not treat any active BYO pass as a universal credit exemption");
  assert.match(agentMetering, /from\("profiles"\)\.select\("ai_mode"\)/);
  assert.match(agentMetering, /from\("miradge_byo_passes"\)/);
  assert.match(agentMetering, /pass\?\.status === "active"/);
  assert.match(agentMetering, /consumeByoRateLimit\(id\.userId\)/);
  const plan = await read("../../routes/api/agent/plan.ts");
  const tasks = await read("../../routes/api/agent/tasks.ts");
  assert.match(plan, /consumeAgentCredit\(request, "requests"\)/);
  assert.match(tasks, /consumeAgentCredit\(request, "cowork"\)/);
  assert.match(chat, /const allowed = await consumeByoRateLimit\(authData\.user\.id\)/);
  assert.match(chat, /if \(aiMode === "byo" && byoAccess\.kind === "active"\) \{\s*quota = \{ allowed: true/);
  assert.match(chat, /const agentIntent = mode === "cowork" && !imageSearchQuery \? detectAgentIntent\(convo\) : null/);
  assert.match(chat, /if \(agentIntent\) \{/);
  assert.match(chat, /if \(aiMode === "byo" && byoAccess\.kind === "active"\)/,
    "BYO agent task creation must remain behind the verified active-pass gate");
});


test("Opening the Safety Vault never triggers billable provider health probes automatically", async () => {
  const page = await read("../../routes/vault.tsx");
  const initialSessionEffect = page.slice(
    page.indexOf("supabase.auth.getSession().then"),
    page.indexOf("const { data: listener } = supabase.auth.onAuthStateChange"),
  );
  assert.ok(initialSessionEffect.includes("void loadCredentials(session.access_token)"));
  assert.ok(!initialSessionEffect.includes("checkHealth("));
  assert.ok(page.includes("await checkHealth(data.session.access_token)"));
});


test("Vault mutation endpoints enforce same-origin browser requests and rate-limit key deletion", async () => {
  const vault = await read("./vault.server.ts");
  const keys = await read("../../routes/api/vault.keys.ts");
  const verify = await read("../../routes/api/vault.verify.ts");
  const health = await read("../../routes/api/vault.health.ts");
  assert.ok(vault.includes("export function hasTrustedVaultOrigin"));
  assert.ok(vault.includes("new URL(origin).origin === new URL(request.url).origin"));
  assert.ok(keys.includes("hasTrustedVaultOrigin(request)"));
  assert.ok(keys.includes("consumeVaultVerifyRateLimit(user.id)"));
  assert.ok(keys.includes("rateAllowed === null"));
  assert.ok(verify.includes("hasTrustedVaultOrigin(request)"));
  assert.ok(health.includes("hasTrustedVaultOrigin(request)"));
});

test("Vault Refresh reloads metadata without calling billable provider health probes", async () => {
  const page = await read("../../routes/vault.tsx");
  const refreshIndex = page.indexOf(': "Refresh"}');
  const refreshStart = page.lastIndexOf("<button", refreshIndex);
  const refreshHandler = page.slice(refreshStart, refreshIndex);
  assert.ok(refreshStart >= 0 && refreshHandler.includes("loadCredentials(data.session.access_token)"));
  assert.ok(!refreshHandler.includes("checkHealth("));
  assert.ok(page.includes(': "Check health"}'));
});

test("BYO checkout cancels unissued payment links when validation or persistence fails", async () => {
  const checkout = await read("../../routes/api/byo.checkout.ts");
  assert.match(checkout, /const cancelUnissuedLink = async \(linkId: string\)/);
  assert.match(checkout, /link\.short_url\.startsWith\("https:\/\/rzp\.io\/"\)/);
  assert.match(checkout, /link\.short_url\.startsWith\("https:\/\/checkout\.razorpay\.com\/"\)/);
  assert.match(checkout, /if \(link\.id\) await cancelUnissuedLink\(link\.id\)/);
  assert.match(checkout, /if \(insertError\) \{\s*await cancelUnissuedLink\(link\.id\)/);
});


test("Active BYO passes cover agent planning and Chrome Cowork without touching the Normal wallet", async () => {
  const credits = await read("./credits.server.ts");
  const plan = await read("../../routes/api/agent/plan.ts");
  const tasks = await read("../../routes/api/agent/tasks.ts");

  assert.match(credits, /export async function consumeAgentCredit/);
  assert.match(credits, /profile\?\.ai_mode === "byo"/);
  assert.match(credits, /pass\?\.status === "active"/);
  assert.match(credits, /pass\.current_period_end/);
  assert.match(credits, /consumeByoRateLimit\(id\.userId\)/);
  assert.match(credits, /plan: "byo"/);

  assert.match(plan, /consumeAgentCredit\(request, "requests"\)/);
  assert.match(plan, /quota\.plan !== "byo"\) await refundCredit/);
  assert.match(tasks, /consumeAgentCredit\(request, "cowork"\)/);
  assert.match(tasks, /coworkPlan/);
  assert.match(tasks, /billing\.coworkPlan !== "byo"/);
  assert.match(tasks, /coworkCharged && !coworkByo/);

  const genericMetering = credits.slice(
    credits.indexOf("export async function consumeCredit"),
    credits.indexOf("export async function consumeAgentCredit"),
  );
  assert.doesNotMatch(genericMetering, /miradge_byo_passes|consumeByoRateLimit/,
    "BYO exemption must remain limited to explicit agent request/Cowork billing");
});
