// MIRADGE Sandbox: a small POSIX-style shell over an in-memory virtual filesystem.
// Python and JavaScript run through an injected runner (a Web Worker with Pyodide in the app),
// so the shell itself is pure and unit-testable. Nothing here touches the user's real disk.

export type Fs = Record<string, string>; // absolute path -> text content; directories are implicit/explicit via "/dir/"

export type RunResult = { output: string; files?: Fs; error?: string };
export type Runner = {
  python(args: { fs: Fs; cwd: string; file?: string; code?: string }): Promise<RunResult>;
  javascript(args: { fs: Fs; cwd: string; file?: string; code?: string }): Promise<RunResult>;
  pip(packages: string[]): Promise<string>;
};

export const MAX_FILES = 300;
export const MAX_TOTAL_CHARS = 2_000_000;

export function normalize(cwd: string, p: string): string {
  const parts = (p.startsWith("/") ? p : cwd + "/" + p).split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return "/" + out.join("/");
}

function tokenize(line: string): string[] {
  const out: string[] = [];
  let cur = "", quote: string | null = null, has = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) { if (ch === quote) quote = null; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; has = true; continue; }
    if (/\s/.test(ch)) { if (cur || has) out.push(cur); cur = ""; has = false; continue; }
    if (ch === ">" ) { if (cur || has) out.push(cur); cur = ""; has = false; if (line[i + 1] === ">") { out.push(">>"); i++; } else out.push(">"); continue; }
    cur += ch;
  }
  if (cur || has) out.push(cur);
  return out;
}

function splitPipes(line: string): string[] {
  const parts: string[] = [];
  let cur = "", quote: string | null = null;
  for (const ch of line) {
    if (quote) { cur += ch; if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === "|") { parts.push(cur); cur = ""; continue; }
    cur += ch;
  }
  parts.push(cur);
  return parts.map((s) => s.trim()).filter(Boolean);
}

export class Shell {
  fs: Fs;
  cwd = "/home/user";
  private runner: Runner;
  constructor(fs: Fs, runner: Runner) {
    this.fs = { ...fs };
    this.runner = runner;
  }

  private isDir(path: string): boolean {
    if (path === "/") return true;
    const prefix = path.endsWith("/") ? path : path + "/";
    return Object.keys(this.fs).some((k) => k.startsWith(prefix));
  }
  private exists(path: string) { return path in this.fs || this.isDir(path) || (path + "/") in this.fs; }

  private totalChars() { return Object.values(this.fs).reduce((n, v) => n + v.length, 0); }

  private write(path: string, content: string) {
    if (path.endsWith("/")) throw new Error("is a directory");
    if (this.isDir(path)) throw new Error(`${path}: Is a directory`);
    if (!(path in this.fs) && Object.keys(this.fs).length >= MAX_FILES) throw new Error("Sandbox is full (too many files).");
    if (this.totalChars() - (this.fs[path]?.length ?? 0) + content.length > MAX_TOTAL_CHARS) throw new Error("Sandbox is full (2 MB limit).");
    this.fs[path] = content;
  }

