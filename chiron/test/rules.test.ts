import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { apply, check, type Patch, told } from "../src/core/course.ts";
import { type Course, type Event, openRecord } from "../src/core/log.ts";
import { attempts, page } from "../src/core/page.ts";
import { days, onward, plus, read, reveal, standing } from "../src/core/review.ts";
import { courseView, find, notice, pageView, todayView } from "../src/core/views.ts";

/** Day 1 is 1 January 2027; day 40 is in February. */
const d2 = (d: number) => plus("2027-01-01", d - 1);
const T = (needs: string[] = []) => ({ title: "T", needs, refs: [] });
function world(
  topics: Course["topics"] = { systems: T(), rank: T(["systems"]), kernel: T() },
  sittings: Course["sittings"] = {},
) {
  const ev: Event[] = [];
  let n = 0;
  const map: Course = {
    title: "LA",
    notes: {},
    sources: {},
    topics,
    chapters: [{ title: "Maps", topics: Object.keys(topics) }],
    sittings,
  };
  const put = (d: number, kind: string, body: object, pg = "rank", id = `e${n}`, course = "la") => {
    n++;
    if (!ev.some((e) => e.id === id))
      ev.push({
        id,
        at: `${d2(d)}T10:00:${String(n).padStart(4, "0")}`,
        day: d2(d),
        course,
        page: kind === "course" ? "" : pg,
        kind,
        body,
      } as Event);
    return id;
  };
  const now = (pg = "rank") => page(ev.filter((e) => e.page === pg));
  const Q = (text = "Rank of A?", x = {}, t = "rank") => ({ topics: [t], text, answer: "1", ...x });
  const ask = (d: number, q: object = Q(), x = {}, pg = "rank") =>
    put(d, "reply", { to: [], say: "", ask: q, ...x }, pg);
  const say = (d: number, text: string, sure?: string, pg = "rank") => {
    const o = now(pg).open ?? now(pg).next;
    return put(d, "said", { text, sure, on: o?.id, helped: o?.helped }, pg);
  };
  const mark = (
    d: number,
    of: string,
    result: string,
    x: object = {},
    m: object = {},
    to = [of],
    pg = "rank",
  ) =>
    put(
      d,
      "reply",
      { to, say: "", marks: [{ of, results: [{ topic: pg, result }], note: "n", ...m }], ...x },
      pg,
    );
  put(4, "course", { map });
  const st = () =>
    standing(ev.find((e) => e.kind === "reply" && e.body.taught)?.day, attempts(ev), "rank");
  const plan = (d: number) => read(ev, d2(d));
  const rows = (d: number) =>
    plan(d).today.map(({ course, topic, why }) => ({ course, topic, why: why! }));
  const offers = (d: number) => rows(d).map((r) => r.topic);
  /** As the tutor's tool does it. What he then reads comes back. */
  const change = (d: number | string, p: Partial<Patch>, id = "la") => {
    const day = typeof d === "string" ? d : d2(d);
    const before = read(ev, day).maps.get(id)!;
    const map = apply(ev, day, { course: id, why: "", ...p });
    put(4, "course", { map }, "", `c${n}`, id);
    ev.at(-1)!.day = day;
    return told(before, map);
  };
  const all = () => attempts(ev);
  return { ev, put, now, Q, ask, say, mark, st, rows, offers, plan, change, all };
}
const taught = (w = world(), t = "rank", d = 4) => {
  w.ask(d, w.Q("Guess?", { predict: true }, t), {}, t);
  w.mark(d, w.say(d, "2", undefined, t), "wrong", {}, {}, undefined, t);
  w.ask(d, w.Q("Rank of A?", {}, t), { taught: t }, t);
  w.mark(
    d,
    w.say(d, "1", "sure", t),
    "right",
    { done: true, next: w.Q("Next?", {}, t) },
    {},
    undefined,
    t,
  );
  return w;
};

test("J1 to J4, J7: dates", () => {
  const w = taught();
  assert.equal(w.all().length, 1);
  assert.equal(w.st().due, d2(5));
  assert.deepEqual(w.rows(5)[0], { course: "la", topic: "rank", why: "review" });
  w.mark(5, w.say(5, "1"), "right", { done: true, next: w.Q() });
  assert.equal(w.st().due, d2(8));
  const bad = w.say(8, "2", "sure");
  w.mark(8, bad, "wrong");
  w.put(8, "hint", { on: w.now().open!.id });
  w.mark(8, w.say(8, "1"), "right");
  assert.equal(w.st().due, d2(9));
  assert.equal(w.all().at(-1)!.helped, true);
  w.mark(9, bad, "right", {}, { again: "agreed" });
  assert.equal(w.st().due, d2(15));
  const g = taught();
  g.mark(5, g.say(5, "1", "guess"), "right");
  assert.equal(g.st().due, d2(7));
});
test("a second message mid-reply stays owed", () => {
  const w = world();
  w.ask(5);
  const a = w.say(5, "1"),
    b = w.say(5, "because");
  w.mark(5, a, "right", {}, {}, [a]);
  assert.deepEqual(w.now().owed, [b]);
});
test("stop: the miss is kept, the repair is helped, the real reply is not swallowed", () => {
  const w = taught();
  const a = w.say(5, "2");
  w.put(5, "cut", { to: [a], say: "Look at row" }, "rank", "cut:1");
  assert.deepEqual(w.now().owed, [a]);
  const b = w.say(5, "1");
  w.put(
    5,
    "reply",
    {
      to: [a, b],
      say: "",
      marks: [
        { of: a, note: "", results: [{ topic: "rank", result: "wrong" }] },
        { of: b, note: "", results: [{ topic: "rank", result: "right" }] },
      ],
    },
    "rank",
    `r:${b}`,
  );
  assert.deepEqual(
    w
      .all()
      .slice(1)
      .map((x) => [x.results[0]!.result, x.helped]),
    [
      ["wrong", false],
      ["right", true],
    ],
  );
  assert.equal(w.st().due, d2(6));
  assert.deepEqual(w.now().owed, []);
});
test("a typed hint follows a reworded question, not the fresh one after it", () => {
  const w = taught();
  w.ask(5);
  const h = w.say(5, "hint?");
  w.put(5, "reply", { to: [h], say: "row 2", hint: true, ask: w.Q("So, rank?") });
  w.mark(5, w.say(5, "1"), "right", { ask: w.Q("New one") });
  assert.equal(w.all().at(-1)!.helped, true);
  w.mark(5, w.say(5, "3"), "right");
  assert.equal(w.all().at(-1)!.helped, false);
});
test("a wrong first guess is not help, even over midnight", () => {
  const w = world();
  w.ask(4, w.Q("Guess?", { predict: true }));
  w.mark(4, w.say(4, "2"), "wrong", { ask: w.Q("Fresh?"), taught: "rank" });
  w.mark(5, w.say(5, "1"), "right");
  assert.equal(w.all()[0]!.helped, false);
  assert.equal(w.st().due, d2(8));
});
test("a fresh problem after a second miss starts clean; the missed one does not", () => {
  const w = taught();
  w.mark(5, w.say(5, "2"), "wrong");
  w.mark(5, w.say(5, "3"), "wrong", { ask: w.Q("Fresh?") });
  w.mark(5, w.say(5, "1"), "right");
  assert.equal(w.all().at(-1)!.helped, false);
  assert.equal(w.st().due, d2(6));
  const v = taught();
  v.mark(5, v.say(5, "2"), "wrong", { ask: v.Q("Next?") });
  v.mark(6, v.say(6, "1"), "right");
  assert.equal(v.all().at(-1)!.helped, true);
});
test("what he solves right after he was shown how is no proof; the one after it is", () => {
  const w = taught();
  const how = w.put(5, "said", { text: "Show me how.", asks: "how", on: w.now().next!.id });
  w.put(5, "reply", { to: [how], say: "Eliminate, then count.", ask: w.Q("Now this one") });
  w.mark(5, w.say(5, "1"), "right", { ask: w.Q("And alone") });
  assert.equal(w.all().at(-1)!.helped, true);
  assert.equal(w.st().due, d2(7)); // alone it would be the 8th
  w.mark(5, w.say(5, "3"), "right");
  assert.equal(w.all().at(-1)!.helped, false);
});

