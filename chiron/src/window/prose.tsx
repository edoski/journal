// The tutor's Markdown, drawn as React elements: nothing it writes is ever run as HTML. Maths is taken
// out first, because Markdown would eat its backslashes, and put back when the text is drawn.
import katex from "katex";
import { marked, type Token, type Tokens } from "marked";
import { Fragment, memo, type ReactNode } from "react";

interface Maths {
  tex: string;
  source: string;
  display: boolean;
  before: string; // a formula never parts from the bracket before it or the punctuation after it
  after: string;
}
// Code is matched first so that maths inside it stays code. A dollar opens maths only next to its formula, and
// never closes before a digit: "$5 and $10" is money.
const CODE = /(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/.source;
const FORMULA = [
  /(?<!\\)\\\[(?<a>[\s\S]+?)\\\](?<aa>[.,;:]?)/,
  /\$\$(?<b>[\s\S]+?)\$\$(?<bb>[.,;:]?)/,
  /(?<pre>\(?)(?:(?<!\\)\\\((?<c>[\s\S]+?)\\\)|(?<![\\$])\$(?<d>[^\s$](?:[^$\n]*[^\s\\$])?)\$(?!\d))(?<post>[.,;:?!)]*)/,
].map((r) => r.source);
const PART = new RegExp([CODE, ...FORMULA].join("|"), "g");
// A formula whose end has not arrived yet.
const HALF = /(?:(?<!\\)\\[[(]|\$\$|\$(?=[^\s\d$][^$\n]*$)|\$$|\\$)[\s\S]*$/;
// One that never got its end: KaTeX refuses it, so its source shows.
const ENDLESS = /(?<!\\)\\[[(](?:(?!\n\s*\n)[\s\S])*/;
const SLOT = /\uE000(\d+)\uE001/;

// All of KaTeX's faces at the start: one that came with its first formula would shift the line it is on.
for (const face of document.fonts) if (face.family.includes("KaTeX")) void face.load();

const drawn = new Map<string, string | null>();
function html(tex: string, display: boolean) {
  const key = `${display}${tex}`;
  if (!drawn.has(key))
    try {
      drawn.set(
        key,
        katex.renderToString(tex, { displayMode: display, output: "html", strict: false }),
      );
    } catch {
      drawn.set(key, null);
    }
  return drawn.get(key);
}

function Formula({ tex, source, display, before, after }: Maths) {
  const made = html(display ? tex + after : tex, display);
  if (!made) return <code className="broken">{before + source + after}</code>;
  const math = <span className="tex" dangerouslySetInnerHTML={{ __html: made }} />;
  if (display) return <span className="eq">{math}</span>;
  return before || after ? (
    <span className="nb">
      {before}
      {math}
      {after}
    </span>
  ) : (
    math
  );
}

function draw(tokens: Token[] | undefined, maths: Maths[]): ReactNode[] {
  // Every sentence is an element of its own, so that one more never touches those already there.
  const text = (s: string) =>
    s
      .split(/(\uE000\d+\uE001)|(?<=(?:^|[.!?:\uE001])\s+)/)
      .filter(Boolean)
      .map((part, i) => {
        const slot = SLOT.exec(part);
        return slot ? (
          <Formula key={i} {...maths[Number(slot[1])]!} />
        ) : (
          <span key={i}>{part}</span>
        );
      });
  const code = (s: string) => s.replaceAll("\uE002", "\\").replaceAll("\uE003", "$");
  return (tokens ?? []).map((token, i) => {
    const t = token as Tokens.Generic;
    const inside = () => (t.tokens ? draw(t.tokens, maths) : text(t.text));
    const cell = (c: Tokens.TableCell, Tag: "td" | "th", k: number) => (
      <Tag key={k} style={{ textAlign: c.align ?? undefined }}>
        {draw(c.tokens, maths)}
      </Tag>
    );
    switch (t.type) {
      case "space":
      case "def":
      case "checkbox":
        return null;
      case "paragraph":
        return <p key={i}>{inside()}</p>;
      case "heading":
        return (
          <p key={i}>
            <strong>{inside()}</strong>
          </p>
        );
      case "strong":
        return <strong key={i}>{inside()}</strong>;
      case "em":
        return <em key={i}>{inside()}</em>;
      case "del":
        return <del key={i}>{inside()}</del>;
      case "blockquote":
        return <blockquote key={i}>{inside()}</blockquote>;
      case "list": {
        const Tag = t.ordered ? "ol" : "ul";
        return (
          <Tag key={i} start={t.ordered && t.start !== 1 ? t.start : undefined}>
            {draw(t.items, maths)}
          </Tag>
        );
      }
      case "list_item":
        return <li key={i}>{inside()}</li>;
      case "code":
        return (
          <pre key={i}>
            <code>{code(t.text)}</code>
          </pre>
        );
      case "codespan":
        return <code key={i}>{code(t.text)}</code>;
      case "table":
        return (
          <table key={i}>
            <thead>
              <tr>{t.header.map((c: Tokens.TableCell, k: number) => cell(c, "th", k))}</tr>
            </thead>
            <tbody>
              {t.rows.map((row: Tokens.TableCell[], r: number) => (
                <tr key={r}>{row.map((c, k) => cell(c, "td", k))}</tr>
              ))}
            </tbody>
          </table>
        );
      case "link":
        return /^https?:/i.test(t.href) ? (
          <a key={i} href={t.href} target="_blank" rel="noreferrer">
            {inside()}
          </a>
        ) : (
          <span key={i}>{inside()}</span>
        );
      case "br":
        return <br key={i} />;
      case "hr":
        return <hr key={i} />;
      case "text":
        return <Fragment key={i}>{inside()}</Fragment>;
      default: // raw HTML, images: shown as they were written
        return <span key={i}>{text(t.text || t.raw)}</span>;
    }
  });
}

/** `half`: more of it may still come, so a formula without its end waits instead of showing raw. */
export const Prose = memo(
  ({ md, inline, half }: { md: string; inline?: boolean; half?: boolean }) => {
    const maths: Maths[] = [];
    let out = md.replace(PART, (source, ...rest) => {
      const g = rest.at(-1) as Record<string, string | undefined>;
      const tex = g.a ?? g.b ?? g.c ?? g.d;
      if (tex === undefined) return source.replaceAll("\\", "\uE002").replaceAll("$", "\uE003"); // code
      const display = (g.a ?? g.b) !== undefined;
      const before = g.pre ?? "";
      const after = g.aa || g.bb || g.post || "";
      const own = source.slice(before.length, source.length - after.length);
      maths.push({ tex, source: own, display: display && !inline, before, after });
      return `\uE000${maths.length - 1}\uE001`;
    });
    if (half) out = out.replace(HALF, "");
    else
      out = out.replace(ENDLESS, (source) => {
        maths.push({ tex: source, source, display: false, before: "", after: "" });
        return `\uE000${maths.length - 1}\uE001`;
      });
    const lexer = marked.Lexer;
    const body = draw(inline ? lexer.lexInline(out) : lexer.lex(out), maths);
    return inline ? body : <div className="prose">{body}</div>;
  },
);
