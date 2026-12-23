// The one way a course changes. He types, the tutor sends what changes, and this applies it to the course as it is now.
import { z } from "zod";
import { lastDay, over, studied } from "./exam.ts";
import type { Course, Day, Event, Sitting, Topic } from "./log.ts";
import { attempts } from "./page.ts";
import { plus } from "./review.ts";
import { examOf, list, when } from "./views.ts";

const id = z.string().regex(/^[a-z0-9-]+$/);
const day = z.string().describe("YYYY-MM-DD");
export const patch = {
  course: z.string().describe("course id"),
  why: z.string().describe("one line, for the record: what he said"),
  title: z.string().min(1).optional(),
  exams: z
    .record(
      id,
      z
        .object({
          title: z.string().describe("only to tell two exams of one course apart"),
          options: z.array(day).describe("every date it may be on"),
          confirmed: day.nullable().describe("only a date he said is certain; null: no longer"),
          form: z.string().describe("as he puts it: written, five proofs"),
          topics: z.array(id).describe("only when it does not cover the whole course"),
          outcome: z
            .enum(["passed", "failed", "not sat", "waiting"])
            .describe(
              "once its day is over. waiting: he sat it and has no result yet. A retake is the same exam with its new date",
            ),
        })
        .partial()
        .nullable(),
    )
    .optional()
    .describe("by exam id, a new one for a new exam; null removes it"),
  topics: z
    .record(
      id,
      z
        .object({
          title: z.string().min(1),
          needs: z.array(id).describe("all it needs, each earlier in the study order"),
          out: z.string().nullable().describe("why it is left out; null: studied again"),
          arc: z.string().describe("title of the arc to put it in, at the end"),
        })
        .partial(),
    )
    .optional()
    .describe("by topic id; a new id with a title adds one"),
  merge: z.array(z.object({ from: id, into: id })).optional(),
  arcs: z
    .array(
      z.object({
        title: z.string().min(1),
        was: z.string().optional().describe("its title until now, to rename it"),
        topics: z
          .array(id)
          .optional()
          .describe("only when they change: all of its topics, in order"),
      }),
    )
    .optional()
    .describe("to rename or reorder: every arc, in study order"),
  notes: z
    .record(z.string(), z.string().nullable())
    .optional()
    .describe(
      "a standing rule for his lessons, in his words, only when he gives one: never a date, a result or how it went; null removes",
    ),
  hidden: z.boolean().optional().describe("he asked to delete the course, or to have it back"),
  read: z.literal(true).optional().describe("he asked to read the new files in its folder"),
  undo: z.literal(true).optional().describe("alone: puts back the course before its last change"),
};
export type Patch = z.infer<z.ZodObject<typeof patch>>;

const merged = <T extends object>(old: T, change: object): T =>
  Object.fromEntries(
    Object.entries({ ...old, ...change }).filter(([, v]) => v !== null && v !== undefined),
  ) as T;
/** It asks for every topic, even those he leaves out: they may come back. */
const whole = (c: Course, s: Sitting) => Object.keys(c.topics).every((t) => s.topics.includes(t));