test("shown how after a miss, his next answer had help too", () => {
  const w = taught();
  w.mark(5, w.say(5, "2"), "wrong");
  const how = w.put(5, "said", { text: "Show me how.", asks: "how", on: w.now().open!.id });
  w.put(5, "reply", { to: [how], say: "Eliminate, then count.", ask: w.Q("Now this one") });
  w.mark(5, w.say(5, "1"), "right");
  assert.equal(w.all().at(-1)!.helped, true);
});
test("what he only asks beside an answer is no part of it", () => {
  const w = taught();
  const a = w.say(5, "1");
  w.put(5, "cut", { to: [a], say: "Look at row" });
  const asks = { text: "what is a pivot?", asks: true, on: w.now().open!.id, helped: true };
  const q = w.put(5, "said", asks);
  w.mark(5, a, "right", {}, {}, [a, q]);
  assert.equal(w.all().at(-1)!.helped, false);
});
test("a guess on any part counts; a hint after the answer does not", () => {
  const w = taught();
  const a = w.say(5, "1", "guess"),
    b = w.say(5, "because");
  w.mark(5, b, "right", {}, {}, [a, b]);
  assert.equal(w.all().at(-1)!.guess, true);
  const v = taught();
  const c = v.say(5, "1");
  v.put(5, "hint", { on: v.now().open!.id });
  v.mark(5, c, "right");
  assert.equal(v.all().at(-1)!.helped, false);
});
test("a forgotten answer never returns", () => {
  const w = taught();
  const a = w.say(5, "2");
  w.mark(5, a, "wrong");
  w.put(5, "reply", { to: [], say: "", forget: [a] });
  w.mark(5, a, "right", {}, { again: "x" });
  assert.equal(w.all().length, 1);
});
test("Today still opens once the only answer behind a review is forgotten", () => {
  const w = world();
  w.ask(4);
  const a = w.say(4, "1");
  w.mark(4, a, "right", { done: true });
  const reason = () => todayView(w.ev, d2(5), calm).rows[0]!.reason;
  assert.equal(reason(), "Due today");
  w.put(5, "reply", { to: [], say: "", forget: [a] });
  assert.equal(reason(), "Due today");
});
test("a side question teaches nothing and closes nothing", () => {
  const w = world();
  w.ask(5);
  const s = w.say(5, "what is a pivot?");
  w.put(5, "reply", { to: [s], say: "…" });
  assert.equal(w.st().state, "new");
  assert.ok(w.now().open);
});
test("the stored question opens on its day and never before", () => {
  const w = taught();
  const see = (d: number) => reveal(w.plan(d).items.find((x) => x.topic === "rank")!);
  assert.equal(see(4), undefined);
  assert.ok(see(5));
});
test("skipping a review: gone today, back tomorrow, gap unchanged", () => {
  const w = taught();
  const s = w.say(5, "skip");
  w.put(5, "reply", { to: [s], say: "", done: true });
  assert.equal(
    w.rows(5).some((r) => r.topic === "rank"),
    false,
  );
  assert.equal(w.rows(6)[0]!.why, "review");
  assert.equal(w.st().gap, 1);
  assert.equal(w.all().length, 1);
});
test("what he writes after a review closed leaves it closed", () => {
  const next = { done: true, next: { topics: ["rank"], text: "Kept?", answer: "1" } };
  const skipped = taught();
  skipped.put(5, "reply", { to: [skipped.say(5, "skip")], say: "", ...next });
  const solved = taught();
  solved.mark(5, solved.say(5, "1"), "right", next);
  for (const [w, reason] of [
    [skipped, "Due since Tuesday"],
    [solved, "Due today"],
  ] as const) {
    const thanks = w.put(5, "said", { text: "thanks" });
    assert.equal(see(w, 5).open, undefined, "nor does the kept question open while that waits");
    w.put(5, "reply", { to: [thanks], say: "See you then." });
    assert.ok(see(w, 5).closed);
    assert.deepEqual(w.offers(5), ["systems"]);
    const day = w === skipped ? 6 : 8;
    assert.equal(see(w, day).open!.text, "Kept?");
    assert.equal(todayView(w.ev, d2(day), calm).rows[0]!.reason, reason);
  }
  solved.put(5, "reply", {
    to: [solved.put(5, "said", { text: "one more?" })],
    say: "",
    ask: solved.Q("Fresh?"),
  });
  assert.equal(see(solved, 5).open!.text, "Fresh?");
});
test("a question he only looked at asks nothing of him", () => {
  const w = taught(world({ rank: T(), systems: T(), kernel: T() }));
  w.put(5, "start", {}, "kernel", "peek");
  w.put(
    5,
    "reply",
    { to: ["peek"], say: "", ask: w.Q("?", { predict: true }, "kernel") },
    "kernel",
  );
  for (const d of [5, 6])
    assert.deepEqual(
      w.rows(d).map((r) => [r.topic, r.why]),
      [
        ["rank", "review"],
        ["systems", "new"],
      ],
    );
  w.say(6, "2", undefined, "kernel");
  assert.equal(w.rows(6)[0]!.topic, "kernel");
});
test("starting a topic adds no other", () => {
  const w = world(Object.fromEntries(["a", "b", "c", "d", "rank"].map((t) => [t, T()])));
  assert.deepEqual(w.offers(5), ["a"]);
  w.ask(5, w.Q("?", { predict: true }, "a"), {}, "a");
  assert.deepEqual(w.rows(5), [{ course: "la", topic: "a", why: "new" }]);
  taught(w, "b", 5); // one more, from the course page
  assert.deepEqual(w.offers(5), ["a"]);
});
test("starting the new topics an exam needs today adds no other", () => {
  const four = Object.fromEntries(["a", "b", "c", "d"].map((t) => [t, T()]));
  const w = world(four, { x: { title: "Exam", options: [d2(11)], topics: Object.keys(four) } });
  const two = [
    { course: "la", topic: "a", why: "new" },
    { course: "la", topic: "b", why: "new" },
  ];
  assert.deepEqual(w.rows(5), two);
  for (const t of ["a", "b"]) w.ask(5, w.Q("?", { predict: true }, t), {}, t);
  assert.deepEqual(w.rows(5), two);
});
test("a finished list still offers the next topic", () => {
  const w = taught(world(), "systems", 5);
  assert.deepEqual(w.rows(5), []);
  assert.equal(onward(w.plan(5), "la")!.topic, "rank");
});
test("he is told what each change did, and undo puts it back", () => {
  const w = taught(taught(world(), "rank", 4), "kernel", 5);
  const map = () => w.plan(6).maps.get("la")!;
  w.change(6, { exams: { x: { options: [d2(30)] } } });
  const changes: [Partial<Patch>, string][] = [
    [{ title: "Matrices" }, "LA is now called Matrices."],
    [{ topics: { rank: { title: "Rank" } } }, "T is now called Rank."],
    [
      { topics: { trace: { title: "Trace", needs: ["rank"], arc: "Numbers" } } },
      "New arc Numbers: Trace.",
    ],
    [{ topics: { systems: { out: "He knows it" } } }, "T is left out."],
    [{ topics: { kernel: { needs: ["systems", "rank"] } } }, "T now needs T and T first."],
    [{ topics: { rank: { needs: [] } } }, "T needs nothing first."],
    [{ merge: [{ from: "kernel", into: "rank" }] }, "T is now part of T."],
    [{ arcs: [{ title: "Matrices", was: "Maps" }] }, "The arcs are now Matrices."],
    [
      { arcs: [{ title: "Maps", topics: ["kernel", "systems", "rank"] }] },
      "Maps now goes T, T, T.",
    ],
    [{ notes: { proofs: "Always in full" } }, "Noted: Always in full"],
    [{ hidden: true }, "LA is hidden. Its record stays."],
    [{ exams: { x: null } }, "The LA exam is removed."],
  ];
  const before = map();
  for (const [change, line] of changes) {
    assert.equal(w.change(6, change), line);
    if (!change.exams)
      assert.deepEqual(map().sittings.x!.topics.toSorted(), Object.keys(map().topics).sort());
    const undone = w.change(6, { undo: true });
    if (change.merge) assert.equal(undone, "T is a topic of its own again.");
    else assert.notEqual(undone, "");
    assert.deepEqual(map(), before);
  }
});
test("a change applies to the course as it is now, and a wrong one is refused in words", () => {
  const w = taught();
  w.put(5, "said", { text: "it is on the 20th" }, "", "asks"); // on the course's own page
  w.change(5, { exams: { x: { options: [d2(20)] } } }); // he moves the exam while something else is on its way
  w.change(5, { topics: { trace: { title: "Trace", needs: ["rank"] } } });
  assert.deepEqual(w.plan(5).maps.get("la")!.sittings.x!.options, [d2(20)]);
  assert.deepEqual(w.plan(5).maps.get("la")!.chapters[0]!.topics.at(-1), "trace");
  const saved = w.ev.length;
  const bad: [Partial<Patch>, RegExp][] = [
    [{ course: "xy" }, /no course xy/],
    [{ topics: { ghost: { needs: [] } } }, /no topic ghost; a new one needs a title/],
    [{ topics: { trace: { needs: ["ghost"] } } }, /trace needs ghost, which does not exist/],
    [{ topics: { systems: { needs: ["trace"] } } }, /trace must come before systems/],
    [
      { arcs: [{ title: "Maps", topics: ["systems", "kernel", "trace"] }] },
      /rank must be in exactly/,
    ],
    [{ arcs: [{ title: "Plans" }] }, /no arc "Plans"/],
    [{ exams: { x: { options: [d2(2)] } } }, /2027-01-02 is already past/],
    [{ exams: { x: { options: ["2027-02-30"] } } }, /2027-02-30 is not a date/],
    [{ exams: { x: { options: ["Monday"] } } }, /Monday is not a date/],
    [{ exams: { x: { outcome: "failed" } } }, /no date of that exam has come/],
    [{ exams: { y: {} } }, /needs a title for each/],
    [{ exams: { x: { options: [d2(20)] } } }, /that is how it is already/],
    [{ notes: {} }, /that is how it is already/],
  ];
  for (const [change, why] of bad) assert.throws(() => w.change(5, change), why);
  assert.equal(w.ev.length, saved);
});
test("merging two answered topics keeps both, and undo gives them back", () => {
  const w = taught(taught(world(), "rank", 4), "kernel", 5);
  const before = w.plan(6).maps.get("la")!;
  const merged = structuredClone(before);
  merged.topics.rank!.was = ["kernel"];
  delete merged.topics.kernel;
  merged.chapters[0]!.topics = ["systems", "rank"];
  w.put(6, "course", { map: merged });
  const one = w.plan(6).items;
  assert.deepEqual(
    one.map((x) => x.topic),
    ["systems", "rank"],
  );
  assert.equal(one[1]!.now.began, d2(4));
  assert.equal(one[1]!.now.last, d2(5));
  w.put(6, "course", { map: before });
  assert.equal(w.plan(6).items.find((x) => x.topic === "kernel")!.now.began, d2(5));
});
test("merged topics keep the first day promised, every answer and their exam; split, each has its own back", () => {
  const exam = { title: "Exam", options: [d2(40)], topics: ["kernel"] };
  const w = taught(world({ systems: T(), rank: T(), kernel: T() }, { x: exam }));
  const again = (d: number) => w.mark(d, w.say(d, "1"), "right", { done: true, next: w.Q() });
  const map = () => w.plan(6).maps.get("la")!;
  const due = (t = "rank") => w.plan(6).items.find((x) => x.topic === t)?.now.due;
  again(5);
  taught(w, "kernel", 6);
  assert.deepEqual([due(), due("kernel")], [d2(8), d2(7)]);
  w.change(6, { merge: [{ from: "kernel", into: "rank" }] });
  assert.deepEqual([due(), map().sittings.x!.topics], [d2(7), ["rank"]]);
  w.change(6, { merge: [{ from: "rank", into: "systems" }] });
  assert.deepEqual([due("systems"), map().topics.systems!.was], [d2(7), ["kernel", "rank"]]);
  w.change(6, { undo: true });
  again(7);
  assert.equal(due(), d2(10), "he studied it, so it moved");

  w.change(7, { notes: { proofs: "In full" } });
  assert.equal(
    w.change(7, { topics: { kernel: { title: "Kernel", needs: ["rank"] } } }),
    "Kernel is a topic of its own again.",
  );
  assert.deepEqual([map().topics.rank!.was, due(), due("kernel")], [[], d2(12), d2(10)]);
  assert.equal(pageView(w.ev, d2(7), "la/kernel", calm).turns.length, 2, "its page is alive");
});
test("a topic he answered or wrote on is never dropped, nor left out by a merge", () => {
  const w = taught();
  const add = (id: string) => w.change(5, { topics: { [id]: { title: "New" } } });
  add("trace");
  w.put(5, "answer", { topics: ["trace"], asked: "?", text: "1", result: "right" });
  assert.throws(() => w.change(5, { undo: true }), /trace has answers/);
  add("det");
  w.put(5, "said", { text: "what is this?" }, "det");
  assert.throws(() => w.change(5, { undo: true }), /det has answers/);
  w.change(5, { topics: { kernel: { out: "He knows it" } } });
  assert.equal(
    w.change(5, { merge: [{ from: "rank", into: "kernel" }] }),
    "T is now part of T. T is back in.",
  );
  assert.equal(w.rows(5).find((r) => r.topic === "kernel")!.why, "review");
});
test("an exam over part of a course never grows by itself, nor one he has passed", () => {
  const part = (title: string, topics: string[]) => ({ title, options: [d2(40)], topics });
  const sittings = { x: part("Written", ["systems", "rank"]), y: part("Oral", ["kernel"]) };
  const w = world(undefined, sittings);
  w.change(5, { topics: { kernel: { out: "Later" } } });
  w.change(5, { topics: { kernel: { out: null } } });
  assert.deepEqual(w.plan(5).maps.get("la")!.sittings, sittings);

  const x = {
    ...part("Exam", ["systems", "rank", "kernel"]),
    options: [d2(4)],
    passed: true as const,
  };
  const after = world(undefined, { x });
  after.change(5, { topics: { inverse: { title: "Inverse" } } });
  assert.deepEqual(after.plan(5).maps.get("la")!.sittings, { x });
  assert.deepEqual(after.offers(5), ["inverse"], "so it is studied");
});
test("a map that contradicts itself is refused", () => {
  const map = (change: (m: Course) => void) => {
    const m = structuredClone(world().plan(4).maps.get("la")!);
    change(m);
    return () => check(m, new Set(["rank"]));
  };
  assert.ok(map(() => {})());
  const bad: [(m: Course) => void, RegExp][] = [
    [(m) => m.topics.rank!.needs.push("ghost"), /rank needs ghost/],
    [(m) => m.chapters[0]!.topics.pop(), /kernel must be in exactly one arc/],
    [(m) => m.chapters[0]!.topics.reverse(), /systems must come before rank/],
    [(m) => delete m.topics.rank, /rank has answers/],
  ];
  for (const [change, why] of bad) assert.throws(map(change), why);
});

