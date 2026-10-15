# MIRADGE Local Agent

This is the first real execution layer for MIRADGE.

- MIRADGE Cloud stores authenticated tasks.
- The local agent polls the task queue.
- The Chrome extension is the sole executor for browser tasks in `chrome-extension/`.
- The local process claims only desktop and code tasks, so it cannot race the extension for browser work.
- Desktop tasks use a small allowlisted native-action bridge.
- Code tasks can run approved shell commands in a configured workspace.
- The agent never contains MIRADGE provider API keys.

## Desktop actions

## Code actions

`shell` runs an approved command with a 60-second timeout. `tgpt` invokes the locally installed `tgpt` CLI and returns its output without executing that output.

Install `tgpt` separately if you want the local adapter. The official project documents Windows installation and package-manager options: https://github.com/aandrew-me/tgpt.

## Desktop actions

`open_app` (Chrome, Notepad, Calculator, Explorer), `type`, `press`, `click`, `screenshot`.

Critical actions such as payments, OTPs, credentials, sending messages, bookings, CAPTCHA handling, and destructive file operations are intentionally not exposed by this first runtime.

## Run

From the `agent` directory:

```bash
npm install
```

PowerShell:

```powershell
$env:MIRADGE_URL="https://your-miradge-domain"
$env:MIRADGE_SESSION_TOKEN="your_authenticated_session_token"
$env:MIRADGE_CODE_WORKSPACE="C:\\path\\to\\your\\repo"
npm start
```

For MIRADGE CODE, set MIRADGE_CODE_WORKSPACE to the local repository directory that the coding agent is allowed to inspect and modify. Code shell commands are executed from that workspace; the agent does not use arbitrary command working directories.

The task API now also accepts the short-lived token returned by the MIRADGE device-pairing endpoint. The manual session-token bridge remains supported while the pairing UI is being finished.