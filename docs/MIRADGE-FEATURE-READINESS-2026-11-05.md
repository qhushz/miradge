# MIRADGE feature readiness audit — 5 November 2026

## Mission boundary

This is the product-functionality mission. Agent UI polish is explicitly out of scope until the advertised web-app capabilities work and pass their acceptance tests.

**Status labels**
- **Implemented / needs E2E verification**: code exists, but a live user workflow has not yet been proven.
- **Partial / structural gap**: code exists but the advertised experience is incomplete.
- **Blocked by external setup**: requires a provider credential, Google Cloud setting, or user-owned connection.
- **Verified operational**: a real deployed request or automated test has provided evidence.

A route, button, schema, or successful deployment is not proof that a feature works end to end.

## Product architecture map

| Layer | Responsibility | Main implementation |
|---|---|---|
| Web app | Chat, settings, workspace, connectors, research, code and maps | `src/routes/*.tsx`, `src/components/miradge/*` |
| Identity | Supabase session, profile, OAuth callbacks | `src/lib/miradge/auth.ts`, `src/routes/api/integrations/google.ts` |
| AI driver | Provider selection, parallel first-token race, streaming, failover, vision and BYO | `src/lib/miradge/driver.server.ts`, `src/routes/api/chat.ts` |
| Workspace data | Projects, files, artifacts, immutable versions, memory, schedules and activity | `src/routes/api/workspace.ts`, Supabase migrations |
| Connectors | Remote MCP registration, encrypted secrets, tool discovery and manual execution | `src/routes/connectors.tsx`, `src/routes/api/mcp.ts`, `src/lib/miradge/mcp.server.ts` |
| Google apps | Gmail, Drive and Calendar OAuth/data operations | `src/routes/api/integrations/google.ts`, `src/routes/api/gmail.ts` |
| Research | Asynchronous research jobs and source synthesis | `src/routes/research.tsx`, `src/routes/api/research.ts` |
| Code | Code generation/patch drafts and local browser Data Analysis runtime | `src/routes/code.tsx`, `src/lib/miradge/local-code-runner.ts`, `public/miradge-local-code-worker.js` |
| Media | Image generation/search, video generation, TTS and realtime voice | `src/routes/api/generate-image.ts`, `generate-video.ts`, `tts.ts`, `realtime.ts` |
| Schedules | Minute-level worker for due reminders, scheduled tasks and scheduled Gmail sends | `src/routes/api/cron.ts`, Supabase pg_cron migration |
| Computer agents | Chrome/desktop pairing and task queues | `src/routes/api/agent/*`, `src/routes/api/agent/tasks.ts`, extension and desktop packages |
| Billing | Quotas, resource credits, Razorpay and webhooks | `src/lib/miradge/quota.server.ts`, `credits.server.ts`, billing routes |

## Initial audit findings

### 1. MCP Connect — partial / structural gap

**What works in source**
- The Connectors page can register an HTTPS MCP endpoint, discover tools, refresh, remove and manually call a tool.
- Connector credentials are encrypted at rest.
- The API enforces user ownership and does not allow a paired device to manage connectors.
- Tool results are marked untrusted.

**What is missing**
- The normal chat route and provider driver do not currently expose registered MCP tools to the model or run a model-driven MCP tool-call loop.
- The current MCP test file only tests encryption/decryption; it does not test protocol negotiation, discovery, tool invocation, timeouts, malformed responses, or server failure.
- Tool annotations and user-approval handling need to be preserved and enforced before arbitrary write/destructive tools can be called from chat.
- SSRF protections need a DNS-resolution/rebinding review, not just hostname and IP-literal checks.

**Acceptance**
- Connect a real test MCP server; discover and refresh tools.
- Read-only tools can be selected by chat, schema-validated, executed and summarized.
- Write/destructive tools require a user confirmation step before execution.
- Cross-user access, private-network targets, redirects, malformed JSON-RPC, timeout and secret-redaction tests pass.
- Disconnect removes access and subsequent calls fail closed.

