// What the tutor is told. A new process gets the opening, built from the record; a live one only what is new.
import { existsSync, readFileSync } from "node:fs";
import type { PageId } from "../api.ts";
import { dateOf } from "../core/exam.ts";
import type { Course, Day, Event } from "../core/log.ts";
import { attempts, page as meaning, pageOf, place } from "../core/page.ts";
import { read, type Standing, today } from "../core/review.ts";
import { photoFile } from "../photos.ts";
import { cited } from "./pages.ts";

const written = (d: Day) =>
  new Date(`${d}T12:00`).toLocaleDateString("en-GB", { dateStyle: "full" });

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
const wrote = ({ body: { text, photos: p } }: Said) =>
  [text, p && `(${p.length > 1 ? `${p.length} photos` : "a photo"})`].filter(Boolean).join(" ");

function line(e: Event, rows: readonly Event[]): string {
  const { short } = names(rows);
  if (e.kind === "start") return `[${short(e.id)}] he opened this topic`;
  if (e.kind === "hint") return `[${short(e.id)}] he pressed Hint`;
  if (e.kind === "said") {
    const { sure, about } = e.body;
    const mean = rows.find(
      (r): r is Replied => r.kind === "reply" && (r.id === about || r.body.to.includes(about!)),
    );
    return [
      `[${short(e.id)}] him${sure ? ` (${sure})` : ""}: ${wrote(e)}`,
      ...(mean
        ? [`  (about this exchange: ${exchange(mean, rows).join("\n")})`]
        : about && !e.page
          ? [`  (he wrote it on the line “${about}”)`]
          : []),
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
    (e) => (e.kind === "said" ? `him: ${wrote(e)}` : line(e, rows)),
  );

/**
 * What this turn answers, in the order it happened, with what he read of a reply that was cut off. One that has waited
 * since another day says so: his "tomorrow" was that day's.
 */
export function news(rows: readonly Event[], to: readonly string[], day: Day): string {
  const from = rows.findIndex((e) => to.includes(e.id));
  const mine = rows.slice(from).filter((e) => to.includes(e.id) || e.kind === "cut");
  const old = (e: Event) =>
    e.kind === "said" && e.day !== day ? `\n  (he wrote that on ${written(e.day)})` : "";
  return `New from him:\n${mine.map((e) => line(e, rows) + old(e)).join("\n")}`;
}

/**
 * The photos of what this turn answers and of an answer he disputes; for a new process, those of the last exchange too.
 */
export function photos(
  home: string,
  rows: readonly Event[],
  to: readonly string[],
  fresh: boolean,
) {
  const last = rows.findLast((e): e is Replied => e.kind === "reply");
  const about = rows.map((e) => e.kind === "said" && to.includes(e.id) && e.body.about);
  const seen = [...to, ...about, ...((fresh && last?.body.to) || [])];
  const sent = rows.filter((e): e is Said => e.kind === "said" && seen.includes(e.id));
  return sent.flatMap((e) =>
    (e.body.photos ?? []).flatMap((id) => {
      const [name, file] = [names(rows).short(e.id), photoFile(home, id)];
      if (!existsSync(file))
        return [{ type: "text" as const, text: `A photo of [${name}] is lost.` }];
      const data = readFileSync(file, "base64");
      return [
        { type: "text" as const, text: `Photo sent with [${name}]:` },
        {
          type: "image" as const,
          source: { type: "base64" as const, media_type: "image/jpeg" as const, data },
        },
      ];
    }),
  );
}

const notes = (c: Course) =>
  Object.entries(c.notes).flatMap(([k, v]) => (typeof v === "string" ? [`${k}: ${v}`] : []));

/** A course as it can be changed: by its ids, in study order. Without `whole`, only its exams. */
export function map(id: string, c: Course, events: readonly Event[], whole = true): string {
  const exams = Object.entries(c.sittings).map(([k, s]) => {
    const when = s.confirmed ?? s.options.toSorted().join(" or ");
    const sure = s.passed ? ", passed" : s.confirmed ? ", confirmed" : when && ", not confirmed";
    const missing = Object.keys(c.topics).filter((t) => !s.topics.includes(t));
    const covers = missing.length ? s.topics.join(", ") || "no topic yet" : "every topic";
    return `exam ${k} "${s.title}": ${when || "no date"}${sure}${s.form ? `, ${s.form}` : ""}; covers ${covers}`;
  });
  const arcs = c.chapters.map((x) => {
    const topics = x.topics.map((t) => {
      const { title, needs, out } = c.topics[t]!;
      return `${t} "${title}"${needs.length ? ` needs ${needs.join(", ")}` : ""}${out ? ` (left out: ${out})` : ""}`;
    });
    return `arc "${x.title}": ${topics.join("; ")}`;
  });
  const [, ...changes] = events.filter((e) => e.kind === "course" && e.course === id);
  const last = changes.at(-1);
  return [
    `${id} "${c.title}"${c.archived ? ", hidden" : ""}`,
    ...(exams.length ? exams : ["no exam"]),
    ...(whole ? arcs : []),
    ...(last?.kind === "course" ? [`last change, on ${last.day}: ${last.body.why}`] : []),
  ].join("\n  ");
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
    const date = s.topics.includes(topic) && dateOf(s, day);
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

  const rules = notes(course);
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

    `# The whole course, as it can be changed\n${map(id, course, events)}`,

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
    news(rows, to, day),
  ].join("\n\n");
}

/** The courses as they are now, for a page that is no topic's. On a course's own page the others are only named. */
export function courses(events: readonly Event[], day: Day, page: PageId): string {
  const all = [...read(events, day).maps].flatMap(([id, c]) => {
    const whole = page === "home" || page === id;
    return [map(id, c, events, whole), ...(whole ? notes(c).map((n) => `  note ${n}`) : [])];
  });
  return `# His courses, as they are now
${all.join("\n") || "None yet."}`;
}

/** Home, or a course's own page: what today holds, not the lessons. */
export function home(
  events: readonly Event[],
  day: Day,
  page: PageId,
  to: readonly string[],
): string {
  const all = read(events, day);
  const { maps, exams } = all;
  const why = { open: "started", review: "due for review", look: "a last look", new: "new" };
  const list = today(all, day).map(
    (r) =>
      `${maps.get(r.course)!.title}: ${maps.get(r.course)!.topics[r.topic]!.title}, ${why[r.why]}`,
  );
  const asks = exams.asks.map(
    (a) => `${maps.get(a.course)!.sittings[a.sitting]!.title} of ${a.course}, ${a.date}`,
  );
  const rows = all.rows.filter((e) => pageOf(e) === page && e.kind !== "course");
  const old = rows.filter((e) => e.day === day && !to.includes(e.id) && e.kind !== "cut");
  const here = maps.get(page)?.title;
  return `Today is ${written(day)}.
Today's list: ${list.join("; ") || "nothing left"}.${here ? `\nHe writes on the page of ${here}: that is the course he means, unless he names another.` : ""}${asks.length ? `\nOver, and the app is asking him how it went: ${asks.join("; ")}.` : ""}
Earlier today:
${old.map((e) => line(e, rows)).join("\n") || "(nothing)"}

${news(rows, to, day)}`;
}
