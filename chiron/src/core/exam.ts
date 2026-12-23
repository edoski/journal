// What an exam date changes: how many new topics a day, one last look, what will not fit, and what rests after it.
import type { Course, Day, Sitting } from "./log.ts";
import { days, type Item, plus } from "./review.ts";

/**
 * One number, three uses. Pace is read over a week, so a weekday he never studies counts once. New topics end a week
 * before the exam: the last one still returns after 1 and 3 days, with room to repair it. The last looks spread over
 * that same week. Tried with 5 days: the eve of the exam grew in every simulated course (5 to 17 in the worst).
 */
const WEEK = 7;
/** Sorts after every day. */
export const NEVER = "9999";

/** The confirmed day, or every possible one. */
const possible = (s: Sitting) => (s.confirmed ? [s.confirmed] : s.options.toSorted());
/** The days it may still be on. */
export const ahead = (s: Sitting, day: Day) => possible(s).filter((d) => d >= day);
/** The day he studies for. Unless it is confirmed it may only ever be worded as possible. */
export const dateOf = (s: Sitting, day: Day): Day | undefined =>
  s.passed ? undefined : ahead(s, day)[0];
/** The last day it may have been on. */
export const lastDay = (s: Sitting, day: Day) => possible(s).findLast((d) => d < day);
/** Its exams, each with that day or NEVER, the nearest first. */
export const nearest = (c: Course, day: Day) =>
  Object.values(c.sittings)
    .map((s) => ({ ...s, date: dateOf(s, day) ?? NEVER }))
    .sort((a, b) => a.date.localeCompare(b.date));

export const studied = (c: Course) => Object.keys(c.topics).filter((t) => !c.topics[t]!.out);
/** Its arcs, without those that hold nothing to study. */
export const arcs = (c: Course) =>
  c.chapters.filter((x) => x.topics.some((t) => !c.topics[t]!.out));
/** Every exam that asks for it is passed, so it rests for good. */
export function over(c: Course, topic: string) {
  const asking = Object.values(c.sittings).filter((s) => s.topics.includes(topic));
  return asking.length > 0 && asking.every((s) => s.passed);
}
export const finished = (c: Course) => {
  const all = studied(c);
  return all.length > 0 && all.every((t) => over(c, t));
};

export interface Exams {
  by: Map<string, Day>; // the exam each topic is studied for, by its key
  rest: Set<string>; // their exam is today
  slots: Set<string>; // today's new topics
  looks: Set<string>; // seen a last time before the exam
  short: { course: string; date: Day; topics: string[] }[]; // titles: at his pace, not met before that date
  asks: { course: string; sitting: Sitting; date: Day }[]; // a date has passed and he has not said how it went
}

/** Without a date every part of this is empty. `all` has the deleted courses too: his pace counts them. */
export function exams(
  maps: Map<string, Course>,
  items: readonly Item[],
  all: readonly Item[],
  day: Day,
): Exams {
  const by = new Map<string, Day>();
  const rest = new Set<string>();
  const asks: Exams["asks"] = [];
  for (const [course, c] of maps)
    for (const s of Object.values(c.sittings)) {
      if (c.archived || s.passed) continue;
      const date = dateOf(s, day);
      const past = lastDay(s, day);
      if (past && !s.sat) asks.push({ course, sitting: s, date: past });
      for (const key of s.topics.map((t) => `${course}/${t}`))
        if (date === day && s.confirmed) rest.add(key);
        else if (date && !(by.get(key)! <= date)) by.set(key, date);
    }
  // What a topic needs is wanted at least as early as the topic itself.
  for (const x of items.toReversed())
    for (const n of x.needs.map((n) => `${x.course}/${n}`))
      if (by.get(x.key)! < (by.get(n) ?? NEVER)) by.set(n, by.get(x.key)!);

  const at = (x: Item) => by.get(x.key)!;
  const awake = items.filter((x) => at(x) && !rest.has(x.key));
  const fresh = awake.filter((x) => x.fresh).sort((a, b) => at(a).localeCompare(at(b)));
  const dates = [...new Set(awake.map(at))].sort();
  const perDay = (xs: readonly Item[], tail: number) =>
    Math.max(
      0,
      ...dates.map((d) =>
        Math.ceil(xs.filter((x) => at(x) <= d).length / Math.max(1, days(day, d) - tail)),
      ),
    );
  const looks = awake
    .filter(({ dawn, key }) => {
      const week = plus(by.get(key)!, -WEEK);
      return dawn.last && dawn.last < week && day >= week && dawn.due! >= by.get(key)!;
    })
    .sort((a, b) => at(a).localeCompare(at(b)) || a.dawn.last!.localeCompare(b.dawn.last!));

  // Topics met per day over the week up to his last study day, every course counted.
  const began = all.flatMap((x) => x.dawn.began ?? []).sort();
  const end = all
    .flatMap((x) => x.dawn.last ?? [])
    .sort()
    .at(-1);
  const lately = end ? began.filter((d) => days(d, end) < WEEK) : [];
  // He starts at two and grows by at most one a day over his best of that week, until it meets what the exam needs.
  const best = Math.max(1, ...[...Map.groupBy(lately, (d) => d).values()].map((xs) => xs.length));
  const short: Exams["short"] = [];
  if (end) {
    const pace = lately.length / Math.min(WEEK, days(began[0]!, end) + 1);
    const left = fresh.filter((x) => x.now.state === "new");
    let met = fresh.length - left.length; // by that date: today's, then all that fits
    for (const date of dates) {
      const own = left.filter((x) => at(x) === date);
      const room = Math.max(0, Math.floor(pace * days(day, date)) - met);
      met += Math.min(room, own.length);
      for (const [course, xs] of Map.groupBy(own.slice(room), (x) => x.course))
        short.push({ course, date, topics: xs.map((x) => x.title) });
    }
  }
  return {
    by,
    rest,
    slots: new Set(fresh.slice(0, Math.min(perDay(fresh, WEEK), best + 1)).map((x) => x.key)),
    looks: new Set(looks.slice(0, perDay(looks, 0)).map((x) => x.key)),
    short,
    asks: asks.sort((a, b) => a.date.localeCompare(b.date)),
  };
}
