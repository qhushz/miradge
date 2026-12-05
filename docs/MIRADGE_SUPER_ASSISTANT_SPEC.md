# MIRADGE Super Assistant: Voice, Offline Coding, and IDE Integration

This document expands the agent-runtime roadmap into a product contract. It describes intended capabilities, not features already shipped.

## Product goal

MIRADGE should feel like one personal AI assistant across chat, voice, coding, browser, and desktop workflows. The user should be able to speak naturally, ask it to build or repair software, and watch it work with clear progress, permission prompts, and a reliable undo/recovery path.

## Experience requirements

- Premium, lightweight glass UI: floating assistant pill, expressive eye/status animation, cursor-aware motion, restrained blur, accessible contrast, and reduced-motion support.
- Shared conversation continuity between text and voice; voice mode should feel like a call, not push-to-talk snippets.
- Voice UX: wake phrase “Hey MIRADGE” (opt-in), visible listening/mute state, streaming transcription and speech, barge-in/interruption, turn-end detection, and graceful fallback to click-to-talk.
- Privacy: wake-word detection should run locally where possible; no microphone capture or cloud upload before activation; clear mic indicator, mute/disable settings, and user-controlled history.
- Fast perceived response: stream partial transcript/response, begin TTS as soon as a safe sentence is ready, avoid blocking UI on long tool tasks, and show task progress separately from conversation.

## Offline-first coding

- Detect connectivity and route to a configured local model when offline; explain the selected model and its limitations.
- Local coding tasks can inspect, search, read, edit, diff, and create files inside a user-approved workspace; use backups/patches and undo.
- Run local Python, shell, and project test commands through a bounded process runner with working-directory restrictions, timeouts, output caps, cancellation, and explicit approval for destructive or privileged commands.
- Never imply cloud reasoning, remote search, image generation, or online APIs work offline. Surface “local/offline” versus “cloud” mode clearly.
- Support modest hardware: local model is optional, check RAM/VRAM/disk before recommending/downloading it, and offer user-selected model size. Do not bundle huge models into the desktop installer.

## VS Code and Python workflows

- VS Code integration should use a small extension or documented companion bridge—not brittle screen clicking as the primary path.
- IDE actions: use active workspace and selection as context only with consent; send patches/diffs for review; open files/lines; report diagnostics; run tests; and show edits in the editor.
- Python workflow: detect the project interpreter/venv, explain missing dependencies before install, run scripts/tests, capture stderr/tracebacks, and iterate based on observed results.
- Desktop agent can fall back to Windows UI Automation/native APIs and vision when a supported app has no semantic integration.
- Do not silently install extensions, packages, change system settings, or execute untrusted project scripts.

## Runtime and safety contract

- All agent work uses a plan → validate → execute → observe → verify loop with bounded steps and tool schemas.
- Tools declare risk levels, workspace scope, timeout, cancellation, output limits, and whether approval is needed.
- User can pause, cancel, inspect planned actions, approve sensitive actions, and undo file changes.
- Persist resumable task state and concise project memory, with user-visible controls to inspect/edit/delete it.
- Browser and desktop automation must ground actions in fresh DOM/accessibility/UIA observations; use screenshot/vision fallback only when needed and re-check after actions.
- Scheduled tasks, skills, and delegated workers are future phases and must use the same permission system and audit trail.

## Suggested build sequence

1. Harden runtime: planner timeout, clean timer cancellation, abort propagation, structured errors, and tests.
2. Add safe workspace tools and Python process runner; connect them to the existing local agent.
3. Add provider/model adapter with tool-call planning, local-model routing, and explicit offline status.
4. Add VS Code bridge/extension and diff-review workflow.
5. Add desktop task UI: plan, live activity, pause/cancel, approval, output, and recovery.
6. Add voice-call experience (streaming STT/TTS, interruption, VAD) and then opt-in local wake-word support.
7. Add Windows UIA/native automation, browser agent reliability, memory, skills, and scheduled tasks.
8. Benchmark against real user tasks for completion rate, latency, recovery, privacy, and resource use before marketing comparisons.

## Acceptance tests

- A simple local coding task works with network disabled using an installed local model; the UI accurately identifies local mode.
- Agent edits stay within the selected workspace, produce a diff/backup, and can be undone.
- A Python failure returns the real traceback and the agent can propose a tested correction.
- VS Code can receive a reviewed patch and navigate to the affected line without requiring brittle coordinate automation.
- Voice session supports wake/activation state, continuous natural conversation, interruption, mute, and a clear offline/cloud indicator.
- User can cancel an active tool run; no later step begins after cancellation.
- Every risky action is gated, logged, and test-covered; no feature is marked complete until its end-to-end acceptance test passes.
