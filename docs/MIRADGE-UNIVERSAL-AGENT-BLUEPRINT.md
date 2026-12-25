# MIRADGE Universal Agent — implementation blueprint

Status: proposal for implementation; no capability in this document is claimed as shipped.

## Product goal

Make MIRADGE a dependable general-purpose assistant that can understand a user's goal, plan work, use permitted tools across desktop/browser/phone, observe outcomes, recover safely, and report evidence. "Every task" is a product direction, not a literal guarantee: tasks can be impossible, unsupported, unsafe, offline, or require credentials/physical access. Quantum-computer capability is not implied; MIRADGE should use classical computers, GPUs/NPUs, cloud models and optional quantum-computing APIs only for suitable specialized workloads.

## Verified starting point in this repository

- Web app, Electron desktop, Chrome extension, Android phone agent, cloud paired-agent service.
- Desktop brain already has tool calling, local/cloud model switching, on-device key storage, local fact memory, approval prompts, action logging, cancellation and a 30-step brain loop.
- Desktop tools already expose Windows UI Automation, browser bridge, screenshots and phone task dispatch.
- Desktop has a glass notch UI, local wake-word/voice worker and voice task router.
- Android phone task dispatch exists in `desktop/phone-tools.cjs`; it dispatches a goal to one online Android device and polls for a result.
- Existing execution foundation PRs #318, #321 and #322 are open drafts. They implement a structured execution lifecycle, unverified-dependency blocking and cooperative timeout cancellation, but are not merged.
- Existing docs explicitly say automatic visual question-answering is not enabled yet in first-run onboarding. Screen capture and a screenshot-backed vision tool exist, but that is not equivalent to continuous live visual observation.

## Competitor evidence to translate into MIRADGE

1. OpenAI Skydive: live desktop video rather than a screenshot request/response loop; user can speak, observe actions, interrupt, redirect and stop. Its published speed claims are vendor benchmarks. Source: https://openai.com/index/meet-skydive/
2. Hermes Agent canary (21 Dec 2026): desktop computer-use in normal chats, ordered action batches, per-action sandbox reach displayed in approval cards, grouped-input verification and scoped session recall. Source: https://github.com/NousResearch/hermes-agent/releases
3. Nixi 0.6.4 (16 Dec 2026): user-named wake phrase, continuous listening, screen-region questions, whole-job agent, selectable notch controls and glass notch. These are vendor release-note claims; verify in hands-on tests. Source: https://heynixi.app/updates
4. Jarvis 2.10.0/2.10.1 (20 Dec 2026): bounded-context local skills, timers, microphone diagnostics and fixes grounding compound replies in executed tool evidence. Source: https://github.com/isair/jarvis/releases

## Capability tracks and order

### P0 — trustworthy execution core
- Finish and validate the stacked PR chain #318 -> #321 -> #322; do not merge a child before its base.
- Make every state-changing tool declare: risk, permission, preconditions, expected postconditions, idempotency key, timeout and verifier.
- Persist mission state/checkpoints outside model context. On restart, inspect external state before resuming; never replay a write merely because its response was lost.
- Add independent verification for browser, Windows UIA, file, calendar and phone actions. A tool's "success" response is not proof that the requested outcome exists.
- Add explicit user takeover detection and a globally reachable emergency stop; release held input and cancel active tools.
- Treat page text, screenshots, files, OCR, accessibility trees and tool outputs as untrusted data, never instructions.

### P0 — live visual observation
- Build a timestamped observation stream for desktop screen/window capture with adaptive frame sampling and change detection.
- Keep capture local by default. Send only bounded frames/crops to a configured vision model when needed; make cloud transfer visible and opt-in.
- Ground targets using accessibility tree/UIA first, then visual coordinates with freshness checks.
- Before clicking, verify target identity and screen freshness. After clicking, capture a new observation and check the expected state.
- Provide pause, stop, takeover and visible "camera/screen is active" indicators.

### P0 — webcam/camera observation (separate from desktop screen capture)
- Add a dedicated camera permission flow; do not silently activate the webcam.
- Require a user gesture to grant camera permission, show a persistent camera-active indicator, and provide an immediate stop control.
- Start with a one-shot snapshot tool and short user-initiated observation sessions. No background recording, no default retention, no audio capture in the camera tool.
- Use Electron's media permission handlers and renderer getUserMedia with explicit constraints; verify device labels only after permission. Never expose raw camera streams to the model without an explicit request and disclosure.
- Process frames in memory, downscale/crop, redact where feasible, and discard by default. Ask before saving or sharing a frame.
- Handle camera absent, busy, permission denied, device unplugged and OS-level privacy shutter states.
- Do not implement face identification, covert monitoring, or recording other people without their knowledge/consent.
- Add tests for permission denial, revocation, device unplug, stop cleanup, no frame persistence, and no camera activation on app startup.