test("exam day rests only when confirmed; then one question, until he has said how it went", () => {
  const s = (confirmed?: string) => ({
    x: { title: "Exam", options: [d2(14), "2027-02-25"], confirmed, topics: ["systems", "rank"] },
  });
  const asks = (w: ReturnType<typeof world>, d: number) => todayView(w.ev, d2(d), calm).asks;
  const sure = taught(world(undefined, s(d2(14))));
  const open = taught(world(undefined, s()));
  assert.deepEqual([sure.offers(14), asks(sure, 14)], [["kernel"], undefined]);
  assert.ok(open.offers(14).includes("rank"));
  assert.equal(asks(sure, 15), "How did the LA exam go?");
  assert.equal(asks(open, 15), "Did you sit the LA exam on 14 January?");
  assert.match(
    sure.change(15, { exams: { x: { outcome: "waiting" } } }),
    /over, and its result is still to come/,
  );
  assert.equal(asks(sure, 30), undefined);
  for (const [w, outcome] of [[sure, "failed"] as const, [open, "not sat"] as const]) {
    assert.equal(
      w.change(15, { exams: { x: { outcome } } }),
      "The LA exam is now on 25 February, not confirmed.",
    );
    assert.equal(asks(w, 16), undefined);
    assert.equal(w.plan(16).exams.by.get("la/rank"), "2027-02-25");
    assert.ok(w.offers(16).includes("rank"));
  }
  open.change(16, { exams: { x: { outcome: "passed" } } });
  assert.deepEqual([open.offers(17), asks(open, 60)], [["kernel"], undefined], "it never asked");
  assert.equal(todayView(open.ev, d2(17), calm).courses[0]!.finished, undefined);
  open.change(17, { topics: { kernel: { out: "Not examined" } } });
  assert.deepEqual(open.offers(17), []);
  const { courses, waiting } = todayView(open.ev, d2(17), calm);
  const is = { id: "la", title: "LA", tile: "LA", count: "0 of 2", ring: [0, 0.5] };
  assert.deepEqual(courses, [{ ...is, finished: true }]);
  assert.deepEqual(waiting, []);
  assert.deepEqual(find(open.ev, d2(17), "rank").length, 1, "and he can still look");
  open.change(18, { topics: { svd: { title: "SVD" } } });
  assert.deepEqual(open.offers(18), ["svd"], "a topic added since is new");
});
test("sixty days: reviews first, then what the exam still needs, and every promised day kept", () => {
  const ids = Array.from({ length: 24 }, (_, i) => `t${i}`);
  const exam = (options: number[], confirmed?: number, topics = ids) => ({
    title: "Exam",
    options: options.map(d2),
    ...(confirmed && { confirmed: d2(confirmed) }),
    topics,
  });
  const cases: Record<string, Course["sittings"]> = {
    "no date": {},
    "one confirmed": { x: exam([32], 32) },
    "two possible": { x: exam([30, 44]) },
    "a day apart": {
      x: exam([36], 36, ids.slice(12)),
      y: exam([37], 37, ids.slice(0, 12)),
    },
    "one that passes": { x: exam([20], 20) },
  };
  for (const [name, sittings] of Object.entries(cases)) {
    const w = world(Object.fromEntries(ids.map((t) => [t, T()])), sittings);
    for (let d = 4; d < 64; d++) {
      const at = `${name}, ${d2(d)}`;
      const { items, exams } = w.plan(d);
      const rows = w.rows(d);
      const met = new Set(items.filter((x) => x.dawn.began).map((x) => x.topic));
      const of = (why: string) => rows.filter((r) => r.why === why).map((r) => r.topic);
      const due = items.filter((x) => x.dawn.due && x.dawn.due <= d2(d) && !exams.rest.has(x.key));
      assert.deepEqual(of("review").sort(), due.map((x) => x.topic).sort(), at);
      assert.ok(
        rows.slice(0, due.length).every((r) => r.why === "review"),
        at,
      );
      // The most any exam ahead asks for a day, to be done a week before it, growing by one from his best day.
      const dates = Object.values(sittings).flatMap((s) => {
        const day = s.confirmed ?? s.options.toSorted().find((o) => o >= d2(d));
        const left = s.topics.filter((t) => !met.has(t)).length;
        return day && (day > d2(d) || !s.confirmed) ? [{ day, left }] : [];
      });
      dates.sort((a, b) => a.day.localeCompare(b.day));
      let sum = 0;
      const need = dates.map((x) => {
        sum += x.left;
        return Math.ceil(sum / Math.max(1, days(d2(d), x.day) - 7));
      });
      const began = items.flatMap((x) => (x.dawn.began ? [x.dawn.began] : []));
      const week = began.filter((b) => days(b, d2(d)) <= 7);
      const best = Math.max(1, ...week.map((b) => week.filter((o) => o === b).length));
      const fresh = items.filter((x) => x.fresh && !exams.rest.has(x.key)).length;
      const wanted = dates.length ? Math.min(Math.max(...need), best + 1) : 1;
      assert.equal(of("new").length, Math.min(wanted, fresh), at);
      if (!dates.length) assert.deepEqual([exams.by.size, of("look")], [0, []], at);
      for (const { topic, why } of rows)
        if (why === "new") taught(w, topic, d);
        else {
          const q = { done: true, next: w.Q("Next?", {}, topic) };
          w.mark(d, w.say(d, "1", undefined, topic), "right", q, {}, undefined, topic);
        }
      for (const s of Object.values(sittings))
        if (s.confirmed === d2(d) && name !== "one that passes")
          assert.ok(
            s.topics.every((t) => met.has(t)),
            `${at}: all of it met before the exam`,
          );
    }
  }
});
/** Another course, with topics t0, t1…; the first `met` were answered on day `d`. */
function beside(w: ReturnType<typeof world>, n: number, met: number, d: number, more: object) {
  const all = Array.from({ length: n }, (_, i) => `t${i}`);
  const topics = Object.fromEntries(all.map((t) => [t, { ...T(), title: t }]));
  const { sittings, ...map } = world(topics).plan(4).maps.get("la")!;
  w.put(4, "course", { map: { ...map, sittings, title: "Other", ...more } }, "", "o", "o");
  for (const t of all.slice(0, met))
    w.put(d, "answer", { topics: [t], asked: "?", text: "1", result: "right" }, t, `o${t}`, "o");
}
test("an exam in one course takes no new topic from another, nor counts what it will not reach", () => {
  const ids = Array.from({ length: 24 }, (_, i) => `t${i}`);
  const w = world(Object.fromEntries(ids.map((t) => [t, T()])), {
    x: { title: "Exam", options: [d2(25), d2(46)], topics: ids },
  });
  const topics = ["t0", "t1", "t2", "t3", "t4"];
  beside(w, 5, 1, 10, {
    sittings: { x: { title: "Exam", options: [d2(32)], confirmed: d2(32), topics } },
  });
  const fresh = () => w.rows(11).filter((r) => r.why === "new" && r.course === "o");
  const short = (id: string) => courseView(w.ev, d2(11), id, calm).short;
  assert.deepEqual(
    fresh().map((r) => r.topic),
    ["t1"],
  );
  assert.deepEqual(short("o"), [], "one a day meets all four after the other course's date");
  assert.match(short("la")[0]!, /^At this pace 10 topics won’t fit before 25 January, if it is/);
  w.put(11, "answer", { topics: ["t0"], asked: "?", text: "1", result: "right" }, "t0", "z", "la");
  assert.match(short("la")[0]!, /^At this pace 10 topics/, "today's counts against today");
});
test("his pace is what he did in every course, hidden ones too", () => {
  const ids = Array.from({ length: 20 }, (_, i) => `n${i}`);
  const exam = { title: "Exam", options: [d2(14)], topics: ids };
  const w = world(Object.fromEntries(ids.map((t) => [t, T()])), { x: exam });
  beside(w, 3, 3, 4, { archived: true });
  assert.equal(w.rows(5).length, 4, "one more than his best day");
});
test("last looks: after that exam's new topics, and only for what has no review before it", () => {
  const w = world(
    { a: T(), b: T(), c: T(), d: T() },
    { x: { title: "Exam", options: [d2(20)], topics: ["a", "b", "c", "d"] } },
  );
  for (const [t, days] of [
    ["a", [5, 8, 12]],
    ["b", [5, 8]],
    ["d", [5, 11]],
  ] as const) {
    taught(w, t);
    for (const d of days) {
      const next = { done: true, next: w.Q("?", {}, t) };
      w.mark(d, w.say(d, "1", undefined, t), "right", next, {}, undefined, t);
    }
  }
  const rows = w.rows(14).map((r) => [r.topic, r.why]);
  assert.deepEqual(rows, [
    ["c", "new"],
    ["d", "look"], // one a day will do, and he saw it longest ago
  ]);
  const eve = w.rows(19).filter((r) => r.why === "look");
  assert.equal(eve.length, 2, "both are due by the eve");
});

