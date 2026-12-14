import type { Fs, Runner, RunResult } from "./sandbox-shell";

const WORKER_URL = "/miradge-sandbox-worker.js?v=2026-12-14-1";
type Pending = { resolve: (r: RunResult) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> };

export function createBrowserRunner(): Runner & { reset(): void } {
  let worker: Worker | null = null;
  let id = 1;
  let warm = false;
  const pending = new Map<number, Pending>();

  function reset(reason = new Error("Stopped.")) {
    worker?.terminate();
    worker = null;
    warm = false;
    for (const [k, p] of pending) { clearTimeout(p.timer); p.reject(reason); pending.delete(k); }
  }

  function get(): Worker {
    if (worker) return worker;
    worker = new Worker(WORKER_URL, { type: "module", name: "miradge-sandbox" });
    worker.onmessage = (e: MessageEvent) => {
      const m = e.data as { id?: number; ok?: boolean; error?: string; output?: string; files?: Fs };
      if (typeof m?.id !== "number") return;
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      clearTimeout(p.timer);
      warm = true;
      if (m.ok) p.resolve({ output: m.output ?? "", files: m.files, error: m.error });
      else p.reject(new Error(m.error || "The sandbox failed."));
    };
    worker.onerror = (e) => { e.preventDefault(); reset(new Error("The sandbox couldn't start. Check your connection (Python downloads once) and try again.")); };
    return worker;
  }

  function call(payload: Record<string, unknown>, ms: number): Promise<RunResult> {
    return new Promise((resolve, reject) => {
      const myId = id++;
      // First Python start downloads the runtime, so allow much longer than a normal run.
      const timer = setTimeout(() => reset(new Error(`Timed out after ${Math.round(ms / 1000)} seconds. The sandbox was restarted.`)), warm ? ms : ms + 120_000);
      pending.set(myId, { resolve, reject, timer });
      try { get().postMessage({ id: myId, ...payload }); } catch (e) { clearTimeout(timer); pending.delete(myId); reject(e instanceof Error ? e : new Error("Couldn't start the sandbox.")); }
    });
  }

  return {
    python: (a) => call({ op: "python", ...a }, 60_000),
    javascript: (a) => call({ op: "javascript", ...a }, 15_000),
    pip: async (packages) => (await call({ op: "pip", packages }, 90_000)).output,
    reset: () => reset(),
  };
}