### 2. Artifacts — implemented / needs E2E verification

**What works in source**
- Workspace supports creating, editing, saving, deleting, exporting Markdown/HTML/PDF, version history, version preview and safe restore.
- Database triggers capture immutable snapshots and calculate SHA-256 content hashes.
- Restore uses an RPC with expected-version conflict protection.
- Chat and coding flows can save results as Artifacts.

**Live evidence**
- The production Supabase project returned 10 artifact rows and 10 artifact-version rows at audit time. This is not enough to prove update/restore works; it may represent one baseline version per artifact.

**Acceptance**
- Create → edit → save → reload → inspect history → restore older version → confirm restore creates a new version → export each format.
- Two concurrent edits must produce a conflict rather than overwrite.
- Project ownership and cross-user isolation tests pass.
- Large content and malformed metadata fail safely.

### 3. Google apps — blocked by external setup / user connection

- OAuth credentials are present in the production environment.
- The live Supabase project returned zero active Google connections and three revoked connections at audit time.
- Gmail, Drive and Calendar endpoints check scopes and report API-disabled/permission errors.
- Drive API had previously been reported disabled in the connected Google Cloud project.

**Acceptance**
- User reconnects Google and grants the requested scopes.
- Gmail inbox read, draft create, attachment handling, explicit send approval, Drive listing/opening, Calendar listing and event creation all pass.
- Revoke Google access and verify MIRADGE immediately refuses to use the old token.

**External action required:** reconnect Google and enable Gmail API, Drive API and Calendar API in the same Google Cloud project used by the OAuth client.

### 4. Voice and speech — partially blocked by provider setup

- Live Realtime voice route uses configured OpenAI key slots.
- Text-to-speech route attempts ElevenLabs, MiniMax and Lovable Gateway.
- None of `ELEVENLABS_API_KEY`, `MINIMAX_API_KEY`, or `LOVABLE_API_KEY` appeared in the production environment-key inventory.
- Browser-native read-aloud via `speechSynthesis` exists separately; it is not the same as generating a downloadable TTS audio file.

**Acceptance**
- Test live microphone/session, transcription, assistant audio, stop/cleanup and provider failure.
- Either configure at least one server TTS provider or provide a clearly labelled browser-native fallback for the “choose a voice” flow.
- Never charge audio credits when no audio is produced.

### 5. Image generation and image search — implemented / needs provider E2E verification

- Image generation has provider adapters and bounded attempts. ModelsLab and text/vision provider key names are present in production.
- Image search runs only after an explicit user request and returns Wikimedia image/source/license metadata.
- Image generation and image search are separate capabilities and must remain separate.

**Acceptance**
- Generate one image using a real configured provider; verify the returned media URL loads, displays, downloads and is saved only when requested.
- Simulate timeout, provider rejection, malformed provider output and all-provider failure; confirm correct credit refunds.
- Verify ordinary questions do not trigger image search; explicit image requests do.

### 6. Video generation — partial / limited provider coverage

- The route supports Kling, Hailuo, WaveSpeed, PixVerse and Vidu adapters.
- Production environment inventory showed a Kling key; the other video-provider key names were absent.
- The current route submits and polls long-running jobs inside one request, which needs serverless-duration review.

**Acceptance**
- Verify a real Kling request and media playback before describing video generation as generally available.
- Convert long jobs to durable async task/polling if the request can exceed runtime limits.
- Do not claim multiple provider failover when only one provider is configured.

### 7. Data Analysis and Code — split capability; wording must stay accurate

- Workspace Data Analysis runs Python in Pyodide and JavaScript/TypeScript in a same-origin browser worker.
- The worker checks its build version and has bounded execution/output sizes.
- `/api/run-code` is a separate OnlineCompiler route and expects `ONLINECOMPILER_API_KEY`; that key was absent from the production environment inventory. The Data Analysis UI uses the local worker and does not depend on this key.
- MIRADGE Code generates and reviews code and can preview focused patches. Its own UI explicitly says it does not edit a repository or execute tests automatically.