test("moving an exam never re-judges the past, and no reply can change what was saved", () => {
  const w = taught();
  const a = w.st();
  w.change(4, { exams: { x: { options: [d2(7)] } } });
  assert.deepEqual(w.st(), a);
});
test("an exam is worded as it was saved, everywhere, and never as chosen before he confirms it", () => {
  const w = taught();
  const see = (d = 5) => {
    const [t, c] = [todayView(w.ev, d2(d), calm), courseView(w.ev, d2(d), "la", calm)];
    return [t.courses[0]!.exam, ...c.exams];
  };
  assert.deepEqual(see(), [undefined, "No exam date"]);
  const form = "written, five proofs";
  assert.equal(
    w.change(5, { exams: { x: { options: ["2027-02-22", "2027-02-08"], form } } }),
    `The LA exam is on 8 or 22 February, not confirmed, ${form}.`,
  );
  assert.deepEqual(see(), ["8 Feb?", `Exam 8 or 22 February, not confirmed, ${form}`]);
  assert.equal(
    w.change(5, { exams: { x: { confirmed: "2027-02-08" } } }),
    `The LA exam is now on Monday 8 February, ${form}.`,
  );
  assert.deepEqual(see(), ["8 Feb", `Exam Monday 8 February, ${form}`]);
  w.change(5, { exams: { x: { confirmed: "2027-02-10" } } }); // moved, so the 8th is no second chance
  assert.deepEqual(w.plan(5).maps.get("la")!.sittings.x!.options, ["2027-02-10", "2027-02-22"]);
  const two = { x: { title: "Part one", topics: ["rank"] }, y: { title: "Part two" } };
  assert.equal(
    w.change(5, { exams: two }),
    "The LA exam is now called “Part one”. The LA exam “Part one” covers 1 of its 3 topics. The LA exam “Part two” has no date.",
  );
  assert.deepEqual(see(), [
    "10 Feb",
    `Part one: Wednesday 10 February, ${form}`,
    "Part two: no date",
  ]);
  const passed = { x: { outcome: "passed" as const } };
  assert.equal(
    w.change(11, { exams: passed }),
    "The LA exam “Part one” is passed.",
    "and rank does not rest: part two asks for it too",
  );
});
const calm = {
  draft: () => ({ draft: "", photos: [], moved: undefined }),
  words: () => undefined,
  busy: new Map<string, string[]>(),
  trouble: () => undefined,
};
const see = (w: ReturnType<typeof world>, d: number, x = {}) =>
  pageView(w.ev, d2(d), "la/rank", { ...calm, ...x });
