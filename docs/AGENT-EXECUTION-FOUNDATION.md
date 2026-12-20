# MIRADGE agent execution foundation

This document records the architecture adopted from public design references and distinguishes implemented behavior from roadmap work. MIRADGE's implementation is independently written; no source files are copied from the reference projects.

## Design references

- [OpenUltron](https://github.com/codeWithNitish01/OpenUltron) (Apache-2.0): local-first voice assistant, fast deterministic command lane, NVIDIA Nemotron routing, local inference fallback, and the OpenJarvis framework.
- [OpenJarvis architecture](https://codewithnitish01.github.io/OpenUltron/architecture/overview/): replaceable Intelligence, Engine, Agentic Logic, Tools/Memory, and Learning primitives; hardware-aware inference; trace-driven evaluations.
- [Freefall](https://github.com/walidboulanouar/freefall) (MIT): screen/voice observation, streamed one-command-at-a-time planning, dispatch queue, risk gate, executor, post-action observation, user takeover, and kill switch.
- [Freefall safety design](https://github.com/walidboulanouar/freefall/blob/main/SECURITY.md): explicit screen-sharing disclosure, local-only logs, sensitive-field protection, emergency stop, and confirmation for irreversible actions.

## Current MIRADGE foundation

MIRADGE already has an Electron desktop agent, Windows UI Automation, Chrome extension control, local voice recognition, local inference, provider routing, an instant-command parser, cancellation, and a basic activity history. The work should strengthen these components rather than create parallel replacements.

### Added in this change set

1. **Structured execution plans**
   - A model can submit a bounded plan of up to 12 typed tool steps.
   - Each step has an ID, tool, arguments, reason, and optional dependencies.
   - Unknown tools, malformed arguments, duplicate IDs, unknown dependencies, and dependency cycles are rejected before execution.
   - Independent read-only operations can run concurrently (maximum three by default).
   - Dependent steps run in order; state-changing and write operations are never placed in the read-only parallel batch.
   - Each step is validated immediately before execution.
   - Write-risk operations use MIRADGE's existing user approval flow.
   - Drive, Dry run, and Guide modes are enforced at both the direct tool-call boundary and the structured execution engine, not merely represented in UI state. The selected mode persists across restarts; malformed mode settings fail closed to Guide.

2. **Outcome accountability**
   - A local JSONL execution ledger records run identity, model/provider provenance, plan acceptance, validation, approvals, execution results, durations, observation fingerprints, failures, and final outcome.
   - Each record includes the previous record's SHA-256 hash and its own hash. Verification detects modified, reordered, malformed, or internally removed records. A truncated tail cannot be detected after a fresh restart without an external trusted head.
   - Secret-like fields and recognizable credential patterns are redacted before persistence.
   - Raw tool output is not written to the ledger; result fingerprints and output lengths are recorded instead.
   - The desktop assistant exposes recent ledger events, a hash-chain integrity check, and the execution-mode selector.

3. **Post-action evidence**
   - After state-changing actions, MIRADGE can capture a local screen frame and store only its SHA-256 fingerprint and capture time in the ledger.
   - The screenshot itself is not stored in the ledger.
   - A fingerprint proves which frame was observed; it does not prove the intended UI state occurred.

4. **Honest verification status**
   - Read-only results are recorded as executed.
   - A state-changing action without an independent verifier is marked **unverified**, not successful.
   - The execution result distinguishes completed, verified, failed, denied, blocked, and unverified outcomes.

## Not implemented yet

These are required to close the gap with Freefall/OpenUltron's execution behavior; this change set must not be described as having delivered them:

- **Incremental streaming planner:** Freefall parses and dispatches complete command lines while the planner is still generating. MIRADGE currently receives a complete structured plan before dispatch.
- **Continuous screen stream/change gate:** MIRADGE captures a post-action screenshot fingerprint, not a timestamped live frame stream with change detection and target grounding.
- **Independent outcome verifiers:** Existing tool outputs are not yet paired with robust per-tool postcondition checks. Mutating steps therefore remain unverified unless a verifier is registered.
- **User-takeover monitor:** no system-wide mouse/keyboard activity monitor currently pauses the agent when the user takes control.
- **Hard kill switch and guaranteed input release:** the new engine respects AbortSignal and calls an optional release hook, but MIRADGE does not yet have Freefall's global Esc-twice hook and proven release-all implementation.
- **Streaming partial voice interruption:** local speech recognition exists; it is not yet wired as a real-time interruption channel into a live screen/voice execution session.
- **Role-based model routing and evaluation loop:** model selection is currently provider/config driven. There is no comparable trace-trained router or repeatable task benchmark suite yet.

## Accountability contract

A run must expose:

- what the user asked (redacted where necessary);
- the selected provider/model;
- the plan and dependencies;
- each tool and validated arguments (redacted);
- whether approval was requested and granted;
- execution status and elapsed time;
- a result fingerprint, not raw private output;
- post-action observation evidence;
- whether the outcome was independently verified;
- why the run stopped or failed.

The hash chain is **tamper-evident, not tamper-proof**. It is stored locally and is not digitally signed or anchored to a remote trusted service. A user or administrator with filesystem access can truncate the tail after a restart, replace the entire file, or recompute the chain. A live process can compare its previously observed head with the file, but that protection does not survive restart. Remote anchoring/signing is a separate security design decision.

## Performance contract

- Deterministic local commands should bypass the LLM.
- Independent read-only checks may run concurrently.
- Dependent actions should not pay for an LLM round-trip between every tool call.
- Remote model latency and complex reasoning are not guaranteed to complete in milliseconds.
- Benchmarks must report cold-start and warm latency separately, including p50/p95, model/provider, hardware, and task success rate.

## Acceptance tests for the next stages

1. A ten-step task with six independent reads should issue the reads concurrently and preserve all dependencies.
2. A multi-step browser/desktop task should re-observe the screen after every state change and re-plan when the expected control is absent.
3. Moving the physical mouse or typing during Drive should pause execution within a measured bound and release agent-held inputs.
4. Pressing Esc twice should stop the run, cancel queued commands, and release every held input.
5. A failed or ambiguous postcondition must never be reported as completed.
6. Every run should be replayable from its redacted trace, with model/provider and latency metadata.
7. Tampering with a ledger record must fail integrity verification and prevent further writes until the ledger is repaired or explicitly reset.
8. Fast-path local commands should be benchmarked independently from model-mediated tasks.
