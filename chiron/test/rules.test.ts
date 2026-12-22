import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { check } from "../src/core/course.ts";
import { type Course, type Event, openRecord } from "../src/core/log.ts";
import { attempts, page } from "../src/core/page.ts";
import { onward, plus, read, reveal, standing, today } from "../src/core/review.ts";
import { courseView, find, notice, pageView, todayView } from "../src/core/views.ts";

const d2 = (d: number) => `2027-01-${String(d).padStart(2, "0")}`;
const T = (needs: string[] = []) => ({ title: "T", needs, refs: [] });
function world(topics: Course["topics"] = { systems: T(), rank: T(["systems"]), kernel: T() }) {
  const ev: Event[] = [];
  let n = 0;
  const map: Course = {
    title: "LA",
    notes: {},
    sources: {},
    topics,
    chapters: [{ title: "Maps", topics: Object.keys(topics) }],
    sittings: {},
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
  const rows = (d: number) => {
    const r = read(ev, d2(d));
    return today(r.items, d2(d));
  };
  const plan = (d: number) => read(ev, d2(d));
  return { ev, put, now, Q, ask, say, mark, st, rows, plan, all: () => attempts(ev) };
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
  const see = (d: number) => reveal(w.plan(d).items.find((x) => x.topic === "rank")!, w.rows(d));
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
    assert.deepEqual(
      w.rows(5).map((r) => r.topic),
      ["systems"],
    );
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
  assert.deepEqual(
    w.rows(5).map((r) => r.topic),
    ["a"],
  );
  w.ask(5, w.Q("?", { predict: true }, "a"), {}, "a");
  assert.deepEqual(w.rows(5), [{ course: "la", topic: "a", why: "new" }]);
  taught(w, "b", 5); // one more, from the course page
  assert.deepEqual(
    w.rows(5).map((r) => r.topic),
    ["a"],
  );
});
test("a finished list still offers the next topic", () => {
  const w = taught(world(), "systems", 5);
  assert.deepEqual(w.rows(5), []);
  assert.equal(onward(w.plan(5).items, "la")!.topic, "rank");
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
test("a map that contradicts itself is refused", () => {
  const map = (change: (m: Course) => void) => {
    const m = structuredClone(world().plan(4).maps.get("la")!);
    change(m);
    return () => check(m, new Set(["rank"]));
  };
  assert.ok(map(() => {})());
  const bad: [(m: Course) => void, RegExp][] = [
    [(m) => m.topics.rank!.needs.push("ghost"), /rank needs ghost/],
    [(m) => m.chapters[0]!.topics.pop(), /kernel must be in exactly one chapter/],
    [(m) => m.chapters[0]!.topics.reverse(), /systems must come before rank/],
    [(m) => delete m.topics.rank, /rank has answers/],
  ];
  for (const [change, why] of bad) assert.throws(map(change), why);
});

const calm = {
  drafts: () => undefined,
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
    [true, 2],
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
  w.mark(5, b, "right", { say: "Yes.", ask: w.Q("Q2") });
  const [stopped, landed] = see(w, 5).turns.slice(-2);
  assert.deepEqual(
    [stopped!.stamp, stopped!.say, stopped!.his.length],
    ["Tuesday 5 January", "Yes, be", 1],
  );
  assert.deepEqual([landed!.asked, landed!.his], ["Q1", []]); // his words show once, marked where he wrote them
  assert.equal(stopped!.his[0]!.mark!.text, "Right, with a hint");
  w.mark(5, a, "right", {}, { again: "agreed" });
  assert.equal(see(w, 5).turns.at(-3)!.his[0]!.mark!.text, "Right, with a hint");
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
      courseView(w.ev, d2(d), "la"),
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
  assert.deepEqual(why(4), ["la/rank: Stopped halfway", "b/systems: New today"]);
  assert.equal(t(4, busy("e0")).rows[0]!.live, true);
  assert.deepEqual(
    t(4).waiting.map((x) => x.back),
    ["5 Jan", "5 Jan"],
  );
  assert.equal(t(4).done.length, 2);
  const closed = pageView(w.ev, d2(4), "la/kernel", calm);
  assert.deepEqual([closed.closed, closed.next?.page], [{ back: "Tuesday 5 January" }, "la/rank"]);
  w.put(4, "reply", { to: w.now().owed, say: "", done: true });
  assert.deepEqual(why(7), ["la/systems: Due since Tuesday", "b/systems: New today"]);
  const facts = courseView(w.ev, d2(5), "la").topics.map((x) => [x.state, x.here, x.fact]);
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
test("the record: sent once with its draft gone, copied before each new day, thirty kept", () => {
  const { dir, file, copy, said } = disk();
  const r = openRecord(dir);
  r.keep("draft/la/rank", "1");
  assert.equal(r.send(said(1, "a")), true);
  assert.equal(r.kept("draft/la/rank"), undefined);
  r.keep("draft/la/rank", "typed since");
  assert.equal(r.send(said(1, "a")), false);
  assert.equal(r.kept("draft/la/rank"), "typed since");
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
  assert.deepEqual([again.events().length, again.unread], [30, ["e2", "e3"]]);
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
    assert.throws(() => hurtOne.send(said(4, "x")), /damaged/);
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
