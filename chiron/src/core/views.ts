// What the window shows, as finished text. An answer, a stored question or a question's topics never leave here.
import type { Course, Hit, Page, PageId, Today, Turn } from "../api.ts";
import type { Day, Event, Record_ } from "./log.ts";
import type { Page as Read } from "./page.ts";
import { type Attempt, marked, pageOf, page as readPage, turnId } from "./page.ts";
import { days, type Item, onward, plus, type Row, read, reveal, today, wants } from "./review.ts";

export interface Now {
  drafts(page: PageId): string | undefined;
  busy: ReadonlyMap<PageId, readonly string[]>; // pages where a reply is on its way, with what it answers
  trouble(page: PageId): string | undefined;
  notice?: Today["notice"];
}

const dates = (o: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat("en-GB", { ...o, timeZone: "UTC" });
  return (d: Day) => f.format(Date.parse(d)).replace(",", "");
};
const short = dates({ day: "numeric", month: "short" });
const long = dates({ day: "numeric", month: "long" });
const full = dates({ weekday: "long", day: "numeric", month: "long" });
const weekday = dates({ weekday: "long" });

const review = (course: string) => `${/^[aeiou]/i.test(course) ? "an" : "a"} ${course} review`;
const tile = (title: string) => {
  const [a = "", b] = title.split(/\s+/);
  return (b ? a.charAt(0) + b.charAt(0) : a.slice(0, 2)).toUpperCase();
};

export function notice(r: Record_): Today["notice"] {
  if (r.damaged?.day)
    return {
      text: `Your record is damaged. The copy from ${long(r.damaged.day)} is good. Open it?`,
      act: "restore",
    };
  if (r.damaged)
    return { text: "Your record is damaged and has no good copy. Nothing will be saved." };
  if (r.uncopied) return { text: `Your record could not be copied: ${r.uncopied}.` };
  if (r.unread.length)
    return { text: `Left out of your record, unreadable: ${r.unread.join(", ")}.` };
}

/** Everything a view needs, read once. */
function look(events: readonly Event[], day: Day) {
  const all = read(events, day);
  const rows = today(all.items, day);
  const title = (course: string) => all.maps.get(course)!.title;
  const topic = (x: Item) => all.maps.get(x.course)!.topics[x.topic]!.title;
  // A review he skipped or closed unanswered is still due, so it returns tomorrow.
  const back = (x: Item) => x.now.due && (x.now.due <= day ? plus(day, 1) : x.now.due);
  const row = (x: Item) => rows.find((r) => r.course === x.course && r.topic === x.topic);
  const reason = (x: Item, why: Row["why"]) => {
    if (x.page.begun) return "Stopped halfway";
    if (why !== "review") return "New today";
    const late = days(x.now.due!, day);
    return late <= 0 ? "Due today" : `Due since ${(late < 7 ? weekday : short)(x.now.due!)}`;
  };
  // One row a course: finishing it shows that course's next.
  const list = [...Map.groupBy(rows, (r) => r.course).values()].map(([r]) => {
    const x = all.items.find((i) => i.course === r!.course && i.topic === r!.topic)!;
    return { x, why: r!.why, reason: reason(x, r!.why) };
  });
  return { ...all, today: rows, list, title, topic, back, row, reason };
}

export function mark(a: Attempt): NonNullable<Turn["his"][number]["mark"]> {
  const all = a.results.map((r) => r.result);
  if (all.every((r) => r === "right"))
    return { text: a.helped ? "Right, with a hint" : a.guess ? "Right, a guess" : "Right" };
  const at = a.where && a.text.includes(a.where) ? { at: a.where } : {};
  if (!all.includes("wrong")) return { text: "Partly", ...at };
  return { text: a.sure ? "Not yet, and you were sure" : "Not yet", miss: true, ...at };
}

