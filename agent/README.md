# MIRADGE Local Agent

The local runtime executes **desktop and code tasks** for the signed-in MIRADGE user. The Chrome extension in `chrome-extension/` is the sole executor for browser tasks. Keeping these queues separate prevents both runtimes from racing to execute the same browser request.

## Supported desktop actions

- `open_app`: Chrome, Notepad, Calculator, or Explorer
- `type`: type text into the currently focused application
- `press`: press a supported key
- `click`: click screen coordinates
- `screenshot`: capture the current screen

This is an early, allowlisted desktop action set. The runtime sends screenshots to a configured vision-capable model and replans between actions, but broad OS/app workflows and reliability across every application are not yet proven.

## Coding tasks

Coding tasks use MIRADGE's iterative planner and run shell commands inside `MIRADGE_CODE_WORKSPACE`. Set that variable to the repository directory the agent is allowed to inspect and modify. The executor rejects requested working directories outside that workspace and times out individual shell commands after 60 seconds.

## Safety boundaries

- Keep MIRADGE provider API keys on the server; the local agent does not need them.
- Treat the pairing/session token like a password; never commit or log it.
- Mutating shell commands and consequential actions must pass the MIRADGE approval flow.
- Payments, OTPs, credentials, sending messages, bookings, CAPTCHA handling, and destructive file operations are not exposed as desktop actions in this runtime.

## Run

From the `agent` directory:

```bash
npm install
```

PowerShell:

```powershell
$env:MIRADGE_URL="https://miradge.in"
$env:MIRADGE_SESSION_TOKEN="your_authenticated_or_paired_agent_token"
$env:MIRADGE_CODE_WORKSPACE="C:\\path\\to\\your\\repo"
npm start
```

The local agent's polling loop only requests pending `desktop` and `code` tasks. Browser work belongs to the paired Chrome extension. Website-only requests (for example, opening Calendar or YouTube) should open directly from chat and do not prove that the desktop runtime is installed. For native desktop actions, keep this process running; if the UI reports that a task is queued but not running, check the startup terminal for authentication or API errors.
