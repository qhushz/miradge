// Real file creation from chat content: PDF, Word (.docx), Excel (.xlsx), CSV, HTML, SVG, text.
// Heavy libraries are loaded lazily so the chat bundle stays small.

export type MdBlock =
  | { t: "h"; level: 1 | 2 | 3; text: string }
  | { t: "p"; text: string }
  | { t: "ul"; items: string[] }
  | { t: "ol"; items: string[] }
  | { t: "code"; text: string }
  | { t: "table"; rows: string[][] }
  | { t: "hr" };

export function stripInline(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1");
}

function splitRow(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => stripInline(c.trim()));
}

export function parseMarkdown(md: string): MdBlock[] {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const out: MdBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith("```")) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) buf.push(lines[i++]);
      i++;
      out.push({ t: "code", text: buf.join("\n") });
      continue;
    }
    const h = /^(#{1,3})\s+(.*)/.exec(line);
    if (h) { out.push({ t: "h", level: h[1].length as 1 | 2 | 3, text: stripInline(h[2]) }); i++; continue; }
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) { out.push({ t: "hr" }); i++; continue; }
    if (line.includes("|") && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      const rows = [splitRow(line)];
      i += 2;
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(splitRow(lines[i++]));
      out.push({ t: "table", rows });
      continue;
    }
    if (/^\s*[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) items.push(stripInline(lines[i++].replace(/^\s*[-*•]\s+/, "")));
      out.push({ t: "ul", items });
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) items.push(stripInline(lines[i++].replace(/^\s*\d+[.)]\s+/, "")));
      out.push({ t: "ol", items });
      continue;
    }
    if (!line.trim()) { i++; continue; }
    const buf: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|```|\s*[-*•]\s|\s*\d+[.)]\s)/.test(lines[i])) buf.push(lines[i++]);
    if (!buf.length) { buf.push(lines[i++]); }
    out.push({ t: "p", text: stripInline(buf.join(" ")) });
  }
  return out;
}

export function safeFilename(name: string, ext: string): string {
  const base = name.replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[^\p{L}\p{N}_ -]+/gu, " ").trim().replace(/\s+/g, "-").slice(0, 60) || "miradge-file";
  return `${base}.${ext}`;
}

export function titleOf(md: string): string {
  const first = parseMarkdown(md).find((b) => b.t === "h" || b.t === "p");
  return first && "text" in first ? first.text.slice(0, 60) : "MIRADGE document";
}

export function downloadBlob(blob: Blob, filename: string) {
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 30_000);
}

export function downloadText(text: string, filename: string, mime = "text/plain") {
  downloadBlob(new Blob([text], { type: `${mime};charset=utf-8` }), filename);
}

// ---------- PDF ----------
// jsPDF's built-in fonts are Latin-only. For other scripts (Hindi, Arabic, CJK…) we fall back to the
// browser's own print-to-PDF, which renders every script correctly.
const LATIN = /^[\u0000-ɏ‐-•…€₹™\s]*$/;

export function toHtmlDocument(md: string, title = titleOf(md)): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const body = parseMarkdown(md).map((b) => {
    switch (b.t) {
      case "h": return `<h${b.level}>${esc(b.text)}</h${b.level}>`;
      case "p": return `<p>${esc(b.text)}</p>`;
      case "ul": return `<ul>${b.items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
      case "ol": return `<ol>${b.items.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>`;
      case "code": return `<pre>${esc(b.text)}</pre>`;
      case "hr": return "<hr>";
      case "table": return `<table>${b.rows.map((r, ri) => `<tr>${r.map((c) => `<${ri ? "td" : "th"}>${esc(c)}</${ri ? "td" : "th"}>`).join("")}</tr>`).join("")}</table>`;
    }
  }).join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
