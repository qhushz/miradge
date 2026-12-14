import { safePath, type Files } from "./studio-project.ts";

export type SandboxPlan = { files: Files; commands: string[]; note: string; done: boolean };

/** Parses the model's reply: `=== FILE: p ===` blocks, `=== RUN ===` command lines, `=== NOTE ===`, `=== DONE ===`. */
export function parseSandboxPlan(text: string): SandboxPlan {
  const files: Files = {};
  const commands: string[] = [];
  let note = "";
  let done = false;
  let mode: "none" | "file" | "run" | "note" = "none";
  let current: string | null = null;
  let buf: string[] = [];
  const flush = () => {
    if (mode === "file" && current) {
      files[current] = buf.join("\n").replace(/^\s*```[a-zA-Z0-9]*\n/, "").replace(/\n```\s*$/, "").replace(/^\n+|\s+$/g, "") + "\n";
    }
    buf = []; current = null;
  };
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const f = /^=== FILE: (.+?) ===\s*$/.exec(line);
    if (f) { flush(); mode = "file"; current = safePath(f[1]); continue; }
    if (/^=== RUN ===\s*$/.test(line)) { flush(); mode = "run"; continue; }
    if (/^=== NOTE ===\s*$/.test(line)) { flush(); mode = "note"; continue; }
    if (/^=== DONE ===\s*$/.test(line)) { flush(); mode = "note"; done = true; continue; }
    if (mode === "file" && current) buf.push(line);
    else if (mode === "run") { const c = line.trim().replace(/^[$#]\s+/, "").replace(/^```[a-z]*$|^```$/, ""); if (c && commands.length < 12) commands.push(c); }
    else if (mode === "note") note += (note ? "\n" : "") + line;
  }
  flush();
  return { files, commands, note: note.trim(), done: done || (commands.length === 0 && Object.keys(files).length === 0) };
}

/** Compact view of the sandbox for the model. */
export function describeSandbox(fs: Record<string, string>, limit = 30_000): string {
  let out = "";
  for (const [path, body] of Object.entries(fs)) {
    if (path.endsWith("/")) continue;
    const block = `=== FILE: ${path.replace(/^\/home\/user\//, "")} ===\n${body.slice(0, 6000)}\n`;
    if (out.length + block.length > limit) { out += "(more files omitted)\n"; break; }
    out += block;
  }
  return out;
}
