// What the tutor is told. A new process gets the opening, built from the record; a live one only what is new.
import type { PageId } from "../api.ts";
import type { Day, Event, Sitting } from "../core/log.ts";
import { attempts, page as meaning, pageOf, place } from "../core/page.ts";
import { read, type Standing, today } from "../core/review.ts";
import { cited } from "./pages.ts";

const written = (d: Day) =>
  new Date(`${d}T12:00`).toLocaleDateString("en-GB", { dateStyle: "full" });

/** The confirmed date, or the first possible one still ahead. */
const dateOf = (s: Sitting, day: Day) =>
  (s.confirmed ? [s.confirmed] : s.options.toSorted()).find((d) => d >= day);

/** The tutor calls his messages m1, m2…: a record's ids are long to write, and marks come before the first word. */
export function names(rows: readonly Event[]) {
  const ids = rows.map((e) => e.id);
  return {
    short: (id: string) => `m${ids.indexOf(id) + 1}`,
    long: (name: string) => ids[Number(name.slice(1)) - 1] ?? name,
    hide: (text: string) => ids.reduce((t, id, i) => t.replaceAll(id, `m${i + 1}`), text),
  };
}

type Said = Event & { kind: "said" };
type Replied = Event & { kind: "reply" };

function line(e: Event, rows: readonly Event[]): string {
  const { short } = names(rows);
  if (e.kind === "start") return `[${short(e.id)}] he opened this topic`;
  if (e.kind === "hint") return `[${short(e.id)}] he pressed Hint`;
  if (e.kind === "said") {
    const { text, sure, about } = e.body;
    const mean = rows.find(
      (r): r is Replied => r.kind === "reply" && (r.id === about || r.body.to.includes(about!)),
    );
    return [
      `[${short(e.id)}] him${sure ? ` (${sure})` : ""}: ${text}`,
      ...(mean ? [`  (about this exchange: ${exchange(mean, rows).join("\n")})`] : []),
    ].join("\n");
  }
  if (e.kind === "cut") return `you began: "${e.body.say}" and were cut off there`;
  if (e.kind !== "reply") return "";
  const { marks = [], say, ask, done } = e.body;
  const marked = marks.map(
    (m) => `(marked ${short(m.of)} ${m.results.map((r) => r.result).join(", ")}: ${m.note}) `,
  );
  return [
    `you: ${marked.join("")}${say}`,
    ...(ask ? [`  you asked${ask.predict ? ", before teaching" : ""}: ${ask.text}`] : []),
    ...(done ? ["  (you closed the topic)"] : []),
  ].join("\n");
}
const exchange = (reply: Replied, rows: readonly Event[]) =>
  [...rows.filter((e): e is Said => e.kind === "said" && reply.body.to.includes(e.id)), reply].map(
    (e) => (e.kind === "said" ? `him: ${e.body.text}` : line(e, rows)),
  );

/** What this turn answers, in the order it happened, with what he read of a reply that was cut off. */
export function news(rows: readonly Event[], to: readonly string[]): string {
  const from = rows.findIndex((e) => to.includes(e.id));
  const mine = rows.slice(from).filter((e) => to.includes(e.id) || e.kind === "cut");
  return `New from him:\n${mine.map((e) => line(e, rows)).join("\n")}`;
}

const known = (s: Standing) =>
  ({ new: "never taught", shaky: "taught, not yet solid", solid: "solid" })[s.state];

