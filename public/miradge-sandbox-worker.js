// MIRADGE Sandbox worker. Runs Python (Pyodide/WebAssembly) and JavaScript against a virtual
// filesystem snapshot sent from the page, and returns the files as they are afterwards.
// User code runs with network access disabled; only `pip install` may fetch packages.
const SANDBOX_BUILD = "2026-12-14.1";
const PYODIDE_BASE = "https://cdn.jsdelivr.net/pyodide/v314.0.7/full/";
const MAX_OUTPUT = 24000;
const MAX_FILE = 1000000;
const ROOT = "/sandbox";
let pyodidePromise;

async function getPyodide() {
  if (!pyodidePromise) {
    pyodidePromise = (async () => {
      if (self.__pyodideLoader) return await self.__pyodideLoader();
      const { loadPyodide } = await import(PYODIDE_BASE + "pyodide.mjs");
      return await loadPyodide({ indexURL: PYODIDE_BASE });
    })();
  }
  return await pyodidePromise;
}

function blockNetwork() {
  const saved = { fetch: self.fetch, XMLHttpRequest: self.XMLHttpRequest, WebSocket: self.WebSocket };
  try { self.fetch = () => Promise.reject(new Error("Network access is disabled while code runs in the sandbox.")); } catch {}
  try { self.XMLHttpRequest = undefined; } catch {}
  try { self.WebSocket = undefined; } catch {}
  return () => { try { self.fetch = saved.fetch; } catch {} try { self.XMLHttpRequest = saved.XMLHttpRequest; } catch {} try { self.WebSocket = saved.WebSocket; } catch {} };
}

function clean(py, path) {
  let stat;
  try { stat = py.FS.stat(path); } catch { return; }
  if (py.FS.isDir(stat.mode)) {
    for (const name of py.FS.readdir(path)) if (name !== "." && name !== "..") clean(py, path + "/" + name);
    if (path !== ROOT) try { py.FS.rmdir(path); } catch {}
  } else py.FS.unlink(path);
}

function mount(py, fs) {
  clean(py, ROOT);
  try { py.FS.mkdir(ROOT); } catch {}
  for (const [path, content] of Object.entries(fs)) {
    if (path.endsWith("/")) { py.FS.mkdirTree(ROOT + path.replace(/\/$/, "")); continue; }
    const dir = ROOT + path.slice(0, path.lastIndexOf("/"));
    if (dir !== ROOT) py.FS.mkdirTree(dir);
    py.FS.writeFile(ROOT + path, content);
  }
}

function collect(py, dir = ROOT, out = {}) {
  for (const name of py.FS.readdir(dir)) {
    if (name === "." || name === "..") continue;
    const full = dir + "/" + name;
    const st = py.FS.stat(full);
    const virtual = full.slice(ROOT.length);
    if (py.FS.isDir(st.mode)) { const before = Object.keys(out).length; collect(py, full, out); if (Object.keys(out).length === before) out[virtual + "/"] = ""; }
    else if (st.size <= MAX_FILE) {
      try { out[virtual] = new TextDecoder("utf-8", { fatal: true }).decode(py.FS.readFile(full)); } catch { /* skip binary files */ }
    }
  }
  return out;
}

async function runPython(msg) {
  const py = await getPyodide();
  mount(py, msg.fs || {});
  const logs = [];
  const push = (line) => { if (logs.join("\n").length < MAX_OUTPUT) logs.push(String(line)); };
  py.setStdout({ batched: push });
  py.setStderr({ batched: push });
  const restore = blockNetwork();
  let error = "";
  try {
    py.FS.chdir(ROOT + (msg.cwd || "/"));
    await py.loadPackagesFromImports(msg.code ?? (msg.file ? py.FS.readFile(ROOT + msg.file, { encoding: "utf8" }) : ""));
    if (msg.file) {
      py.globals.set("__sandbox_file", ROOT + msg.file);
      await py.runPythonAsync("import runpy, sys\nsys.argv=[__sandbox_file]\nrunpy.run_path(__sandbox_file, run_name='__main__')");
    } else {
      await py.runPythonAsync(msg.code);
    }
  } catch (e) {
    error = String(e && e.message || e).split("\n").filter((l) => !/pyodide|_pyodide|runpy|CodeRunner|coroutine = eval|^\s*\^+\s*$/.test(l)).slice(-14).join("\n").split(ROOT).join("");
  } finally {
    restore();
    try { py.FS.chdir("/"); } catch {}
  }
  return { output: logs.join("\n").split(ROOT).join("").slice(0, MAX_OUTPUT), error, files: collect(py) };
}

async function runJavascript(msg) {
  const fs = { ...(msg.fs || {}) };
  const logs = [];
  const write = (...v) => { if (logs.join("\n").length < MAX_OUTPUT) logs.push(v.map((x) => typeof x === "string" ? x : (() => { try { return JSON.stringify(x, null, 2); } catch { return String(x); } })()).join(" ")); };
  const consoleShim = { log: write, info: write, debug: write, warn: (...v) => write("Warning:", ...v), error: (...v) => write("Error:", ...v) };
  const abs = (p) => (p.startsWith("/") ? p : (msg.cwd || "/") + "/" + p).replace(/\/+/g, "/");
  const fsShim = {
    readFileSync: (p) => { const k = abs(p); if (!(k in fs)) throw new Error("ENOENT: no such file " + p); return fs[k]; },
    writeFileSync: (p, d) => { fs[abs(p)] = String(d); },
    existsSync: (p) => abs(p) in fs,
    readdirSync: (p) => { const d = abs(p).replace(/\/$/, "") + "/"; return [...new Set(Object.keys(fs).filter((k) => k.startsWith(d)).map((k) => k.slice(d.length).split("/")[0]))]; },
  };
  const code = msg.code ?? fs[msg.file] ?? "";
  const restore = blockNetwork();
  let error = "";
  try {
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    await new AsyncFunction("console", "fs", code)(consoleShim, fsShim);
  } catch (e) { error = String(e && e.message || e); }
  finally { restore(); }
  return { output: logs.join("\n").slice(0, MAX_OUTPUT), error, files: fs };
}

async function pipInstall(msg) {
  const py = await getPyodide();
  await py.loadPackage("micropip");
  const micropip = py.pyimport("micropip");
  const done = [];
  for (const name of msg.packages || []) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,60}(==[A-Za-z0-9._-]+)?$/.test(name)) throw new Error("Invalid package name: " + name);
    await micropip.install(name);
    done.push(name);
  }
  return { output: "Installed: " + done.join(", ") + " (pure-Python and Pyodide packages only)" };
}

async function handle(msg) {
  if (msg.op === "python") return await runPython(msg);
  if (msg.op === "javascript") return await runJavascript(msg);
  if (msg.op === "pip") return await pipInstall(msg);
  throw new Error("Unknown operation");
}

self.__miradgeSandbox = { handle, build: SANDBOX_BUILD };
self.onmessage = async (event) => {
  const msg = event.data || {};
  try { self.postMessage({ id: msg.id, ok: true, ...(await handle(msg)) }); }
  catch (e) { self.postMessage({ id: msg.id, ok: false, error: String(e && e.message || e) }); }
};
self.postMessage({ type: "ready", build: SANDBOX_BUILD });
