# MIRADGE Desktop for Windows

This package creates a Windows installer that bundles the local chat model and the desktop runtime. End users do not need to install Node.js or use PowerShell.

## Local Mode

Local Mode is available without signing in or pairing a device. It supports a safe allowlist of local tasks: opening supported applications and HTTP(S) websites; searching Google, YouTube, or Bing; typing text; pressing keys and shortcuts; clicking/double-clicking screen coordinates; scrolling; capturing a screenshot through Electron's desktop capture API; and creating/listing/reading notes in `Documents\MIRADGE Workspace\Local Notes`. Keyboard, mouse, and scroll actions require explicit confirmation, click coordinates are checked against the active display, and arbitrary shell commands or remote tasks are blocked. The offline chat model is a separate feature and must be downloaded once before it can generate substantive replies without internet access. The current local task interface uses a constrained command parser; it is not yet a general natural-language visual planner that can independently inspect and navigate arbitrary applications.

## Cloud Mode

Cloud Mode is optional and still requires secure device authentication. The current build uses the existing token flow; QR-based authorization is a separate follow-up and is not implemented in this change.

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
- The cloud paired token is stored encrypted using the OS-backed Electron safeStorage facility.
- The desktop app loads no remote content into its privileged renderer; the UI is local HTML with context isolation and a restricted preload bridge.
- A successful installer build is not equivalent to verified end-to-end task execution. Test install, upgrade, uninstall, local offline tasks, cloud pairing, token revocation, and task execution on a clean Windows machine.
- Sign the Windows executable with a code-signing certificate before public launch.