const busy = (...to: string[]) => ({ busy: new Map([["la/rank", to]]) });

test("a page: one turn a reply, the open question last, the hint beside it", () => {
  const w = world();
  w.put(4, "start", {}, "rank", "go");
  assert.deepEqual(see(w, 4, busy("go")).turns, [{ id: "r:go", his: [], say: "", live: true }]);
  w.put(4, "reply", { to: ["go"], say: "Look:", ask: w.Q("Guess?", { predict: true }) });
  assert.equal(see(w, 4).open!.text, "Guess?");
  w.mark(4, w.say(4, "2"), "wrong", { say: "No.", ask: w.Q("Q1"), taught: "rank" });
  const press = w.put(4, "hint", { on: w.now().open!.id });
  assert.deepEqual(
    [see(w, 4, busy(press)).open!.hinting, see(w, 4, busy(press)).turns.length],
    ["", 2],
  );
  w.put(4, "reply", { to: [press], say: "Row 2", hint: true });
  assert.equal(see(w, 4).open!.hint, "Row 2");

  const a = w.say(4, "x = 1 + 1", "sure");
  const during = see(w, 4, busy(a));
  assert.equal(during.open, undefined);
  assert.deepEqual(during.turns.at(-1), {
    id: `r:${a}`,
    asked: "Q1",
    hint: "Row 2",
    his: [{ id: a, text: "x = 1 + 1" }],
    say: "",
    live: true,
  });
  const away = see(w, 4);
  assert.deepEqual([away.open, away.turns.at(-1)!.asked], [undefined, "Q1"]); // nobody answers it: it stays put
  const c = w.say(4, "so one");
  const both = see(w, 4, busy(a));
  assert.deepEqual([both.turns, both.waits.map((h) => h.text)], [during.turns, ["so one"]]);
  w.ev.splice(
    w.ev.findIndex((e) => e.id === c),
    1,
  );
  w.mark(4, a, "wrong", { say: "Which row?" }, { at: "1 + 1" });
  const missed = see(w, 4);
  assert.equal(missed.turns.at(-1)!.asked, undefined); // still open, so it shows once, at the end
  assert.deepEqual(missed.turns.at(-1)!.his[0]!.mark, {
    text: "Not yet, and you were sure",
    miss: true,
    at: "1 + 1",
  });

  const b = w.say(5, "1");
  w.put(5, "cut", { to: [b], say: "Yes, be" }, "rank", "cut:1");
  assert.equal(see(w, 5).open!.text, "Q1"); // his answer is above what was cut off, so the question is asked again
  const more = w.say(5, "so 1");
  const marks = [b, more].map((id) => ({ ...w.all()[0]!, id }));
  const live = see(w, 5, { ...busy(b, more), words: () => ({ say: "", marks }) });
  assert.deepEqual(
    live.turns.slice(-2).map((t) => t.his.map((h) => [h.text, h.mark?.text])),
    [[["1", undefined]], [["so 1", "Not yet, and you were sure"]]],
    "a reply on its way marks only the answers it draws",
  );
  w.ev.pop();
  w.mark(5, b, "right", { say: "Yes.", ask: w.Q("Q2") });
  const [stopped, landed] = see(w, 5).turns.slice(-2);
  assert.deepEqual(
    [stopped!.stamp, stopped!.say, stopped!.his.length],
    ["Tuesday 5 January", "Yes, be", 1],
  );
  assert.deepEqual([landed!.asked, landed!.his], ["Q1", []]); // his words show once, marked where he wrote them
  assert.equal(stopped!.his[0]!.mark!.text, "Right, with help");
  w.mark(5, a, "right", {}, { again: "agreed" });
  assert.equal(see(w, 5).turns.at(-3)!.his[0]!.mark!.text, "Right, with help");
});
test("the page he is on stays open when its topic is left out", () => {
  const w = taught();
  w.change(5, { topics: { rank: { out: "Not on the exam." } } });
  assert.equal(see(w, 5).turns.length, 2);
  assert.deepEqual([see(w, 5).open, w.offers(5)], [undefined, ["systems"]]);
  assert.equal(courseView(w.ev, d2(5), "la", calm).topics.length, 2);
  w.change(5, { topics: { kernel: { arc: "Lab" } } });
  assert.deepEqual(courseView(w.ev, d2(5), "la", calm).arcs, ["Maps", "Lab"]);
  w.change(5, { topics: { kernel: { out: "Only in the lab." } } });
  assert.deepEqual(courseView(w.ev, d2(5), "la", calm).arcs, ["Maps"], "it holds nothing to study");
});
test("what the window gets never holds an answer, a stored question or a question's topics", () => {
  const w = world();
  const q = (text: string) => ({ topics: ["rank", "secret-topic"], text, answer: "SECRET" });
  w.ask(4, q("Q1"), { taught: "rank" });
  w.mark(4, w.say(4, "1"), "right", { done: true, next: q("STORED") });
  const all = (d: number) =>
    JSON.stringify([
      todayView(w.ev, d2(d), calm),
      see(w, d),
      courseView(w.ev, d2(d), "la", calm),
      find(w.ev, d2(d), "stored"),
      find(w.ev, d2(d), "secret"),
      find(w.ev, d2(d), "rank"),
    ]);
  assert.doesNotMatch(all(4), /secret|stored/i);
  assert.doesNotMatch(all(5), /secret/i);
  const { text, stamp } = see(w, 5).open!;
  assert.deepEqual([text, stamp], ["STORED", "Tuesday 5 January"]);
});
test("Today, the course and a closed page say the same thing in short words", () => {
  const w = world();
  w.put(4, "course", { map: { ...w.plan(4).maps.get("la")!, title: "Analysis" } }, "", "b", "b");
  const t = (d: number, x = {}) => todayView(w.ev, d2(d), { ...calm, ...x });
  const why = (d: number) => t(d).rows.map((r) => `${r.page}: ${r.reason}`);
  assert.deepEqual(why(4), ["b/systems: New today", "la/systems: New today"]);
  taught(taught(w, "systems"), "kernel");
  w.ask(4);
  assert.deepEqual(why(4), ["b/systems: New today"]);
  w.say(4, "well");
  assert.deepEqual(why(4), ["la/rank: Your turn", "b/systems: New today"]);
  assert.equal(t(4, busy("e0")).rows[0]!.live, true);
  assert.deepEqual(
    t(4).waiting.map((x) => x.back),
    ["5 Jan", "5 Jan"],
  );
  const closed = pageView(w.ev, d2(4), "la/kernel", calm);
  assert.deepEqual(
    [closed.closed, closed.next?.page],
    [{ back: "This comes back on Tuesday 5 January." }, "la/rank"],
  );
  w.put(4, "reply", { to: w.now().owed, say: "", done: true });
  assert.deepEqual(why(7), ["la/systems: Due since Tuesday", "b/systems: New today"]);
  const facts = courseView(w.ev, d2(5), "la", calm).topics.map((x) => [x.state, x.here, x.fact]);
  assert.deepEqual(facts, [
    [1, true, "Due today"],
    [0, false, undefined],
    [1, false, "Due today"],
  ]);
  w.ev.splice(0, w.ev.length, ...w.ev.filter((e) => e.course === "la"));
  w.put(4, "reply", { to: [], say: "", ask: w.Q(), done: undefined });
  w.mark(4, w.say(4, "1"), "right", { done: true });
  const end = t(4);
  assert.deepEqual(
    [end.heading, end.after, end.next],
    ["That’s today.", "Tomorrow: 3 reviews.", undefined],
  );
  assert.deepEqual(
    find(w.ev, d2(4), "WELL").map((h) => h.page),
    ["la/rank"],
  );
});