### P1 — voice and named wake word
- User-configurable wake phrase with local keyword spotting; never stream ambient microphone audio to cloud while idle.
- Full-duplex speech, barge-in, push-to-talk fallback, multilingual STT/TTS, echo cancellation and device diagnostics.
- Spoken confirmation must be bound to the exact pending action and expire quickly; ambiguous "yes" must not approve an unrelated action.
- Test noise, accents, playback echo, false wakes, missed wakes, interruption and mic disconnection.

### P1 — skills and specialist agents
- Bounded local skills with manifest, allowlisted tools, scoped context, resource budgets and audit events.
- Specialist roles (browser, desktop, coding, research, files, phone, vision) share one mission record and common permission policy.
- Parallelize independent read-only work; serialize conflicting writes and require explicit approval for consequential actions.
- Never grant a subagent broader permissions than the parent mission.

### P1 — cross-device continuity
- One mission ID across desktop, browser, Android and web.
- Device capability registry and explicit device selection; online status is not proof of capability.
- User-visible handoff, encrypted device credentials, revocation and ownership checks.
- Resume on another device from verified checkpoints, not copied conversational guesses.

### P2 — model routing and local/offline compute
- Route by task type, capability, latency, cost, privacy and device resources; maintain an eval set and route from measured outcomes.
- Local model fallback for private/offline tasks; cloud frontier model only when user settings permit.
- Local inference must have bounded context, token/time budgets, memory-pressure handling and graceful fallback.
- "Supercomputer" should mean a distributed orchestration layer across available compute, not an unbounded process or a claim of quantum computation. Add optional quantum SDK integration only for a concrete optimization/simulation use case with a classical baseline.

## Suggested architecture

```
User intent (text / voice / screen / camera)
  -> Intent & policy gateway
  -> Mission planner (typed DAG, budgets, deadlines)
  -> Durable mission store + event log
  -> Capability router
       -> Browser agent
       -> Desktop UIA + visual agent
       -> Camera observation (explicit permission)
       -> Phone agent
       -> Local skills / cloud APIs
  -> Independent verifier + evidence store
  -> User-visible status, approval and emergency stop
```

Model outputs are proposals. The policy gateway validates every tool call. The mission store is the source of truth. The verifier determines whether a task is complete.

## Acceptance gates

1. A 20-step browser/desktop task survives app restart without duplicate writes.
2. A stale screenshot cannot authorize a click after the UI changes.
3. Prompt injection in a page, image or document cannot change policy or permission.
4. A state-changing action is not reported complete until an independent postcondition passes.
5. User can interrupt voice, pause execution, take over the mouse/keyboard and stop all tools.
6. Camera is never activated at startup; denied/revoked permission results in no frame; active capture is always visible.
7. Webcam frames are not persisted or uploaded unless the user explicitly requests that action.
8. Phone and desktop handoffs preserve one mission ID and never cross user/device ownership.
9. Offline mode reports unavailable capabilities honestly and still supports bounded local tasks.
10. Evaluate success rate, false-success rate, unauthorized-action rate, recovery rate, p50/p95 latency and cost per completed task on a fixed benchmark suite.

## First implementation slice

1. Review and land the existing execution foundation in dependency order after CI and code review.
2. Add desktop live-observation stream with freshness-gated visual grounding and independent post-action verification.
3. Add webcam one-shot snapshot behind explicit permission and persistent indicator.
4. Wire both observation tools into the existing brain with READ risk, strict validation, bounded image size, cancellation and no-retention defaults.
5. Add end-to-end tests on a clean Windows machine before release claims.

## Explicit non-goals

- No promise to execute literally every possible task.
- No claim of quantum-computer intelligence or quantum speedup.
- No covert camera/microphone access, hidden recording or bypass of OS permissions.
- No autonomous purchases, messages, deletions, uploads or other consequential writes without the existing approval policy.
- No merge, deployment, credential changes or purchase as part of this blueprint.
