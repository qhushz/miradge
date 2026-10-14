export type LocalCodeResult = {
  output: string;
  durationMs: number;
};

export type LocalCodeFile = {
  name: string;
  content: string;
};

type WorkerReply = {
  id: number;
  ok: boolean;
  output?: string;
  error?: string;
};

type PendingRun = {
  resolve: (result: LocalCodeResult) => void;
  reject: (error: Error) => void;
  startedAt: number;
  timeout: ReturnType<typeof setTimeout>;
};

const PYODIDE_BASE = "https://cdn.jsdelivr.net/pyodide/v314.0.7/full/";
const MAX_CODE_CHARS = 100_000;
const MAX_OUTPUT_CHARS = 24_000;
const pending = new Map<number, PendingRun>();
let worker: Worker | null = null;
let nextId = 1;

const workerSource = String.raw`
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
`;

function resetWorker(reason: Error) {
  worker?.terminate();
  worker = null;
  for (const [id, task] of pending) {
    clearTimeout(task.timeout);
    task.reject(reason);
    pending.delete(id);
  }
}

function getWorker(): Worker {
  if (worker) return worker;
  const blob = new Blob([workerSource], { type: "text/javascript" });
  const objectUrl = URL.createObjectURL(blob);
  try {
    worker = new Worker(objectUrl, { type: "module", name: "miradge-local-code" });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }

  worker.onmessage = (event: MessageEvent<WorkerReply>) => {
    const reply = event.data;
    const task = pending.get(reply?.id);
    if (!task) return;
    pending.delete(reply.id);
    clearTimeout(task.timeout);

    const output = String(reply.output ?? "").slice(0, MAX_OUTPUT_CHARS);
    if (reply.ok) {
      task.resolve({ output: output || "(Executed successfully; no output.)", durationMs: Date.now() - task.startedAt });
    } else {
      task.reject(new Error([output, reply.error ? "Error: " + reply.error : ""].filter(Boolean).join("\n").slice(0, MAX_OUTPUT_CHARS)));
    }
  };

  worker.onerror = (event) => {
    event.preventDefault();
    resetWorker(new Error(event.message || "The local code worker stopped unexpectedly."));
  };

  worker.onmessageerror = () => {
    resetWorker(new Error("MIRADGE could not read the local code worker's result."));
  };

  return worker;
}

export async function runLocalCode(
  languageValue: string,
  source: string,
  files: LocalCodeFile[] = [],
): Promise<LocalCodeResult> {
  const language = languageValue.trim().toLowerCase();
  if (!["python", "javascript", "typescript"].includes(language)) {
    throw new Error("Local execution currently supports Python, JavaScript and TypeScript.");
  }
  if (!source.trim()) throw new Error("Enter code before running it.");
  if (source.length > MAX_CODE_CHARS) throw new Error("Code is too large for the local runner (100,000 characters maximum).");
  if (files.length > 4) throw new Error("Attach no more than four data files per run.");
  const totalFileChars = files.reduce((total, file) => total + file.content.length, 0);
  if (totalFileChars > 1_000_000) throw new Error("Attached data is limited to 1 MB of readable text per run.");

  const safeFiles = files.map((file) => ({
    name: file.name.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120),
    content: file.content,
  })).filter((file) => file.name && file.name !== "." && file.name !== "..");

  let code = source;
  if (language === "typescript") {
    try {
      // TypeScript is a build-time dependency already in MIRADGE. Load it only
      // when requested so JavaScript and Python don't pay its bundle cost.
      const ts = await import("typescript");
      const result = ts.transpile(source, {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.None,
        strict: true,
      });
      if (!result.trim()) throw new Error("TypeScript produced no executable output.");
      code = result;
    } catch (error) {
      throw new Error("TypeScript compile failed: " + (error instanceof Error ? error.message : String(error)));
    }
  }

  const id = nextId++;
  const startedAt = Date.now();
  const timeoutMs = language === "python" ? 60_000 : 12_000;
  return await new Promise<LocalCodeResult>((resolve, reject) => {
    const timeout = setTimeout(() => {
      resetWorker(new Error(
        language === "python"
          ? "Python execution timed out after 60 seconds. The worker was stopped."
          : "Code execution timed out after 12 seconds. The worker was stopped.",
      ));
    }, timeoutMs);
    pending.set(id, { resolve, reject, startedAt, timeout });
    try {
      getWorker().postMessage({ id, language, code, files: safeFiles });
    } catch (error) {
      clearTimeout(timeout);
      pending.delete(id);
      resetWorker(new Error(error instanceof Error ? error.message : "Could not start local code execution."));
    }
  });
}
