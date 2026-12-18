# MIRADGE managed cloud brain — architecture decision

Status: proposed implementation plan; not a deployed service.

## The important distinction

A user can use MIRADGE online without entering an API key and without downloading a local model. That does not mean inference is free or that no API exists. In that product shape, MIRADGE's backend authenticates the user, calls a hosted model provider with a server-side credential, streams the result back, and accounts for usage. The provider API key belongs to MIRADGE's server, never the desktop app, browser extension, APK, or public repository.

The December 18 Jarvis demonstration shows a wake phrase and a person/video on a monitor. The footage alone cannot establish whether the intelligence is a hosted LLM, a prerecorded/video-call experience, a local model, or a hybrid. Do not infer its backend from the visual demo.

## Target MIRADGE modes

1. **Managed Cloud (default online, no user key):** MIRADGE authenticates the account and routes requests through a server-only inference gateway. MIRADGE pays the provider and applies plan limits, rate limits, budgets, and abuse controls.
2. **Bring Your Own Key:** the user's chosen provider is called through a secure server-side proxy or the existing protected device vault flow. Never expose secrets to page JavaScript, extension content scripts, logs, or task observations.
3. **Local / Offline:** run a capability-appropriate local model. On low-memory hardware, deterministic commands and OS tools remain available; do not force a large model download or claim parity with cloud reasoning.
4. **Hybrid:** deterministic reversible actions (launch app, focus window, open known URL, navigate known app) execute locally immediately; complex reasoning can use the selected cloud/local route. The user must be able to see and change the active route.

## Managed Cloud request path

Client (web / desktop / Chrome / Android)
→ authenticated MIRADGE gateway
→ account and entitlement check
→ per-user rate limit + concurrency limit + spend budget
→ server-side model adapter
→ streaming text/tool-call events
→ shared agent policy and tool approval layer
→ platform executor
→ independent verification
→ usage ledger and redacted telemetry.

The client receives short-lived session credentials only when needed. Provider credentials remain in server environment/secret storage. Never place provider keys in VITE_ variables, shipped desktop config, Android resources, extension bundles, source maps, or database rows readable by a user.

## Voice path

For natural voice interaction, stream audio or partial transcripts instead of recording the entire utterance and waiting. Use a streaming speech recognizer (or a supported speech-to-speech provider), partial transcript events, voice activity/end-of-turn detection, cancellation/barge-in, streamed model output, and streamed TTS. The mic must remain active while safe speculative actions start. A partial transcript may launch an allowlisted reversible app, but must never send a message, place a call, submit a form, purchase, delete, or publish.

A browser/OS speech API can provide basic speech input/output without a MIRADGE speech API, but it is not the reasoning engine. Its availability, privacy behavior, voice quality, and latency vary by platform. A full conversational voice agent still needs a reasoning service somewhere: managed cloud or local inference.

## Cost and launch gates

- No provider offers unlimited high-quality inference at zero operating cost. A "free to the user" tier is a subsidy paid by MIRADGE, a limited free quota, or a different constrained experience.
- Do not enable managed cloud in production until a provider and billing owner are explicitly configured, secrets are stored server-side, and hard per-user/global spend caps exist.
- Add per-plan quotas, request/token limits, concurrency caps, timeout/cancellation, provider failover, abuse detection, and a kill switch before public rollout.
- BYOK must not consume MIRADGE inference credits; managed cloud must consume an explicit MIRADGE allowance.
- Do not silently switch a user from offline/private mode to managed cloud. Ask or make the mode visible and explicit.
- Measure end-to-end time-to-first-audio, action completion, failure rate, and cost per successful task on real low-end and high-end devices.

## Integration sequence

1. Implement an authenticated server-only managed inference gateway with a provider adapter interface and no client-visible secrets.
2. Add entitlement, rate-limit, budget, and usage-ledger enforcement before calling a provider.
3. Add a desktop/website/Chrome/Android model router with explicit Managed Cloud / BYOK / Local selection and a deterministic fast-action path.
4. Stream partial speech, model output, and TTS; support interruption and resume without losing the user's remaining utterance.
5. Route all platform agents through the shared observe → plan → act → verify runtime and shared approval policy.
6. Add real-device tests for voice, cross-device handoff, offline fallback, revoked sessions, provider outage, and budget exhaustion.

## Current verified gap

The desktop brain's current cloud provider factory requires a user-supplied API key; its switching router falls back to a local model when cloud keys are unavailable. Therefore the desktop does **not** currently provide a MIRADGE-funded managed-cloud brain with no user API key. The shared runtime contract in the fast-core PR is not yet the single runtime used by all platform executors. This document records the next engineering slice; it does not claim that the gateway or managed inference has been implemented.
