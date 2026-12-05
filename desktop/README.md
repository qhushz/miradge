# MIRADGE Desktop for Windows

This package creates a Windows installer that bundles the local chat model and the desktop runtime. End users do not need to install Node.js or use PowerShell.

## Local-first startup

MIRADGE Desktop opens directly into the always-on-top floating local assistant. The full desktop workspace stays hidden until the user opens it from the assistant or tray. A saved Cloud Mode credential is not used to start cloud polling automatically; Cloud Mode starts only after an explicit user action. Local chat and supported local actions do not require email sign-in or device pairing. The assistant's eyes track the operating-system cursor across the desktop. The desktop package includes an offline voice worker built into the Windows installer. The first-time setup downloads a local English speech model and a Vosk wake-word model (about 190 MB combined). After setup, hold Right Ctrl to capture a local voice command, hold Right Alt to dictate into the focused Windows application, or explicitly enable the Hey MIRADGE wake phrase. A nine-screen first-run tour explains the local modes, privacy controls and shortcuts. The teleprompter uses the Vosk model to follow spoken script words and scroll the current line into view. The wake-word listener is opt-in; it uses the microphone continuously only while enabled. Speech audio is processed on-device and is not sent to a speech API.

## Local Mode

Local Mode is available without signing in or pairing a device. It supports a safe allowlist of local tasks: opening supported applications and HTTP(S) websites; searching Google, YouTube, or Bing; typing text; pressing keys and shortcuts; clicking/double-clicking screen coordinates; scrolling; capturing a screenshot through Electron's desktop capture API; and creating/listing/reading notes in `Documents\MIRADGE Workspace\Local Notes`. Keyboard, mouse, and scroll actions require explicit confirmation, click coordinates are checked against the active display, and arbitrary shell commands or remote tasks are blocked. The offline chat model is a separate feature and must be downloaded once before it can generate substantive replies without internet access. The floating assistant and Local Chat workspace both expose the same download and verification flow, so users can install the model without opening a separate pairing screen. The current local task interface uses a constrained command parser; it is not yet a general natural-language visual planner that can independently inspect and navigate arbitrary applications. The floating notch offers Command, Dictate, and Write modes. Dictate uses the local faster-whisper model; Write uses the installed local language model to prepare an editable draft, then asks for confirmation before typing into the focused app. Screen capture can produce a local screenshot, but screenshot-to-vision reasoning is not yet connected to the local chat model.

## Local Project Workspace

The offline local task parser also supports a small project-file workspace at `Documents\\MIRADGE Workspace\\Projects`:
- `workspace list files` lists up to 100 regular files in the workspace root.
- `workspace read file filename.ext` reads a regular file up to 1 MB.
- `workspace create file filename.ext with your content` creates a new file and requires the Local Mode confirmation step.

These file operations are limited to the workspace root (no traversal or arbitrary folder access). Reads reject symbolic links and resolved paths outside the workspace. Creation uses exclusive mode and will not overwrite an existing file. This is still a bounded local workspace, not a self-directed coding agent. Local Mode now also supports `run python file hello.py` after preview/explicit confirmation: it launches the selected `.py` file with `shell:false`, confines the script to the Projects workspace (including realpath/symlink checks), caps stdout/stderr, and kills the process on timeout. Python must already be installed on the user's PC. It does not yet autonomously edit files, inspect diagnostics, iterate model-generated patches, or connect to VS Code.

## Cloud Mode

Cloud Mode is optional. Sign in from the desktop workspace using the same MIRADGE account as the website (Google or email and password, including authenticator-app or phone MFA). The browser returns a short-lived, single-use authorization code to the desktop app. The code is bound to a PKCE challenge; the verifier remains encrypted in Electron safeStorage and is required to exchange the code, protecting against another application intercepting the custom URL scheme. The server then issues a device-scoped credential. That credential is also stored with Electron safeStorage and can be revoked by signing out or from the MIRADGE Agent devices page. Users never copy or paste pairing tokens.

