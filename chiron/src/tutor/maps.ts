// A course from a folder. Every file is read once, by a Claude with no tools, and one more joins what was found.
import { randomUUID } from "node:crypto";
import { type Dirent, existsSync, realpathSync } from "node:fs";
import { glob, readdir, stat } from "node:fs/promises";
import { basename, join, relative, resolve } from "node:path";
import { ReadableStream } from "node:stream/web";
import { query, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { Notice } from "../api.ts";
import { apply, told } from "../core/course.ts";
import { arcs, studied } from "../core/exam.ts";
import type { Course, Day, Event, Record_ } from "../core/log.ts";
import { read } from "../core/review.ts";
import { fold, list } from "../core/views.ts";
import { map } from "./brief.ts";
import { type App, ended, heard, launch, lost, others, trouble, type Why } from "./claude.ts";
import { isPdf, pagesOf, picture, readable } from "./pages.ts";

const [FILES, PAGES] = [80, 3000]; // more is not one course
const LONG = 200; // pages: of a longer file only its contents, and how each page begins
const [PICTURES, ROOM] = [40, 400_000]; // pages without text, and characters, in one call
const KINDS = ["lectures", "exercises", "exam", "other", "book"] as const; // in the order a topic cites them

const [text, texts] = [z.string(), z.array(z.string())];
const found = z.object({
  kind: z.enum(KINDS),
  topics: z.array(z.object({ title: text, at: text, needs: texts })),
  exam: texts,
});
const topic = { title: text, arc: text, needs: texts, from: texts, out: text.optional() };
const exam = { title: text, options: texts, form: text.optional(), topics: texts.optional() };
const made = z.object({
  title: text,
  topics: z.record(text, z.object(topic)),
  exams: z.record(text, z.object(exam)),
});
type Found = z.infer<typeof found>;
type File = { path: string; key: string; file: string; pages: number }; // key: changes with it

const BUILT = /^(node_modules|__pycache__|venv|build|dist|out|target)$/;
const NAMED = /\.(pptx?|docx?|key|pages|od[pt]|rtf|epub|djvu|ps|png|jpe?g|heic|tiff?|zip)$/i;
/** What a folder holds beside what the course `has`, and what cannot be read. Too much is thrown, in words. */
export async function look(folder: string, has: readonly string[] = []) {
  const [paths, unread, files]: [string[], string[], File[]] = [[], [], []];
  if ((await stat(folder)).isFile()) throw "is one file: drop its folder";
  await readdir(folder); // fails when it may not be read, where `glob` finds nothing
  // `glob` passes over what is hidden, and what a link leads to is here already or is not the course's.
  const exclude = ({ name, parentPath: at }: Dirent) =>
    BUILT.test(name) || (/_files$/.test(name) && existsSync(join(at, `${name.slice(0, -6)}.html`)));
  for await (const e of glob("**/*", { cwd: folder, withFileTypes: true, exclude })) {
    const path = join(e.parentPath, e.name);
    if (!e.isFile() || has.includes(path)) continue;
    if (readable(path)) paths.push(path);
    else if (NAMED.test(path)) unread.push(relative(folder, path));
    if (paths.length > FILES) throw `holds more than ${FILES} files, too many for one course`;
  }
  let all = 0;
  for (const path of paths.sort(new Intl.Collator("en", { numeric: true }).compare)) {
    const key = `${path} ${(await stat(path)).mtimeMs}`; // fails when the disk has just gone
    const [file, pages] = [relative(folder, path), (await pagesOf(path).catch(() => [])).length];
    if (pages) files.push({ path, key, file, pages });
    else unread.push(file);
    all += pages;
    if (all > PAGES) throw `holds more than ${PAGES} pages, too many for one course`;
  }
  return { files, unread };
}

type Block = Exclude<SDKUserMessage["message"]["content"], string>[number];
type Ask = <T>(content: Block[], shape: z.ZodType<T>) => Promise<T>;
/** A Claude with no tools, no folder and one turn. When there is no answer, why is thrown. */
export const asking =
  (x: App, stop: AbortController): Ask =>
  async (content, shape) => {
    let why: Why = lost(x.account?.()) ?? { is: "stopped" };
    if (why.is !== "stopped" || stop.signal.aborted) throw why;
    const message = { role: "user" as const, content };
    const said = { type: "user" as const, parent_tool_use_id: null, message };
    const run = query({
      prompt: new ReadableStream({ start: (to) => to.enqueue(said) }), // open to the end: without the app it dies
      options: {
        ...launch(x, "map.md"),
        effort: "medium", // high found the same, no sooner
        tools: [],
        maxTurns: 1,
        outputFormat: { type: "json_schema", schema: z.toJSONSchema(shape, { target: "draft-7" }) },
        abortController: stop,
      },
    });
    try {
      for await (const m of run) {
        why = heard(m, why);
        if (m.type === "result" && "structured_output" in m)
          return shape.parse(m.structured_output);
        if (ended(m)) break;
      }
    } catch {
      // It said why before it died, or it was stopped.
    }
    throw why;
  };

/** What one file holds: every page goes as its text or, when it has none, as a picture. */
export async function readFile(ask: Ask, { path, pages: total }: File): Promise<Found> {
  const [long, pdf] = [total > LONG, isPdf(path)];
  const head = `The file ${JSON.stringify(basename(path))}, ${total} pages${long ? ": its contents, and how each page begins" : ""}.`;
  const parts: Found[] = [];
  let [own, room, pictures]: [Block[], number, number] = [[], 0, 0];
  const send = async () => {
    parts.push(await ask([{ type: "text", text: head }, ...own], found));
    [own, room, pictures] = [[], 0, 0];
  };
  for (const [i, page] of (await pagesOf(path)).entries()) {
    const all = page.replace(/ {3,}/g, "  ").trim();
    const said = long && i >= 20 ? all.split("\n", 2).join(" / ").slice(0, 120) : all;
    const bare = pdf && all.replace(/\s/g, "").length < 20 && !(long && i >= PICTURES);
    if (pictures + Number(bare) > PICTURES || room + said.length > ROOM) await send();
    own.push({ type: "text", text: pdf ? `[page ${i + 1}] ${said}` : said });
    room += said.length;
    if (!bare) continue;
    pictures++;
    const data = await picture(path, i + 1);
    own.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data } });
  }
  await send();
  const topics = parts.flatMap((p) =>
    p.topics.map(({ at, ...t }) => {
      const real = [...at.matchAll(/(\d+)(?:\s*[-–]\s*(\d+))?/g)].flatMap(([, a, b = a]) => {
        const [from, to] = [Number(a), Math.min(Number(b), total)];
        return from < 1 || from > to ? [] : from === to ? from : `${from}-${to}`; // a page it does not have
      });
      return { ...t, at: pdf ? (real.length ? `p. ${real.join(", ")}` : "") : at };
    }),
  );
  return { kind: parts[0]!.kind, topics, exam: parts.flatMap((p) => p.exam) };
}