/** One turn is a reply with the messages it answers; the last one is being answered, or still owed. */
function turns(
  rows: readonly Event[],
  marks: readonly Attempt[],
  p: Read,
  to?: readonly string[],
): Pick<Page, "turns" | "waits"> & { last?: Day; asked?: true } {
  const of = new Map(marks.map((a) => [a.id, a]));
  const waiting = new Map<string, Turn["his"][number] & { day: Day }>();
  const out: Turn[] = [];
  let last: Day | undefined;
  let asked: true | undefined; // the open question is drawn with the turn that waits
  const add = (id: string, on: Day, to: readonly string[], rest: Omit<Turn, "id" | "his">) => {
    const sent = to.flatMap((x) => waiting.get(x) ?? []);
    if (!sent.length && !rest.say && !rest.live) return;
    for (const { id } of sent) waiting.delete(id); // shown once: a stopped reply already drew it
    const day = sent[0]?.day ?? on;
    const stamp = last && last !== day ? { stamp: full(day) } : {};
    out.push({ id, ...stamp, his: sent.map(({ day, ...his }) => his), ...rest });
    last = day;
  };
  for (const e of rows) {
    if (e.kind === "said") {
      const a = of.get(e.id);
      waiting.set(e.id, { id: e.id, day: e.day, text: e.body.text, ...(a && { mark: mark(a) }) });
    } else if ((e.kind === "reply" || e.kind === "cut") && !p.hints.has(e.id)) {
      const q = p.ended.get(e.id);
      add(e.id, e.day, e.body.to, {
        say: e.body.say,
        ...(q && { asked: q.ask.text, hint: q.hint }),
      });
    }
  }
  const own = rows.filter((e) => (to ?? p.owed).includes(e.id));
  if (own.length && !hinting(p, rows, to)) {
    // The question stays above the answer that waits, unless a reply cut off already drew that answer.
    const waits = (e: Event) =>
      e.kind === "said" && (to || (waiting.has(e.id) && e.body.on === p.open?.id));
    const q = own.some(waits) ? p.open : undefined;
    asked = q && true;
    add(turnId(to ?? p.owed), own[0]!.day, to ?? p.owed, {
      say: "",
      ...(q && { asked: q.ask.text, hint: q.hint }),
      ...(to && { live: true as const }),
    });
  }
  return {
    turns: out,
    waits: [...waiting.values()].map(({ day, ...his }) => his),
    last,
    asked,
  };
}
/** The reply on its way is only a hint, so the question stays where it is. */
const hinting = (p: Read, rows: readonly Event[], to?: readonly string[]) =>
  !!to && !!p.open && rows.every((e) => e.kind === "hint" || !to.includes(e.id));

export function todayView(events: readonly Event[], day: Day, x: Now): Today {
  const v = look(events, day);
  const waiting = (i: Item) => ({
    page: i.key,
    course: v.title(i.course),
    title: v.topic(i),
    back: short(v.back(i)!),
  });
  const soonest = (xs: Item[]) => xs.sort((a, b) => v.back(a)!.localeCompare(v.back(b)!));
  const taught = soonest(v.items.filter((i) => i.now.began && !v.row(i)));
  const open = [...v.maps].filter(([, c]) => !c.archived);
  const tomorrow = taught.filter((i) => v.back(i) === plus(day, 1));
  const next = v.list.length ? undefined : onward(v.items, events.at(-1)?.course);

  const home = events.filter((e) => pageOf(e) === "home");
  const p = readPage(home);
  const shown = home.filter((e) => e.day === day || p.owed.includes(e.id));
  const trouble = x.trouble("home");
  return {
    heading:
      v.list.length || x.notice?.act
        ? "What are we studying today?"
        : open.length
          ? "That’s today."
          : "No courses yet.",
    rows: v.list.map(({ x: i, reason }) => ({
      page: i.key,
      course: v.title(i.course),
      title: v.topic(i),
      reason,
      started: i.page.begun,
      ...(x.busy.has(i.key) && { live: true as const }),
    })),
    done: taught.filter((i) => i.finished).map(waiting),
    waiting: taught.map(waiting),
    courses: open.map(([id, c]) => ({ id, title: c.title, tile: tile(c.title) })),
    ...(next && { next: { page: next.key, title: v.topic(next) } }),
    ...(!v.list.length &&
      tomorrow.length && {
        after: `Tomorrow: ${tomorrow.length > 1 ? `${tomorrow.length} reviews` : review(v.title(tomorrow[0]!.course))}.`,
      }),
    draft: x.drafts("home") ?? "",
    turns: turns(shown, [], p, x.busy.get("home")).turns,
    ...(trouble && { trouble }),
    ...(x.notice && { notice: x.notice }),
  };
}

