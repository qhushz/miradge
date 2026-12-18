# MIRADGE fast shared agent core

## Why this exists

MIRADGE needs one orchestration contract for Chrome, Windows desktop, Android and the web browser runner. Platform-specific adapters own native capabilities; this core owns fast speech preflight, bounded planning, cancellation, approvals and honest terminal outcomes.

## Low-latency interaction: speculate safely

Speech recognition should deliver interim transcripts, not wait for the complete sentence. Feed each interim transcript to `acceptSpeech({ platform, sessionId, transcript, isFinal: false })`.

Example:
1. User starts: "Open WhatsApp and call..."
2. As soon as "open WhatsApp" is recognized, the Android adapter launches WhatsApp.
3. MIRADGE keeps listening while the app opens.
4. When the final transcript includes "call Alex", the adapter resolves the contact.
5. Only one exact contact match may be called. Zero or multiple matches return a clarification state.
6. Partial transcripts never trigger a call.

This is speculative execution of a reversible action, not prediction of the user's private thoughts. It cannot guarantee literal millisecond response: microphone capture, speech recognition, OS app launch and device scheduling have their own latency. The goal is to remove unnecessary model/API round trips from safe, obvious actions.

## Adapter contract

- `launchApp`: allowlisted reversible launch, used for partial speech.
- `resolveContact`: return all plausible matches; never guess.
- `callContact`: execute only after a complete explicit final voice instruction and unique match.
- `observe`: return current screen/app state.
- `perform`: execute one validated action.
- `verifyGoal`: independently verify the user's end goal.

The planner is injected, so each product can use local inference, BYOK or a cloud model without coupling the core to a provider SDK.

## Runtime invariants

- One bounded action at a time; max 16 steps by default.
- Cancellation is checked before each action.
- Submit, send, purchase, payment, delete, install, publish, transfer and permission changes require approval.
- The planner saying "done" is not proof. The adapter's independent verifier must return `verified: true`.
- Terminal states are `succeeded`, `failed`, `blocked` or `cancelled`.
- The core has no network access and stores no screenshots, transcripts or API keys.

## Integration order

1. Windows: map `launchApp` to the existing allowlisted desktop launcher; map observe/perform/verify to the desktop brain's existing UI Automation tools.
2. Android: map `launchApp` to PackageManager/launch intents; map observe/perform to AccessibilityService; map `resolveContact` and `callContact` to explicit contact/call intents with Android permissions and native confirmation where needed.
3. Chrome: map observe/perform to the extension's DOM/accessibility tools; use page-state changes as action feedback, not goal proof.
4. Web: use a dedicated isolated browser session; a website tab cannot control the user's entire OS without the desktop companion.

## Offline/API routing

The core deliberately does not decide which model to use. A separate model router should select local inference, user BYOK or cloud according to the user's setting and device capability. Deterministic app launch, accessibility lookup and common navigation should bypass LLM inference entirely.


## Cross-device fabric (December 2026 foundation slice)

The shared cloud fabric now records each paired executor's platform/capabilities and supports an owner-authenticated handoff of an existing pending task to one online device:
- `GET /api/agent/fabric` returns only the signed-in user's paired devices and reports online status from a recent heartbeat.
- `POST /api/agent/fabric` assigns a pending browser task to a Chrome executor, or a desktop/code task to a Windows executor. It verifies task ownership, device ownership, platform compatibility, expiry and a 90-second heartbeat.
- The task queue returns targeted work only to its assigned device (plus legacy unassigned work); task claims reject a different device.
- The `/agent` control page can create a task and hand it to an online Windows or Chrome device. This supports starting work from a phone browser and executing it on a paired laptop.

This is a first device-fabric slice, not yet a complete Apple-style continuity layer. Android is not yet a remote executor in this queue: its current `PhoneAgent` starts tasks from its own phone UI and uses `/api/agent/phone-step`; it does not yet register/heartbeat as an Android fabric executor or receive remote laptop-originated tasks. Android now pairs as a distinct executor, heartbeats by polling only tasks assigned to its device ID, claims the task with its revocable device credential, then uses the existing phone-step reasoning endpoint with the signed-in user session. The phone validates that the remote task is assigned to that Android device and claimed by the same device before processing steps. The web control page can hand a desktop-kind task to Android as well as Chrome/Windows. The web page still hands off bounded tasks rather than migrating a live shared conversation. Chrome, Windows and Android retain separate native execution loops; the provider-agnostic core contract is not yet the single runtime used by every platform.

## Remaining integration gates

- Harden Android credential storage with Android Keystore-backed encryption and add explicit re-pair/revocation recovery.
- Route Android phone-step planning and action execution through the shared core contract rather than its parallel native loop. Respect Android platform policy; do not use AccessibilityService as a general-purpose autonomous planner under Google Play distribution.
- Route Chrome and Windows native actions through the shared core contract, rather than parallel bespoke loops.
- Add a persistent shared conversation/session identity, task timeline, cancellation and takeover across devices.
- Run end-to-end tests with a real Windows PC, Chrome profile and Android phone. CI cannot prove permissions, app launch behavior, phone policy eligibility or cross-device reliability.
