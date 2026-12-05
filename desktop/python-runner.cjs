const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const MAX_OUTPUT = 12000;
const DEFAULT_TIMEOUT_MS = 30000;
const ALLOWED_LAUNCHERS = new Set(["python", "python3", "py", "python.exe", "python3.exe", "py.exe"]);

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative === "" || (!relative.startsWith(".."+path.sep) && relative !== ".." && !path.isAbsolute(relative));
}

function resolveWorkspaceFile(workspace, file) {
  const root = path.resolve(workspace);
  const target = path.resolve(root, String(file || ""));
  if (!inside(root, target)) throw new Error("Python files must stay inside the selected MIRADGE project workspace.");
  const stat = fs.lstatSync(target);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Only regular project files can be run; symbolic links are blocked.");
  const realRoot = fs.realpathSync(root);
  const realTarget = fs.realpathSync(target);
  if (!inside(realRoot, realTarget)) throw new Error("The Python file resolves outside the selected workspace.");
  if (path.extname(target).toLowerCase() !== ".py") throw new Error("Only .py project files are supported by this runner.");
  return realTarget;
}

function runPython({ workspace, file, launcher = "python", args = [], timeoutMs = DEFAULT_TIMEOUT_MS, signal, onOutput = () => {} }) {
  if (!ALLOWED_LAUNCHERS.has(String(launcher).toLowerCase())) throw new Error("Choose a Python launcher (python, python3, or py); arbitrary shell commands are blocked.");
  if (!Array.isArray(args) || args.length > 32 || args.some(value => typeof value !== "string" || value.length > 500)) throw new Error("Python arguments must be up to 32 short strings.");
  const script = resolveWorkspaceFile(workspace, file);
  const boundedTimeout = Math.max(1000, Math.min(120000, Number(timeoutMs) || DEFAULT_TIMEOUT_MS));
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("Python run cancelled before start."));
    const child = spawn(launcher, [script, ...args], { cwd: path.resolve(workspace), windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"] });
    let output = "", errorOutput = "", settled = false;
    const append = (current, chunk) => {
      const next = current + chunk.toString();
      return next.length > MAX_OUTPUT ? next.slice(-MAX_OUTPUT) : next;
    };
    const finish = (err, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (err) reject(err); else resolve(result);
    };
    const abort = () => { child.kill(); finish(new Error("Python run cancelled.")); };
    const timer = setTimeout(() => { child.kill(); finish(new Error("Python process timed out after " + boundedTimeout + " ms.")); }, boundedTimeout);
    signal?.addEventListener("abort", abort, { once: true });
    child.stdout.on("data", chunk => { output = append(output, chunk); onOutput({ stream: "stdout", text: chunk.toString().slice(0, 2000) }); });
    child.stderr.on("data", chunk => { errorOutput = append(errorOutput, chunk); onOutput({ stream: "stderr", text: chunk.toString().slice(0, 2000) }); });
    child.on("error", error => finish(new Error("Could not launch Python. Check that Python is installed and selected: " + error.message)));
    child.on("close", (code, closeSignal) => finish(null, { ok: code === 0, exitCode: code, signal: closeSignal, stdout: output, stderr: errorOutput, file: path.relative(workspace, script) }));
  });
}

module.exports = { runPython, resolveWorkspaceFile, DEFAULT_TIMEOUT_MS, MAX_OUTPUT };
