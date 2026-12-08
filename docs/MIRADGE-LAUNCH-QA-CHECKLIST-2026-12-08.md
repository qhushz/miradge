# MIRADGE launch verification checklist — 2026-12-08

Use this document as a release gate. Mark PASS only after a real end-to-end run on the target environment and record the build/commit, test account, timestamp, and evidence. A code path, mocked response, CI build, or provider key being present is not proof of live capability.

## Preconditions / evidence log

- [ ] Record Git commit and production deployment URL.
- [ ] Use isolated test users A and B; never use production customer data.
- [ ] Use Razorpay test mode and test credentials only.
- [ ] Confirm the current refund policy, Terms, privacy disclosures, GST/tax treatment, and invoice wording with the owner/accountant before enabling real payments.
- [ ] Verify environment credentials in secret manager without printing values.
- [ ] Record browser, Windows version, desktop installer version/hash, and extension version.

## 1. Payments — Razorpay test mode, webhook, activation, refund

- [ ] Create test purchase; verify server-created order amount/currency/plan against the price catalogue.
- [ ] Complete successful Razorpay test payment; verify signed webhook only activates entitlement once.
- [ ] Replay same webhook event; verify no duplicate credits/entitlement.
- [ ] Send invalid signature and stale/replayed event; verify rejected and no activation.
- [ ] Cancel/abandon payment; verify no entitlement and no credit deduction.
- [ ] Trigger provider/payment failure after debit; verify exactly-once refund/credit restoration.
- [ ] Test refund flow/status update and reconcile Razorpay test dashboard with MIRADGE DB.
- [ ] Verify user B cannot read or use user A's payment/order/entitlement.
- [ ] Verify invoice, plan expiry, renewal and cancellation labels match actual behavior.

## 2. BYO API key vault

- [ ] Save a test provider key through the UI; confirm plaintext is not returned to browser after save or written to logs.
- [ ] Verify key is encrypted/handled only server-side and is not present in local storage, frontend bundles, network debug output, or Git.
- [ ] Verify user B cannot list, read, update, use, or delete user A's key (RLS and route-level ownership).
- [ ] Use valid key for a successful BYO request; verify provider identity and response.
- [ ] Test invalid, revoked, rate-limited and expired credentials; show actionable failure without falling back to MIRADGE-owned keys.
- [ ] Confirm BYO requests do not consume MIRADGE credits; verify the documented rate limit.
- [ ] Revoke/delete key and verify the next request refuses use.

## 3. Artifact versioning and restore

- [ ] Create artifact, edit, save, reload, and verify content/version history.
- [ ] Restore older version; verify restore creates a new version and preserves history.
- [ ] Run two concurrent edits; verify conflict detection instead of silent overwrite.
- [ ] Test oversized/malformed content and metadata; verify safe rejection.
- [ ] Verify user B cannot list, read, restore, export, or mutate user A's artifacts.

## 4. Google connect / revoke

- [ ] Connect a test Google account; record requested OAuth scopes and consent screen.
- [ ] Verify Gmail read and draft, Drive list/open, Calendar list/create with only granted scopes.
- [ ] Verify send action shows exact recipient, subject/body and waits for explicit approval.
- [ ] Revoke from MIRADGE; verify token is deleted/invalidated and old token cannot be used.
- [ ] Revoke from Google account security settings; verify MIRADGE handles provider rejection and prompts reconnect.
- [ ] Test disabled APIs, missing scopes, expired refresh token, and provider outage.

## 5. Image / video / TTS failover and credit refunds

- [ ] Generate image with a live configured provider; verify media opens, renders, downloads and is stored only when requested.
- [ ] Test timeout, 429, provider rejection, malformed response, and all-provider outage.
- [ ] Verify fallback provider actually receives the request; do not claim failover when only one provider is configured.
- [ ] Verify failed or empty generation refunds exactly once and successful output is charged exactly once.
- [ ] Submit video job with live provider; verify accepted status, polling, final playback URL and bounded task lifetime.
- [ ] Test video provider failure, polling timeout and duplicate poll/request; verify no duplicate charge.
- [ ] Generate TTS with configured provider; test fallback, audio playback/download and cleanup.
- [ ] Verify browser speech fallback is clearly labeled as browser-native and does not masquerade as server-generated audio.