const many = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
const slug = (s: string) => (fold(s).match(/[a-z0-9]+/g) ?? ["x"]).join("-");
/** The files, with a name for each topic: f3.2 is the second of the third file. */
export const named = (files: readonly (File & Found)[]) =>
  files.map((f, i) => ({
    ...f,
    topics: f.topics.map((t, j) => ({ name: `f${i + 1}.${j + 1}`, ...t })),
  }));
interface Joining {
  events: readonly Event[]; // as they are now
  day: Day;
  id: string;
  base: Course; // as Claude is shown it
  files: ReturnType<typeof named>;
}

/** The course as it is now, with what was read in it. */
export function grow(x: Joining, m: z.infer<typeof made>): Course {
  const { events, day, id, base } = x;
  const saved = read(events, day).maps.get(id);
  const now = saved ?? base;
  const here = (name: string) => {
    const t = slug(name);
    return Object.keys(now.topics).find((k) => k === t || now.topics[k]!.was?.includes(t)) ?? t;
  };
  const files = x.files.toSorted((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
  const lectures = files.filter((f) => f.kind === "lectures");
  const topics: NonNullable<Parameters<typeof apply>[2]["topics"]> = {};
  for (const [name, { from, arc, needs, ...own }] of Object.entries(m.topics)) {
    const key = here(name);
    const cited = (some: typeof files) =>
      some.flatMap(({ file, topics }) =>
        topics.flatMap(({ name, at }) => (from.includes(name) ? { source: file, at } : [])),
      );
    // The tutor starts with the first few, so a lecture goes before what the topic has. Two may be one by now.
    const has = topics[key]?.refs ?? now.topics[key]?.refs ?? [];
    const refs = [...cited(lectures), ...has, ...cited(files.slice(lectures.length))];
    topics[key] = { refs };
    if (now.topics[key]) continue;
    // An arc he renamed meanwhile is the one that holds its topics.
    const held = base.chapters.find((c) => c.title === arc)?.topics.map(here);
    const to =
      now.chapters.find((c) => c.title === arc) ??
      now.chapters.find((c) => c.topics.some((t) => held?.includes(t)));
    topics[key] = { ...own, refs, arc: to?.title ?? arc, needs: [...new Set(needs.map(here))] };
  }
  const exams = Object.entries(m.exams).map(([k, { options, topics: own, ...e }]) => {
    const asked = own?.map(here);
    const part =
      asked?.length && Object.entries(topics).some(([t, { out }]) => !out && !asked.includes(t));
    const ahead = options.filter((d) => d >= day); // never confirmed: only his words do that
    return [slug(k), { ...e, options: ahead, ...(part && { topics: asked }) }];
  });
  const first = saved ? {} : { title: m.title, exams: Object.fromEntries(exams) };
  const sources = Object.fromEntries(files.map(({ file }) => [file, { path: file }]));
  return apply(events, day, { course: id, why: "", topics, ...first, sources, base });
}

/** One course of all that was found. What is wrong with it goes back once. */
export async function joinFiles(ask: Ask, x: Joining) {
  const what = x.files.map(({ path, key, ...f }) => JSON.stringify(f));
  const his = x.base.chapters.length
    ? `The course he studies already:\n${map(x.id, x.base, x.events)}\n\nWhat was found in its new files:`
    : `What was found in the files of ${JSON.stringify(x.base.title)}:`;
  const text = `Today is ${x.day}. ${his}\n${what.join("\n")}`;
  const first = await ask([{ type: "text", text }], made);
  const used = Object.values(first.topics).flatMap((t) => t.from);
  const bad = x.files
    .flatMap((f) => (f.kind === "lectures" ? f.topics : []))
    .flatMap(({ name }) => (used.includes(name) ? [] : `${name} is in no topic`));
  try {
    grow(x, first);
  } catch (e) {
    bad.push((e as Error).message);
  }
  if (!bad.length) return first;
  const again = `You answered:\n${JSON.stringify(first)}\n\nThat cannot be saved: ${bad.join("; ")}. Answer again, whole, with only that corrected.`;
  return ask([{ type: "text", text: `${text}\n\n${again}` }], made);
}

const real = (path: string) => (existsSync(path) ? realpathSync.native(path) : path);
const moved = (title: string) =>
  `The folder of ${title} can’t be opened. If it has moved, drop it here.`;

/** What is saved of a reading. Its course, if it has one; what was found, by file and time of change; a line: it is over. */
type Kept = { folder: string; course?: string; found?: Record<string, Found>; line?: string };
/** One folder at a time, apart from every page. All it has is `kept`, so a quit loses nothing. */
export function createReader(
  x: App & {
    record: Pick<Record_, "events" | "add" | "kept" | "keep">;
    busy(): boolean; // he waits for a reply, which comes first
    renew(course: string): void; // its tutors were told the course as it was
    ready(line: string): void;
  },
) {
  const kept = x.record.kept("reading");
  let now = kept ? open(JSON.parse(kept)) : undefined;
  const maps = () => read(x.record.events(), x.day()).maps;
  const add = (course: string, map: Course, why: string) => {
    const own = { id: randomUUID(), at: new Date().toISOString(), day: x.day(), page: "" };
    x.record.add({ ...own, course, kind: "course", body: { map, why } });
    x.renew(course);
  };

  /** One reading. All it holds is its own, and its first line is its last: nothing late from it touches another. */
  function open({ folder, course, found = {}, line }: Kept) {
    const id = randomUUID();
    const [stop, live, died] = [new AbortController(), new Set<string>(), new Set<string>()];
    const ask = asking(x, stop);
    let [title, other] = [basename(folder), ""];
    let files: File[] | undefined; // once they are counted
    let unread: string[] = [];
    let why: Why | undefined = { is: "stopped" }; // it waits for his Return, or for the start

    const save = () => {
      if (now?.id !== id) return;
      x.record.keep("reading", JSON.stringify({ folder, course, found, line }));
      x.changed();
    };
    const over = (said: string) => {
      if (line) return;
      stop.abort();
      [line, found] = [said, {}];
      save();
    };
    /** What cannot be read: named once, when it is new, with what to do about it. */
    const missing = () => {
      const said: string[] = JSON.parse(x.record.kept(`unread/${course}`) ?? "[]");
      const fresh = unread.filter((f) => !said.includes(f)).map((f) => basename(f));
      if (course) x.record.keep(`unread/${course}`, JSON.stringify(unread));
      const save = `Save ${fresh.length > 1 ? "them" : "it"} as PDF.`;
      return fresh.length ? ` Not read: ${list(fresh)}. ${save}` : "";
    };
    const has = (c?: Course) => Object.values(c?.sources ?? {}).map((s) => resolve(folder, s.path));
    /** The course of this folder, or one whose own is gone and whose files are here. */
    const whose = () => {
      const all = [...maps()].filter(([, c]) => !c.archived);
      const known = ([, c]: [string, Course]) => {
        const here = has(c).filter((p) => p.startsWith(`${folder}/`) && existsSync(p));
        return !existsSync(c.folder ?? "") && here.length > has(c).length / 2;
      };
      return (all.find(([, c]) => real(c.folder ?? "") === folder) ?? all.find(known))?.[0];
    };

    /** What the folder holds beside what the course has. What was read of it stays. The line he reads. */
    async function search(asked: string): Promise<string> {
      if (asked !== folder) other = " One folder at a time.";
      if (asked !== folder || !why) {
        x.changed();
        return `${title} is still being read.`;
      }
      files = why = undefined;
      course ??= whose();
      const c = maps().get(course ?? "");
      title = c?.title ?? title;
      let none = `${title} ${c ? "has nothing new" : "holds nothing Chiron can read"}.`;
      if (c && real(c.folder ?? "") !== folder) {
        const map = { ...c, folder };
        add(course!, map, `Its folder is now ${folder}`);
        none = `${told(c, map)} ${none}`;
      }
      save();
      try {
        ({ files, unread } = await look(folder, has(c)));
        if (!files.length) over(none + missing());
      } catch (e) {
        if (typeof e === "string") over(`${title} ${e}.`);
        else why = { is: "shut" };
      }
      save();
      return line ?? (files ? `${title} has ${many(files.length, "new file")}.` : moved(title));
    }

    async function work(key: string, what: () => Promise<void>) {
      live.add(key);
      try {
        await what();
      } catch (e) {
        const gone: Why | undefined = existsSync(folder) ? undefined : { is: "shut" };
        const cause = (e as Why).is ? (e as Why) : gone;
        const at = files?.findIndex((f) => f.key === key) ?? -1;
        // Unread by us, or twice by Claude: it is this file.
        if (at >= 0 && (!cause || (cause.is === "stopped" && died.has(key))))
          unread.push(files!.splice(at, 1)[0]!.file);
        else why = cause ?? { is: "stopped" };
        if (cause?.is === "stopped") died.add(key);
      }
      live.delete(key);
      save();
    }

    async function join() {
      const none = { notes: {}, sources: {}, topics: {}, chapters: [], sittings: {} };
      const base = maps().get(course ?? "") ?? { title, folder, ...none };
      const all = named(files!.map((f) => ({ ...f, ...found[f.key]! })));
      const as = (id = "") => ({ events: x.record.events(), day: x.day(), id, base, files: all });
      const joined = await joinFiles(ask, as(course));
      if (stop.signal.aborted) return;
      let id = course ?? slug(joined.title);
      while (!course && maps().has(id)) id += "-2";
      const before = maps().get(id);
      const map = grow(as(id), joined);
      const [own, out] = [studied(map).length, Object.values(map.topics).filter((t) => t.out)];
      if (!own && !before) return over(`${title} holds nothing to make a course of.${missing()}`);
      course = id;
      add(id, map, `Read from ${list(all.map((f) => f.file))}`);
      const left = out.length ? ` Left out: ${list(out.map((t) => t.title))}.` : "";
      const size = `${many(own, "topic")} in ${many(arcs(map).length, "arc")}`;
      const said = before ? told(before, map) : `${map.title} is ready: ${size}.${left}`;
      over(said + missing());
      x.ready(said);
    }

    return {
      id,
      search,
      /** Up to four files at once, then all of them joined. */
      go() {
        if (!files || why || line || x.busy()) return;
        const left = files.filter((f) => !found[f.key] && !live.has(f.key));
        if (!left.length && !live.size) void work("join", join);
        for (const f of left.slice(0, 4 - live.size))
          void work(f.key, async () => {
            found[f.key] = await readFile(ask, f);
          });
      },
      act: () => void (!line && search(folder)),
      stop() {
        other = "";
        over(`Stopped reading ${title}.`);
      },
      quit: () => stop.abort(),
      notice(): Notice {
        const n = files ? files.filter((f) => found[f.key]).length : Object.keys(found).length;
        const count = files ? `${n} of ${many(files.length, "file")}` : many(n, "file");
        const reading = `Reading ${title}${files ? `: ${count}` : ""}.`;
        const does = files && n === files.length ? `Putting ${title} together.` : reading;
        const waits = why && `${title}: ${count} read. ${trouble(why, false, others(x))}`;
        const act = line ? (course ? "open" : undefined) : why && "heed";
        return { text: (line ?? waits ?? does) + other, id, course, act, over: !!line };
      },
    };
  }

  /** A folder, or what is new in a course's own; the same one again goes on where it waited. The line he reads. */
  const begin = (path: string, course?: string) => {
    const folder = real(path);
    if (!now || now.notice().over) now = open({ folder, course });
    return now.search(folder);
  };
  /** He has read its line and moved on. */
  const away = (id: string) => {
    if (now?.id !== id || !now.notice().over) return;
    now = undefined;
    x.record.keep("reading", null);
    x.changed();
  };
  return {
    begin,
    away,
    /** He asked for what is new in a course: the line he reads. */
    async more(id: string) {
      const c = maps().get(id);
      if (!c?.folder || !existsSync(c.folder)) return moved(c?.title ?? id);
      const line = await begin(c.folder, id);
      if (now?.notice().text === line) away(now.id); // his reply says it
      return line;
    },
    go: () => now?.go(), // whenever anything changed
    act: () => now?.act(), // his Return, or the next start
    stop: (id: string) => void (now?.id === id && now.stop()),
    notice: () => now?.notice(),
    quit: () => now?.quit(),
  };
}
