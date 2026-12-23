// What one page's rows mean: the open question, the help it carries, and what the tutor still owes.
import type { PageId } from "../api.ts";
import type { Ask, Course, Day, Event, Mark } from "./log.ts";

/** Where a page's events are filed, and its address. Home belongs to no course; a course's own page is no topic's. */
export const place = (id: PageId) => {
  const [course = "", page = ""] = id === "home" ? ["", id] : id.split("/");
  return { course, page };
};
export const pageOf = (e: { course: string; page: string }): PageId =>
  [e.course, e.page].filter(Boolean).join("/");

/** The turn answering these messages, and the reply that ends it. The first is owed until then, so no other turn has it. */
export const turnId = (to: readonly string[]) => `r:${to[0]}`;

export interface Open {
  id: string;
  ask: Ask;
  helped: boolean;
  hint?: string; // the last one, while the question is open
}
export interface Attempt {
  id: string;
  course: string;
  at: string;
  day: Day;
  asked: string;
  text: string;
  results: Mark["results"];
  helped: boolean;
  guess: boolean;
  sure: boolean;
  note?: string;
  where?: string; // his characters to underline
  predict: boolean; // a guess before teaching: shown, never counted
}
/** A reply, or what he read of one he stopped. */
export interface Replied {
  id: string;
  day: Day;
  to: readonly string[];
  say: string;
  was?: Open; // the question it put behind him
}
export interface Page {
  rows: readonly Event[];
  replies: Replied[]; // without those that only gave the open question its hint
  open?: Open;
  next?: Open; // written when the topic closed, shown when it is due
  owed: string[];
  closed?: Day; // the day the tutor closed it, until a new question is asked
  begun: boolean; // he has written or asked for a hint, and it is not closed
}

const plain = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const right = (m: Mark) => m.results.every((r) => r.result === "right");

export function page(rows: readonly Event[]): Page {
  const replies: Replied[] = [];
  const owed = new Set<string>();
  const presses = new Set<string>();
  const on = new Map<string, string | undefined>();
  const spoiled = new Set<string>(); // questions he missed or was helped with, by their words
  let open: (Open & { tried?: true; right?: true }) | undefined;
  let next: Open | undefined;
  let closed: Day | undefined;
  let begun = false;
  /** What he read: the answer to nothing but presses of Hint is the open question's hint. */
  const told = (r: Replied) => {
    if (open && r.say && r.to.length && r.to.every((x) => presses.has(x))) open.hint = r.say;
    else replies.push(r);
  };
  const unfold = (id?: string) => {
    if (next && id === next.id) [open, next, closed] = [next, undefined, undefined];
  };
  const help = () => {
    if (!open || open.ask.predict) return; // a first guess is not an answer, so it spoils nothing
    open.helped = true;
    spoiled.add(plain(open.ask.text));
  };
  const asked = (id: string, ask: Ask): Open => {
    // A hint follows a reworded question. Once a try is marked, the next question is a fresh one.
    const tied = open?.helped && !open.tried && open.ask.topics.some((t) => ask.topics.includes(t));
    return { id, ask, helped: !!tied || spoiled.has(plain(ask.text)) };
  };
  for (const e of rows) {
    if (e.kind === "said" || e.kind === "hint" || e.kind === "start") owed.add(e.id);
    if (e.kind === "said" || e.kind === "hint") begun = true;
    if (e.kind === "said") {
      on.set(e.id, e.body.on);
      unfold(e.body.on);
      if (e.body.asks === "how") {
        help();
        if (open) open.tried = undefined; // the fresh one after it had help too, whatever he tried before
      }
    } else if (e.kind === "hint") {
      presses.add(e.id);
      unfold(e.body.on);
      help();
    } else if (e.kind === "cut") {
      if (e.body.say) help();
      told({ id: e.id, day: e.day, ...e.body });
    } else if (e.kind === "reply") {
      const r = e.body;
      const was = open;
      for (const id of r.to) owed.delete(id);
      for (const m of r.marks ?? []) {
        if (!open || on.get(m.of) !== open.id) continue;
        open.tried = true;
        if (right(m)) open.right = true;
        else help();
      }
      if (r.hint) help();
      if (r.done) {
        open = undefined;
        next = r.next && asked(`${e.id}/next`, r.next);
        closed = e.day;
      }
      if (r.ask) [open, closed] = [asked(e.id, r.ask), undefined];
      else if (open?.right) open = undefined;
      if (closed) begun = [...owed].some((id) => on.has(id));
      told({ id: e.id, day: e.day, to: r.to, say: r.say, was: open === was ? undefined : was });
    }
  }
  return { rows, replies, open, next, owed: [...owed], closed, begun };
}

