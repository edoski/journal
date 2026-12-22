// What a map must be before it is saved. Every change to a course ends here.
import type { Course } from "./log.ts";

/** Study order is the list itself: what a topic needs is moved before it. */
export function check(c: Course, answered: ReadonlySet<string>): Course {
  const listed = c.chapters.flatMap((x) => x.topics);
  const known = new Set(Object.keys(c.topics));
  const bad: string[] = [];
  for (const t of known)
    if (listed.filter((x) => x === t).length !== 1) bad.push(`${t} must be in exactly one chapter`);
  for (const t of listed) if (!known.has(t)) bad.push(`no topic ${t}`);
  for (const [k, t] of Object.entries(c.topics))
    for (const n of t.needs) if (!known.has(n)) bad.push(`${k} needs ${n}, which does not exist`);
  for (const s of Object.values(c.sittings)) {
    for (const t of s.topics)
      if (!known.has(t)) bad.push(`${s.title} covers ${t}, which does not exist`);
    for (const d of [...s.options, ...(s.confirmed ? [s.confirmed] : [])])
      if (!/^\d{4}-\d\d-\d\d$/.test(d) || Number.isNaN(Date.parse(d)))
        bad.push(`${d} is not a date`);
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