**Acceptance**
- Browser tests: Python, JS, TS, CSV/JSON inputs, invalid syntax, package loading, timeout, stale worker asset and CSP/network denial.
- Either configure and test the separate hosted compiler route or keep it out of the advertised active capability.
- Keep Code Workspace claims clear: generated patch draft is not a repository change; generated tests are not executed unless an execution tool actually runs them.

### 8. Maps — implemented / needs Google API verification

- Maps route and Google Maps key are present.
- Presence of the key does not prove Maps JavaScript, Places and Directions APIs are enabled or billing is active.

**Acceptance**
- Test map render, place search, route directions, denied API key, quota exceeded and missing permission.

### 9. Memory, projects and files — implemented / needs retrieval and isolation tests

- Workspace stores projects, files and explicit memories.
- Chat loads global memories/files and project-specific files/memories when a thread is linked to a project.
- Retrieval is bounded to recent rows and context limits; it is not yet a general semantic memory search engine.

**Acceptance**
- Create project → link thread → attach files → save memory → new chat in project → verify correct context is used.
- Switch projects and verify no context leakage.
- Test file parse limits, malformed PDF/DOCX/XLSX, scanned PDFs and unsupported formats.
- Confirm delete/export behavior and RLS ownership.

### 10. Schedules and reminders — cron verified operational; task outcomes still need verification

**Live evidence**
- Supabase pg_cron job `miradge-scheduled-gmail-dispatch` is active with `* * * * *`.
- The latest inspected cron runs succeeded and their HTTP requests to `/api/cron` returned HTTP 200.
- Two enabled scheduled agents existed. Two recent task outcomes were skipped because the Cowork allowance was exhausted.

**Acceptance**
- Create a reminder and verify delivery at the exact user timezone.
- Create a scheduled research task and verify artifact persistence, notification, next-run calculation and retry behavior.
- Exhausted credits must show a skipped status and never claim the task completed.
- Test scheduled Gmail send separately with explicit user approval and idempotency.

### 11. Chat, provider routing and billing — implemented / needs end-to-end verification

- Chat uses a multi-provider stream race and supports separate Normal and BYO modes.
- Production has several provider key names configured; presence does not prove key validity or provider balance.
- Billing and quota code must be tested with success, provider failure, timeout, duplicate requests, refunds and concurrent use.

**Acceptance**
- Normal chat; BYO chat; BYO with expired pass; invalid key; multiple saved keys; provider timeout; vision-only failure; quota exhausted; no double charge; cancellation; reload and persistence.
- Confirm Normal never consumes a BYO key and BYO never silently falls back to MIRADGE keys.

### 12. Chrome / Desktop agents — intentionally deferred from UI polish

- The current releases and pairing fixes are separate from the web-app capability audit.
- Real-PC pairing and action tests remain required.
- Do not redesign the agent UI during this mission.

## External actions that cannot be completed by repository code alone

1. Reconnect Google and enable required Google APIs in the correct Cloud project.
2. Provide at least one TTS provider credential **or** approve browser-native speech as the free fallback.
3. Connect a real test MCP server and approve any write-capable test actions.
4. Provide access to a real Chrome/Windows test session for computer-agent acceptance.
5. Confirm any provider accounts that require billing/credits before live image/video generation tests.

Never ask the user to paste API keys or device pairing tokens into chat. Use Vercel's secret manager or the provider's secure setup.

## Mission completion rule

A capability is complete only when:
- its UI action is connected to a real backend implementation;
- authorization, ownership and permission checks are verified;
- success and failure cases are tested;
- the production deployment is on the tested commit;
- live provider/connection setup is confirmed where required; and
- the user-facing status accurately reflects what happened.

**Agent UI polish remains stage 5 and is not part of this mission.**
