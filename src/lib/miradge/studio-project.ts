// Pure helpers for the website Studio: parse AI output into files, build a safe preview,
// create a ZIP, and publish to GitHub Pages. No framework code, so it is unit-testable.

export type Files = Record<string, string>;

const FILE_HEADER = /^=== FILE: (.+?) ===\s*$/;
const NOTE_HEADER = /^=== NOTE ===\s*$/;
const MAX_FILES = 40;
const MAX_FILE_CHARS = 120_000;

export function safePath(raw: string): string | null {
  const p = raw.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  if (!p || p.length > 120 || p.startsWith("/") || /(^|\/)\.\.(\/|$)/.test(p) || /[\0<>:"|?*]/.test(p)) return null;
  if (/(^|\/)\.(git|env)/.test(p) || /(^|\/)node_modules\//.test(p)) return null;
  return p;
}

/** Parses "=== FILE: path ===" blocks (tolerating accidental Markdown fences) and the final note. */
export function parseSiteOutput(text: string): { files: Files; note: string } {
  const files: Files = {};
  let note = "";
  let current: string | null = null;
  let buf: string[] = [];
  let inNote = false;
  const flush = () => {
    if (current !== null) {
      let body = buf.join("\n");
      body = body.replace(/^\s*```[a-zA-Z0-9]*\n/, "").replace(/\n```\s*$/, "").replace(/^\n+|\s+$/g, "");
      if (Object.keys(files).length < MAX_FILES) files[current] = body.slice(0, MAX_FILE_CHARS) + "\n";
    }
    current = null;
    buf = [];
  };
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const h = FILE_HEADER.exec(line);
    if (h) {
      flush();
      inNote = false;
      const path = safePath(h[1]);
      current = path;
      continue;
    }
    if (NOTE_HEADER.test(line)) { flush(); inNote = true; continue; }
    if (inNote) note += (note ? "\n" : "") + line;
    else if (current !== null) buf.push(line);
  }
  flush();
  return { files, note: note.trim() };
}

/** Serialises the project for the model's "current files" context. */
export function serializeProject(files: Files, limit = 80_000): string {
  let out = "";
  for (const [path, body] of Object.entries(files)) {
    const block = `=== FILE: ${path} ===\n${body}\n`;
    if (out.length + block.length > limit) break;
    out += block;
  }
  return out;
}

/** Inlines local CSS/JS into the entry page so a sandboxed srcdoc preview works without a server. */
export function buildPreviewHtml(files: Files, entry = "index.html"): string {
  const html = files[entry] ?? "";
  const resolve = (ref: string) => files[ref.replace(/^\.?\//, "")];
  let out = html
    .replace(/<link\b[^>]*rel=["']stylesheet["'][^>]*>/gi, (tag) => {
      const href = /href=["']([^"']+)["']/i.exec(tag)?.[1];
      const css = href && !/^[a-z]+:|^\/\//i.test(href) ? resolve(href) : undefined;
      return css !== undefined ? `<style>\n${css}\n</style>` : tag;
    })
    .replace(/<script\b([^>]*)\bsrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi, (tag, a, src, b) => {
      const js = !/^[a-z]+:|^\/\//i.test(src) ? resolve(src) : undefined;
      return js !== undefined ? `<script${a}${b}>\n${js.replace(/<\/script/gi, "<\\/script")}\n</script>` : tag;
    });
  // Keep internal links inside the preview instead of navigating the frame away.
  out = out.replace(/<\/body>/i, `<script>document.addEventListener("click",function(e){var a=e.target.closest&&e.target.closest("a[href]");if(!a)return;var h=a.getAttribute("href")||"";if(h.charAt(0)==="#")return;e.preventDefault();});</script></body>`);
  return out;
}

// ---------- ZIP (stored, no compression: tiny and dependency-free) ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function createZip(files: Files): Uint8Array {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const u16 = (v: DataView, o: number, n: number) => v.setUint16(o, n, true);
  const u32 = (v: DataView, o: number, n: number) => v.setUint32(o, n, true);
  for (const [name, text] of Object.entries(files)) {
    const nameBytes = enc.encode(name);
    const data = enc.encode(text);
    const crc = crc32(data);
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    u32(lv, 0, 0x04034b50); u16(lv, 4, 20); u16(lv, 6, 0x0800); u16(lv, 8, 0); u16(lv, 10, 0); u16(lv, 12, 0x21);
    u32(lv, 14, crc); u32(lv, 18, data.length); u32(lv, 22, data.length); u16(lv, 26, nameBytes.length); u16(lv, 28, 0);
    local.set(nameBytes, 30);
    const cen = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cen.buffer);
    u32(cv, 0, 0x02014b50); u16(cv, 4, 20); u16(cv, 6, 20); u16(cv, 8, 0x0800); u16(cv, 10, 0); u16(cv, 12, 0); u16(cv, 14, 0x21);
    u32(cv, 16, crc); u32(cv, 20, data.length); u32(cv, 24, data.length); u16(cv, 28, nameBytes.length); u32(cv, 42, offset);
    cen.set(nameBytes, 46);
    chunks.push(local, data);
    central.push(cen);
    offset += local.length + data.length;
  }
  const centralSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  u32(ev, 0, 0x06054b50); u16(ev, 8, central.length); u16(ev, 10, central.length); u32(ev, 12, centralSize); u32(ev, 16, offset);
  const all = [...chunks, ...central, end];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let pos = 0;
  for (const c of all) { out.set(c, pos); pos += c.length; }
  return out;
}

// ---------- GitHub Pages publishing (runs in the browser with the user's own token) ----------
const GH = "https://api.github.com";
function b64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function slugifyRepo(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "my-miradge-site";
}

export async function publishToGitHubPages(
  token: string,
  repoName: string,
  files: Files,
  fetchImpl: typeof fetch = fetch,
): Promise<{ repoUrl: string; siteUrl: string }> {
  const headers = { Authorization: `Bearer ${token.trim()}`, Accept: "application/vnd.github+json", "Content-Type": "application/json", "X-GitHub-Api-Version": "2022-11-28" };
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetchImpl(GH + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    return { res, data: data as Record<string, any> };
  };
  const me = await call("GET", "/user");
  if (!me.res.ok) throw new Error(me.res.status === 401 ? "GitHub rejected that token. Create a new one with the repo permission." : `GitHub error ${me.res.status}.`);
  const owner = String(me.data.login);
  const repo = slugifyRepo(repoName);
  const created = await call("POST", "/user/repos", { name: repo, description: "Built with MIRADGE Studio", private: false, auto_init: false });
  if (!created.res.ok && created.res.status !== 422) throw new Error(`Couldn't create the repository (${created.res.status}).`);
  for (const [path, text] of Object.entries(files)) {
    const url = `/repos/${owner}/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}`;
    const existing = await call("GET", url);
    const put = await call("PUT", url, { message: `MIRADGE Studio: update ${path}`, content: b64(text), ...(existing.res.ok && existing.data.sha ? { sha: existing.data.sha } : {}) });
    if (!put.res.ok) throw new Error(`Couldn't upload ${path} (${put.res.status}).`);
  }
  const branch = String((await call("GET", `/repos/${owner}/${repo}`)).data.default_branch || "main");
  const pages = await call("POST", `/repos/${owner}/${repo}/pages`, { source: { branch, path: "/" } });
  if (!pages.res.ok && pages.res.status !== 409 && pages.res.status !== 422) throw new Error(`Uploaded, but couldn't turn on GitHub Pages (${pages.res.status}).`);
  return { repoUrl: `https://github.com/${owner}/${repo}`, siteUrl: `https://${owner}.github.io/${repo}/` };
}
