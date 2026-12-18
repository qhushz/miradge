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
