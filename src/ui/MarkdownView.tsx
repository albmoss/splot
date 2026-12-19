import { Fragment, type ReactNode } from "react";

function safeHttpUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

const INLINE_SOURCE = "`([^`\\n]+)`|\\[([^\\]]+)\\]\\(([^)\\s]+)\\)|\\*\\*([^*\\n]+)\\*\\*|\\*([^*\\n]+)\\*|(https?:\\/\\/[^\\s<)]+)";

function renderInline(text: string, prefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  let idx = 0;
  const re = new RegExp(INLINE_SOURCE, "g");
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null) {
    if (match.index > last) {
      nodes.push(text.slice(last, match.index));
    }
    const key = `${prefix}-${idx++}`;
    if (match[1] !== undefined) {
      nodes.push(
        <code key={key} className="md-code">
          {match[1]}
        </code>,
      );
    } else if (match[2] !== undefined && match[3] !== undefined) {
      const href = safeHttpUrl(match[3]);
      if (href) {
        nodes.push(
          <a key={key} className="md-link" href={href} target="_blank" rel="noopener noreferrer">
            {renderInline(match[2], `${key}-l`)}
          </a>,
        );
      } else {
        nodes.push(match[2]);
      }
    } else if (match[4] !== undefined) {
      nodes.push(<strong key={key}>{renderInline(match[4], `${key}-b`)}</strong>);
    } else if (match[5] !== undefined) {
      nodes.push(<em key={key}>{renderInline(match[5], `${key}-i`)}</em>);
    } else if (match[6] !== undefined) {
      const rawUrl = match[6].replace(/[.,;:!?]+$/, "");
      const trailing = match[6].slice(rawUrl.length);
      const href = safeHttpUrl(rawUrl);
      if (href) {
        nodes.push(
          <Fragment key={key}>
            <a className="md-link" href={href} target="_blank" rel="noopener noreferrer">
              {rawUrl}
            </a>
            {trailing}
          </Fragment>,
        );
      } else {
        nodes.push(match[6]);
      }
    }
    last = match.index + match[0].length;
  }
  if (last < text.length) {
    nodes.push(text.slice(last));
  }
  return nodes;
}

function isHorizontalRule(line: string): boolean {
  return /^(?:\s*[-*_]\s*){3,}$/.test(line);
}

function isBlockStart(line: string): boolean {
  return (
    /^```/.test(line) ||
    /^#{1,4}\s+/.test(line) ||
    /^>\s?/.test(line) ||
    /^[-*]\s+/.test(line) ||
    /^\d+\.\s+/.test(line) ||
    isHorizontalRule(line)
  );
}

function renderBlocks(lines: string[], keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  let i = 0;
  let blockIndex = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }

    const key = `${keyPrefix}-b${blockIndex++}`;

    if (/^```/.test(line)) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i]!)) {
        codeLines.push(lines[i]!);
        i++;
      }
      if (i < lines.length) i++;
      out.push(
        <pre key={key} className="md-pre">
          <code>{codeLines.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    const heading = /^(#{1,4})\s+(.+)$/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      const content = renderInline(heading[2]!.trim(), key);
      if (level === 1) out.push(<h1 key={key} className="md-h1">{content}</h1>);
      else if (level === 2) out.push(<h2 key={key} className="md-h2">{content}</h2>);
      else if (level === 3) out.push(<h3 key={key} className="md-h3">{content}</h3>);
      else out.push(<h4 key={key} className="md-h4">{content}</h4>);
      i++;
      continue;
    }

    if (isHorizontalRule(line)) {
      out.push(<hr key={key} className="md-hr" />);
      i++;
      continue;
    }

    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i]!)) {
        quoteLines.push(lines[i]!.replace(/^>\s?/, ""));
        i++;
      }
      out.push(
        <blockquote key={key} className="md-quote">
          {renderBlocks(quoteLines, `${key}-q`)}
        </blockquote>,
      );
      continue;
    }

    if (/^[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i]!)) {
        items.push(lines[i]!.replace(/^[-*]\s+/, ""));
        i++;
      }
      out.push(
        <ul key={key} className="md-ul">
          {items.map((item, idx) => (
            <li key={`${key}-li${idx}`}>{renderInline(item, `${key}-li${idx}`)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i]!)) {
        items.push(lines[i]!.replace(/^\d+\.\s+/, ""));
        i++;
      }
      out.push(
        <ol key={key} className="md-ol">
          {items.map((item, idx) => (
            <li key={`${key}-li${idx}`}>{renderInline(item, `${key}-li${idx}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    const paraLines: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !isBlockStart(lines[i]!)) {
      paraLines.push(lines[i]!);
      i++;
    }
    if (paraLines.length === 0) {
      paraLines.push(lines[i]!);
      i++;
    }
    out.push(
      <p key={key} className="md-p">
        {paraLines.map((pl, idx) => (
          <Fragment key={`${key}-l${idx}`}>
            {idx > 0 && <br />}
            {renderInline(pl, `${key}-l${idx}`)}
          </Fragment>
        ))}
      </p>,
    );
  }

  return out;
}

export function MarkdownView({ text, className }: { text: string; className?: string }) {
  const normalized = text.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return null;
  const blocks = renderBlocks(normalized.split("\n"), "md");
  return <div className={className ? `md-view ${className}` : "md-view"}>{blocks}</div>;
}
