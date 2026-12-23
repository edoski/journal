// When a topic comes back, and what today asks. Nothing here is stored.
import { type Exams, exams, NEVER, over } from "./exam.ts";
import type { Course, Day, Event } from "./log.ts";
import { type Attempt, attempts, blank, current, type Page, page, pageOf, part } from "./page.ts";

export const plus = (d: Day, n: number): Day =>
  new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
export const days = (a: Day, b: Day) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

export interface Standing {
  state: "new" | "shaky" | "solid";
  began?: Day;
  last?: Day;
  gap: number;
  due?: Day;
  first: boolean; // not reviewed since it was taught
}

/** The first try of each study day after the first one sets the next return. */
export function standing(
  taught: Day | undefined,
  tries: readonly Attempt[],
  topic: string,
): Standing {
  const began = [taught, tries[0]?.day].filter((d) => d !== undefined).sort()[0];
  if (!began) return { state: "new", gap: 0, first: true };
  const result = (a: Attempt) => {
    const all = a.results.filter((r) => r.topic === topic).map((r) => r.result);
    return all.includes("wrong") ? "wrong" : all.includes("partial") ? "partial" : "right";
  };
  let gap = 1;
  let last = began;
  let solid = false;
  let first = true;
  for (const [day, own] of Map.groupBy(tries, (a) => a.day)) {
    if (day === began) continue;
    const a = own[0]!;
    const missed = own.some((t, i) => result(t) === "wrong" && (i === 0 || !t.helped));
    solid = !missed && result(a) === "right" && !a.helped && !a.guess;
    gap = solid ? Math.max(gap, 2 * days(last, day) + 1) : missed ? 1 : 2;
    last = day;
    first = false;
  }
  return { state: solid ? "solid" : "shaky", began, last, gap, first, due: plus(last, gap) };
}

/** Topics merged into one keep the first day he was promised for any of them, until he studies it again. */
function joined(all: readonly Standing[]): Standing {
  const own = all.filter((s) => s.began).sort((a, b) => a.due!.localeCompare(b.due!));
  const last = own.map((s) => s.last!).sort();
  const began = own.map((s) => s.began!).sort();
  return { ...(own[0] ?? all[0]!), began: began[0], last: last.at(-1) };
}

export interface Item {
  key: string;
  course: string;
  topic: string;
  needs: string[];
  dawn: Standing; // as this morning found it, so the list holds all day
  now: Standing;
  page: Page; // now
  fresh: boolean; // untouched this morning
  met: boolean; // answered or closed today, so a review of it is over until its next day
  finished: boolean; // met, and nothing waits on it
}

export interface Reading {
  maps: Map<string, Course>;
  items: Item[]; // what he studies
  all: Item[]; // deleted courses, and what he left out or has passed, too
  rows: Event[];
  exams: Exams;
}
let held: { events: readonly Event[]; last?: Event; size: number; day: Day; is: Reading };
/** Every call between two changes gets the same reading: the log only grows. */
export function read(events: readonly Event[], day: Day): Reading {
  const key = { events, last: events.at(-1), size: events.length, day };
  if (Object.entries(key).some(([k, v]) => held?.[k as keyof typeof key] !== v))
    held = { ...key, is: readAll(events, day) };
  return held.is;
}

function readAll(events: readonly Event[], day: Day): Reading {
  const maps = new Map<string, Course>();
  const then = new Map<string, Course | undefined>(); // by event: its course as it was
  for (const e of events)
    if (e.kind === "course") maps.set(e.course, e.body.map);
    else then.set(e.id, maps.get(e.course));
  const rows = current(events, maps);
  const at = (seen: (e: Event) => boolean) => {
    const taught = new Map<string, Day>();
    const tries = new Map<string, Attempt[]>();
    const own = events.filter(seen);
    for (const e of own) {
      if (e.kind !== "reply" || !e.body.taught) continue;
      const key = `${e.course}/${part(then.get(e.id), e.body.taught)}`;
      if (!taught.has(key)) taught.set(key, e.day);
    }
    for (const a of attempts(own)) {
      const map = then.get(a.id);
      // It counts for the topic as it was, and for each one he had studied before it became part of that.
      for (const [asked, all] of Map.groupBy(a.results, (r) => part(map, r.topic)))
        for (const topic of [asked, ...(map?.topics[asked]?.was ?? [])]) {
          const key = `${a.course}/${topic}`;
          if (topic !== asked && !tries.has(key) && !taught.has(key)) continue;
          const results = all.map((r) => ({ ...r, topic }));
          tries.set(key, [...(tries.get(key) ?? []), { ...a, results }]);
        }
    }
    const pages = new Map(
      [...Map.groupBy(rows.filter(seen), pageOf)].map(([k, own]) => [k, page(own)]),
    );
    return (course: string, topic: string, was: readonly string[] = []) => ({
      s: joined(
        [topic, ...was].map((t) => {
          const key = `${course}/${t}`;
          return standing(taught.get(key), tries.get(key) ?? [], t);
        }),
      ),
      page: pages.get(`${course}/${topic}`) ?? blank(),
    });
  };
  const dawn = at((e) => e.day < day);
  const now = at(() => true);
  const all: Item[] = [];
  for (const [course, map] of maps)
    for (const topic of map.chapters.flatMap((c) => c.topics)) {
      const t = map.topics[topic]!;
      const key = `${course}/${topic}`;
      const [a, b] = [dawn(course, topic, t.was), now(course, topic, t.was)];
      const busy = !!b.page.open || b.page.owed.length > 0;
      const met = b.page.closed === day || b.s.last === day;
      const fresh = a.s.state === "new" && !a.page.begun;
      all.push({
        key,
        course,
        topic,
        needs: t.needs,
        dawn: a.s,
        now: b.s,
        page: b.page,
        fresh,
        met,
        finished: met && !busy,
      });
    }
  const items = all.filter(({ course, topic }) => {
    const map = maps.get(course)!;
    return !map.archived && !map.topics[topic]!.out && !over(map, topic);
  });
  return { maps, items, all, rows, exams: exams(maps, items, all, day) };
}

