// Minimal markdown renderer for MIRADGE: bold, blockquote, lists, code, headings, images, videos.

import { Fragment, type ReactNode } from "react";

function isVideoUrl(url: string) {
  return /\.(mp4|webm|mov)(\?|$)/i.test(url) || url.includes("wavespeed") && url.includes("video");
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
      const url = m[2];
      if (isVideoUrl(url)) {
        nodes.push(
          <video
            key={i++}
            src={url}
            controls
            playsInline
            className="my-2 max-w-full rounded-2xl border border-border"
          />,
        );
      } else {
        nodes.push(
          <img
            key={i++}
            src={url}
            alt={m[1] || ""}
            className="my-2 max-w-full rounded-2xl border border-border"
          />,
        );
      }
    } else if (m[3]) nodes.push(<strong key={i++}>{m[3]}</strong>);
    else if (m[4]) nodes.push(<code key={i++}>{m[4]}</code>);
    else if (m[5]) nodes.push(
      <a key={i++} href={m[6]} target="_blank" rel="noreferrer">
        {m[5]}
      </a>,
    );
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
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) {
        buf.push(lines[i]);
        i++;
      }
      i++;
      blocks.push(
        <pre key={key++}>
          <code>{buf.join("\n")}</code>
        </pre>,
      );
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
