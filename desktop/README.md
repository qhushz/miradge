# MIRADGE Desktop for Windows

This package creates a Windows installer that bundles the local chat model and the desktop runtime. End users do not need to install Node.js or use PowerShell.

## Local-first startup

MIRADGE Desktop starts directly into its always-on-top floating local assistant. The full desktop workspace is created hidden and opens only when the user chooses the workspace control or tray menu. A saved Cloud Mode credential is never used to start the cloud task receiver automatically; cloud polling starts only after the user explicitly starts Cloud Mode. Local chat and local actions do not require email sign-in, account authentication, or device pairing.

## Local Mode

Local Mode is available without signing in or pairing a device. It supports a safe allowlist of local tasks: opening supported applications and HTTP(S) websites; searching Google, YouTube, or Bing; typing text; pressing keys and shortcuts; clicking/double-clicking screen coordinates; scrolling; capturing a screenshot through Electron's desktop capture API; and creating/listing/reading notes in `Documents\MIRADGE Workspace\Local Notes`. Keyboard, mouse, and scroll actions require explicit confirmation, click coordinates are checked against the active display, and arbitrary shell commands or remote tasks are blocked. The offline chat model is a separate feature and must be downloaded once before it can generate substantive replies without internet access. The floating assistant and Local Chat workspace both expose the same download and verification flow, so users can install the model without opening a separate pairing screen. The current local task interface uses a constrained command parser; it is not yet a general natural-language visual planner that can independently inspect and navigate arbitrary applications. The floating notch offers Command, Dictate, and Write modes: Dictate uses Chromium speech recognition and may require internet; Write uses the installed local model to prepare an editable draft, then asks for confirmation before typing into the focused app.

## Cloud Mode

Cloud Mode is optional. Sign in from the desktop workspace using the same MIRADGE account as the website (Google or email and password, including authenticator-app or phone MFA). The browser returns a short-lived, single-use authorization code to the desktop app. The code is bound to a PKCE challenge; the verifier remains encrypted in Electron safeStorage and is required to exchange the code, protecting against another application intercepting the custom URL scheme. The server then issues a device-scoped credential. That credential is also stored with Electron safeStorage and can be revoked by signing out or from the MIRADGE Agent devices page. Users never copy or paste pairing tokens.

Local Mode and Local Chat remain available without signing in. Cloud Mode is only for account-backed tasks; it is not required to use the floating assistant for offline chat or local actions.

## Build

On Windows with Node.js 24 installed:

```powershell
npm install
npm test
npm run dist
```

The NSIS installer is written to `dist/`. GitHub Actions builds it on Windows; tagged releases named `desktop-vX.Y.Z` publish the installer asset.

## Security notes

- Google OAuth client secrets and model-provider keys are never included in the installer.
- The automatically issued, device-scoped Cloud credential is stored encrypted using the OS-backed Electron safeStorage facility.
- The desktop app loads no remote content into its privileged renderer; the UI is local HTML with context isolation and a restricted preload bridge.
- A successful installer build is not equivalent to verified end-to-end task execution. Test install, upgrade, uninstall, local offline tasks, account sign-in, device revocation, and task execution on a clean Windows machine.
- Sign the Windows executable with a code-signing certificate before public launch.
