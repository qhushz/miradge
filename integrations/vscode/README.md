# MIRADGE VS Code companion (early integration)

This extension gives VS Code commands to launch MIRADGE Desktop, run the active Python file in a VS Code terminal, and safely copy selected code or a bounded workspace file list into MIRADGE chat. It does not claim a live private IPC/model bridge yet.

## Install for development
1. Open `integrations/vscode` as a VS Code extension project.
2. Run `npm install -g @vscode/vsce` if you want to package it.
3. Use VS Code's **Run Extension** debug action or package with `vsce package`.
4. Configure `miradge.desktopExecutable` to your installed MIRADGE executable path.

Python runs inside VS Code's terminal using the user's selected/local Python installation. Workspace file context excludes common dependency/build directories and caps listing at 100 files. The extension does not read secrets or send project files to a server automatically.
