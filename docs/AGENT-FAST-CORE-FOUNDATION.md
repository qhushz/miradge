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

MIRADGE now has an account-scoped device registry and task-routing fabric. It is a shared control plane for paired Chrome, Windows and Android executors:

- GET /api/agent/fabric returns only the signed-in user's paired devices and derives online status from a recent heartbeat.
- POST /api/agent/fabric can atomically create a task targeted to a selected online device, or hand an existing pending task to one. It validates device ownership, task ownership, platform compatibility, expiry and the 90-second heartbeat.
- Each paired executor receives only tasks targeted to its device (plus legacy unassigned work where supported). Claims are device-bound; another paired device cannot claim an Android-targeted task.
- Windows registers as desktop during its secure activation flow. Chrome registers as chrome when paired. Android auto-pairs as android from the signed-in app session, then heartbeats and polls its own assigned queue using a revocable device token.
- Android executes a remotely assigned desktop-kind task through its existing phone-step reasoning loop. The server verifies the target device and executor lease before returning a step or accepting the result.
- The Android app opens /remote. That page passes the signed-in session to the native app, exposes voice/text-to-PC, lists online paired Windows devices, and routes each task to the selected PC. Sign-in returns to /remote, so the native voice bridge is available after authentication.
- The website chat recognizes explicit destinations such as 'on my laptop', 'on my phone' and 'on my Chrome'. It routes to one online matching device; if several are online, it asks the user to choose rather than guessing. The /agent page also supports manual dispatch to Windows, Android or Chrome.

This provides task-level continuity: a user can start a task from the phone and have the laptop execute it, or start from the computer and have the phone execute it. It is not yet a live shared screen/audio session, a shared real-time conversation context, or a universal remote-control tunnel. Devices still run their native execution loops and poll the shared task fabric.

The provider-agnostic agent-runtime-core.ts defines fast speech preflight, observe/plan/act/verify, cancellation, approvals and honest terminal outcomes. It is currently a foundation contract with tests, not yet the single runtime used by every Chrome, Windows and Android adapter. The platform-specific loops must be migrated behind that contract before claiming one fully unified agent brain.

## Remaining integration gates

- Harden Android credential storage with Android Keystore-backed encryption and add explicit re-pair/revocation recovery.
- Route Android phone-step planning and action execution through the shared core contract rather than its parallel native loop. Respect Android platform policy; do not use AccessibilityService as a general-purpose autonomous planner under Google Play distribution.
- Route Chrome and Windows native actions through the shared core contract, rather than parallel bespoke loops.
- Add a persistent shared conversation/session identity, task timeline, cancellation and takeover across devices.
- Run end-to-end tests with a real Windows PC, Chrome profile and Android phone. CI cannot prove permissions, app launch behavior, phone policy eligibility or cross-device reliability.