/** What only a reading adds: its files, all the pages of a topic, and the empty course a new one begins from. */
interface Files {
  sources?: Course["sources"];
  topics?: Record<string, { refs?: Topic["refs"] }>;
  base?: Course;
}
/** The course after this change, checked. What is wrong is thrown, in words the tutor can act on. */
export function apply(events: readonly Event[], today: Day, p: Patch & Files): Course {
  const saved = events.flatMap((e) =>
    e.kind === "course" && e.course === p.course ? [e.body.map] : [],
  );
  const before = saved.at(-1) ?? p.base;
  if (!before) throw new Error(`no course ${p.course}`);
  const answered = new Set(
    attempts(events).flatMap((a) => (a.course === p.course ? a.results.map((r) => r.topic) : [])),
  );
  for (const e of events)
    if (e.kind === "said" && e.course === p.course && e.page) answered.add(e.page);
  if (p.undo) {
    if (!saved.at(-2)) throw new Error("it has not been changed yet, so there is nothing to undo");
    return check(saved.at(-2)!, answered);
  }

  const c = structuredClone(before);
  if (p.title) c.title = p.title;
  if (p.hidden !== undefined) c.archived = p.hidden || undefined;
  c.notes = merged(c.notes, p.notes ?? {});
  for (const [k, { arc, ...v }] of Object.entries(p.topics ?? {})) {
    if (!c.topics[k] && !v.title) throw new Error(`no topic ${k}; a new one needs a title`);
    if (!c.topics[k]) {
      // One he had merged into another is its own again, with all it held.
      const old = saved.findLast((m) => m.topics[k])?.topics[k];
      const own = [k, ...(old?.was ?? [])];
      for (const t of Object.values(c.topics))
        if (t.was?.some((x) => own.includes(x))) t.was = t.was.filter((x) => !own.includes(x));
      c.topics[k] = { title: "", needs: [], refs: [], ...old, out: undefined };
    }
    c.topics[k] = merged(c.topics[k], v);
    if (!arc && c.chapters.some((x) => x.topics.includes(k))) continue;
    for (const x of c.chapters) x.topics = x.topics.filter((t) => t !== k);
    const to = c.chapters.find((x) => x.title === (arc ?? c.chapters.at(-1)?.title));
    if (to) to.topics.push(k);
    else c.chapters.push({ title: arc ?? c.title, topics: [k] });
  }
  for (const { from, into } of p.merge ?? []) {
    const [a, b] = [c.topics[from], c.topics[into]];
    if (!a || !b || from === into) throw new Error(`cannot merge ${from} into ${into}`);
    b.was = [...(b.was ?? []), ...(a.was ?? []), from];
    b.refs = [...b.refs, ...a.refs];
    b.needs = [...new Set([...b.needs, ...a.needs])].filter((n) => n !== from && n !== into);
    if (!a.out) delete b.out; // he studies it, so it stays studied
    delete c.topics[from];
    const swap = (xs: string[]) => [...new Set(xs.map((t) => (t === from ? into : t)))];
    for (const [k, t] of Object.entries(c.topics)) t.needs = swap(t.needs).filter((n) => n !== k);
    for (const x of c.chapters) x.topics = x.topics.filter((t) => t !== from);
    for (const s of Object.values(c.sittings)) s.topics = swap(s.topics);
  }
  c.sources = { ...c.sources, ...p.sources };
  if (p.arcs)
    c.chapters = p.arcs.map(({ title, was = title, topics }) => {
      const own = topics ?? c.chapters.find((x) => x.title === was)?.topics;
      if (!own) throw new Error(`no arc "${was}"; a new one needs its topics`);
      return { title, topics: own };
    });
  c.chapters = c.chapters.filter((x) => x.topics.length);

  // An exam that covered the whole course still does. One he has passed never asked for what comes after it.
  for (const [k, s] of Object.entries(before.sittings))
    if (!s.passed && whole(before, s)) c.sittings[k]!.topics = Object.keys(c.topics);
  for (const [k, v] of Object.entries(p.exams ?? {}))
    if (v === null) delete c.sittings[k];
    else {
      const old = c.sittings[k] ?? { title: "Exam", options: [], topics: Object.keys(c.topics) };
      c.sittings[k] = exam(old, v, today);
    }
  const titles = Object.values(c.sittings).map((s) => s.title);
  if (p.exams && new Set(titles).size < titles.length)
    throw new Error("a course with two exams needs a title for each, to tell them apart");
  check(c, answered);
  if (!told(before, c)) throw new Error("that is how it is already, so nothing changed");
  return c;
}

type Change = NonNullable<NonNullable<Patch["exams"]>[string]>;
function exam(old: Sitting, { outcome, options, confirmed, ...rest }: Change, today: Day): Sitting {
  const s = merged(old, rest);
  const known = [...s.options, ...(s.confirmed ? [s.confirmed] : [])];
  for (const d of [...(options ?? []), ...(confirmed ? [confirmed] : [])])
    if (d < today && !outcome && !known.includes(d)) throw new Error(`${d} is already past`);
  if (outcome === "failed" || outcome === "not sat") {
    if (!known.some((d) => d <= today)) throw new Error("no date of that exam has come yet");
    s.options = s.options.filter((d) => d > today);
    if (s.confirmed && s.confirmed <= today) delete s.confirmed;
  }
  if (options) {
    s.options = options;
    if (!options.includes(s.confirmed!)) delete s.confirmed;
  }
  if (confirmed === null) delete s.confirmed;
  if (confirmed && !s.options.includes(confirmed)) {
    if (!options) s.options = s.options.filter((d) => d !== s.confirmed); // moved: the old date is gone
    s.options = [...s.options, confirmed];
  }
  if (confirmed) s.confirmed = confirmed;
  s.options = [...new Set(s.options)].sort();
  if (outcome || options || confirmed) {
    delete s.sat;
    delete s.passed;
  }
  if (outcome === "passed") s.passed = true;
  if (outcome === "waiting") {
    const date = lastDay(s, plus(today, 1));
    if (!date) throw new Error("no date of that exam has come yet");
    s.confirmed = date;
    s.sat = true;
  }
  return s;
}