function disk() {
  const dir = mkdtempSync(join(tmpdir(), "chiron-"));
  after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, "record.sqlite3");
  const copy = (d: number) => join(dir, "backups", `${d2(d)}.sqlite3`);
  const said = (d: number, id: string, text = "1") =>
    ({
      id,
      at: `${d2(d)}T10:00`,
      day: d2(d),
      course: "la",
      page: "rank",
      kind: "said",
      body: { text },
    }) as const;
  return { dir, file, copy, said };
}
test("a record made before exams, photos and typed changes opens and reads the same", () => {
  const { dir, file } = disk();
  const db = new DatabaseSync(file); // as the first Chiron made it
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE event(n INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, at TEXT NOT NULL, day TEXT NOT NULL,
      course TEXT NOT NULL, page TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL) STRICT;
    CREATE TABLE kept(key TEXT PRIMARY KEY, body TEXT NOT NULL) STRICT;
    INSERT INTO kept VALUES('draft/la/rank', 'half a word'); PRAGMA user_version=1`);
  const ev: Event[] = JSON.parse(JSON.stringify(taught().ev));
  const row = db.prepare("INSERT INTO event VALUES(?,?,?,?,?,?,?,?)");
  ev.forEach((e, n) => {
    row.run(n + 1, e.id, e.at, e.day, e.course, e.page, e.kind, JSON.stringify(e.body));
  });
  db.close();
  const r = openRecord(dir);
  assert.deepEqual([r.events(), r.unread, notice(r)], [ev, [], undefined]);
  assert.equal(r.kept("draft/la/rank"), "half a word");
  r.close();
});
test("the record: sent once with its draft gone, copied before each new day, thirty kept", () => {
  const { dir, file, copy, said } = disk();
  const r = openRecord(dir);
  r.keep("draft/la/rank", "1");
  assert.equal(r.add(said(1, "a")), true);
  assert.equal(r.kept("draft/la/rank"), undefined);
  r.keep("draft/la/rank", "typed since");
  assert.equal(r.add(said(1, "a")), false);
  assert.equal(r.kept("draft/la/rank"), "typed since");
  const { map } = (taught().ev[0] as Event & { kind: "course" }).body;
  const { kernel: _, rank, ...topics } = map.topics;
  const merged = { ...map, topics: { ...topics, rank: { ...rank!, was: ["kernel"] } } };
  for (const [key, body] of [
    ["draft/la/kernel", "half a"],
    ["photos/la/kernel", '["p2"]'],
    ["photos/la/rank", '["p1"]'],
    ["moved/la/kernel", "from before"],
  ] as const)
    r.keep(key, body);
  r.add({ ...said(1, "merge"), page: "", kind: "course", body: { map: merged } });
  const kept = ["draft", "moved", "photos"].map((k) =>
    ["rank", "kernel"].map((t) => r.kept(`${k}/la/${t}`)),
  );
  assert.deepEqual(kept, [
    ["typed since", undefined],
    ["half a\nfrom before", undefined],
    ['["p1","p2"]', undefined],
  ]);
  for (let d = 2; d <= 32; d++) r.add({ ...said(1, `e${d}`), day: plus(d2(1), d - 1) });
  assert.equal(existsSync(copy(1)), false); // 31 days copied, the first let go
  assert.equal(readdirSync(join(dir, "backups")).length, 30);
  r.close();

  const db = new DatabaseSync(file);
  db.exec(
    "UPDATE event SET body='{\"text' WHERE id='e2'; UPDATE event SET kind='odd' WHERE id='e3'",
  );
  db.close();
  const again = openRecord(dir);
  assert.deepEqual([again.events().length, again.unread], [31, ["e2", "e3"]]);
  assert.match(notice(again)!.text, /e2, e3/);
  assert.equal(again.add(said(32, "e2", "written again")), true, "what is lost can be said again");
  assert.equal(again.events().at(-1)!.id, "e2~");
  again.close();

  const fewer = new DatabaseSync(file);
  fewer.exec("DELETE FROM event WHERE id<>'e32'");
  fewer.close();
  const short = openRecord(dir);
  const before = readFileSync(copy(31));
  short.copy();
  assert.match(short.uncopied!, /holds more/);
  assert.deepEqual(readFileSync(copy(31)), before);
  assert.equal(existsSync(join(dir, "backups", "2027-02-01.sqlite3")), false);
  short.close();

  const newer = new DatabaseSync(file);
  newer.exec("PRAGMA user_version=2");
  newer.close();
  assert.throws(() => openRecord(dir), /newer/);
});
test("a damaged, emptied or missing record is never written to, and the newest good copy opens", () => {
  const harm: [string, (file: string) => void][] = [
    ["page", (f) => writeFileSync(f, readFileSync(f).fill(0, 4096 * 2, 4096 * 3))],
    ["header", (f) => writeFileSync(f, readFileSync(f).fill(7, 0, 100))],
    ["empty", (f) => writeFileSync(f, "")],
    ["gone", (f) => rmSync(f)],
  ];
  for (const [name, hurt] of harm) {
    const { dir, file, copy, said } = disk();
    const r = openRecord(dir);
    for (const d of [1, 2, 3]) r.add(said(d, `e${d}`, "words ".repeat(2000)));
    r.copy();
    r.close();
    hurt(file);
    writeFileSync(copy(3), "not a copy");
    const found = existsSync(file) && readFileSync(file);

    const hurtOne = openRecord(dir);
    assert.deepEqual(hurtOne.damaged, { day: d2(2) }, name);
    assert.equal(
      notice(hurtOne)!.text,
      "Your record is damaged. The copy from 2 January is good. Open it?",
    );
    assert.throws(() => hurtOne.add(said(4, "x")), /damaged/);
    hurtOne.keep("draft/la/rank", "x");
    hurtOne.copy();
    assert.deepEqual(existsSync(file) && readFileSync(file), found, name);
    hurtOne.restore();
    assert.deepEqual([hurtOne.damaged, hurtOne.events().length], [undefined, 2]);
    assert.equal(hurtOne.add(said(4, "x")), true);
    hurtOne.close();
    if (found) assert.ok(readdirSync(dir).some((f) => /damaged-\d+$/.test(f)));
    assert.equal(openRecord(dir).events().length, 3);
  }
  const { dir, file } = disk();
  writeFileSync(file, "no database, and no copy");
  assert.deepEqual(openRecord(dir).damaged, { day: undefined });
});
