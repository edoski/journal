// The tutor's own parts: the words as they arrive, Claude's surroundings, what is refused, and whole turns with the
// scripted `claude`, without a window.
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import readline from "node:readline";
import { after, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { Words } from "../src/api.ts";
import { apply } from "../src/core/course.ts";
import type { Event } from "../src/core/log.ts";
import { attempts, page, place } from "../src/core/page.ts";
import { opening, photos } from "../src/tutor/brief.ts";
import { accounts, environment, reason, trouble } from "../src/tutor/claude.ts";
import { cited, holding, numbers } from "../src/tutor/pages.ts";
import { clean, type Reply, refusals, unclaimed } from "../src/tutor/tools.ts";
import { createTutor } from "../src/tutor/tutor.ts";
import { repair, sentences, shown } from "../src/tutor/words.ts";
import * as w from "./world.ts";

const dir = mkdtempSync(join(tmpdir(), "chiron-tutor-"));
after(() => rmSync(dir, { recursive: true }));
process.env.HOME = dir; // his own T3 Code is not looked at

test("doubled backslashes are halved, and a matrix row is not", () => {
  const same = (s: string) => assert.equal(repair(s), s);
  same(
    String.raw`\(\begin{pmatrix}c_1&2\\c_2&4\\\alpha&(1)\\(a+b)&0\\[4pt]0&1\end{pmatrix}\) and \{1, 2\}`,
  );
  same("no maths at all");
  const right = String.raw`\[\begin{pmatrix}1&2\\2&4\end{pmatrix} \to \mathbb{R}\] so \(\{x : x\in U\}\)`;
  assert.equal(repair(right.replaceAll("\\", "\\\\")), right);
  assert.equal(
    repair(String.raw`Take \\(A\in\\mathbb{R}\\) with \(\begin{pmatrix}1\\c_2\end{pmatrix}\)`),
    String.raw`Take \(A\in\mathbb{R}\) with \(\begin{pmatrix}1\\c_2\end{pmatrix}\)`,
  );
  assert.equal(repair(repair(right)), right);
});

test("while it is written he sees whole sentences, no half formula, and never what is kept from him", () => {
  const reply = {
    marks: [w.right("m2")],
    say: String.raw`Yes, e.g. row two. Take \(a. b\) then stop! "Really?" It is
\[x. y \\ z\]
Done é 😀 now.`,
    ask: {
      topics: ["rank"],
      text: String.raw`Find \(r. s\) here. And why?`,
      answer: "SECRET one.",
    },
    next: { topics: ["rank"], text: "SECRET two?", answer: "SECRET three." },
  };
  const json = JSON.stringify(reply).replace("é", "\\u00e9");
  const seen: string[] = [];
  for (let i = 0; i <= json.length; i++) {
    const now = shown(json.slice(0, i));
    if (!now) continue;
    assert.doesNotMatch(JSON.stringify(now), /SECRET/);
    if (now.say) assert.deepEqual(now.marks, reply.marks, "marks come first, and whole");
    for (const [text, all] of [
      [now.say, reply.say] as const,
      [now.ask?.text ?? "", reply.ask.text] as const,
    ]) {
      assert(all.startsWith(text));
      assert.equal(text.split("\\(").length, text.split("\\)").length);
      assert.equal(text.split("\\[").length, text.split("\\]").length);
      if (text) assert.match(text, /([.!?]["”]?|\\\])$/);
    }
    if (now.say !== seen.at(-1)) seen.push(now.say);
  }
  assert.equal(seen[1], "Yes, e.g. row two.");
  assert.equal(seen.at(-1), reply.say);
  assert.deepEqual(shown(json)!.ask, { ...reply.ask, answer: "" });
  // The order is the model's: a stored question written first still shows nothing.
  const { next, ask } = reply;
  assert.deepEqual(shown(JSON.stringify({ next, marks: [], say: "" })), { marks: [], say: "" });
  assert.equal(shown(JSON.stringify({ ask: { answer: ask.answer } }).slice(0, -3))!.ask, undefined);
  assert.equal(sentences("1. First"), "");
});

test("Claude is told nothing about the Mac beyond its sign-in, and no key reaches it", () => {
  const home = mkdtempSync(join(dir, "home-"));
  const mac = {
    HOME: home,
    USER: "x",
    PATH: "/usr/bin",
    ANTHROPIC_API_KEY: "k",
    CLAUDE_CODE_OAUTH_TOKEN: "t",
    CLAUDE_CONFIG_DIR: "/elsewhere",
    OPENAI_API_KEY: "k",
    NODE_OPTIONS: "--inspect",
  };
  const env = environment("/chiron/claude", undefined, mac);
  assert.equal(env.PATH, "/opt/homebrew/bin:/usr/bin");
  assert.deepEqual([env.HOME, env.USER], [home, "x"]);
  assert.doesNotMatch(Object.keys(env).join(), /KEY|TOKEN|CONFIG|NODE/);
  assert.equal(env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, "1");

  const token = w.t3(home);
  const held = environment("/chiron/claude", undefined, mac);
  assert.deepEqual(
    [held.CLAUDE_CODE_OAUTH_TOKEN, held.CLAUDE_CONFIG_DIR],
    [token, "/chiron/claude"],
  );
  assert.doesNotMatch(Object.keys(held).join(), /KEY|NODE/);
});

test("T3 Code's accounts: listed without a secret, and each one is only ever itself", () => {
  const home = join(dir, "mac");
  const own = [{ id: "claudeAgent", name: "This Mac’s own sign-in" }];
  assert.deepEqual(accounts(home), own, "no T3 Code here");
  const token = w.t3(home, ["Ada", "Grace"]);
  const file = join(home, ".t3/userdata/settings.json");
  const all = JSON.parse(readFileSync(file, "utf8"));
  all.providerInstances.off = { driver: "claudeAgent", enabled: false };
  all.providerInstances.lost = {
    driver: "claudeAgent",
    environment: [{ name: "CLAUDE_CODE_OAUTH_TOKEN" }],
    config: { homePath: "~/.x" },
  };
  all.providerInstances.folder = { driver: "claudeAgent", config: { homePath: "~/.y" } };
  writeFileSync(file, JSON.stringify(all));
  assert.deepEqual(accounts(home), [
    { id: "claudeAgent", name: "Ada" },
    { id: "claude-1", name: "Grace" },
    { id: "lost", name: "lost" },
    { id: "folder", name: "folder", folder: `${home}/.y` },
  ]);
  const as = (id?: string) => {
    const env = environment("/chiron/claude", id, { HOME: home });
    return [env.CLAUDE_CODE_OAUTH_TOKEN, env.CLAUDE_CONFIG_DIR];
  };
  assert.deepEqual(as(), [token, "/chiron/claude"]);
  assert.deepEqual(as("claude-1"), [`${token}1`, "/chiron/claude"]);
  assert.deepEqual(as("lost"), [undefined, "/chiron/claude"], "signed out, not somebody else");
  assert.deepEqual(as("folder"), [undefined, `${home}/.y`]);

  writeFileSync(file, '{"providerInst');
  assert.equal(accounts(home), undefined, "half written: not the same as empty");
  assert.match(
    trouble({ is: "unread" }, true, true),
    /can’t be read.*saved\. Return tries again\.$/,
  );

  const says = (others: boolean) => trouble({ is: "limit" }, true, others);
  assert.match(says(true), /Return tries again, or pick another account in the menu bar\.$/);
  assert.match(says(false), /saved\. Return tries again\.$/);
  assert.match(trouble({ is: "offline" }, true, true), /saved\. Return tries again\.$/);
});

test("why Claude is away, in one line", () => {
  const now = new Date(2027, 0, 4, 15, 0);
  const at = (day: number, h: number) => new Date(2027, 0, day, h, 40).getTime() / 1000;
  assert.equal(
    trouble({ is: "limit", until: at(4, 17) }, true, false, now),
    "Claude is at its limit until 17:40. Your answer is saved. Return tries again.",
  );
  assert.match(
    trouble({ is: "limit", until: at(7, 9) }, true, false, now),
    /Thursday,? 7 January, 09:40\./,
  );
  assert.equal(
    trouble({ is: "offline" }, false, false, now),
    "Claude can’t be reached. The Mac may be offline. Return tries again.",
  );
  const why = (error: string, text = "") =>
    reason({ type: "assistant", error, message: { content: [{ type: "text", text }] } } as never);
  assert.equal(
    why("server_error", "Can't reach the API server. Check your network.")!.is,
    "offline",
  );
  assert.equal(why("server_error", "API Error: 500"), undefined);
  assert.equal(why("authentication_failed")!.is, "signed out");
  assert.equal(why("rate_limit")!.is, "limit");
});

test("what cannot be saved is refused, with the reason", () => {
  const rows = w.taught(dir).slice(1);
  rows.push(
    w.event("2027-01-05", "la/rank", "said", { text: "two: both rows", on: "r3/next" }, "a3"),
    w.event("2027-01-05", "la/rank", "said", { text: "and why?" }, "a4"),
  );
  const why = (r: Partial<Reply>) =>
    refusals({ marks: [], say: "Yes.", ...r }, ["a3", "a4"], rows, new Set(["rank", "kernel"]));
  assert.deepEqual(why({ marks: [w.right("a3")] }), []);
  assert.deepEqual(why({ marks: [{ ...w.right("a2"), again: "you are right" }] }), []);
  assert.deepEqual(why({ marks: [w.right("a3")], done: true, next: w.Q3 }), []);
  const bad: [Partial<Reply>, RegExp][] = [
    [{ marks: [w.right("a2")] }, /a2 is not new.*again/],
    [{ marks: [w.right("m9")] }, /no message m9/],
    [{ marks: [w.right("a4")] }, /no question was open/],
    [{ marks: [{ ...w.right("a3"), again: "x" }] }, /no earlier mark/],
    [
      { marks: [{ ...w.right("a3"), results: [{ topic: "kernel", result: "right" }] }] },
      /not kernel/,
    ],
    [{ ask: { ...w.Q3, answer: " " } }, /ask.answer is empty/],
    [{ done: true, next: { ...w.Q3, topics: ["trace"] } }, /next.topics: no topic trace/],
    [{ taught: "trace" }, /taught: no topic trace/],
    [{ forget: ["m9"] }, /forget: he sent no message/],
    [{ done: true, ask: w.Q3 }, /done closes/],
    [{ say: " " }, /both empty/],
  ];
  for (const [r, reason] of bad) assert.match(why(r).join("; "), reason);
  const at = (at: string) =>
    clean({ marks: [{ ...w.right("a3"), at }], say: "" }, rows).marks[0]!.at;
  assert.equal(at("both rows"), "both rows");
  assert.equal(at("both the rows"), undefined);
});

test("cited passages: by page number, else by the reference's own words", async () => {
  assert.deepEqual(numbers("pp. 14–16, 20"), [14, 15, 16, 20]);
  assert.deepEqual(numbers("7"), [7]);
  assert.deepEqual(numbers("Section 3.2, slide 12"), [12]);
  assert.deepEqual(numbers("Theorem 4 on pivots"), []);
  assert.equal(holding(w.PAGES, "dimension of the kernel"), 3);
  assert.equal(holding(w.PAGES, "Fourier series"), undefined);
  const { map } = (w.algebra(dir) as Event & { kind: "course" }).body;
  map.topics.rank!.refs = [
    { source: "notes", at: "number of pivots" },
    { source: "notes", at: "p. 1" },
    { source: "gone" },
  ];
  map.sources.gone = { path: "gone.pdf" };
  const found = await cited(map, "rank");
  assert.deepEqual(
    found.passages.map((p) => p.page),
    [2, 1],
  );
  assert.equal(found.files.length, 3);

  map.sources.page = { path: "lecture.html", title: "Lecture 2" };
  writeFileSync(join(dir, "lecture.html"), w.PAGE);
  map.topics.kernel!.refs = [{ source: "page", at: "null space, slide 2" }];
  map.notes = { "his rules": "Leave the hand-in to me.", extra: { old: 1 } };
  const [passage] = (await cited(map, "kernel")).passages;
  assert.match(passage!.text, /The null space of \\\(A < B\\\) & its basis/);
  assert.doesNotMatch(passage!.text, /<\S|script|color|secret|b">/);
  const events = [w.event("2027-01-04", "la", "course", { map })];
  events.push(w.event("2027-01-04", "la/kernel", "start", {}, "k1"));
  const text = await opening(events, "2027-01-04", "la/kernel", ["k1"]);
  assert(text.includes("--- Lecture 2\n"), "a web page has no page numbers");
  const list = '<ul><li class="x"> <a href="#n">The null space</a></li></ul>';
  const picture = `<p>data:${"QUJD".repeat(50_000)}</p>`;
  const page = `${list}${"<p>Rows.</p>\n".repeat(800)}<h2>The null space</h2>`;
  writeFileSync(join(dir, "list.html"), page);
  writeFileSync(join(dir, "picture.md"), `${picture}\n## The null space\nSolve it.`);
  map.sources = { list: { path: "list.html" }, picture: { path: "picture.md" } };
  map.topics.kernel!.refs = ["list", "picture"].map((source) => ({ source, at: "The null space" }));
  const began = performance.now();
  const [own, drawn] = (await cited(map, "kernel")).passages;
  assert(own!.page > 1 && own!.text.endsWith("The null space"), "not its list of contents");
  assert(drawn!.text.endsWith("Solve it.") && performance.now() - began < 2000, "nor a picture");
  assert.match(text, /hold on every page\nhis rules: Leave the hand-in to me\.\n\n/);
});

type Step = { reply: object; pace?: number; also?: Step } | { course: object } | { fail: string };
type Script = ((text: string, back?: string) => Step)[]; // one reply a model call; it gets the prompt
/** A tutor on a small record in memory. */
async function room(events: Event[], script: Script, more?: () => Promise<string>) {
  const texts: string[] = [];
  const path = join(dir, `${Math.random()}.sock`);
  let wrong: unknown; // what the script did not expect
  const talk = async (socket: Socket) => {
    for await (const l of readline.createInterface(socket.on("error", () => {}))) {
      const { text, back } = JSON.parse(l);
      texts.push(text);
      let step: Step = { fail: "died" };
      try {
        const next = script.shift();
        assert(next, "a model call too many");
        step = next(text, back);
      } catch (e) {
        wrong ??= e;
      }
      socket.write(`${JSON.stringify(step)}\n`);
    }
  };
  const server = createServer(talk).listen(path);
  const claude = join(dir, "claude");
  const script_ = join(import.meta.dirname, "claude.mjs");
  writeFileSync(claude, `#!/bin/sh\nexec "${process.execPath}" "${script_}" "${path}"\n`);
  chmodSync(claude, 0o755);
  const words: Words[] = [];
  const tutor = createTutor({
    record: { events: () => events, add: (e) => !!events.push(e) },
    day: () => "2027-01-05",
    changed() {},
    words: (x) => words.push(x),
    more,
    claude,
    home: dir,
  });
  after(() => {
    tutor.quit();
    server.close();
  });
  let n = 0;
  const sent = new Map<string, string>(); // each message, and where he wrote it
  const until = async (what: () => unknown) => {
    for (let i = 0; !what(); i++) {
      if (wrong) throw wrong;
      assert(i < 1000, "it never came");
      await sleep(10);
    }
    if (wrong) throw wrong;
  };
  return {
    tutor,
    texts,
    words,
    say(text: string, id = "la/rank", more: { day?: string; about?: string } = {}) {
      const own = page(events.filter((e) => e.page === place(id).page));
      const on = (own.open ?? own.next)?.id;
      const { day = "2027-01-05", about } = more;
      events.push({ ...w.event(day, id, "said", { text, on, about }, `n${++n}`), ...place(id) });
      sent.set(`n${n}`, id);
      tutor.start(id);
    },
    until,
    /** Each of his messages has its reply, or the line that says why not. */
    told: () =>
      until(() => {
        const to = new Set(events.flatMap((e) => (e.kind === "reply" ? e.body.to : [])));
        return [...sent].every(([id, where]) => to.has(id) || tutor.trouble(where));
      }),
  };
}
const last = (events: Event[]) => events.at(-1) as Event & { kind: "reply" };

test("a refused reply is corrected once; after a second refusal his answer waits", async () => {
  const events = w.taught(dir);
  const wrong = { marks: [w.right("m5")], say: "Yes. It is one." };
  const r = await room(events, [
    () => ({ reply: wrong }),
    (_, back) => {
      assert.match(back!, /m5 is not new.*Send the whole reply again/);
      return { reply: { ...wrong, marks: [w.right("m7")] } };
    },
    () => ({ reply: wrong }),
    () => ({ reply: wrong }),
  ]);
  r.say("1");
  await r.told();
  assert.deepEqual([last(events).kind, last(events).body.to], ["reply", ["n1"]]);
  assert.equal(attempts(events).length, 2);
  assert(
    r.words.every((x) => !Object.keys(x.marks).length),
    "a bad mark was never shown",
  );
  r.say("another");
  await r.until(() => r.tutor.trouble("la/rank"));
  assert.deepEqual([last(events).kind, last(events).body.to], ["cut", ["n2"]]); // he had read it
  assert.match(r.tutor.trouble("la/rank")!, /Your answer is saved\. Return tries again\.$/);
  assert.equal(r.tutor.busy().size, 0);
});

test("a Claude that cannot even be started leaves one line, and his answer is saved", () => {
  const events = w.taught(dir);
  const home = join(dir, "a-file");
  writeFileSync(home, "");
  const tutor = createTutor({
    record: { events: () => events, add: (e) => !!events.push(e) },
    day: () => "2027-01-05",
    changed() {},
    words() {},
    home,
  });
  events.push(w.event("2027-01-05", "la/rank", "said", { text: "1", on: "r3/next" }, "a3"));
  tutor.warm("la/rank");
  tutor.start("la/rank");
  assert.match(tutor.trouble("la/rank")!, /Your answer is saved\. Return tries again\.$/);
  assert.equal(tutor.busy().size, 0);
});

test("a message sent mid-reply gets the next turn, told only what is new; another page does not wait", async () => {
  const events = w.taught(dir);
  const slow = { reply: { marks: [], say: "A pivot leads its row. That is all." }, pace: 30 };
  const quick = { reply: { change: false, say: "Open Rank of a matrix." } };
  const answer = (text: string) => (/^# This page|pivot/.test(text) ? slow : quick);
  const r = await room(events, [answer, answer, answer]);
  r.say("what is a pivot?");
  r.say("what first?", "home");
  assert.deepEqual([...r.tutor.busy().keys()].sort(), ["home", "la/rank"]);
  await r.until(() => r.words.some((x) => x.page === "la/rank"));
  r.say("and a pivot column?");
  await r.told();
  const to = events.flatMap((e) => (e.kind === "reply" ? [e.body.to] : [])).slice(3);
  assert.deepEqual(to.sort(), [["n1"], ["n2"], ["n3"]]);
  const third = r.texts.find((t) => t.includes("pivot column"))!;
  assert.match(third, /^New from him:\n\[m\d+\] him: and a pivot column\?$/);
});

test("Stop keeps what he read, and the next turn is told all of it in a new process", async () => {
  const events = w.taught(dir);
  const r = await room(events, [
    () => ({ reply: { marks: [], say: "Look at row two. It is twice row one." }, pace: 30 }),
    () => ({ reply: { marks: [], say: "Go on." } }),
  ]);
  r.say("2");
  await r.until(() => r.words.length);
  await r.tutor.stop("la/rank");
  assert.deepEqual(last(events).body, { to: ["n1"], say: "Look at row two." });
  assert.equal(last(events).kind, "cut");
  await sleep(300);
  assert.equal(r.texts.length, 1, "it waits for him");
  r.say("1 then");
  await r.told();
  assert.deepEqual(last(events).body.to, ["n1", "n2"]);
  assert.match(
    r.texts[1]!,
    /# This page[\s\S]*New from him:\n\[m7\] him: 2\nyou began: "Look at row two\." and were cut off there\n\[m9\] him: 1 then$/,
  );
});

const JAN12 = {
  course: "la",
  why: "He says it is on the 12th.",
  exams: { final: { confirmed: "2027-01-12" } },
};
const FACT = "The Linear Algebra exam is on Tuesday 12 January.";

test("a typed change is saved once, and he is told what was saved, in the app's words", async () => {
  const events = w.taught(dir);
  const r = await room(events, [
    (text) => {
      assert.match(text, /la "Linear Algebra"\n {2}no exam\n {2}arc "Linear maps": systems "Sys/);
      assert.match(text, /rank "Rank of a matrix" needs systems;/);
      return { course: { ...JAN12, exams: { final: { confirmed: "2027-01-13" } } } };
    },
    (_, back) => {
      assert.match(back!, /^Saved\. He will read: "The Linear Algebra exam is on Wednesday 13/);
      return { course: JAN12 }; // it puts its own slip right
    },
    (_, back) => {
      assert(back!.includes(`"${FACT}"`), "he reads the outcome, not the way there");
      return {
        reply: { change: true, say: "Moved it to 13 January. Which topics does it cover?" },
      };
    },
    (text) => {
      assert.match(text, /exam final "Exam": 2027-01-12, confirmed; covers every topic\n/);
      assert.match(text, /last change, on 2027-01-05: He says it is on the 12th\./);
      return { reply: { change: false, say: "Rank of a matrix." } };
    },
    (text) => {
      assert.doesNotMatch(text, /# His courses/, "told once, until they change");
      return { reply: { change: false, say: "Yes." } };
    },
  ]);
  r.say("exam is on the 12th", "home");
  await r.told();
  assert.equal(last(events).body.say, `${FACT} Which topics does it cover?`);
  assert(r.words.every((x) => x.say.startsWith(FACT) && !x.say.includes("13")));
  const saved = events.filter((e) => e.kind === "course");
  assert.deepEqual([saved.length, saved[2]!.course, saved[2]!.page], [3, "la", ""]);
  assert.equal(saved[2]!.body.map.sittings.final!.confirmed, "2027-01-12");
  r.say("what first?", "home");
  await r.told();
  assert.equal(last(events).body.say, "Rank of a matrix.");
  r.say("sure?", "home");
  await r.told();
  assert.equal(r.texts.length, 5, "a turn without a change is one model call");
});

test("a change and new files asked for in one message: he is told both, whichever comes first", async () => {
  const read = { course: "la", why: "He asks.", read: true };
  for (const calls of [[JAN12, read], [read, JAN12], [{ ...JAN12, read: true }]]) {
    const events = w.taught(dir);
    const course = calls.map((course) => () => ({ course }));
    const end = () => ({ reply: { change: true, say: "" } });
    const r = await room(events, [...course, end], async () => "LA has 1 new file.");
    r.say("the exam is on the 12th, and read the new slides", "home");
    await r.told();
    assert.equal(last(events).body.say, `${FACT} LA has 1 new file.`);
  }
});

test("when nothing was saved, no reply can say that something was", async () => {
  const past = { ...JAN12, exams: { final: { confirmed: "2026-12-12" } } };
  const say = (say: string, change = true) => ({ reply: { change, marks: [], say } });
  const events = w.taught(dir);
  const r = await room(events, [
    () => say("Moved to 12 January."), // `course` was never called
    (_, back) => {
      assert.match(back!, /^Not saved: no change was saved.*call `course` first/);
      return say("I’ve moved it to 12 January. Anything else?", false);
    },
    () => ({ course: past }), // it was refused, twice
    (_, back) => {
      assert.match(back!, /2026-12-12 is already past\. Correct only that/);
      return { course: past };
    },
    (_, back) => {
      assert.match(back!, /Do not try again: tell him/);
      return say("12 December has passed. Which date is it?");
    },
    () => say("Which exam: Linear Algebra or Optics?"), // it asks
    () => say("I’ve moved it to 12 January. The pivot is the first nonzero entry."), // in a lesson
    () => say("Moved to 12 January. The pivot is the first nonzero entry."),
    () => say("I have no Topology course here.", false), // true, and not about a change
  ]);
  const told = async (text: string, page?: string) => {
    r.say(text, page);
    await r.told();
    return last(events).body.say;
  };
  assert.equal(await told("exam moved to the 12th", "home"), "Nothing was changed. Anything else?");
  assert.equal(
    await told("exam moved to the 12th of dec", "la"),
    "Nothing was changed. 12 December has passed. Which date is it?",
  );
  assert.equal(
    await told("exam moved to the 12th", "home"),
    "Nothing was changed. Which exam: Linear Algebra or Optics?",
  );
  assert.equal(
    await told("what is a pivot? also the exam moved to the 12th"),
    "Nothing was changed.\n\nThe pivot is the first nonzero entry.",
  );
  assert.equal(
    await told("is there a topology course?", "home"),
    "I have no Topology course here.",
  );
  assert(
    r.words.every((x) => !/12 January/.test(x.say)),
    "nor was it ever on his screen",
  );
  assert.equal(events.filter((e) => e.kind === "course").length, 1);
});

test("a lesson that asks for no change is never edited", async () => {
  const taught =
    "I have swapped the rows, so the sign has changed. In the exam, a zero row has to be recorded as a missing pivot. This topic is done now.";
  const events = w.taught(dir);
  const r = await room(events, [() => ({ reply: { marks: [], say: taught } })]);
  r.say("what do i write in the exam when i swap rows?");
  await r.told();
  assert.deepEqual([last(events).body.say, r.texts.length], [taught, 1]);
});

test("which words claim a change", () => {
  for (const claim of [
    "Moved to 12 January.",
    "I’ve set it to the 12th.",
    "Your exam is now on 12 January.",
    "Determinants is off the exam now.",
    "Got it, the 12th.",
    "Done.",
    "Moved, so it no longer clashes.",
    "Linear Algebra has been hidden.",
    "Congratulations, it is marked as passed.",
    "The exam moves to 12 January.",
    "I will move it to 12 January.",
  ])
    assert.equal(unclaimed(`${claim} Start with Rank.`), "Start with Rank.", claim);
  for (const fine of [
    "Which exam moved, Linear Algebra or Optics?",
    "I can’t change a mark, so nothing was changed.",
    "Your exam is on 8 February, not confirmed.",
    "Rank of a matrix is due now.",
    "I have Monday 22 February for it.",
    "Rank has been reviewed twice, last on Monday.",
    "Two topics are left now: Rank and Kernel.",
    "Optics is hidden.",
  ])
    assert.equal(unclaimed(fine), fine);
});

test("a turn that dies after its change tells it at once, and does not make it again", async () => {
  const events = w.taught(dir);
  const r = await room(events, [
    () => ({ course: JAN12 }),
    () => ({ fail: "died" }),
    (text) => {
      assert.match(text, /not to be done again: The Linear Algebra exam is on/);
      return { reply: { change: true, say: "" } };
    },
  ]);
  r.say("exam is on the 12th", "la");
  await r.until(() => r.tutor.trouble("la"));
  assert(r.tutor.trouble("la")!.startsWith(`${FACT} Claude stopped`));
  r.tutor.start("la");
  await r.told();
  assert.deepEqual([last(events).course, last(events).page], ["la", ""]);
  assert.deepEqual(last(events).body, { to: ["n1"], say: FACT, marks: [] });
  assert.equal(events.filter((e) => e.kind === "course").length, 2);
});

test("a change typed in a lesson leaves its question open; one typed elsewhere reaches the next turn", async () => {
  const events = w.taught(dir);
  const r = await room(events, [
    (text) => {
      assert.match(
        text,
        /# The whole course, as it can be changed\nla "Linear Algebra"\n {2}no exam/,
      );
      return {
        course: {
          course: "la",
          why: "Not on it.",
          topics: { kernel: { out: "Not on the exam." } },
        },
      };
    },
    () => ({ reply: { marks: [], say: "" } }),
    () => ({ course: { course: "la", why: "Undo.", undo: true } }),
    () => ({ reply: { change: true, say: "" } }),
    (text) => {
      assert.match(text, /^# This page/, "it knew the old course, so it starts again");
      return { reply: { marks: [], say: "Go on." } };
    },
  ]);
  r.say("drop the kernel, not on the exam");
  await r.told();
  assert.equal(last(events).body.say, "Kernel of \\(A\\) is left out.");
  assert.equal(page(events.filter((e) => e.page === "rank")).open!.id, "r3/next");
  assert.equal(attempts(events).length, 1);
  r.say("undo that", "home");
  await r.told();
  assert.equal(last(events).body.say, "Kernel of \\(A\\) is back in.");
  r.say("ok");
  await r.told();
  assert.equal(last(events).body.say, "Go on.");
});

test("the page he is on is never merged away under him", async () => {
  const events = w.taught(dir);
  const merge = (from: string, into: string) => ({
    course: { course: "la", why: "They are one.", merge: [{ from, into }] },
  });
  const r = await room(events, [
    () => merge("rank", "kernel"),
    (_, back) => {
      assert.match(back!, /he is on that topic’s page, so merge the other topic into it/);
      return merge("kernel", "rank");
    },
    () => ({ reply: { marks: [], say: "" } }),
  ]);
  r.say("rank and kernel are one topic");
  await r.told();
  assert.equal(last(events).body.say, "Kernel of \\(A\\) is now part of Rank of a matrix.");
});

test("nor by a change he typed on Home while a reply is on its way there", async () => {
  const events = w.taught(dir);
  events.push(w.event("2027-01-05", "la/kernel", "said", { text: "what is it?" }, "k1"));
  const merge = (from: string, into: string) => ({
    course: { course: "la", why: "They are one.", merge: [{ from, into }] },
  });
  const r = await room(events, [
    () => ({ reply: { marks: [], say: "All that \\(A\\) sends to zero." }, pace: 60 }),
    () => merge("kernel", "rank"),
    (_, back) => {
      assert.match(back!, /he is on that topic’s page, so merge the other topic into it/);
      return merge("rank", "kernel");
    },
    () => ({ reply: { change: true, say: "" } }),
  ]);
  r.tutor.start("la/kernel");
  await r.until(() => r.texts.length);
  r.say("kernel and rank are one topic", "home");
  await r.told();
  await r.until(() => !r.tutor.busy().size);
  assert.equal(events.filter((e) => e.kind === "reply" && e.page === "kernel").length, 1);
});

test("after a merge his messages keep their names: the answer he takes back is the one that goes", async () => {
  const events = w.taught(dir);
  const kernel = (kind: Event["kind"], body: object, id: string) =>
    w.event("2027-01-04", "la/kernel", kind, body, id);
  const ask = { topics: ["kernel"], text: "Which x?", answer: "0" };
  const results = [{ topic: "kernel", result: "right" }];
  events.splice(
    1,
    0,
    kernel("reply", { to: [], say: "", ask }, "k1"),
    kernel("said", { text: "zero", on: "k1" }, "k2"),
    kernel("reply", { to: ["k2"], say: "Yes.", marks: [{ of: "k2", results, note: "" }] }, "k3"),
  );
  const r = await room(events, [
    () => ({
      course: { course: "la", why: "One.", merge: [{ from: "kernel", into: "rank" }] },
    }),
    () => ({ reply: { change: true, marks: [], say: "" } }),
    (text) => {
      const [, name] = /\[(m\d+)\] him \(sure\): 1\n/.exec(text)!;
      return { reply: { marks: [], say: "It no longer counts.", forget: [name] } };
    },
  ]);
  r.say("the kernel is part of this");
  await r.told();
  r.say("don't count my last answer, the 1");
  await r.told();
  assert.deepEqual(last(events).body.forget, ["a2"]);
  assert.deepEqual(
    attempts(events).map((a) => a.text),
    ["zero"],
  );
});

test("what waited overnight is told with its day, so tomorrow is counted from there", async () => {
  for (const page of ["home", "la", "la/rank"]) {
    const r = await room(w.taught(dir), [
      (text) => {
        assert.match(
          text,
          /him: it is tomorrow\n {2}\(he wrote that on Monday,? 4 January 2027\)$/,
        );
        return { reply: { change: false, marks: [], say: "Which exam?" } };
      },
    ]);
    r.say("it is tomorrow", page, { day: "2027-01-04" });
    await r.told();
  }
});

test("Escape outside a lesson takes back what he asked: it is not done later by itself", async () => {
  for (const page of ["home", "la"]) {
    const events = w.taught(dir);
    const r = await room(events, [
      () => ({ reply: { change: true, say: "Which exam do you mean?" }, pace: 60 }),
      () => ({ course: JAN12 }),
      () => ({ reply: { change: true, say: "It covers all of it, so far as I know." }, pace: 60 }),
    ]);
    r.say("the exam is on the 12th", page);
    await r.until(() => r.texts.length);
    await r.tutor.stop(page);
    assert.equal(last(events).body.say, "Stopped. Nothing was changed.");
    r.tutor.start(page);
    assert.equal(r.tutor.busy().size, 0, "nothing is owed");
    r.say("linear algebra, on the 12th", page);
    await r.until(() => r.texts.length > 2);
    await r.tutor.stop(page);
    assert.deepEqual([last(events).body.say, r.tutor.trouble(page)], [FACT, undefined]);
  }
});

test("a change that comes after its reply is saved is refused", async () => {
  const events = w.taught(dir);
  const r = await room(events, [
    () => ({ reply: { change: false, say: "Rank first." }, also: { course: JAN12 } }),
  ]);
  r.say("what first?", "home");
  await r.told();
  await sleep(300);
  assert.equal(events.filter((e) => e.kind === "course").length, 1);
});

test("the line he wrote on, a possible date and a lost photo are told as they are", async () => {
  const events = w.taught(dir);
  const exams = { x: { options: ["2027-02-12", "2027-02-26"] } };
  const map = apply(events, "2027-01-05", { course: "la", why: "", exams });
  events.push(w.event("2027-01-05", "la", "course", { map }));
  const r = await room(events, [
    (text) => {
      assert.match(text, /him: on the 25th\n {2}\(he wrote it on the line “Oral: no date”\)$/);
      return { reply: { change: true, say: "Which month?" } };
    },
    (text) => {
      assert.match(text, /\nExam: Exam, 2027-02-12 \(not confirmed\), \./);
      return { reply: { marks: [], say: "Send it again." } };
    },
  ]);
  r.say("on the 25th", "la", { about: "Oral: no date" });
  await r.told();
  events.push(w.event("2027-01-05", "la/rank", "said", { text: "", photos: ["gone"] }, "p1"));
  assert.deepEqual(
    photos(dir, events, ["p1"], false).map((x) => x.type === "text" && x.text),
    [`A photo of [m${events.length}] is lost.`],
  );
  r.tutor.start("la/rank");
  await r.until(() => r.texts.length > 1 && !r.tutor.busy().size);
});

test("the opening holds what a new process needs, and stays small", async () => {
  const events = w.taught(dir);
  events.push(w.event("2027-01-05", "la/rank", "said", { text: "1", on: "r3/next" }, "a3"));
  const text = await opening(events, "2027-01-05", "la/rank", ["a3"]);
  for (const part of [
    "today is its review",
    'systems "Systems of equations" (never taught)',
    'kernel "Kernel of',
    "Notes, page 2\nDefinition. The rank of A",
    `Open question: ${w.Q2.text}\nYour committed answer: 1`,
    "(marked m5 right: Counted the pivots.)",
    "New from him:\n[m7] him: 1",
  ])
    assert(text.includes(part), part);
  assert(text.length < 6000);
});