/** What one saved change did, for him to read: taken from the two courses, never from what the tutor says it did. */
export function told(a: Course, b: Course): string {
  const out: string[] = [];
  const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
  const is = (ts: readonly unknown[]) => (ts.length > 1 ? "are" : "is");
  if (a.title !== b.title) out.push(`${a.title} is now called ${b.title}.`);
  if (a.archived !== b.archived)
    out.push(b.archived ? `${b.title} is hidden. Its record stays.` : `${b.title} is back.`);
  if (a.folder !== b.folder)
    out.push(`The folder of ${b.title} is now “${b.folder?.split("/").at(-1)}”.`);

  const parts = (c: Course) =>
    Object.entries(c.topics).flatMap(([k, t]) => (t.was ?? []).map((old) => [old, k] as const));
  const [apart, into] = [new Map(parts(a)), new Map(parts(b))];
  const now = (ts: readonly string[]) => [...new Set(ts.map((t) => into.get(t) ?? t))];
  for (const k of new Set([...Object.keys(a.sittings), ...Object.keys(b.sittings)])) {
    const [x, y] = [a.sittings[k], b.sittings[k]];
    if (!y) {
      out.push(`The ${examOf(a, x!)} is removed.`);
      continue;
    }
    const the = `The ${examOf(b, y)}`;
    const dates = (s?: Sitting) => s && [s.options, s.confirmed, s.form, s.sat, s.passed];
    const rest = y.topics.every((t) => over(b, t)) ? ", so its topics rest" : "";
    if (y.passed && !x?.passed) out.push(`${the} is passed${rest}.`);
    else if (y.sat && !x?.sat) out.push(`${the} is over, and its result is still to come.`);
    else if (!same(dates(x), dates(y))) {
      const [on, form] = [when(y), y.form ? `, ${y.form}` : ""];
      out.push(on ? `${the} is ${x ? "now " : ""}on ${on}${form}.` : `${the} has no date.`);
      if (!on && form && x?.form !== y.form) out.push(`It is ${y.form}.`);
    }
    if (x && x.title !== y.title) out.push(`The ${examOf(a, x)} is now called “${y.title}”.`);
    if (whole(b, y) ? x && !whole(a, x) : !same(x && now(x.topics), y.topics)) {
      const n = y.topics.filter((t) => !b.topics[t]?.out).length;
      const all = studied(b).length;
      out.push(`${the} covers ${n < all ? `${n} of its ${all} topics` : "the whole course"}.`);
    }
  }

  const names = (ts: readonly string[]) => list(ts.map((t) => (b.topics[t] ?? a.topics[t])!.title));
  const only = (x: Course, y: Course) =>
    Object.entries(x.sources).flatMap(([k, s]) =>
      y.sources[k] ? [] : [s.title ?? k.split("/").at(-1)!],
    );
  const few = (all: string[], what: string) =>
    all.length > 3 ? `${all.length} ${what}` : list(all);
  const [more, less] = [only(b, a), only(a, b)];
  const paged = Object.entries(a.topics).flatMap(([t, { title }]) =>
    b.topics[t]?.refs.some(({ source: s }) => b.sources[s] && !a.sources[s]) ? [title] : [],
  );
  const pages = paged.length ? `, with new pages for ${few(paged, "topics")}` : "";
  if (more.length) out.push(`${few(more, "files")} ${is(more)} read into ${b.title}${pages}.`);
  if (less.length) out.push(`${few(less, "files")} ${is(less)} no longer part of ${b.title}.`);
  const arc = (c: Course, t: string) => c.chapters.find((x) => x.topics.includes(t))?.title;
  for (const [t, from] of Object.entries(a.topics))
    if (into.has(t) && !b.topics[t])
      out.push(`${from.title} is now part of ${names([into.get(t)!])}.`);
  for (const [t, own] of Object.entries(b.topics))
    if (apart.has(t)) out.push(`${own.title} is a topic of its own again.`);
  const lost = Object.keys(a.topics).filter((t) => !b.topics[t] && !into.has(t));
  if (lost.length) out.push(`${names(lost)} ${is(lost)} no longer in the course.`);
  for (const t of Object.keys(b.topics).filter((t) => a.topics[t])) {
    const [x, y] = [a.topics[t]!, b.topics[t]!];
    if (x.title !== y.title) out.push(`${x.title} is now called ${y.title}.`);
    if (x.out !== y.out) out.push(`${y.title} is ${y.out ? "left out" : "back in"}.`);
    const needs = now(x.needs).filter((n) => n !== t);
    if (same(x.was, y.was) && !same(needs.sort(), y.needs.toSorted()))
      out.push(
        `${y.title} ${y.needs.length ? `now needs ${names(y.needs)} first` : "needs nothing first"}.`,
      );
  }

  const [from, to] = [a.chapters.map((x) => x.title), b.chapters.map((x) => x.title)];
  const extra = to.filter((x) => !from.includes(x));
  const kept = same([...from, ...extra], to); // else the line below names them all
  if (!kept) out.push(`The arcs are now ${to.join(", ")}.`);
  const fresh = (t: string) => !a.topics[t] && !apart.has(t);
  for (const { title, topics } of b.chapters) {
    const own = topics.filter(fresh);
    const arc = kept && !from.includes(title);
    if (own.length) out.push(`New ${arc ? "arc" : "in"} ${title}: ${names(own)}.`);
    else if (arc) out.push(`${title} is a new arc.`);
    const left = own.filter((t) => b.topics[t]!.out);
    if (left.length) out.push(`${names(left)} ${is(left)} left out.`);
  }
  const moved = Object.keys(a.topics).filter((t) => {
    const [x, y] = [arc(a, t), arc(b, t)];
    return y && x !== y && (!x || to.includes(x) || from.includes(y)); // else its arc was only renamed
  });
  for (const [title, ts] of Map.groupBy(moved, (t) => arc(b, t)))
    out.push(`${names(ts)} ${is(ts)} now in ${title}.`);
  for (const { title, topics } of b.chapters) {
    const was = a.chapters.find((x) => x.title === title)?.topics ?? [];
    const both = (ts: string[]) => ts.filter((t) => was.includes(t) && topics.includes(t));
    if (!same(both(was), both(topics)))
      out.push(`${title} now goes ${topics.map((t) => names([t])).join(", ")}.`);
  }

  for (const k of new Set([...Object.keys(a.notes), ...Object.keys(b.notes)]))
    if (!same(a.notes[k], b.notes[k]))
      out.push(k in b.notes ? `Noted: ${b.notes[k]}` : `Note removed: ${a.notes[k]}`);
  return out.join(" ");
}

