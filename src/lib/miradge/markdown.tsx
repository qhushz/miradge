// Minimal markdown renderer for MIRADGE: bold, blockquote, lists, code, headings, images, videos, audio.

import { Fragment, type ReactNode } from "react";
import { Download, ExternalLink, FileText } from "lucide-react";
import { CodeBlock } from "@/components/miradge/CodeBlock";
import { safeLinkUrl, safeMediaUrl } from "@/lib/miradge/safe-url";



function isVideoUrl(url: string) {
  return /\.(mp4|webm|mov)(\?|$)/i.test(url) || (url.includes("wavespeed") && url.includes("video"));
}

function isAudioUrl(url: string) {
  return /^data:audio\//i.test(url) || /\.(mp3|wav|ogg|m4a)(\?|$)/i.test(url);
}

function isPdfDataUrl(url: string) {
  return /^data:application\/pdf;base64,/i.test(url);
}

function PdfBlock({ url, fallbackContent }: { url: string; fallbackContent: string }) {
  const getValidPdfUrl = () => {
    try {
      const raw = atob(url.slice(url.indexOf(',') + 1).replace(/\s/g, ''));
      if (!raw.startsWith('%PDF-')) return null;
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      return URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    } catch { return null; }
  };
  const openPdf = () => {
    const href = getValidPdfUrl();
    if (href) { window.open(href, '_blank', 'noopener,noreferrer'); setTimeout(() => URL.revokeObjectURL(href), 60000); }
    else saveResponseAsPdf(fallbackContent, 'miradge-document.pdf');
  };
  const downloadPdf = () => {
    const href = getValidPdfUrl();
    if (href) {
      const a = document.createElement('a'); a.href = href; a.download = 'miradge-document.pdf'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(href), 60000);
    } else saveResponseAsPdf(fallbackContent, 'miradge-document.pdf');
  };
  return (
    <span className="my-3 inline-flex flex-wrap items-center gap-3 rounded-lg border border-border bg-secondary/30 px-4 py-3">
      <span className="text-sm font-medium text-foreground">PDF document</span>
      <button type="button" onClick={downloadPdf} className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-secondary"><Download className="h-4 w-4" /> Download PDF</button>
      <button type="button" onClick={openPdf} className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-secondary"><ExternalLink className="h-4 w-4" /> Open PDF</button>
    </span>
  );
}
function saveResponseAsPdf(content: string, filename: string) {
  const popup = window.open('', '_blank');
  if (!popup) { window.alert('Allow pop-ups for MIRADGE to create a PDF.'); return; }
  const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const title = filename.replace(/\.pdf$/i, '') || 'MIRADGE document';
  popup.document.open();
  popup.document.write('<!doctype html><html><head><meta charset="utf-8"><title>' + escapeHtml(title) + '</title><style>body{font-family:Arial,Helvetica,sans-serif;color:#171717;max-width:800px;margin:40px auto;padding:0 28px;line-height:1.55}h1{font-size:24px}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.6 Arial,Helvetica,sans-serif}@media print{body{margin:0 auto;padding:0 12px}}</style></head><body><h1>' + escapeHtml(title) + '</h1><pre>' + escapeHtml(content) + '</pre><script>window.onload=function(){window.focus();window.print()}</script></body></html>');
  popup.document.close();
}

function PdfExportButton({ content, filename }: { content: string; filename: string }) {
  return <button type="button" onClick={() => saveResponseAsPdf(content, filename)} className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-secondary"><FileText className="h-4 w-4" /> Save as PDF</button>;
}
async function downloadUrl(url: string, filename: string) {
  try {
    let href = url;
    if (!url.startsWith("data:")) {
      const res = await fetch(url);
      const blob = await res.blob();
      href = URL.createObjectURL(blob);
    }
    const a = document.createElement("a");
    a.href = href;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    if (href !== url) setTimeout(() => URL.revokeObjectURL(href), 4000);
  } catch {
    window.open(url, "_blank");
  }
}

function splitTableRow(line: string): string[] {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|")) row = row.slice(0, -1);
  return row.split("|").map((cell) => cell.trim());
}