## 6. Maps

- [ ] Verify map render with production API key and expected APIs/billing enabled.
- [ ] Search place and select a result; verify result identity/address.
- [ ] Request route and verify route geometry/steps match selected endpoints.
- [ ] Test invalid key, disabled Places/Directions API, quota exceeded and network offline; show useful error without fake map data.

## 7. Code-run route

- [ ] Run valid supported code; verify actual runtime output and bounded execution.
- [ ] Test syntax error, runtime error, timeout, oversized input/output and unsupported language.
- [ ] Test denied network/unsafe imports and ensure execution sandbox restrictions hold.
- [ ] Verify hosted compiler route has required provider configured or clearly label unavailable.
- [ ] Confirm generated code/patch is not described as applied or tested unless an executor actually applies it and runs tests.

## 8. Desktop install / upgrade / uninstall — clean Windows machine

- [ ] Install signed installer on a clean Windows 10/11 test VM; verify publisher/signature and SHA-256 against release sidecar.
- [ ] Launch app; verify no early exit, crash, missing runtime, or required login loop.
- [ ] Pair a test device and verify token is stored securely and rejected after revoke/expiry.
- [ ] Exercise wake word, microphone permission, dictation, speech playback, local chat, desktop tool actions and task cancellation.
- [ ] Verify password fields, OTPs, payment screens, send/submit/delete/publish actions stop for explicit approval.
- [ ] Upgrade from previous supported version; verify user data/settings survive and app starts.
- [ ] Uninstall; verify app files removed and document which user data/configs are intentionally retained or removed.
- [ ] Reinstall and verify clean startup; test low-memory/low-disk device separately.

## 10. Chrome extension on non-MIRADGE sites

- [ ] Install the unpacked extension and verify `chrome://extensions` shows no blanket `http://*/*` or `https://*/*` host permission.
- [ ] Open a non-MIRADGE site such as wikipedia.org; click the MIRADGE toolbar action and verify the extension can inspect the explicitly active tab using temporary `activeTab` plus `scripting` permission.
- [ ] Verify extension does not inject its content bridge into third-party pages automatically; its declared content scripts are limited to miradge.in origins.
- [ ] Switch to another tab without explicitly invoking MIRADGE there; verify no silent inspection or page action.
- [ ] Close the side panel and inspect extension permissions; verify no persistent third-party host permission was granted.
- [ ] Document expected limitation: non-MIRADGE site support is user-invoked active-tab operation, not continuous background monitoring or automatic cross-site content-bridge support. Add an explicit optional host permission only if a future feature requires persistent origin access, requested at a user gesture and covered by a permission test.

## 9. Two-user RLS / permissions

- [ ] Enumerate every ordinary table in public schema; confirm RLS enabled and at least one policy exists.
- [ ] With authenticated user A, create owned rows in every user-scoped table.
- [ ] As user B, attempt SELECT, INSERT, UPDATE and DELETE against A's rows; verify denial or zero visible rows.
- [ ] Test anonymous role and service-role access separately; confirm service-only access is not exposed through client grants.
- [ ] Run `supabase/tests/rls-public-tables.sql` against the migrated test DB and retain output.

## Release decision

- [ ] All critical security checks pass.
- [ ] All end-to-end sections above pass or have a written, user-visible limitation.
- [ ] Product page/README claims only tested capabilities and names required setup.
- [ ] No test keys, real customer data, or secrets appear in logs, artifacts, screenshots, or release notes.
- [ ] Record outstanding blockers and obtain explicit owner approval before production payments or release.