/** Every marked answer that counts, in the order he gave them. */
export const attempts = (events: readonly Event[]) => marked(events).filter((a) => !a.predict);

/** Every marked message, once, on the day he sent it. The latest mark holds; a forgotten answer never returns. */
export function marked(events: readonly Event[]): Attempt[] {
  const asks = new Map<string, Ask>();
  const said = new Map<string, Event & { kind: "said" }>();
  const gone = new Set<string>();
  const out = new Map<string, Attempt>();
  for (const e of events) {
    if (e.kind === "said") said.set(e.id, e);
    else if (e.kind === "answer") {
      const { topics, result, ...b } = e.body;
      out.set(e.id, {
        ...b,
        id: e.id,
        course: e.course,
        at: e.at,
        day: e.day,
        sure: false,
        predict: false,
        results: topics.map((topic) => ({ topic, result })),
      });
    } else if (e.kind === "reply") {
      for (const id of e.body.forget ?? []) gone.add(id);
      for (const m of e.body.marks ?? []) {
        const s = said.get(m.of);
        const ask = s?.body.on ? asks.get(s.body.on) : undefined;
        const old = out.get(m.of);
        if (old) {
          if (m.again) out.set(m.of, { ...old, results: m.results, note: m.note, where: m.at });
          continue;
        }
        if (!s || !ask) continue;
        // What he sent beside it on the same question, without a mark of its own, is part of this answer.
        const own = new Set(e.body.marks!.map((x) => x.of));
        const parts = e.body.to
          .map((id) => said.get(id))
          .filter(
            (x) => x && x.body.on === s.body.on && (x === s || !(own.has(x.id) || x.body.asks)),
          );
        out.set(m.of, {
          id: m.of,
          course: e.course,
          at: s.at,
          day: s.day,
          asked: ask.text,
          text: s.body.text,
          results: m.results,
          helped: !!m.helped || parts.some((x) => x!.body.helped),
          guess: !!m.guess || parts.some((x) => x!.body.sure === "guess"),
          sure: s.body.sure === "sure",
          note: m.note,
          where: m.at,
          predict: !!ask.predict,
        });
      }
      if (e.body.ask) asks.set(e.id, e.body.ask);
      if (e.body.next) asks.set(`${e.id}/next`, e.body.next);
    }
  }
  return [...out.values()].filter((a) => !gone.has(a.id)).sort((a, b) => a.at.localeCompare(b.at));
}

/** The topic this one is in a course: itself, or the one it was merged into. */
export const part = (map: Course | undefined, topic: string) =>
  Object.entries(map?.topics ?? {}).find(([, t]) => t.was?.includes(topic))?.[0] ?? topic;

/** After a merge, what was filed under the old topic counts for the one that absorbed it. Nothing stored changes. */
export function current(events: readonly Event[], maps: Map<string, Course>): Event[] {
  const into = new Map<string, string>();
  for (const [c, map] of maps)
    for (const [id, t] of Object.entries(map.topics))
      for (const old of t.was ?? []) into.set(`${c}/${old}`, id);
  if (!into.size) return [...events];
  return events.map((e) => {
    if (e.kind === "course") return e;
    const to = (t: string) => into.get(`${e.course}/${t}`) ?? t;
    const ask = (q?: Ask) => q && { ...q, topics: [...new Set(q.topics.map(to))] };
    const page = to(e.page);
    if (e.kind === "answer")
      return { ...e, page, body: { ...e.body, topics: [...new Set(e.body.topics.map(to))] } };
    if (e.kind !== "reply") return { ...e, page };
    const b = e.body;
    const marks = b.marks?.map((m) => ({
      ...m,
      results: m.results.map((r) => ({ ...r, topic: to(r.topic) })),
    }));
    // `taught` stays as it was saved: read() places it, by the course as it was that day.
    return { ...e, page, body: { ...b, marks, ask: ask(b.ask), next: ask(b.next) } };
  });
}