function isTableRow(line: string): boolean {
  const value = line.trim();
  return value.includes("|") && value.replaceAll("|", "").trim().length > 0;
}

function isTableSeparator(line: string): boolean {
  const cells = splitTableRow(line);
  return cells.length >= 2 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function isHorizontalRule(line: string): boolean {
  return /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line);
}

function researchSectionHeading(line: string): string | null {
  const normalized = line.trim().replace(/:$/, "").toLowerCase();
  const headings: Record<string, string> = {
    "quick snapshot": "Quick snapshot",
    "executive summary": "Executive summary",
    "key findings": "Key findings",
    "evidence and sources": "Evidence and Sources",
    "evidence & sources": "Evidence & Sources",
    "counterpoints / limitations": "Counterpoints / Limitations",
    "counterpoints and limitations": "Counterpoints / Limitations",
    "what to watch next": "What to watch next",
    sources: "Sources",
  };
  return headings[normalized] ?? null;
}

function renderTable(headerLine: string, bodyLines: string[], key: number): ReactNode {
  const headers = splitTableRow(headerLine);
  const rows = bodyLines.map(splitTableRow);

  return (
    <div key={key} className="my-5 w-full overflow-x-auto rounded-xl border border-border">
      <table className="w-full min-w-[560px] border-collapse text-left text-sm">
        <thead className="bg-secondary/60">
          <tr>
            {headers.map((cell, index) => (
              <th key={index} className="border-b border-border px-4 py-3 font-semibold text-foreground">
                {renderInline(cell)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, rowIndex) => (
            <tr key={rowIndex} className="align-top even:bg-secondary/20">
              {headers.map((_, cellIndex) => (
                <td key={cellIndex} className="border-b border-border/70 px-4 py-3 leading-6 text-foreground/90">
                  {renderInline(cells[cellIndex] ?? "")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MediaBlock({ url, alt, kind }: { url: string; alt: string; kind: "image" | "video" | "audio" }) {
  const ext = kind === "image" ? "png" : kind === "video" ? "mp4" : "mp3";
  const name = `miradge-${kind}-${Date.now()}.${ext}`;
  return (
    <span className="group relative my-2 inline-block max-w-full align-top">
      {kind === "image" && (
        <img src={url} alt={alt} className="max-w-full rounded-md border border-border" />
      )}
      {kind === "video" && (
        <video src={url} controls playsInline className="max-w-full rounded-md border border-border" />
      )}
      {kind === "audio" && <audio src={url} controls className="w-full max-w-sm align-middle" />}
      <button
        type="button"
        onClick={() => downloadUrl(url, name)}
        aria-label="Download"
        className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-full border border-border/60 bg-background/30 text-foreground/80 backdrop-blur-md transition hover:bg-background/70 hover:text-foreground"
      >
        <Download className="h-3.5 w-3.5" />
      </button>
    </span>
  );
}

function renderInline(text: string, fullContent = text): ReactNode[] {
  const nodes: ReactNode[] = [];
  const regex = /data:application\/pdf;base64,[A-Za-z0-9+/=\r\n]+|<br\s*\/?>|!\[([^\]]*)\]\(([^)]+)\)|\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\)/gi;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = regex.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    if (isPdfDataUrl(m[0])) {
      nodes.push(<PdfBlock key={i++} url={m[0].replace(/\s/g, "")} fallbackContent={fullContent} />);
    } else if (m[0].toLowerCase().startsWith("<br")) {
      nodes.push(<br key={i++} />);
    } else if (m[1] !== undefined && m[2] !== undefined) {
      const url = safeMediaUrl(m[2]);
      if (url) {
        const kind = isAudioUrl(url) ? "audio" : isVideoUrl(url) ? "video" : "image";
        nodes.push(<MediaBlock key={i++} url={url} alt={m[1] || ""} kind={kind} />);
      } else {
        nodes.push(m[0]);
      }
    } else if (m[3] !== undefined) {
      nodes.push(<strong key={i++}>{m[3]}</strong>);
    } else if (m[4] !== undefined) {
      const codeText = m[4].trim();
      if (/\.pdf$/i.test(codeText)) {
        const filename = codeText.replace(/^download\s+pdf\s*[-:–]\s*/i, "").trim();
        nodes.push(<PdfExportButton key={i++} content={fullContent} filename={filename} />);
      } else {
        nodes.push(<code key={i++}>{m[4]}</code>);
      }
    } else if (m[5] !== undefined && m[6] !== undefined) {
      const label = m[5];
      const target = m[6];
      if (isPdfDataUrl(target)) {
        nodes.push(<PdfBlock key={i++} url={target.replace(/\s/g, "")} />);
      } else {
        const href = safeLinkUrl(target);
        nodes.push(href ? <a key={i++} href={href} target="_blank" rel="noopener noreferrer nofollow ugc">{label}</a> : <Fragment key={i++}>{label}</Fragment>);
      }
    }
    last = regex.lastIndex;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

export function Markdown({ text }: { text: string }) {
  const lines = text.split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.startsWith("```")) {
      const lang = line.slice(3).trim();
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) {
        buf.push(lines[i]);
        i++;
      }
      i++;
      blocks.push(<CodeBlock key={key++} code={buf.join("\n")} lang={lang} />);
      continue;
    }


    if (isHorizontalRule(line)) {
      blocks.push(<hr key={key++} className="my-6 border-0 border-t border-border" />);
      i++;
      continue;
    }

    if (isTableRow(line) && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const body: string[] = [];
      const header = line;
      i += 2;
      while (i < lines.length && isTableRow(lines[i]) && !isTableSeparator(lines[i])) {
        body.push(lines[i]);
        i++;
      }
      blocks.push(renderTable(header, body, key++));
      continue;
    }

    const sectionHeading = researchSectionHeading(line);
    if (sectionHeading) {
      blocks.push(<h2 key={key++}>{renderInline(sectionHeading, text)}</h2>);
      i++;
      continue;
    }

    if (line.startsWith(">")) {
      const buf: string[] = [];
      while (i < lines.length && lines[i].startsWith(">")) {
        buf.push(lines[i].replace(/^>\s?/, ""));
        i++;
      }
      blocks.push(
        <blockquote key={key++}>
          {buf.map((l, idx) => (
            <Fragment key={idx}>
              {renderInline(l, text)}
              {idx < buf.length - 1 && <br />}
            </Fragment>
          ))}
        </blockquote>,
      );
      continue;
    }

    const h = /^(#{1,3})\s+(.*)/.exec(line);
    if (h) {
      const level = h[1].length;
      const content = renderInline(h[2], text);
      if (level === 1) blocks.push(<h1 key={key++}>{content}</h1>);
      else if (level === 2) blocks.push(<h2 key={key++}>{content}</h2>);
      else blocks.push(<h3 key={key++}>{content}</h3>);
      i++;
      continue;
    }

    if (/^[-*]\s+/.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
        buf.push(lines[i].replace(/^[-*]\s+/, ""));
        i++;
      }
      blocks.push(
        <ul key={key++}>
          {buf.map((l, idx) => (
            <li key={idx}>{renderInline(l, text)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    if (/^\d+\.\s+/.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        buf.push(lines[i].replace(/^\d+\.\s+/, ""));
        i++;
      }
      blocks.push(
        <ol key={key++}>
          {buf.map((l, idx) => (
            <li key={idx}>{renderInline(l, text)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    if (line.trim() === "") {
      i++;
      continue;
    }
    const buf: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].startsWith(">") &&
      !lines[i].startsWith("```") &&
      !isHorizontalRule(lines[i]) &&
      !(isTableRow(lines[i]) && i + 1 < lines.length && isTableSeparator(lines[i + 1])) &&
      !researchSectionHeading(lines[i]) &&
      !/^[-*]\s+/.test(lines[i]) &&
      !/^\d+\.\s+/.test(lines[i]) &&
      !/^#{1,3}\s+/.test(lines[i])
    ) {
      buf.push(lines[i]);
      i++;
    }
    if (buf.length) {
      blocks.push(
        <p key={key++}>
          {buf.map((l, idx) => (
            <Fragment key={idx}>
              {renderInline(l, text)}
              {idx < buf.length - 1 && <br />}
            </Fragment>
          ))}
        </p>,
      );
    }
  }

  return <div className="miradge-prose">{blocks}</div>;
}