export async function opening(
  events: readonly Event[],
  day: Day,
  page: PageId,
  to: readonly string[],
): Promise<string> {
  const { course: id, page: topic } = place(page);
  const { maps, all, rows: every } = read(events, day);
  const course = maps.get(id)!;
  const rows = every.filter((e) => pageOf(e) === page);
  const now = meaning(rows);
  const item = (t: string) => all.find((x) => x.course === id && x.topic === t);
  const name = (t: string) => {
    const x = item(t);
    return `${t} "${course.topics[t]?.title}"${x ? ` (${known(x.now)})` : ""}`;
  };
  const here = item(topic);
  const list = (label: string, xs: readonly string[], sep = "; ") =>
    `${label}: ${xs.length ? xs.join(sep) : "none"}.`;

  const tries = attempts(every).filter(
    (a) => a.course === id && a.results.some((r) => r.topic === topic),
  );
  const last = tries.filter((a) => a.day < day && a.day !== here?.dawn.began).at(-1)?.day;
  const review = tries.find((a) => a.day === last);
  const due = here?.dawn.due;
  const state = [
    `State: ${here ? known(here.now) : "not studied"}`,
    ...(here?.dawn.last ? [`last studied ${here.dawn.last}`] : []),
    ...(due && due <= day ? ["today is its review"] : due ? [`its next review is ${due}`] : []),
  ];
  const sittings = Object.values(course.sittings).flatMap((s) => {
    const date = s.topics.includes(topic) && !s.passed && dateOf(s, day);
    return date
      ? [`${s.title}, ${date}${s.confirmed ? "" : " (not confirmed)"}, ${s.form ?? ""}`]
      : [];
  });
  const asked = rows.flatMap((e) => (e.kind === "reply" && e.body.ask ? [e.body.ask.text] : []));

  const before = rows.map((e) => e.day).filter((d) => d < day);
  const shown = rows.filter(
    (e) =>
      e.day >= (before.at(-1) ?? day) &&
      !to.includes(e.id) &&
      !(e.kind === "cut" && e.body.to.some((id) => to.includes(id))), // told below, in its place
  );
  const talk = [...Map.groupBy(shown, (e) => e.day)].map(
    ([d, own]) => `--- ${d === day ? "today" : d}\n${own.map((e) => line(e, rows)).join("\n")}`,
  );

  const rules = Object.entries(course.notes).flatMap(([k, v]) =>
    typeof v === "string" ? [`${k}: ${v}`] : [],
  );
  const { passages, files } = await cited(course, topic);
  return [
    `# This page
Course ${course.title}. This page: ${topic}, "${course.topics[topic]!.title}". Today is ${written(day)}.
${state.join(", ")}.
${list("It needs", course.topics[topic]!.needs.map(name))}
${list(
  "Needing it later",
  Object.keys(course.topics)
    .filter((t) => course.topics[t]!.needs.includes(topic))
    .map(name),
)}
${list("Exam", sittings)}
Last review: ${review ? `${review.day}, ${review.results.find((r) => r.topic === topic)!.result}${review.helped ? ", with help" : ""}` : "none yet"}.
${list(
  "Last mistakes",
  tries
    .filter((a) => a.results.some((r) => r.result !== "right"))
    .slice(-3)
    .map((a) => a.note ?? a.asked),
  " | ",
)}
${list("Questions already used", asked.slice(-3), " || ")}`,

    ...(rules.length
      ? [`# His notes on this course, which hold on every page\n${rules.join("\n")}`]
      : []),

    `# His material
${passages.map((p) => `--- ${p.source}${p.pdf ? `, page ${p.page}` : ""}\n${p.text}`).join("\n\n") || "No cited page was found."}
--- end of material
${list(
  "Files it cites",
  files.map((f) => `${f.source}${f.at ? ` (${f.at})` : ""}: ${f.path}`),
)}`,

    `# So far
${talk.join("\n") || "(nothing yet)"}`,

    now.open
      ? `Open question${now.open.helped ? " (he has had help)" : ""}: ${now.open.ask.text}\nYour committed answer: ${now.open.ask.answer}`
      : "No question is open.",
    ...(now.next ? [`Kept for his next review, not shown to him: ${now.next.ask.text}`] : []),
    news(rows, to),
  ].join("\n\n");
}

/** Home knows what today holds, not the lessons. */
export function home(events: readonly Event[], day: Day, to: readonly string[]): string {
  const { maps, items, rows: every } = read(events, day);
  const why = { open: "started", review: "due for review", new: "new" };
  const list = today(items, day).map(
    (r) =>
      `${maps.get(r.course)!.title}: ${maps.get(r.course)!.topics[r.topic]!.title}, ${why[r.why]}`,
  );
  const courses = [...maps.values()].filter((c) => !c.archived).map((c) => c.title);
  const rows = every.filter((e) => pageOf(e) === "home");
  const old = rows.filter((e) => e.day === day && !to.includes(e.id) && e.kind !== "cut");
  return `Today is ${written(day)}.
Today's list: ${list.join("; ") || "nothing left"}.
Courses: ${courses.join("; ") || "none"}.
Earlier today:
${old.map((e) => line(e, rows)).join("\n") || "(nothing)"}

${news(rows, to)}`;
}
