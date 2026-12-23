// What the window shows, as finished text. An answer, a stored question or a question's topics never leave here.
import type { Course, His, Hit, Named, Page, PageId, Row, Today, Turn } from "../api.ts";
import { ahead, arcs, finished, NEVER, nearest } from "./exam.ts";
import type { Day, Event, Course as Map_, Record_, Sitting } from "./log.ts";
import type { Page as Read } from "./page.ts";
import { type Attempt, marked, type Replied, turnId } from "./page.ts";
import { days, type Item, onward, plus, type Reading, read, reveal, wants } from "./review.ts";

/** A reply on its way, as he reads it before it is saved. */
export interface Words {
  say: string;
  ask?: string;
  marks: Attempt[]; // of the messages it answers
}
export interface Now {
  draft: Record_["draft"];
  busy: ReadonlyMap<PageId, readonly string[]>; // pages where a reply is on its way, with what it answers
  words(page: PageId): Words | undefined; // once it has begun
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

/** Without accents and capitals. */
export const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
/** "Rank, Kernel and Trace"; past five, how many more. */
export const list = (names: readonly string[], last = "and") => {
  const said = names.length > 5 ? [...names.slice(0, 4), `${names.length - 4} more`] : names;
  return said.length > 1 ? `${said.slice(0, -1).join(", ")} ${last} ${said.at(-1)}` : said.join();
};
/** "Monday 8 February", or "8 or 22 February, not confirmed". An unconfirmed date is never worded otherwise. */
export function when(s: Sitting, day: Day = ""): string {
  if (s.confirmed) return full(s.confirmed);
  const left = ahead(s, day);
  const on = left.length ? left : s.options.slice(-1);
  const one = (d: Day, i: number) =>
    on[i + 1]?.slice(0, 7) === d.slice(0, 7) ? String(Number(d.slice(8))) : long(d);
  return on.length ? `${list(on.map(one), "or")}, not confirmed` : "";
}
const named = (c: Map_, s: Sitting) => Object.keys(c.sittings).length > 1 && s.title !== "Exam";
/** "Linear Algebra exam", with its own name when the course has another. */
export const examOf = (c: Map_, s: Sitting) =>
  `${c.title} exam${named(c, s) ? ` “${s.title}”` : ""}`;
/** A line for each exam, the nearest first. */
function examLines(c: Map_, day: Day): string[] {
  const lines = nearest(c, day).map((s) => {
    const on = when(s, day);
    const was = s.date === NEVER && !s.sat ? "was " : "";
    const more = `${s.form ? `, ${s.form}` : ""}${s.sat ? ", waiting for the result" : ""}`;
    const what = s.passed ? "passed" : on && was + on + more;
    if (named(c, s)) return `${s.title}: ${what || "no date"}`;
    return what ? `Exam ${what}` : "No exam date";
  });
  return lines.length ? lines : ["No exam date"];
}

const review = (course: string) => `${/^[aeiou]/i.test(course) ? "an" : "a"} ${course} review`;
const tile = (title: string) => {
  const [a = "", b] = title.split(/\s+/);
  return (b ? a.charAt(0) + b.charAt(0) : a.slice(0, 2)).toUpperCase();
};

export function notice(r: Record_): Today["notice"] {
  if (r.damaged?.day)
    return {
      text: `Your record is damaged. The copy from ${long(r.damaged.day)} is good. Open it?`,
      act: "heed",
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
  const title = (course: string) => all.maps.get(course)!.title;
  // A review he skipped or closed unanswered is still due, so it returns tomorrow.
  const back = (x: Item) => x.now.due && (x.now.due <= day ? plus(day, 1) : x.now.due);
  const sure = (course: string, date: Day) =>
    Object.values(all.maps.get(course)!.sittings).some((s) => s.confirmed === date);
  /** The confirmed exam it is studied for, when that comes before its next review. */
  const exam = (x: Item) => {
    const date = all.exams.by.get(x.key);
    return date && sure(x.course, date) && date <= back(x)! ? date : undefined;
  };
  const reason = (x: Item) => {
    if (x.page.begun) return "Your turn";
    if (x.why === "look") return "Last look";
    if (x.why !== "review") return "New today";
    const due = x.dawn.due!; // as this morning found it: he may since have asked not to count that answer
    const late = days(due, day);
    return late ? `Due since ${(late < 7 ? weekday : short)(due)}` : "Due today";
  };
  // One row a course: finishing it shows that course's next.
  const list = [...Map.groupBy(all.today, (x) => x.course).values()].map(([x]) => x!);
  /** `next`: it is not on today's list, but he can go on with it. */
  const row = (x: Item, { busy }: Now): Row => ({
    page: x.key,
    course: title(x.course),
    title: x.title,
    reason: x.why ? reason(x) : "Next",
    kind: x.page.begun ? "turn" : x.why === "review" || x.why === "look" ? "due" : "new",
    live: busy.has(x.key) || undefined,
  });
  /** Its topics: how many he can do alone, is learning, and has in all. */
  const tally = (course: string) => {
    const own = all.all.filter((x) => x.course === course && !x.out);
    const are = (state: Item["now"]["state"]) => own.filter((x) => x.now.state === state).length;
    return { solid: are("solid"), learning: are("shaky"), all: own.length };
  };
  const named = (id: string): Named => {
    const c = all.maps.get(id)!;
    const [exam] = nearest(c, day);
    const n = tally(id);
    return {
      id,
      title: c.title,
      tile: tile(c.title),
      count: `${n.solid} of ${n.all}`,
      ring: [n.solid / (n.all || 1), (n.solid + n.learning) / (n.all || 1)],
      ...(exam && exam.date < NEVER && { exam: short(exam.date) + (exam.confirmed ? "" : "?") }),
      ...(finished(c) && { finished: true as const }),
    };
  };
  return { ...all, list, title, back, sure, exam, reason, row, tally, named };
}

export function mark(a: Attempt): NonNullable<His["mark"]> {
  const all = a.results.map((r) => r.result);
  if (all.every((r) => r === "right"))
    return { text: a.helped ? "Right, with help" : a.guess ? "Right, a guess" : "Right" };
  const at = a.where && a.text.includes(a.where) ? { at: a.where } : {};
  if (!all.includes("wrong")) return { text: "Partly", ...at };
  return { text: a.sure ? "Not yet, and you were sure" : "Not yet", miss: true, ...at };
}

/** One turn is a reply with the messages it answers; the last one is being answered, or still owed. */
function turns(p: Read, marks: readonly Attempt[], to?: readonly string[], words?: Words) {
  const of = new Map(marks.map((a) => [a.id, mark(a)]));
  const waiting = new Map(p.rows.flatMap((e) => (e.kind === "said" ? [[e.id, e] as const] : [])));
  const his = ({ id, body: { text, photos, asks } }: Event & { kind: "said" }): His => ({
    id,
    text,
    ...(asks && { asks: true }),
    ...(photos && { photos }),
    ...(of.has(id) && { mark: of.get(id) }),
  });
  const out: Turn[] = [];
  let last: Day | undefined;
  const add = (r: Replied, live?: Pick<Turn, "live" | "ask">) => {
    const sent = r.to.flatMap((x) => waiting.get(x) ?? []);
    if (!sent.length && !r.say && !live) return;
    for (const { id } of sent) waiting.delete(id); // shown once: a stopped reply already drew it
    const day = sent[0]?.day ?? r.day;
    out.push({
      id: r.id,
      ...(last && last !== day && { stamp: full(day) }),
      ...(r.was && { asked: r.was.ask.text, hint: r.was.hint }),
      his: sent.map(his),
      say: r.say,
      ...live,
    });
    last = day;
  };
  for (const r of p.replies) add(r);
  // Not before: an answer already drawn above gets its mark once the reply is saved.
  for (const a of words?.marks ?? []) of.set(a.id, mark(a));
  const owed = to ?? p.owed;
  const own = p.rows.filter((e) => owed.includes(e.id));
  // The question stays above the answer that waits, unless a reply cut off already drew that answer.
  const waits = (e: Event) =>
    e.kind === "said" && (to || (waiting.has(e.id) && e.body.on === p.open?.id));
  const was = own.some(waits) ? p.open : undefined;
  // The reply on its way is only a hint, so the question stays where it is.
  const hinting = !!to && !!p.open && own.every((e) => e.kind === "hint");
  if (own.length && !hinting)
    add(
      { id: turnId(owed), day: own[0]!.day, to: owed, say: words?.say ?? "", was },
      to && { live: true, ...(words?.ask && { ask: words.ask }) },
    );
  return { turns: out, waits: [...waiting.values()].map(his), last, asked: !!was, hinting };
}

/** Where he writes outside a lesson, on Home or a course's own page: today's exchanges, and what is still owed. */
function desk(v: Reading, day: Day, page: PageId, x: Now) {
  const p = v.page(page);
  const shown = (e: { id: string; day: Day }) => e.day === day || p.owed.includes(e.id);
  const own = { ...p, rows: p.rows.filter(shown), replies: p.replies.filter(shown) };
  return {
    page,
    draft: x.draft(page).draft,
    turns: turns(own, [], x.busy.get(page), x.words(page)).turns,
    trouble: x.trouble(page),
  };
}

export function todayView(events: readonly Event[], day: Day, x: Now): Today {
  const v = look(events, day);
  const taught = v.items
    .filter((i) => i.now.began && !i.why)
    .sort((a, b) => v.back(a)!.localeCompare(v.back(b)!));
  const open = [...v.maps]
    .filter(([, c]) => !c.archived)
    .map(([id, c]) => ({ id, date: nearest(c, day)[0]?.date ?? NEVER }))
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(({ id }) => v.named(id));
  const [one, ...more] = taught.filter((i) => v.back(i) === plus(day, 1) && !v.exam(i));
  const next = v.list.length ? undefined : onward(v, events.at(-1)?.course);
  const [ask] = v.exams.asks;
  const over = ask && examOf(v.maps.get(ask.course)!, ask.sitting);
  return {
    date: full(day),
    heading:
      v.list.length || x.notice?.act
        ? "What are we studying today?"
        : open.length
          ? "That’s today."
          : "No courses yet.",
    rows: v.list.map((i) => v.row(i, x)),
    waiting: taught.map((i) => ({ page: i.key, title: i.title, back: short(v.back(i)!) })),
    courses: [...open.filter((c) => !c.finished), ...open.filter((c) => c.finished)],
    next: next && v.row(next, x),
    after:
      one && !v.list.length
        ? `Tomorrow: ${more.length ? `${more.length + 1} reviews` : review(v.title(one.course))}.`
        : undefined,
    ...desk(v, day, "home", x),
    asks:
      ask &&
      (ask.sitting.confirmed
        ? `How did the ${over} go?`
        : `Did you sit the ${over} on ${long(ask.date)}?`),
    notice: x.notice,
  };
}

export function pageView(events: readonly Event[], day: Day, page: PageId, x: Now): Page {
  const v = look(events, day);
  const item = v.all.find((i) => i.key === page);
  if (!item) throw new Error(`No page ${page}`);
  const [to, words] = [x.busy.get(page), x.words(page)];
  const { last, asked, hinting, ...said } = turns(item.page, marked(v.rows), to, words);
  const q = asked || (to && !hinting) ? undefined : reveal(item);
  const closed = !to && !q && !item.page.owed.length && !wants(item);
  const [back, exam] = [v.items.includes(item) && v.back(item), v.exam(item)];
  const comes = exam
    ? `Not due again before the exam on ${long(exam)}.`
    : back && `This comes back on ${full(back)}.`;
  const next = closed && v.list.find((i) => i !== item);
  return {
    page,
    course: v.title(item.course),
    title: item.title,
    ...said,
    open: q && {
      text: q.ask.text,
      stamp: last && last !== day ? full(day) : undefined,
      hint: q.hint,
      hinting: hinting ? (words?.say ?? "") : undefined,
    },
    canHint: !!q && !to,
    closed: closed ? { back: comes || undefined } : undefined,
    next: next ? v.row(next, x) : undefined,
    ...x.draft(page),
    trouble: x.trouble(page),
  };
}

export function courseView(events: readonly Event[], day: Day, id: string, x: Now): Course {
  const v = look(events, day);
  const map = v.maps.get(id);
  if (!map) throw new Error(`No course ${id}`);
  const here = v.list.find((i) => i.course === id);
  const parts = arcs(map);
  const fact = (i: Item) => {
    if (i.why) return i.why !== "new" || i === here ? v.reason(i) : undefined;
    if (v.exam(i)) return "Not due before the exam";
    return v.items.includes(i) && v.back(i) ? `Back ${long(v.back(i)!)}` : undefined;
  };
  const n = v.tally(id);
  const next = here ?? onward(v, id);
  return {
    is: v.named(id),
    facts: [
      n.solid ? `${n.solid} of ${n.all} topics solid` : `${n.all} topic${n.all === 1 ? "" : "s"}`,
      ...(n.learning ? [`${n.learning} learning`] : []),
    ],
    now: next?.course === id ? v.row(next, x) : undefined,
    exams: examLines(map, day),
    short: v.exams.short
      .filter((s) => s.course === id)
      .map(({ topics, date }) => {
        const many = `${topics.length} topic${topics.length > 1 ? "s" : ""}`;
        const maybe = v.sure(id, date) ? "" : ", if it is then";
        return `At this pace ${many} won’t fit before ${long(date)}${maybe}: ${list(topics)}.`;
      }),
    ...desk(v, day, id, x),
    arcs: parts.map((c) => c.title),
    topics: v.all
      .filter((i) => i.course === id && !i.out)
      .map((i) => ({
        page: i.key,
        title: i.title,
        needs: i.needs.map((n) => `${id}/${n}`),
        arc: parts.findIndex((c) => c.topics.includes(i.topic)),
        state: ({ new: 0, shaky: 1, solid: 2 } as const)[i.now.state],
        here: i === here,
        fact: fact(i),
      })),
  };
}

export function find(events: readonly Event[], day: Day, words: string): Hit[] {
  const v = look(events, day);
  const want = fold(words).split(/\s+/).filter(Boolean);
  const hit = (s: string) => want.every((w) => fold(s).includes(w));
  const page = (x: Item): Hit => ({ title: x.title, fact: v.title(x.course), page: x.key });
  const courses = [...v.maps]
    .filter(([, c]) => !c.archived && hit(c.title))
    .map(([id, c]): Hit => ({ title: c.title, fact: "Course", page: id }));
  const all = v.all.filter((x) => !v.maps.get(x.course)!.archived);
  if (!want.length) return [...v.list.map(page), ...courses].slice(0, 7);
  const named = all.filter((x) => hit(x.title));
  const said = (e: Event) =>
    e.kind === "said"
      ? e.body.text
      : e.kind === "cut"
        ? e.body.say
        : e.kind === "reply"
          ? `${e.body.say} ${e.body.ask?.text ?? ""}`
          : "";
  const inside = all.filter((x) => !named.includes(x) && hit(x.page.rows.map(said).join(" ")));
  return [...named.map(page), ...courses, ...inside.map(page)].slice(0, 7);
}