export function pageView(events: readonly Event[], day: Day, page: PageId, x: Now): Page {
  const v = look(events, day);
  const item = v.all.find((i) => i.key === page);
  if (!item) throw new Error(`No page ${page}`);
  const rows = v.rows.filter((e) => pageOf(e) === page);
  const p = item.page;
  const to = x.busy.get(page);
  const hint = hinting(p, rows, to);
  const { last, asked, ...said } = turns(rows, marked(v.rows), p, to);
  const q = asked || (to && !hint) ? undefined : reveal(item, v.today);
  const closed = !to && !q && !p.owed.length && !wants(item, v.today);
  const back = v.back(item);
  const next = closed && v.list.find((r) => r.x !== item);
  const trouble = x.trouble(page);
  return {
    page,
    course: { id: item.course, title: v.title(item.course) },
    title: v.topic(item),
    ...said,
    ...(q && {
      open: {
        id: q.id,
        text: q.ask.text,
        ...(last && last !== day && { stamp: full(day) }),
        ...(q.hint && { hint: q.hint }),
        ...(hint && { hinting: true as const }),
      },
    }),
    canHint: !!q && !to,
    ...(closed && { closed: back ? { back: full(back) } : {} }),
    ...(next && {
      next: {
        page: next.x.key,
        title: next.why === "review" ? review(v.title(next.x.course)) : v.topic(next.x),
      },
    }),
    draft: x.drafts(page) ?? "",
    ...(trouble && { trouble }),
  };
}

export function courseView(events: readonly Event[], day: Day, id: string): Course {
  const v = look(events, day);
  const map = v.maps.get(id);
  if (!map) throw new Error(`No course ${id}`);
  const own = v.all.filter((x) => x.course === id);
  const known = new Set(own.map((x) => x.topic));
  const here = v.list.find((r) => r.x.course === id)?.x;
  return {
    id,
    title: map.title,
    arcs: map.chapters.map((c) => c.title),
    topics: own.map((x) => {
      const why = v.row(x)?.why;
      const fact = why
        ? why !== "new" || x === here
          ? v.reason(x, why)
          : undefined
        : v.back(x) && `Back ${long(v.back(x)!)}`;
      return {
        page: x.key,
        title: v.topic(x),
        needs: x.needs.filter((n) => known.has(n)).map((n) => `${id}/${n}`),
        arc: map.chapters.findIndex((c) => c.topics.includes(x.topic)),
        state: ({ new: 0, shaky: 1, solid: 2 } as const)[x.now.state],
        here: x === here,
        ...(fact && { fact }),
      };
    }),
  };
}

export function find(events: readonly Event[], day: Day, words: string): Hit[] {
  const v = look(events, day);
  const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const want = fold(words).split(/\s+/).filter(Boolean);
  const hit = (s: string) => want.every((w) => fold(s).includes(w));
  const page = (x: Item): Hit => ({ title: v.topic(x), fact: v.title(x.course), page: x.key });
  const courses = [...v.maps]
    .filter(([, c]) => !c.archived && hit(c.title))
    .map(([id, c]): Hit => ({ title: c.title, fact: "Course", course: id }));
  if (!want.length) return [...v.list.map((r) => page(r.x)), ...courses].slice(0, 7);
  const [named, rest] = [v.items.filter((x) => hit(v.topic(x))), new Map<PageId, string>()];
  for (const e of v.rows) {
    const text =
      e.kind === "said"
        ? e.body.text
        : e.kind === "cut"
          ? e.body.say
          : e.kind === "reply"
            ? `${e.body.say} ${e.body.ask?.text ?? ""}`
            : "";
    if (text) rest.set(pageOf(e), `${rest.get(pageOf(e)) ?? ""} ${text}`);
  }
  const inside = v.items.filter((x) => !named.includes(x) && hit(rest.get(x.key) ?? ""));
  return [...named.map(page), ...courses, ...inside.map(page)].slice(0, 7);
}
