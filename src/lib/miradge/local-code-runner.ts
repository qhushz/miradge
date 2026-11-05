export type LocalCodeResult = {
  output: string;
  durationMs: number;
};

export type LocalCodeFile = {
  name: string;
  content: string;
};

type WorkerReply = {
  type?: "ready";
  version?: string;
  id?: number;
  ok?: boolean;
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
const WORKER_BUILD = "2026-10-14.2";
const WORKER_ASSET_PATH = "/miradge-local-code-worker.js?v=2026-10-14-2";
const WORKER_ASSET_MARKER = 'const MIRADGE_WORKER_BUILD = "' + WORKER_BUILD + '";';
const MAX_CODE_CHARS = 100_000;
const MAX_OUTPUT_CHARS = 24_000;
const pending = new Map<number, PendingRun>();
let worker: Worker | null = null;
let nextId = 1;
let workerAssetCheck: Promise<void> | null = null;

async function verifyWorkerAsset(): Promise<void> {
  if (!workerAssetCheck) {
    workerAssetCheck = (async () => {
      const response = await fetch(WORKER_ASSET_PATH, { cache: "no-store" });
      if (!response.ok) {
        throw new Error(
          "MIRADGE could not load its Data Analysis worker (HTTP " + response.status +
          "). The latest deployment may be missing a static worker file. Wait for Vercel to finish deploying, then hard-refresh MIRADGE.",
        );
      }
      const contentType = response.headers.get("content-type") ?? "";
      if (contentType.includes("text/html")) {
        throw new Error(
          "MIRADGE received an HTML page instead of its Data Analysis worker. The live deployment is serving an outdated or missing worker asset. Wait for deployment to finish, then hard-refresh MIRADGE.",
        );
      }
      const source = await response.text();
      if (!source.includes(WORKER_ASSET_MARKER) || !source.includes("self.onmessage")) {
        throw new Error(
          "MIRADGE's Data Analysis worker asset is outdated or incomplete. The page and worker deployment versions do not match; hard-refresh after the latest deployment finishes.",
        );
      }
    })().catch((error) => {
      workerAssetCheck = null;
      throw error instanceof Error
        ? error
        : new Error("MIRADGE could not verify the Data Analysis worker asset. Check the connection and reload.");
    });
  }
  return workerAssetCheck;
}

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
  // Load a real same-origin worker file instead of a blob URL. The versioned
  // query avoids a stale cached worker being paired with a newer app bundle.
  worker = new Worker(new URL(WORKER_ASSET_PATH, window.location.origin), {
    type: "module",
    name: "miradge-local-code",
  });

  worker.onmessage = (event: MessageEvent<WorkerReply>) => {
    const reply = event.data;
    if (reply?.type === "ready") {
      if (reply.version !== WORKER_BUILD) {
        resetWorker(new Error("MIRADGE loaded an outdated Data Analysis worker. Refresh the app after deployment."));
      }
      return;
    }
    const replyId = typeof reply?.id === "number" ? reply.id : -1;
    const task = pending.get(replyId);
    if (!task) return;
    pending.delete(replyId);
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
    const detail = event.message
      ? ` ${event.message}${event.filename ? ` (${event.filename}:${event.lineno ?? 0}:${event.colno ?? 0})` : ""}`
      : "";
    resetWorker(new Error(
      "MIRADGE's Data Analysis worker failed to start. " +
      (detail.trim() || "The browser blocked or could not download the worker script.") +
      " Confirm the page was hard-refreshed after the latest deployment; if this persists, check the browser's worker/CSP errors.",
    ));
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

  // Verify the exact worker build is reachable before posting code to it.
  // This converts stale HTML rewrites / missing assets into actionable errors.
  await verifyWorkerAsset();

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
