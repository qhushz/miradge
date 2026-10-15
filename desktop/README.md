# MIRADGE Desktop for Windows

This package creates a Windows installer that bundles a Node runtime and the existing MIRADGE local-agent source. End users do not need to install Node.js or use PowerShell.

## Build

On Windows with Node.js 24 installed:

```powershell
npm install
npm run dist
```

The NSIS installer is written to `dist/`. GitHub Actions builds it on Windows; tagged releases named `desktop-vX.Y.Z` publish the installer asset.

## Pairing

1. Install and launch MIRADGE Desktop.
2. Sign in at miradge.in in the default browser.
3. Open the pairing page, create a paired-agent token, and paste it into the desktop app.
4. The app encrypts the token with Electron safeStorage, starts the local agent, and launches it automatically on Windows login.

## Security notes

- Google OAuth client secrets and model-provider keys are never included in the installer.
- The paired token is stored encrypted using the OS-backed Electron safeStorage facility.
- The desktop app loads no remote content into its privileged renderer; the UI is local HTML with context isolation and a restricted preload bridge.
- The current local agent only exposes the allowlisted actions documented in `../agent/README.md`. A successful installer build is not equivalent to verified end-to-end task execution.
- Before public launch, sign the Windows executable with a code-signing certificate and test install, upgrade, uninstall, pairing, token revocation, and task execution on a clean Windows machine.
