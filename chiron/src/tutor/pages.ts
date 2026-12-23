// His files, a page at a time: what a new course is read from, and the pages a topic cites, so that the tutor starts
// with them in hand instead of opening files.
import { execFile } from "node:child_process";
import { readFile, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { promisify } from "node:util";
import type { Course } from "../core/log.ts";

const MOST = 6; // passages in one brief
const LONG = 3000; // characters of one passage: a dense book page
const run = promisify(execFile);

interface Cited {
  passages: { source: string; page: number; pdf: boolean; text: string }[]; // only a PDF's pages are its own
  files: { source: string; path: string; at?: string }[]; // every file cited, for a closer look
}

export const isPdf = (path: string) => /\.pdf$/i.test(path);
export const readable = (path: string) => /\.(pdf|md|txt|tex|html?|ipynb)$/i.test(path);
const NAMED: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', nbsp: " " };
/** What a web page says, without its code. Maths written as \(…\) or $…$ is text, so it stays. */
const plain = (html: string) =>
  html
    .replace(/<!--[\s\S]*?-->|<(script|style|svg|head)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<li\b[^>]*>\s*<a\b[^>]*href="#[\s\S]*?<\/a>/gi, "") // its list of contents names every heading
    .replace(/<\/?([a-z]\w*)(?:"[^"]*"|'[^']*'|[^'">])*>/gi, (_, tag) =>
      /^(p|div|h\d|li|tr|pre|table|section|br|dt|dd)$/i.test(tag) ? "\n" : "",
    )
    .replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, dec, hex, name) =>
      name ? (NAMED[name] ?? whole) : String.fromCodePoint(dec ? +dec : Number.parseInt(hex, 16)),
    )
    .replace(/[ \t]+/g, " ")
    .replace(/\s*\n\s*/g, "\n");

/** A notebook's cells, without what they printed. */
const cells = (json: string) =>
  JSON.parse(json)
    .cells.map((c: { source: string | string[] }) => [c.source].flat().join(""))
    .join("\n\n");
const SAYS: Record<string, (t: string) => string> = { html: plain, htm: plain, ipynb: cells };

const read = new Map<string, Promise<string[]>>();
/** A file's text, a page at a time. Read once, until the file changes. */
export async function pagesOf(path: string): Promise<string[]> {
  const key = `${path} ${(await stat(path)).mtimeMs}`;
  let text = read.get(key);
  if (!text) {
    if (isPdf(path))
      text = run("/opt/homebrew/bin/pdftotext", ["-layout", path, "-"], {
        maxBuffer: 2 ** 28,
      }).then((r) => r.stdout.split("\f").slice(0, -1));
    else if (readable(path))
      text = readFile(path, "utf8").then((t) => {
        const said = SAYS[extname(path).slice(1).toLowerCase()]?.(t) ?? t;
        // A picture written into the text has no spaces, and is none of his words.
        return said.replace(/\S{3000,}/g, "").match(/\S[\s\S]{0,2999}(?=\s|$)/g) ?? [];
      });
    else return [];
    read.set(key, text);
    text.catch(() => read.delete(key)); // it may be on its way from iCloud
  }
  return text;
}

/** One page of a PDF as a JPEG, for a page without text. */
export const picture = (path: string, page: number) =>
  run(
    "/opt/homebrew/bin/pdftoppm",
    ["-jpeg", "-scale-to", "1200", "-f", `${page}`, "-l", `${page}`, path],
    { encoding: "base64", maxBuffer: 2 ** 26 },
  ).then((r) => r.stdout);

const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu));

/** "p. 14", "pages 14-16", "slide 3, 7" or a bare "14": page numbers, first to last. */
export function numbers(at: string): number[] {
  const list = "\\d+(?:\\s*[-–]\\s*\\d+)?(?:\\s*(?:,|and|&)\\s*\\d+(?:\\s*[-–]\\s*\\d+)?)*";
  const found =
    at.match(new RegExp(`^\\s*(${list})\\s*$`)) ??
    at.match(new RegExp(`\\b(?:pp?|pages?|slides?|pag)\\b\\.?\\s*(${list})`, "i"));
  return (found?.[1]?.match(/\d+(?:\s*[-–]\s*\d+)?/g) ?? []).flatMap((part) => {
    const [from, to = from] = part.split(/\s*[-–]\s*/).map(Number) as [number, number?];
    return Array.from({ length: Math.min(MOST, Math.max(1, to - from + 1)) }, (_, i) => from + i);
  });
}

/** The page with that heading, else the earliest that holds most of the reference's own words, if at least half. */
export function holding(pages: readonly string[], at: string): number | undefined {
  const [first] = at.split(";") as [string];
  const title = first.match(/[\p{L}\p{N}]+/gu)?.join("[^\\p{L}\\p{N}]+");
  const line = new RegExp(`^[^\\p{L}\\p{N}]*${title}[^\\p{L}\\p{N}]*$`, "imu"); // one of its own
  const own = title ? pages.findIndex((text) => line.test(text)) : -1;
  if (own >= 0) return own + 1;
  const want = words(at);
  let best = { page: 0, share: 0 };
  pages.forEach((text, i) => {
    const have = words(text);
    const said = text.replace(/\s+/g, " ").toLowerCase().includes(at.toLowerCase().trim());
    const share = [...want].filter((w) => have.has(w)).length / (want.size || 1) + (said ? 1 : 0);
    if (share > best.share) best = { page: i + 1, share };
  });
  return best.share >= 0.5 ? best.page : undefined;
}

export async function cited(course: Course, topic: string): Promise<Cited> {
  const t = course.topics[topic]!;
  const files: Cited["files"] = [];
  const found = await Promise.all(
    t.refs.map(async ({ source, at }) => {
      const s = course.sources[source];
      if (!s) return [];
      const path = join(s.path.startsWith("/") ? "" : (course.folder ?? ""), s.path);
      const name = s.title ?? source;
      files.push({ source: name, path, at });
      const pages = await pagesOf(path).catch(() => []); // gone, or poppler is: he can still be taught
      const pdf = isPdf(path);
      const listed = pdf ? numbers(at ?? "") : [];
      const near = listed.length ? listed : [holding(pages, at || t.title) ?? 0];
      return near.flatMap((page) => {
        const text = pages[page - 1]
          ?.replace(/ {3,}/g, "  ")
          .replace(/\n{3,}/g, "\n\n")
          .trim();
        if (text === undefined || !(text || pdf)) return [];
        return [{ source: name, page, pdf, text: text.slice(0, LONG) || "(a picture: Read it)" }];
      });
    }),
  );
  // Every reference's first page before any reference's second.
  const passages: Cited["passages"] = [];
  for (let i = 0; i < MOST; i++)
    for (const own of found) {
      const p = own[i];
      if (p && !passages.some((x) => x.source === p.source && x.page === p.page)) passages.push(p);
    }
  return { passages: passages.slice(0, MOST), files };
}
