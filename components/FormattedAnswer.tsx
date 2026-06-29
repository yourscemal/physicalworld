import { Fragment, type ReactNode } from "react";

/**
 * Minimal, dependency-free renderer for the light markdown Claude returns:
 * **bold**, `code`, bullet lists ("- " / "* "), numbered lists ("1. "), and
 * blank-line-separated paragraphs. Avoids pulling in a full markdown stack.
 */
export function FormattedAnswer({ text }: { text: string }) {
  const blocks = parseBlocks(text);
  return (
    <div className="space-y-3 text-[15px] leading-relaxed text-slate-100">
      {blocks.map((block, i) => {
        if (block.type === "ul") {
          return (
            <ul key={i} className="space-y-1.5">
              {block.items.map((item, j) => (
                <li key={j} className="flex gap-2">
                  <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-accent/70" />
                  <span>{renderInline(item)}</span>
                </li>
              ))}
            </ul>
          );
        }
        if (block.type === "ol") {
          return (
            <ol key={i} className="space-y-1.5">
              {block.items.map((item, j) => (
                <li key={j} className="flex gap-2">
                  <span className="font-mono text-xs text-accent/70">{j + 1}.</span>
                  <span>{renderInline(item)}</span>
                </li>
              ))}
            </ol>
          );
        }
        return <p key={i}>{renderInline(block.text)}</p>;
      })}
    </div>
  );
}

type Block =
  | { type: "p"; text: string }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: string[] };

function parseBlocks(text: string): Block[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];

  const flushPara = () => {
    if (para.length) {
      blocks.push({ type: "p", text: para.join(" ").trim() });
      para = [];
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    const bullet = /^[-*]\s+(.*)$/.exec(trimmed);
    const numbered = /^\d+[.)]\s+(.*)$/.exec(trimmed);

    if (bullet) {
      flushPara();
      const items = [bullet[1]];
      while (i + 1 < lines.length) {
        const next = /^[-*]\s+(.*)$/.exec(lines[i + 1].trim());
        if (!next) break;
        items.push(next[1]);
        i++;
      }
      blocks.push({ type: "ul", items });
    } else if (numbered) {
      flushPara();
      const items = [numbered[1]];
      while (i + 1 < lines.length) {
        const next = /^\d+[.)]\s+(.*)$/.exec(lines[i + 1].trim());
        if (!next) break;
        items.push(next[1]);
        i++;
      }
      blocks.push({ type: "ol", items });
    } else if (trimmed === "") {
      flushPara();
    } else {
      // Strip markdown headings down to plain emphasized text.
      para.push(trimmed.replace(/^#{1,6}\s+/, ""));
    }
  }
  flushPara();
  return blocks;
}

function renderInline(text: string): ReactNode {
  const nodes: ReactNode[] = [];
  const regex = /\*\*(.+?)\*\*|__(.+?)__|`(.+?)`|\*(.+?)\*/g;
  let last = 0;
  let key = 0;
  let m: RegExpExecArray | null;

  while ((m = regex.exec(text)) !== null) {
    if (m.index > last) nodes.push(<Fragment key={key++}>{text.slice(last, m.index)}</Fragment>);
    if (m[1] != null || m[2] != null) {
      nodes.push(
        <strong key={key++} className="font-semibold text-white">
          {m[1] ?? m[2]}
        </strong>,
      );
    } else if (m[3] != null) {
      nodes.push(
        <code
          key={key++}
          className="rounded bg-ink-line/80 px-1 py-0.5 font-mono text-[13px] text-accent"
        >
          {m[3]}
        </code>,
      );
    } else if (m[4] != null) {
      nodes.push(
        <em key={key++} className="italic">
          {m[4]}
        </em>,
      );
    }
    last = regex.lastIndex;
  }
  if (last < text.length) nodes.push(<Fragment key={key++}>{text.slice(last)}</Fragment>);
  return nodes;
}