/** Study order is the list itself: what a topic needs is moved before it. */
export function check(c: Course, answered: ReadonlySet<string>): Course {
  const listed = c.chapters.flatMap((x) => x.topics);
  const known = new Set(Object.keys(c.topics));
  const bad: string[] = [];
  for (const t of known)
    if (listed.filter((x) => x === t).length !== 1) bad.push(`${t} must be in exactly one arc`);
  for (const t of listed) if (!known.has(t)) bad.push(`no topic ${t}`);
  for (const [k, t] of Object.entries(c.topics))
    for (const n of t.needs) if (!known.has(n)) bad.push(`${k} needs ${n}, which does not exist`);
  for (const s of Object.values(c.sittings)) {
    for (const t of s.topics)
      if (!known.has(t)) bad.push(`${s.title} covers ${t}, which does not exist`);
    for (const d of [...s.options, ...(s.confirmed ? [s.confirmed] : [])])
      if (Number.isNaN(Date.parse(d)) || plus(d, 0) !== d) bad.push(`${d} is not a date`); // 30 February parses
  }
  const kept = new Set([...known, ...Object.values(c.topics).flatMap((t) => t.was ?? [])]);
  for (const t of answered)
    if (!kept.has(t)) bad.push(`${t} has answers: merge it or set out, never drop it`);
  if (!bad.length) {
    const place = new Map(listed.map((t, i) => [t, i]));
    for (const [k, t] of Object.entries(c.topics))
      for (const n of t.needs)
        if (place.get(n)! > place.get(k)!) bad.push(`${n} must come before ${k}`);
  }
  if (bad.length) throw new Error(bad.join("; "));
  return c;
}
