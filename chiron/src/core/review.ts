// When a topic comes back, and what today asks. Nothing here is stored.
import type { Course, Day, Event } from "./log.ts";
import { type Attempt, attempts, blank, current, type Page, page } from "./page.ts";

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

interface Reading {
  maps: Map<string, Course>;
  items: Item[];
  all: Item[]; // deleted courses too
  rows: Event[];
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
  for (const e of events) if (e.kind === "course") maps.set(e.course, e.body.map);
  const rows = current(events, maps);
  const at = (from: readonly Event[]) => {
    const taught = new Map<string, Day>();
    const tries = new Map<string, Attempt[]>();
    for (const e of from) {
      const key = e.kind === "reply" && e.body.taught && `${e.course}/${e.body.taught}`;
      if (key && !taught.has(key)) taught.set(key, e.day);
    }
    for (const a of attempts(from))
      for (const topic of new Set(a.results.map((r) => r.topic))) {
        const key = `${a.course}/${topic}`;
        tries.set(key, [...(tries.get(key) ?? []), a]);
      }
    const pages = new Map(
      [...Map.groupBy(from, (e) => `${e.course}/${e.page}`)].map(([k, own]) => [k, page(own)]),
    );
    return (key: string, topic: string) => ({
      s: standing(taught.get(key), tries.get(key) ?? [], topic),
      page: pages.get(key) ?? blank(),
    });
  };
  const dawn = at(rows.filter((e) => e.day < day));
  const now = at(rows);
  const all: Item[] = [];
  for (const [course, map] of maps)
    for (const topic of map.chapters.flatMap((c) => c.topics)) {
      const t = map.topics[topic]!;
      if (t.out) continue;
      const key = `${course}/${topic}`;
      const [a, b] = [dawn(key, topic), now(key, topic)];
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
  return { maps, items: all.filter((x) => !maps.get(x.course)!.archived), all, rows };
}

export interface Row {
  course: string;
  topic: string;
  why: "open" | "review" | "new";
}
/** What he began, then reviews, the first ones before the rest, then each course's next new topic. */
export function today(items: readonly Item[], day: Day): Row[] {
  const slot = new Set(
    [...Map.groupBy(items, (x) => x.course).values()].map((own) => own.find((x) => x.fresh)),
  );
  const list: (Row & { rank: number; late: number })[] = [];
  for (const x of items) {
    if (x.finished) continue;
    const due = !x.met && x.dawn.due && x.dawn.due <= day;
    // A question he only looked at asks nothing of him.
    const open = x.page.begun && (x.page.open || x.page.owed.length);
    const why = due ? "review" : open ? "open" : slot.has(x) ? "new" : undefined;
    if (!why) continue;
    list.push({
      course: x.course,
      topic: x.topic,
      why,
      rank: open ? 0 : due ? (x.dawn.first ? 1 : 2) : 3,
      late: due ? days(x.dawn.due!, day) / x.dawn.gap : 0,
    });
  }
  list.sort((a, b) => a.rank - b.rank || b.late - a.late || a.course.localeCompare(b.course));
  return list.map(({ course, topic, why }) => ({ course, topic, why }));
}

/** The list is done: what he can go on with. */
export const onward = (items: readonly Item[], course?: string) =>
  items.find((x) => x.course === course && x.now.state === "new" && !x.finished) ??
  items.find((x) => x.now.state === "new" && !x.finished);

/** The stored question opens on its day and never before. Only main calls this. */
export const reveal = (x: Item, rows: readonly Row[]) =>
  x.page.open ??
  (rows.some((r) => r.course === x.course && r.topic === x.topic && r.why === "review")
    ? x.page.next
    : undefined);

/** Opening this page should begin a turn: it is new, or due, and no question waits on it. */
export const wants = (x: Item, rows: readonly Row[]) =>
  !x.finished &&
  !x.page.owed.length &&
  !reveal(x, rows) &&
  (x.now.state === "new" || rows.some((r) => r.course === x.course && r.topic === x.topic));