Local Mode and Local Chat remain available without signing in. Cloud Mode is only for account-backed tasks; it is not required to use the floating assistant for offline chat or local actions.

## Build

On a Windows build machine with Node.js 24 and Python 3.11 installed:

```powershell
npm install
python -m pip install -r voice/requirements.txt pyinstaller
python -m unittest discover -s voice -p test_worker.py
npm run build:voice
npm test
npm run dist
```

The NSIS installer is written to `dist/`. End users do not need to install Python or Node.js. GitHub Actions builds the installer and runs offline-voice dependency smoke checks on Windows.

## Security notes

- Google OAuth client secrets and model-provider keys are never included in the installer.
- The automatically issued, device-scoped Cloud credential is stored encrypted using the OS-backed Electron safeStorage facility.
- The desktop app loads no remote content into its privileged renderer; the UI is local HTML with context isolation and a restricted preload bridge.
- A successful installer build is not equivalent to verified end-to-end task execution. Test install, upgrade, uninstall, local offline tasks, account sign-in, device revocation, and task execution on a clean Windows machine.
- Sign the Windows executable with a code-signing certificate before public launch.


## Agent runtime foundation

The new bounded runtime in `agent-runtime.cjs` validates structured plans, dispatches only registered tools, clips observations, reports progress, checks cancellation between steps, and asks for approval before sensitive tool execution. It is a reusable engine foundation; it is not yet wired to the local/cloud model planner or a full UI task timeline. The Python runner is wired into the existing Local Mode confirmation flow and has workspace and symlink safety tests.


## Local voice response output

Desktop exposes `voiceSpeak(text)` and `voiceStopSpeaking()` through its restricted preload API. On Windows, this uses the built-in System.Speech synthesizer (no model download or cloud request), passes user text as base64 data to an encoded PowerShell command rather than interpolating it into a shell script, and limits each utterance to 3,000 characters. Speech can be stopped by the user. This is a local TTS building block; it is not yet an always-on full-duplex voice-call UI or automatic response playback after every wake-word transcript.


Local Mode now supports an explicit-confirmation exact-match edit for a regular file at the top level of MIRADGE Workspace / Projects. It requires the target snippet to occur exactly once, saves the original under `.miradge-backups`, writes through a temporary file, and exposes `workspace undo last edit` to restore the latest backup. It is intentionally not a general AI patching loop yet: the user supplies the old/new snippet, and edits are not automatically generated from model reasoning.


## Wake-word to spoken assistant loop

When the user enables the existing opt-in `Hey MIRADGE` listener, the local wake recognizer starts a short command capture. A command transcript is routed through the local voice task router. Supported low-risk local commands (for example, opening an allowlisted app/site, listing or reading workspace files, and creating a note) are executed immediately. Actions marked sensitive by the local command parser (for example, running Python, typing into the focused app, or editing a project file) are held as a pending task and require the user to say “confirm” or “cancel” in the next wake-word turn. Unknown requests go to LocalAI chat. Results and errors are spoken through Windows System.Speech and emitted to the local UI. The wake listener pauses while the assistant speaks and resumes afterward to avoid triggering on its own audio. No voice transcript or response is sent to MIRADGE cloud by this loop. This is wake → command → execute/confirm → speak → listen again; it is not full-duplex interruption while the assistant is talking.


### Voice task execution

The local voice router is packaged with the desktop app and covered by unit tests. It calls the same bounded `LocalAgent` command parser and executor used by the desktop's local task controls; it does not create a second privileged automation path. Only commands recognized by the allowlisted local parser can run. Multi-step commands may use the explicit word `then` and are limited to six steps. If any step requires confirmation, the entire sequence waits for a spoken `confirm` or `cancel`. The current behavior is deterministic command automation, not Hermes-level model planning or arbitrary natural-language computer use.
