# MIRADGE Agent Superpowers: Research and Build Plan

Research snapshot: 2026-12-05. This is a capability review, not a claim that every app on the internet has been exhaustively audited. Reuse ideas and interfaces, not copied code; inspect licenses and dependency/security posture before adopting code.

## Product references

### Calabrass
- Local-first single-user desktop assistant, local SQLite data, provider/BYOK settings.
- Streaming chat plus a real tool loop that calls file read/write/list, glob/grep, shell, web search/fetch, and desktop actions.
- Folder-scoped workspace context and cron-style agent schedules.
- Valuable MIRADGE gap: actual workspace-aware plan → tool → observe → iterate execution, not just a fixed phrase parser.
- MIRADGE decision: keep MCP out of the user-facing V1 until connector reliability/security is solved; implement a narrow native tool registry first.

### Hey Nixi
- Compact floating notch/pill, visible listening/thinking/acting states, cursor-reactive eyes, separate Command / Dictate / Write modes.
- Local speech recognition and optional local LLM; wake phrase; focused-app dictation; everyday OS controls, timers, reminders, lists, music, file finding.
- Product lesson: low-latency daily utility is a first-class feature; don't make every simple task wait on a cloud reasoning call.
- MIRADGE already has the floating assistant, cursor-following eyes, local voice, wake phrase, Dictate/Write/Command concepts. Prioritize reliability, command coverage, and speed over copying the notch UI.

### Python and desktop-agent ecosystem
- Microsoft UFO / UFO²: Windows UI Automation + Win32/COM native actions, GUI fallback, multi-app orchestration, planning and observation. Better than blind click macros when controls are exposed to accessibility APIs.
- Browser Use: Python browser agent with DOM/accessibility and vision/browser fallback; can connect to a local Chrome profile or local Chromium. Cloud hosting is optional and may incur cost.
- Aider: repo-aware coding assistant that builds a codebase map and works with cloud or local models.
- OpenHands: coding agent sandbox and control center; valuable design pattern is isolated execution rather than running generated code with unrestricted host access.
- Hermes Agent: broad toolsets, persistent memory/search, skill learning, scheduled tasks, subagent delegation, browser and terminal backends; high capability but larger surface area and setup burden.
- Sentient: local-first assistant architecture, single local SQLite memory store, persistent task loop, proactive behavior and explicit confirmations for risky actions; currently early-stage/alpha.
- Dodaios: voice lead assistant that delegates to existing coding agents and orchestrates CLI/computer-use integrations; demonstrates delegation rather than reinventing every coding engine.
- Open Interpreter / PyAutoGUI / pywinauto are potential implementation references for Python/OS automation; evaluate permissions, process isolation, maintenance and license before adoption.

## MIRADGE architecture recommendation

Keep the Electron/React desktop shell and the existing local assistant. Add capabilities behind a small, typed native tool registry. The model should propose structured tool calls; the executor validates them, previews the plan, asks permission where required, executes one bounded step, returns observations, and lets the planner continue until a verifiable stop condition.

1. **Workspace agent (next):** safe folder picker / configured root, nested file list, bounded read, text search, diff-based edit, create, rename, and delete with approval. Restrict paths to the chosen workspace, reject symlinks/reparse points, cap file sizes, ignore secrets and generated/vendor directories by default, and keep backups/undo.
2. **Task loop:** explicit plan, tool schema validation, max steps/time/tokens, cancellation, progress and task history; no hidden infinite loops.
3. **Browser agent:** Chrome extension tools with page snapshot, target grounding, click/type/scroll/navigation, wait-for-state, screenshot fallback, retry and per-site permissions. Use DOM/accessibility before pixels.
4. **Windows app agent:** UIA/Win32 element tree and supported native actions first; screenshot+vision only as fallback. Confirm destructive, financial, account, send/publish, and file overwrite actions.
5. **Memory:** local encrypted/permission-aware profile, explicit user facts, task outcomes and searchable history; clear/edit/export controls; do not silently train on user data.
6. **Voice loop:** fast local wake detection, local STT, task classification, spoken progress/result, barge-in/cancel, microphone indicator and permission settings.
7. **Delegation:** optionally call installed coding CLIs (Codex/Claude Code/Aider) in isolated project sessions rather than bundle several huge Python runtimes into the installer. User keys must stay local and never be sent to MIRADGE.
8. **Reliability & proof:** deterministic tool tests, Windows installer launch test, task success criteria, logs without secrets, and report completion only after observing a result.

## Build order (value / risk)

- P0: safe workspace context + list/read/search/create/edit with diff/backup and confirmation.
- P1: tool-call planner loop with strict schemas, max steps, cancel and result verification.
- P2: Chrome DOM/accessibility grounded actions, wait/retry and screenshots.
- P3: Windows UIA integration; use native APIs where possible and vision fallback.
- P4: persistent memory, schedules, voice task continuity, optional subagents.
- P5: broader connectors only after their permission and reliability model is proven.

## Non-negotiable safety and UX
- Local Mode remains usable without login, cloud polling, or a provider key.
- BYO keys stay in OS-backed secret storage and are never exposed to frontend logs or task memory.
- Show task plan and live step state; ask before external side effects or destructive changes.
- Every tool has a permission, scope, timeout, output cap and audit record.
- User can cancel immediately, inspect changes, undo edits, and choose local-only or cloud reasoning.
- Don't claim autonomous computer control until the actual Windows/browser end-to-end workflow has been tested on a clean machine.
