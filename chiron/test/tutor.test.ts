// The tutor's own parts: the words as they arrive, Claude's surroundings, what is refused, and whole turns with the
// scripted `claude`, without a window.
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import readline from "node:readline";
import { after, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { Words } from "../src/api.ts";
import type { Event } from "../src/core/log.ts";
import { attempts, page, place } from "../src/core/page.ts";
import { opening } from "../src/tutor/brief.ts";
import { environment, reason, trouble } from "../src/tutor/claude.ts";
import { cited, holding, numbers } from "../src/tutor/pages.ts";
import { clean, type Reply, refusals } from "../src/tutor/tools.ts";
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
  const env = environment("/chiron/claude", mac);
  assert.equal(env.PATH, "/opt/homebrew/bin:/usr/bin");
  assert.deepEqual([env.HOME, env.USER], [home, "x"]);
  assert.doesNotMatch(Object.keys(env).join(), /KEY|TOKEN|CONFIG|NODE/);
  assert.equal(env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, "1");

  const token = w.t3(home);
  const held = environment("/chiron/claude", mac);
  assert.deepEqual(
    [held.CLAUDE_CODE_OAUTH_TOKEN, held.CLAUDE_CONFIG_DIR],
    [token, "/chiron/claude"],
  );
  assert.doesNotMatch(Object.keys(held).join(), /KEY|NODE/);
});

test("why Claude is away, in one line", () => {
  const now = new Date(2027, 0, 4, 15, 0);
  const at = (day: number, h: number) => new Date(2027, 0, day, h, 40).getTime() / 1000;
  assert.equal(
    trouble({ is: "limit", until: at(4, 17) }, true, now),
    "Claude is at its limit until 17:40. Your answer is saved. Return tries again.",
  );
  assert.match(
    trouble({ is: "limit", until: at(7, 9) }, true, now),
    /Thursday,? 7 January, 09:40\./,
  );
  assert.equal(
    trouble({ is: "offline" }, false, now),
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
  assert.match(text, /hold on every page\nhis rules: Leave the hand-in to me\.\n\n/);
});

type Step = { reply: object; pace?: number };
/** A tutor on a small record in memory. `script`: one reply a model call; it gets the prompt. */
async function room(events: Event[], script: ((text: string, refused?: string) => Step)[]) {
  const texts: string[] = [];
  const path = join(dir, `${Math.random()}.sock`);
  const talk = async (socket: Socket) => {
    for await (const l of readline.createInterface(socket.on("error", () => {}))) {
      const { text, refused } = JSON.parse(l);
      texts.push(text);
      const next = script.shift();
      assert(next, "a model call too many");
      socket.write(`${JSON.stringify(next(text, refused))}\n`);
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
    claude,
    home: dir,
  });
  after(() => {
    tutor.quit();
    server.close();
  });
  let n = 0;
  return {
    tutor,
    texts,
    words,
    say(text: string, id = "la/rank") {
      const own = page(events.filter((e) => e.page === place(id).page));
      const on = (own.open ?? own.next)?.id;
      events.push({ ...w.event("2027-01-05", id, "said", { text, on }, `n${++n}`), ...place(id) });
      tutor.start(id);
    },
    async until(what: () => unknown) {
      for (let i = 0; !what(); i++) {
        assert(i < 1000, "it never came");
        await sleep(10);
      }
    },
  };
}
const last = (events: Event[]) => events.at(-1) as Event & { kind: "reply" };

test("a refused reply is corrected once; after a second refusal his answer waits", async () => {
  const events = w.taught(dir);
  const wrong = { marks: [w.right("m5")], say: "Yes. It is one." };
  const r = await room(events, [
    () => ({ reply: wrong }),
    (_, refused) => {
      assert.match(refused!, /m5 is not new.*Send the whole reply again/);
      return { reply: { ...wrong, marks: [w.right("m7")] } };
    },
    () => ({ reply: wrong }),
    () => ({ reply: wrong }),
  ]);
  r.say("1");
  await r.until(() => !r.tutor.busy().size);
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
  const quick = { reply: { say: "Open Rank of a matrix." } };
  const answer = (text: string) => (/^# This page|pivot/.test(text) ? slow : quick);
  const r = await room(events, [answer, answer, answer]);
  r.say("what is a pivot?");
  r.say("what first?", "home");
  assert.deepEqual([...r.tutor.busy().keys()].sort(), ["home", "la/rank"]);
  await r.until(() => r.words.some((x) => x.page === "la/rank"));
  r.say("and a pivot column?");
  await r.until(
    () => !r.tutor.busy().size && events.filter((e) => e.kind === "reply").length === 6,
  );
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
  await r.until(() => !r.tutor.busy().size);
  assert.deepEqual(last(events).body.to, ["n1", "n2"]);
  assert.match(
    r.texts[1]!,
    /# This page[\s\S]*New from him:\n\[m7\] him: 2\nyou began: "Look at row two\." and were cut off there\n\[m9\] him: 1 then$/,
  );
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
