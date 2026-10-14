// Bump this marker when changing worker behavior so the client can detect stale deployments.
const MIRADGE_WORKER_BUILD = "2026-10-14.2";
const PYODIDE_BASE = "https://cdn.jsdelivr.net/pyodide/v314.0.7/full/";
const MAX_OUTPUT_CHARS = 24000;
let pyodidePromise;
const NativeAsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

function stringify(value) {
  if (typeof value === "string") return value;
  try {
    if (value === undefined) return "undefined";
    if (value === null) return "null";
    if (typeof value === "object") return JSON.stringify(value, null, 2);
    return String(value);
  } catch {
    return String(value);
  }
}

function makeConsole(logs) {
  const write = (...values) => {
    if (logs.join("\n").length >= MAX_OUTPUT_CHARS) return;
    logs.push(values.map(stringify).join(" ").slice(0, MAX_OUTPUT_CHARS));
  };
  return {
    log: write, info: write, debug: write, warn: (...values) => write("Warning:", ...values),
    error: (...values) => write("Error:", ...values),
    table: (value) => write(stringify(value)),
    clear: () => { logs.length = 0; },
    time: () => {}, timeEnd: () => {}, group: () => {}, groupEnd: () => {},
  };
}

async function getPyodide() {
  if (!pyodidePromise) {
    pyodidePromise = (async () => {
      const { loadPyodide } = await import(PYODIDE_BASE + "pyodide.mjs");
      return await loadPyodide({ indexURL: PYODIDE_BASE });
    })();
  }
  return await pyodidePromise;
}

function blockNetwork() {
  const originals = {
    fetch: self.fetch,
    XMLHttpRequest: self.XMLHttpRequest,
    WebSocket: self.WebSocket,
    EventSource: self.EventSource,
  };
  const denied = () => Promise.reject(new Error("Network access is disabled in local code execution."));
  try { self.fetch = denied; } catch {}
  try { self.XMLHttpRequest = undefined; } catch {}
  try { self.WebSocket = undefined; } catch {}
  try { self.EventSource = undefined; } catch {}
  return () => {
    try { self.fetch = originals.fetch; } catch {}
    try { self.XMLHttpRequest = originals.XMLHttpRequest; } catch {}
    try { self.WebSocket = originals.WebSocket; } catch {}
    try { self.EventSource = originals.EventSource; } catch {}
  };
}

self.onmessage = async (event) => {
  const { id, language, code, files = [] } = event.data || {};
  const logs = [];
  let restoreNetwork = null;
  const priorConsole = self.console;
  const localConsole = makeConsole(logs);
  try {
    if (language === "python") {
      const pyodide = await getPyodide();
      // Fetch any supported packages referenced by the code before blocking
      // network access during execution.
      await pyodide.loadPackagesFromImports(code);
      // Uploads are virtual files inside the WebAssembly filesystem. Paths are
      // sanitized in the page and re-sanitized here before writing.
      pyodide.FS.mkdirTree("/home/pyodide");
      pyodide.FS.chdir("/home/pyodide");
      for (const file of files) {
        const safeName = String(file?.name ?? "").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120);
        if (!safeName || safeName === "." || safeName === "..") continue;
        pyodide.FS.writeFile("/home/pyodide/" + safeName, String(file?.content ?? ""));
      }
      pyodide.setStdout({ batched: (line) => localConsole.log(line) });
      pyodide.setStderr({ batched: (line) => localConsole.error(line) });
      restoreNetwork = blockNetwork();

      // Fresh globals for each run prevent variables from leaking between users'
      // successive scripts while keeping the Python runtime itself warm.
      const globals = pyodide.toPy({});
      try {
        const result = await pyodide.runPythonAsync(code, { globals });
        if (result !== undefined && result !== null) {
          const rendered = stringify(result);
          if (rendered && rendered !== "None" && rendered !== "undefined") localConsole.log(rendered);
          if (result && typeof result.destroy === "function") result.destroy();
        }
      } finally {
        if (globals && typeof globals.destroy === "function") globals.destroy();
      }
    } else {
      restoreNetwork = blockNetwork();
      self.console = localConsole;
      const fileMap = Object.fromEntries(files.map((file) => [
        String(file?.name ?? ""),
        String(file?.content ?? ""),
      ]));
      const fn = new NativeAsyncFunction(
        "console",
        "print",
        "input",
        "files",
        code,
      );
      const result = await fn(
        localConsole,
        (...values) => localConsole.log(...values),
        () => { throw new Error("Interactive input is not supported by the local runner yet."); },
        fileMap,
      );
      if (result !== undefined) localConsole.log("=>", result);
    }

    const output = logs.join("\n").slice(0, MAX_OUTPUT_CHARS);
    self.postMessage({ id, ok: true, output: output || "(Executed successfully; no output.)" });
  } catch (error) {
    const detail = error && typeof error === "object" && "message" in error
      ? String(error.message)
      : String(error);
    self.postMessage({
      id,
      ok: false,
      output: logs.join("\n").slice(0, MAX_OUTPUT_CHARS),
      error: detail.slice(0, 6000),
    });
  } finally {
    if (restoreNetwork) restoreNetwork();
    self.console = priorConsole;
  }
};

// The main thread listens for this handshake before accepting execution results.
self.postMessage({ type: "ready", version: MIRADGE_WORKER_BUILD });
