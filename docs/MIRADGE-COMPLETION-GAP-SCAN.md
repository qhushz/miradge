# MIRADGE completion gap scan

Snapshot reviewed: `feat/agent-fast-core-foundation` at `aceeb4d31b407f391162bcc8857920799f67d577`, PR #303. This is a source-level readiness assessment, not a claim of production verification.

## Implemented foundation observed

- Provider-agnostic agent core contract: bounded observe/plan/act/verify, cancellation, approval gates and explicit terminal outcomes.
- Partial-speech preflight for a small allowlist of reversible app launches.
- Account-scoped device registry and targeted task dispatch for Windows, Chrome and Android.
- Android Keystore-backed device credential storage and revocable server-side device tokens.
- Task ownership, executor binding, expiry and credit handling in the task API.
- Contract/unit tests for core behavior, device routing and phone actions.

## Work required before a dependable unified agent

| Priority | Gap | Required implementation | Acceptance evidence |
|---|---|---|---|
| P0 | Runtime convergence | Make web, Windows, Chrome and Android call the shared core through platform adapters; remove duplicate planners only after parity tests. | Same task contract and terminal semantics on all four platforms; adapter integration tests. |
| P0 | Task lifecycle correctness | Make claim, heartbeat/progress, cancellation, approval and completion conditional/atomic; never report success when a conditional update affects zero rows. | Race tests for cancel-vs-complete, duplicate claims, expired lease and revoked device. |
| P0 | Managed desktop reasoning | Route desktop brain through server-managed model access while preserving BYO isolation and local fallback. | Desktop works without user API key; provider outage and quota tests; no secret exposure. |
| P0 | Real-device verification | Exercise paired Android + Windows + Chrome flows, permissions, reconnect, sleep/resume and token revocation. | Recorded test matrix on physical devices and production-like backend. |
| P1 | Shared session and memory | Introduce durable session/task context, user-controlled memory retrieval, summaries and cross-device handoff. | Context continuity tests with per-user isolation and deletion/retention rules. |
| P1 | Streaming voice and interruption | Stream partial transcripts/responses, support barge-in/cancel, and bind speech to a session lifecycle. | Measured time-to-first-audio/action and interruption latency on real hardware. |
| P1 | Event-driven perception | Use DOM/accessibility events first, OCR/vision when needed; avoid blind polling and verify state changes after actions. | Browser/desktop UI task suite with success verification and bounded resource use. |
| P1 | Browser execution safety | Isolated browser profiles/sessions, origin-aware permissions, download/upload controls and prompt-injection boundaries. | Cross-origin, hostile-page, file and credential exfiltration tests. |
| P1 | Skill and subagent system | Add permission-scoped skills, explicit tool schemas, bounded delegation, traceable outputs and user approval for side effects. | Skill sandbox tests, budget limits, provenance and cancellation tests. |
| P2 | Product surface completion | Audit every web, desktop, extension and Android control for actual wiring, loading/error/empty states and accessibility. | Automated UI smoke tests plus manual interaction checklist. |
| P2 | Operations and billing | End-to-end telemetry, cost/latency budgets, idempotent billing/refunds, abuse controls and incident diagnostics. | Dashboards, alert thresholds, reconciliation and failure-injection tests. |

## Immediate code fix made in this branch

The phone-step outcome endpoint previously returned `{ ok: true }` even when its conditional update matched no executing task (for example, if the task had already been cancelled or completed). It now checks the updated row, returns HTTP 409 when no transition occurred, and returns HTTP 500 on database failure. A contract test covers this behavior.

## Not established by this scan

- No claim that all 500 AI products have been audited.
- No proof that all listed platform loops are integrated with the shared core.
- No physical-device test, production deployment, live latency benchmark, or Play Store policy approval.
- Competitor README claims and vendor benchmarks require independent validation before being used as performance comparisons.