export interface Row {
  course: string;
  topic: string;
  why: "open" | "review" | "new" | "look";
}
/**
 * What he began, then reviews, the first ones before the rest, then new topics: the next one of each course, and all
 * that an exam needs today. The nearest exam's course comes first, but never before a review.
 */
export function today({ items, exams }: Pick<Reading, "items" | "exams">, day: Day): Row[] {
  const by = (x: Item) => exams.by.get(x.key) ?? NEVER;
  const courses = Map.groupBy(items, (x) => x.course);
  const near = new Map([...courses].map(([c, own]) => [c, own.map(by).sort()[0]!]));
  const slot = new Set(
    [...courses.values()].map((own) => {
      const fresh = own.filter((x) => x.fresh && !exams.rest.has(x.key));
      return fresh.sort((a, b) => by(a).localeCompare(by(b)))[0];
    }),
  );
  const list: (Row & { rank: number; by: Day; late: number })[] = [];
  for (const x of items) {
    if (x.finished || exams.rest.has(x.key)) continue;
    const due = !x.met && x.dawn.due && x.dawn.due <= day;
    // A question he only looked at asks nothing of him.
    const open = x.page.begun && (x.page.open || x.page.owed.length);
    const fresh = slot.has(x) || exams.slots.has(x.key);
    const look = exams.looks.has(x.key);
    const why = due ? "review" : open ? "open" : fresh ? "new" : look ? "look" : undefined;
    if (!why) continue;
    list.push({
      course: x.course,
      topic: x.topic,
      why,
      rank: open ? 0 : due ? (x.dawn.first ? 1 : 2) : 3,
      by: why === "new" ? by(x) : why === "look" ? `${by(x)}~` : "", // after that exam's new topics
      late: due ? days(x.dawn.due!, day) / x.dawn.gap : 0,
    });
  }
  list.sort(
    (a, b) =>
      Number(a.rank > 2) - Number(b.rank > 2) ||
      near.get(a.course)!.localeCompare(near.get(b.course)!) ||
      a.rank - b.rank ||
      a.by.localeCompare(b.by) ||
      b.late - a.late ||
      a.course.localeCompare(b.course),
  );
  return list.map(({ course, topic, why }) => ({ course, topic, why }));
}

/** The list is done: what he can go on with. */
export function onward({ items, exams }: Pick<Reading, "items" | "exams">, course?: string) {
  const by = (x: Item) => exams.by.get(x.key) ?? NEVER;
  const left = items
    .filter((x) => x.now.state === "new" && !x.finished && !exams.rest.has(x.key))
    .sort((a, b) => by(a).localeCompare(by(b)));
  return left.find((x) => x.course === course) ?? left[0];
}

/** The stored question opens on its day and never before. Only main calls this. */
export const reveal = (x: Item, rows: readonly Row[]) =>
  x.page.open ??
  (rows.some((r) => r.course === x.course && r.topic === x.topic && /review|look/.test(r.why))
    ? x.page.next
    : undefined);

/** Opening this page should begin a turn: it is new, or due, and no question waits on it. */
export const wants = (x: Item, rows: readonly Row[]) =>
  !x.finished &&
  !x.page.owed.length &&
  !reveal(x, rows) &&
  (x.now.state === "new" || rows.some((r) => r.course === x.course && r.topic === x.topic));
