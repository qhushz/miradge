# Feature scan, 26 Dec 2026

Sources: lindy.ai chat-app roundups, manyaitools browser-agent comparison, Android Developers Blog (Feb 2026),
Smashing Magazine "Designing for Agentic AI" (Feb 2026), DataCamp harness list, Freefall/Skydive coverage.
Items marked "have" are what the repo already does; "gap" is what to build.

## Cross-cutting agent UX (all surfaces)
| Pattern | What it is | Status |
|---|---|---|
| Intent preview | Show the plan, let user Proceed / Edit / Do it myself | gap (plan exists server-side, not shown) |
| Autonomy dial | Per task type: observe & suggest, ask each time, act on pre-approved | gap |
| Action audit and undo | Timeline of what the agent did, with undo where possible | half (event stream exists, no UI) |
| Escalation | Ask for clarification or hand over instead of guessing | have (take-over on secrets), gap for clarification |
| Confidence signal | Show how sure it is | gap |
| Dry-run and guide modes (Freefall) | Preview only; highlight and explain | gap |
| Live view and manual takeover (Android UI automation) | Watch progress, grab control anytime | half (orb + step text) |

## Site AI chat
Gap candidates: scheduled/recurring tasks with notification, projects with shared files and instructions,
memory the user can see and edit, deep research with citations, canvas/artifacts editing, voice conversation,
connectors (Gmail, Calendar, Drive) with per-action approval, "agent mode" that hands a goal to PC or phone.
Many exist in part (research, studio, code, vault, workspace); verify depth against ChatGPT/Claude/Gemini.

## Chrome extension
Leaders: side panel, multi-tab task groups, scheduled workflows, per-site permission with a safety reviewer
for consequential actions, auto form fill. Gap: scheduled browser tasks, per-site permissions UI,
a second-look safety check before submit/purchase, prompt-injection warnings on untrusted pages.

## PC agent
Gap: Freefall-style modes (dry-run, background, drive, guide), double-Esc kill switch,
local-model option (Ollama) for privacy, code-as-action (one generated program instead of many tool calls),
sandboxed subprocesses (Landlock / Seatbelt / restricted token), checkpoints, memory search.

## Phone agent
Gap: Android AppFunctions (structured app actions, on-device, no screen tapping) as the first choice when an app
offers them, falling back to screen control; pick-by-number candidate scoring; live view with take-over;
notifications of progress; offline wake word.

## New-AI features worth tracking
Agent skills (agentskills.io format shared across tools), MCP as the standard connector layer,
Agent Client Protocol for delegating to other agents, subagent parallelism, cheap-model-executes /
strong-model-plans routing, append-only session logs for replay and debugging.

## Suggested build order
1. Intent preview + audit timeline UI on the Link page (uses existing event stream).
2. Autonomy dial and dry-run mode (server flag honoured by phone and PC).
3. Pick-by-number candidate scoring on phone.
4. Same planner/learning/verification on PC.
5. Scheduled tasks and notifications on all surfaces.
6. Skills in the open agentskills.io format; MCP connectors.
