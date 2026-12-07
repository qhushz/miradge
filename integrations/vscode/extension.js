const vscode = require("vscode");
const path = require("node:path");
const fs = require("node:fs");

function activate(context) {
  const output = vscode.window.createOutputChannel("MIRADGE");
  context.subscriptions.push(output);
  const register = (id, fn) => context.subscriptions.push(vscode.commands.registerCommand(id, fn));

  register("miradge.openDesktop", async () => {
    const config = vscode.workspace.getConfiguration("miradge");
    const executable = config.get("desktopExecutable", "");
    if (executable && fs.existsSync(executable)) {
      const terminal = vscode.window.createTerminal({ name: "MIRADGE Desktop" });
      terminal.sendText('Start-Process -FilePath "' + executable.replace(/"/g, '""') + '"');
      terminal.show();
      vscode.window.showInformationMessage("Launching MIRADGE Desktop.");
    } else {
      await vscode.env.openExternal(vscode.Uri.parse("https://miradge.in/agent"));
      vscode.window.showInformationMessage("Opened MIRADGE. Set miradge.desktopExecutable to your installed app path to launch locally.");
    }
  });

  register("miradge.runPython", async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || path.extname(editor.document.fileName).toLowerCase() !== ".py") {
      vscode.window.showWarningMessage("Open a Python (.py) file first."); return;
    }
    if (editor.document.isDirty) await editor.document.save();
    const terminal = vscode.window.createTerminal({ name: "MIRADGE · Python", cwd: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || path.dirname(editor.document.fileName) });
    const file = editor.document.fileName.replace(/"/g, '""');
    terminal.sendText('python "' + file + '"');
    terminal.show();
    output.appendLine("Run requested: " + editor.document.fileName);
  });

  register("miradge.explainSelection", async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const text = editor.document.getText(editor.selection);
    if (!text.trim()) { vscode.window.showWarningMessage("Select code or text first."); return; }
    await vscode.env.clipboard.writeText("Please explain, debug, or improve this selected code. Do not change files without asking.\n\nFile: " + editor.document.fileName + "\n\n" + text);
    vscode.window.showInformationMessage("Selected code context copied. Paste it into MIRADGE chat.");
  });

  register("miradge.copyWorkspaceContext", async () => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) { vscode.window.showWarningMessage("Open a project folder first."); return; }
    const files = await vscode.workspace.findFiles("**/*", "**/{node_modules,.git,dist,build,.venv,venv}/**", 100);
    const list = files.map(file => vscode.workspace.asRelativePath(file)).join("\n");
    const prompt = "I am working in this VS Code project. Use this file list as context; ask me to share file contents when needed, and don't claim files were changed unless you actually changed them.\nWorkspace: " + folder.uri.fsPath + "\nFiles (first 100):\n" + list;
    await vscode.env.clipboard.writeText(prompt);
    vscode.window.showInformationMessage("Workspace file context copied to clipboard. Paste into MIRADGE.");
  });
}
function deactivate() {}
module.exports = { activate, deactivate };
