# MIRADGE Local Agent

MIRADGE Desktop now has two separate execution paths:

- **Local Mode** runs directly inside the desktop app and does not require a MIRADGE account, device token, or cloud connection. The first offline command set is deliberately allowlisted: open Chrome, Notepad, Calculator or File Explorer; open an HTTP(S) website; create a new text note; list notes; and read a note. Notes stay under `Documents/MIRADGE Workspace/Local Notes`. It never executes arbitrary shell commands and does not overwrite existing notes.
- **Cloud Mode** uses the authenticated task receiver below. It executes desktop and code tasks for the signed-in MIRADGE user. The Chrome extension remains the sole browser-task executor.

## Always-on cloud code worker

A separate code-only worker can run independently of the user PC. It polls only coding tasks, uses a dedicated workspace and revocable device token, and can isolate test execution with rootless Docker. Deployment instructions: [CLOUD-CODE-WORKER.md](./CLOUD-CODE-WORKER.md). Desktop and browser actions still require their paired local executors.

## Cloud desktop actions

- `open_app`: Chrome, Notepad, Calculator, or Explorer
- `type`: type text into the currently focused application
- `press`: press a supported key
- `click`: click screen coordinates
- `screenshot`: capture the current screen

This is an early allowlisted action set. Cloud Mode sends screenshots to a configured vision-capable model and replans between actions; broad OS/app workflows and reliability across every application are not yet proven.

## Coding tasks

Coding tasks use MIRADGE's iterative planner and run shell commands inside `MIRADGE_CODE_WORKSPACE`. Set that variable to the repository directory the agent is allowed to inspect and modify. The executor rejects requested working directories outside that workspace and times out individual shell commands after 60 seconds.

## Safety boundaries

- Local Mode never starts the cloud poller and never accepts remote commands.
- Cloud Mode requires an authenticated, revocable device credential issued after the user signs in to MIRADGE with the same Google or email/password flow as the website. The desktop app must never ask the user to copy/paste a raw pairing token. A short-lived one-use handoff code is exchanged server-side for the device credential. Do not remove this device-scoped authorization boundary.
- Keep MIRADGE provider API keys on the server; the local agent does not need them.
- Treat the cloud pairing/session token like a password; never commit or log it.
- Mutating shell commands and consequential cloud actions must pass the MIRADGE approval flow.
- Payments, OTPs, credentials, sending messages, bookings, CAPTCHA handling, and destructive file operations are not exposed as desktop actions in this runtime.

## Run Cloud Mode

The end-user desktop app starts this runtime after the user signs in through the MIRADGE website. It obtains a device-scoped credential automatically and stores it with Electron safeStorage. Do not ask users to paste a token.

For local development only, the standalone runtime can still be started with a temporary authenticated or paired token in the environment. Never commit or log that value.

The cloud runtime polls only pending `desktop` and `code` tasks. Browser work belongs to the paired Chrome extension.