body{font:14px/1.6 system-ui,-apple-system,Segoe UI,Roboto,Noto Sans,sans-serif;max-width:760px;margin:40px auto;padding:0 24px;color:#111}
h1{font-size:26px}h2{font-size:20px;margin-top:1.6em}h3{font-size:16px}
pre{background:#f4f4f5;padding:12px;border-radius:6px;white-space:pre-wrap;font:12px/1.5 ui-monospace,Menlo,Consolas,monospace}
table{border-collapse:collapse;width:100%;margin:12px 0}th,td{border:1px solid #d4d4d8;padding:6px 10px;text-align:left;font-size:13px}th{background:#f4f4f5}
hr{border:0;border-top:1px solid #d4d4d8;margin:20px 0}
</style></head><body>${body}</body></html>`;
}

export function printAsPdf(md: string) {
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  frame.srcdoc = toHtmlDocument(md);
  frame.onload = () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 60_000);
  };
  document.body.appendChild(frame);
}

export async function exportPdf(md: string, filename = safeFilename(titleOf(md), "pdf")): Promise<"downloaded" | "print-dialog"> {
  if (!LATIN.test(md)) { printAsPdf(md); return "print-dialog"; }
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 56;
  const maxW = W - M * 2;
  let y = M;
  const ensure = (h: number) => { if (y + h > H - M) { doc.addPage(); y = M; } };
  const para = (text: string, size: number, style: "normal" | "bold", font: "helvetica" | "courier" = "helvetica", indent = 0, gap = 6) => {
    doc.setFont(font, style);
    doc.setFontSize(size);
    const lh = size * 1.4;
    for (const ln of doc.splitTextToSize(text, maxW - indent) as string[]) {
      ensure(lh);
      doc.text(ln, M + indent, y + size);
      y += lh;
    }
    y += gap;
  };
  for (const b of parseMarkdown(md)) {
    switch (b.t) {
      case "h": y += b.level === 1 ? 4 : 8; para(b.text, b.level === 1 ? 22 : b.level === 2 ? 16 : 13, "bold", "helvetica", 0, 6); break;
      case "p": para(b.text, 11, "normal"); break;
      case "ul": b.items.forEach((t) => para("•  " + t, 11, "normal", "helvetica", 10, 3)); y += 4; break;
      case "ol": b.items.forEach((t, n) => para(`${n + 1}.  ${t}`, 11, "normal", "helvetica", 10, 3)); y += 4; break;
      case "code": para(b.text, 9, "normal", "courier", 8, 8); break;
      case "hr": ensure(12); doc.setDrawColor(200); doc.line(M, y + 4, W - M, y + 4); y += 14; break;
      case "table": {
        const cols = Math.max(...b.rows.map((r) => r.length), 1);
        const cw = maxW / cols;
        b.rows.forEach((row, ri) => {
          doc.setFont("helvetica", ri === 0 ? "bold" : "normal");
          doc.setFontSize(10);
          const cells = Array.from({ length: cols }, (_, c) => doc.splitTextToSize(row[c] ?? "", cw - 10) as string[]);
          const rh = Math.max(...cells.map((c) => c.length)) * 13 + 8;
          ensure(rh);
          if (ri === 0) { doc.setFillColor(244, 244, 245); doc.rect(M, y, maxW, rh, "F"); }
          doc.setDrawColor(212, 212, 216);
          cells.forEach((lines, c) => {
            doc.rect(M + c * cw, y, cw, rh);
            lines.forEach((ln, li) => doc.text(ln, M + c * cw + 5, y + 14 + li * 13));
          });
          y += rh;
        });
        y += 10;
        break;
      }
    }
  }
  doc.save(filename);
  return "downloaded";
}

// ---------- Word ----------
export async function exportDocx(md: string, filename = safeFilename(titleOf(md), "docx")) {
  const d = await import("docx");
  const heading = { 1: d.HeadingLevel.HEADING_1, 2: d.HeadingLevel.HEADING_2, 3: d.HeadingLevel.HEADING_3 } as const;
  const children: Array<InstanceType<typeof d.Paragraph> | InstanceType<typeof d.Table>> = [];
  for (const b of parseMarkdown(md)) {
    switch (b.t) {
      case "h": children.push(new d.Paragraph({ heading: heading[b.level], children: [new d.TextRun(b.text)] })); break;
      case "p": children.push(new d.Paragraph({ spacing: { after: 120 }, children: [new d.TextRun(b.text)] })); break;
      case "ul": b.items.forEach((t) => children.push(new d.Paragraph({ bullet: { level: 0 }, children: [new d.TextRun(t)] }))); break;
      case "ol": b.items.forEach((t, n) => children.push(new d.Paragraph({ children: [new d.TextRun(`${n + 1}. ${t}`)], indent: { left: 360 } }))); break;
      case "code": b.text.split("\n").forEach((ln) => children.push(new d.Paragraph({ children: [new d.TextRun({ text: ln || " ", font: "Consolas", size: 20 })] }))); break;
      case "hr": children.push(new d.Paragraph({ border: { bottom: { style: d.BorderStyle.SINGLE, size: 6, color: "CCCCCC", space: 1 } }, children: [] })); break;
      case "table":
        children.push(new d.Table({
          width: { size: 100, type: d.WidthType.PERCENTAGE },
          rows: b.rows.map((r, ri) => new d.TableRow({
            children: r.map((c) => new d.TableCell({ children: [new d.Paragraph({ children: [new d.TextRun({ text: c, bold: ri === 0 })] })] })),
          })),
        }));
        break;
    }
  }
  const blob = await d.Packer.toBlob(new d.Document({ sections: [{ children }] }));
  downloadBlob(blob, filename);
}

// ---------- Spreadsheets ----------
export function parseDelimited(text: string, delimiter?: string): string[][] {
  const d = delimiter ?? (text.split("\n", 1)[0].includes("\t") ? "\t" : ",");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === d) { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c !== "")) rows.push(row);
  return rows;
}

export async function exportXlsx(rows: string[][], filename = "miradge-table.xlsx") {
  const mod = await import("write-excel-file");
  const writeXlsxFile = (mod as { default: (data: unknown, opts: { fileName: string }) => Promise<void> }).default;
  const data = rows.map((r, ri) => r.map((v) => {
    const n = ri > 0 && v.trim() !== "" && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : null;
    return n !== null ? { value: n, type: Number } : { value: v, type: String, fontWeight: ri === 0 ? "bold" : undefined };
  }));
  await writeXlsxFile(data, { fileName: filename });
}

export function exportCsv(rows: string[][], filename = "miradge-table.csv") {
  const esc = (v: string) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  downloadText("﻿" + rows.map((r) => r.map(esc).join(",")).join("\r\n"), filename, "text/csv");
}

// ---------- Code block file types ----------
const EXT: Record<string, { ext: string; mime: string }> = {
  html: { ext: "html", mime: "text/html" }, htm: { ext: "html", mime: "text/html" },
  svg: { ext: "svg", mime: "image/svg+xml" }, css: { ext: "css", mime: "text/css" },
  json: { ext: "json", mime: "application/json" }, csv: { ext: "csv", mime: "text/csv" },
  tsv: { ext: "tsv", mime: "text/tab-separated-values" }, xml: { ext: "xml", mime: "application/xml" },
  yaml: { ext: "yaml", mime: "text/yaml" }, yml: { ext: "yml", mime: "text/yaml" },
  markdown: { ext: "md", mime: "text/markdown" }, md: { ext: "md", mime: "text/markdown" },
  python: { ext: "py", mime: "text/x-python" }, py: { ext: "py", mime: "text/x-python" },
  javascript: { ext: "js", mime: "text/javascript" }, js: { ext: "js", mime: "text/javascript" },
  typescript: { ext: "ts", mime: "text/plain" }, ts: { ext: "ts", mime: "text/plain" },
  tsx: { ext: "tsx", mime: "text/plain" }, jsx: { ext: "jsx", mime: "text/plain" },
  java: { ext: "java", mime: "text/plain" }, c: { ext: "c", mime: "text/plain" },
  cpp: { ext: "cpp", mime: "text/plain" }, go: { ext: "go", mime: "text/plain" },
  rust: { ext: "rs", mime: "text/plain" }, rs: { ext: "rs", mime: "text/plain" },
  sql: { ext: "sql", mime: "text/plain" }, sh: { ext: "sh", mime: "text/plain" },
  bash: { ext: "sh", mime: "text/plain" }, txt: { ext: "txt", mime: "text/plain" },
  text: { ext: "txt", mime: "text/plain" },
};

export function fileTypeFor(lang: string) {
  return EXT[lang.trim().toLowerCase()] ?? null;
}
