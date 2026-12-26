# MIRADGE Core — one brain for PC and phone

Goal: one voice-first agent foundation. A spoken goal becomes a plan, runs on whichever device
fits (PC or phone), is verified step by step, and gets better from what worked.

## What the open-source leaders do (scanned 26 Dec 2026)

| Project | Pattern worth copying |
|---|---|
| Hermes Agent (Nous) | Self-improving skills stored as procedural memory; cross-session recall; one gateway for many surfaces; parallel isolated subagents; built-in scheduler; programmatic tool calling to collapse multi-step pipelines into one model call |
| OpenHands | Event stream as the single source of truth (actions + observations); agents implement one `step(state) -> action`; sandboxed runtime; delegate subtasks to specialist agents |
| Open-AutoGLM | Screenshot -> action loop; explicit `Take_over` action for login/captcha; confirmation callback for sensitive actions; remote device over network |
| V-Droid (arXiv 2503.15937) | Extract candidate actions from the accessibility tree and have the model SCORE them instead of generating free-form: 6x faster, +5 to +9 points accuracy; checking is easier than generating |

## MIRADGE Core design

1. **Event stream** per task: goal, plan, every action, every observation, every verification. One table, both devices write to it.
2. **Device adapters**: `observe()` and `act()` for phone (accessibility) and PC (desktop/browser tools). The brain never knows which one it drives.
3. **Planner**: one strong call writes a short plan with checkpoints; a cheap model executes steps.
4. **Candidate scoring** (V-Droid style): the adapter lists the clickable options; the model picks one by number. No invented coordinates.
5. **Verifier** after each step: did the screen change toward the goal? If not, retry differently, then escalate model effort, then ask the user (`take_over`).
6. **Skills**: recipes keyed by goal (already started for phone). Successful runs get saved as new skills for that user.
7. **Memory**: per-user facts and preferences, recalled by search, shown to the planner.
8. **Subagents**: split heavy goals (research + write + send) into parallel workers; merge results.
9. **Safety stays outside the model**: approvals for send/pay/delete, never type secrets, visible listening, RLS everywhere.
10. **Voice first**: wake word and speech on both devices feed the same `POST goal`.

## Phases

- **Phase 1 (done in this change)**: one Link page for PC and phone, with device status, linking steps and a single command box that routes to either device.
- **Phase 2**: event stream table + shared `core-step` endpoint; phone and PC both call it. Port phone verifier and skills into it.
- **Phase 3**: planner + candidate scoring on phone; same on PC browser/desktop adapters.
- **Phase 4**: skill learning from successful runs; memory recall.
- **Phase 5**: subagents and long-running/scheduled tasks; heavy tasks (research, multi-app, coding) across devices.
- **Phase 6**: independent security review before selling; Play Store release; signed Windows installer.

## Honest limits

A weak model plus good architecture closes much, not all, of the gap to a top model. Planner, scoring, verification
and skills are what make small models dependable; heavy multi-hour tasks still need a strong model for the plan.
