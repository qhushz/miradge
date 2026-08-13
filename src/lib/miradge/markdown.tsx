// Minimal markdown renderer for MIRADGE: bold, blockquote, lists, code, headings, images, videos, audio.

import { Fragment, type ReactNode } from "react";
import { Download } from "lucide-react";
import { CodeBlock } from "@/components/miradge/CodeBlock";
import { safeLinkUrl, safeMediaUrl } from "@/lib/miradge/safe-url";



function isVideoUrl(url: string) {
  return /\.(mp4|webm|mov)(\?|$)/i.test(url) || (url.includes("wavespeed") && url.includes("video"));
}

function isAudioUrl(url: string) {
  return /^data:audio\//i.test(url) || /\.(mp3|wav|ogg|m4a)(\?|$)/i.test(url);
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

function MediaBlock({ url, alt, kind }: { url: string; alt: string; kind: "image" | "video" | "audio" }) {
  const ext = kind === "image" ? "png" : kind === "video" ? "mp4" : "mp3";
  const name = `miradge-${kind}-${Date.now()}.${ext}`;
  return (
    <span className="group relative my-2 inline-block max-w-full align-top">
      {kind === "image" && (
        <img src={url} alt={alt} className="max-w-full rounded-2xl border border-border" />
      )}
      {kind === "video" && (
        <video src={url} controls playsInline className="max-w-full rounded-2xl border border-border" />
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

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const regex = /!\[([^\]]*)\]\(([^)]+)\)|\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = regex.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    if (m[2] !== undefined) {
      // Model/user supplied URL: only http(s) or whitelisted media data URLs.
      const url = safeMediaUrl(m[2]);
      if (url) {
        const kind = isAudioUrl(url) ? "audio" : isVideoUrl(url) ? "video" : "image";
        nodes.push(<MediaBlock key={i++} url={url} alt={m[1] || ""} kind={kind} />);
      } else {
        nodes.push(m[1] || "");
      }
    } else if (m[3]) nodes.push(<strong key={i++}>{m[3]}</strong>);
    else if (m[4]) nodes.push(<code key={i++}>{m[4]}</code>);
    else if (m[5]) {
      const href = safeLinkUrl(m[6]);
      nodes.push(
        href ? (
          <a key={i++} href={href} target="_blank" rel="noopener noreferrer nofollow ugc">
            {m[5]}
          </a>
        ) : (
          <Fragment key={i++}>{m[5]}</Fragment>
        ),
      );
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
              {renderInline(l)}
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
      const content = renderInline(h[2]);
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
            <li key={idx}>{renderInline(l)}</li>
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
            <li key={idx}>{renderInline(l)}</li>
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
              {renderInline(l)}
              {idx < buf.length - 1 && <br />}
            </Fragment>
          ))}
        </p>,
      );
    }
  }

  return <div className="miradge-prose">{blocks}</div>;
}