  private list(dir: string): { name: string; dir: boolean }[] {
    const prefix = dir === "/" ? "/" : dir + "/";
    const seen = new Map<string, boolean>();
    for (const key of Object.keys(this.fs)) {
      if (!key.startsWith(prefix) || key === prefix) continue;
      const rest = key.slice(prefix.length);
      const slash = rest.indexOf("/");
      if (slash === -1) seen.set(rest, seen.get(rest) ?? false);
      else seen.set(rest.slice(0, slash), true);
    }
    return [...seen.entries()].map(([name, d]) => ({ name, dir: d })).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Runs one command line (supports pipes and > / >> redirection). Returns the text to print. */
  async exec(line: string): Promise<string> {
    const stages = splitPipes(line);
    let input: string | null = null;
    let out = "";
    for (const stage of stages) {
      const tokens = tokenize(stage);
      if (!tokens.length) continue;
      let redirect: { mode: ">" | ">>"; target: string } | null = null;
      const ri = tokens.findIndex((t) => t === ">" || t === ">>");
      if (ri !== -1) {
        if (!tokens[ri + 1]) return "syntax error: expected a file name after >";
        redirect = { mode: tokens[ri] as ">" | ">>", target: normalize(this.cwd, tokens[ri + 1]) };
        tokens.splice(ri, 2);
      }
      try { out = await this.run(tokens, input); } catch (e) { return `${tokens[0]}: ${e instanceof Error ? e.message : String(e)}`; }
      if (redirect) {
        try {
          const prev = redirect.mode === ">>" ? this.fs[redirect.target] ?? "" : "";
          this.write(redirect.target, prev + out + (out && !out.endsWith("\n") ? "\n" : ""));
        } catch (e) { return `${redirect.target}: ${e instanceof Error ? e.message : String(e)}`; }
        out = "";
      }
      input = out;
    }
    return out;
  }

  private target(p: string) { return normalize(this.cwd, p); }
  private read(p: string): string {
    const path = this.target(p);
    if (this.isDir(path)) throw new Error(`${p}: Is a directory`);
    if (!(path in this.fs)) throw new Error(`${p}: No such file or directory`);
    return this.fs[path];
  }

  private async run(argv: string[], stdin: string | null): Promise<string> {
    const [cmd, ...args] = argv;
    const flags = args.filter((a) => /^-[a-zA-Z]+$/.test(a)).join("");
    const rest = args.filter((a) => !/^-[a-zA-Z]+$/.test(a));
    const lines = (s: string) => s.replace(/\n$/, "").split("\n");
    switch (cmd) {
      case "help":
        return "Commands: ls cd pwd cat echo mkdir touch rm cp mv head tail wc grep sort uniq tree find python node pip date whoami clear\nUse | to pipe, > and >> to write files. Example: python -c \"print(2+2)\"";
      case "pwd": return this.cwd;
      case "whoami": return "miradge";
      case "date": return new Date().toString();
      case "uname": return "MIRADGE Sandbox (WebAssembly, runs inside your browser)";
      case "clear": return "\u0000clear";
      case "echo": return args.join(" ");
      case "cd": {
        const path = this.target(rest[0] ?? "/home/user");
        if (!this.isDir(path)) throw new Error(`${rest[0]}: No such directory`);
        this.cwd = path; return "";
      }
      case "ls": {
        const dir = this.target(rest[0] ?? ".");
        if (!this.isDir(dir)) { if (dir in this.fs) return rest[0]; throw new Error(`${rest[0]}: No such file or directory`); }
        const items = this.list(dir).filter((i) => flags.includes("a") || !i.name.startsWith("."));
        return flags.includes("l")
          ? items.map((i) => `${i.dir ? "d" : "-"} ${String(i.dir ? 0 : this.fs[(dir === "/" ? "" : dir) + "/" + i.name]?.length ?? 0).padStart(8)}  ${i.name}${i.dir ? "/" : ""}`).join("\n")
          : items.map((i) => i.name + (i.dir ? "/" : "")).join("  ");
      }
      case "tree": {
        const walk = (dir: string, pad: string): string[] => this.list(dir).flatMap((i) => [pad + i.name + (i.dir ? "/" : ""), ...(i.dir ? walk((dir === "/" ? "" : dir) + "/" + i.name, pad + "  ") : [])]);
        return walk(this.target(rest[0] ?? "."), "").join("\n");
      }
      case "find": {
        const base = this.target(rest[0] ?? ".");
        const needle = args.includes("-name") ? args[args.indexOf("-name") + 1]?.replace(/\*/g, "") : "";
        return Object.keys(this.fs).filter((k) => k.startsWith(base === "/" ? "/" : base + "/") && (!needle || k.includes(needle))).sort().join("\n");
      }
      case "cat": {
        if (!rest.length && stdin !== null) return stdin;
        if (!rest.length) throw new Error("missing file");
        return rest.map((f) => this.read(f)).join("");
      }
      case "mkdir": {
        for (const d of rest) { const p = this.target(d); if (this.fs[p + "/"] === undefined && !this.isDir(p)) this.write(p + "/", ""); }
        return "";
      }
      case "touch": { for (const f of rest) { const p = this.target(f); if (!(p in this.fs)) this.write(p, ""); } return ""; }
      case "rm": {
        for (const f of rest) {
          const p = this.target(f);
          if (p in this.fs) delete this.fs[p];
          else if (this.isDir(p) || (p + "/") in this.fs) {
            if (!flags.includes("r")) throw new Error(`${f}: is a directory (use rm -r)`);
            for (const k of Object.keys(this.fs)) if (k.startsWith(p + "/")) delete this.fs[k];
          } else if (!flags.includes("f")) throw new Error(`${f}: No such file or directory`);
        }
        return "";
      }
      case "cp": case "mv": {
        if (rest.length < 2) throw new Error("usage: " + cmd + " SOURCE DEST");
        const src = this.target(rest[0]); let dest = this.target(rest[1]);
        if (this.isDir(dest) && !(src in this.fs && false)) dest = dest + "/" + src.split("/").pop();
        if (src in this.fs) { this.write(dest, this.fs[src]); if (cmd === "mv") delete this.fs[src]; }
        else if (this.isDir(src) && flags.includes("r")) {
          for (const k of Object.keys(this.fs)) if (k.startsWith(src + "/")) { this.write(dest + k.slice(src.length), this.fs[k]); if (cmd === "mv") delete this.fs[k]; }
        } else throw new Error(`${rest[0]}: No such file or directory`);
        return "";
      }
      case "head": case "tail": {
        const nIdx = args.indexOf("-n"); const n = nIdx !== -1 ? Number(args[nIdx + 1]) || 10 : 10;
        const file = rest.filter((r) => r !== String(n)).pop();
        const text = file ? this.read(file) : stdin ?? "";
        const l = lines(text);
        return (cmd === "head" ? l.slice(0, n) : l.slice(-n)).join("\n");
      }
      case "wc": {
        const text = rest[0] ? this.read(rest[0]) : stdin ?? "";
        const l = text === "" ? 0 : lines(text).length;
        const w = text.trim() ? text.trim().split(/\s+/).length : 0;
        return flags.includes("l") ? String(l) : `${l} ${w} ${text.length}`;
      }
      case "sort": { const l = lines(rest[0] ? this.read(rest[0]) : stdin ?? "").sort(); return (flags.includes("r") ? l.reverse() : l).join("\n"); }
      case "uniq": { const l = lines(rest[0] ? this.read(rest[0]) : stdin ?? ""); return l.filter((x, i) => i === 0 || x !== l[i - 1]).join("\n"); }
      case "grep": {
        const [pattern, file] = rest;
        if (!pattern) throw new Error("usage: grep PATTERN [FILE]");
        const text = file ? this.read(file) : stdin ?? "";
        let re: RegExp;
        try { re = new RegExp(pattern, flags.includes("i") ? "i" : ""); } catch { throw new Error("invalid pattern"); }
        return lines(text).map((l, i) => ({ l, i })).filter(({ l }) => re.test(l)).map(({ l, i }) => (flags.includes("n") ? `${i + 1}:${l}` : l)).join("\n");
      }
      case "python": case "python3": case "node": {
        const isPy = cmd !== "node";
        const cIdx = args.indexOf("-c");
        const code = cIdx !== -1 ? args[cIdx + 1] : undefined;
        const file = code === undefined ? rest[0] : undefined;
        if (code === undefined && !file) throw new Error(`usage: ${cmd} FILE  or  ${cmd} -c "code"`);
        if (file) this.read(file);
        const res = await (isPy ? this.runner.python : this.runner.javascript).call(this.runner, { fs: this.fs, cwd: this.cwd, file: file ? this.target(file) : undefined, code });
        if (res.files) {
          for (const k of Object.keys(res.files)) if (!(k in this.fs) || this.fs[k] !== res.files[k]) this.write(k, res.files[k]);
          for (const k of Object.keys(this.fs)) if (!k.endsWith("/") && !(k in res.files)) delete this.fs[k];
        }
        return [res.output, res.error].filter(Boolean).join("\n");
      }
      case "pip": case "pip3": {
        if (rest[0] !== "install" || rest.length < 2) throw new Error("usage: pip install PACKAGE");
        return await this.runner.pip(rest.slice(1));
      }
      default:
        throw new Error("command not found (type help)");
    }
  }
}
