// The journeys of slice 1, through the real app: he acts on the screen, it quits, and the saved record is read.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { Day, Event } from "../src/core/log.ts";
import { type Attempt, attempts } from "../src/core/page.ts";
import { read } from "../src/core/review.ts";
import { type App, type Ask, open, type Reply, type Step, type Tutor } from "./drive.ts";
import * as w from "./world.ts";

const RANK = "la/rank";
const [mon4, tue5, wed6] = ["2027-01-04", "2027-01-05", "2027-01-06"] as const;
const [fri8, sat9] = ["2027-01-08", "2027-01-09"] as const;
const folder = fs.mkdtempSync(join(os.tmpdir(), "chiron-la-"));
after(() => fs.rmSync(folder, { recursive: true }));

/** One reply a model call, in order. A call past the last one is a failure. */
type Line = Partial<Reply> | Step | ((ask: Ask) => Partial<Reply> | Step | Promise<Partial<Reply>>);
const script =
  (...lines: Line[]): Tutor =>
  async (ask) => {
    const next = lines.shift();
    assert(next, `a model call too many: ${ask.text.slice(-300)}`);
    const said = typeof next === "function" ? await next(ask) : next;
    return "reply" in said || "fail" in said
      ? (said as Step)
      : { reply: { marks: [], say: "", ...said } };
  };
const closes = (next: object) => (ask: Ask) =>
  ({ marks: [w.right(ask.said[0]!)], say: "Yes, one pivot.", done: true, next }) as Partial<Reply>;

const shows = (app: App, text: string, where = "body") =>
  app.page
    .waitForFunction(
      (t, s) => [...document.querySelectorAll(s)].some((e) => e.textContent.includes(t)),
      { polling: 20 },
      text,
      where,
    )
    .catch(async (cause) => {
      throw new Error(`"${text}" never came. On screen: ${await text_(app)}\n${app.out}`, {
        cause,
      });
    });
const text_ = (app: App, where = ".shell") =>
  app.page.$$eval(where, (all) => all.map((e) => e.textContent).join("\n"));
const box = (app: App) => app.page.$eval("#ink", (e) => (e as HTMLTextAreaElement).value);
/** press(app, "Meta", "Shift", "h") */
async function press(app: App, ...keys: string[]) {
  const last = keys.pop()!;
  for (const k of keys) await app.page.keyboard.down(k as "Meta");
  await app.page.keyboard.press(last as "Enter");
  for (const k of keys) await app.page.keyboard.up(k as "Meta");
}
async function send(app: App, text: string, ...held: string[]) {
  await app.page.keyboard.type(text);
  await press(app, ...held, "Enter");
}
/** ⌘K, the topic's name, Return. */
async function visit(app: App, title: string) {
  await press(app, "Meta", "k");
  await app.page.waitForSelector(".finder input");
  await app.page.keyboard.type(title);
  await shows(app, title, ".fr.sel");
  await press(app, "Enter");
  await shows(app, title, ".bar b");
}
/** Home's first row, by Return. */
async function first(app: App, line: string) {
  await shows(app, line, ".under1");
  await press(app, "Enter");
  await app.page.waitForSelector(".lesson");
}
/** No reply is on its way, and what came is drawn. */
const settled = (app: App) =>
  app.page.waitForFunction(() => !document.querySelector(".lesson .live, .lesson .dot"), {
    polling: 20,
  });

const files = (dir: string) =>
  fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name))
    .sort();
const print = (dir: string) =>
  files(dir).map((f) => `${f} ${createHash("sha256").update(fs.readFileSync(f)).digest("hex")}`);
const holds = (text: string) => (f: string) =>
  fs.statSync(f).isFile() && fs.readFileSync(f).includes(text);
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

const due = (events: readonly Event[], day: Day) =>
  read(events, day).all.find((x) => x.key === RANK)!.now.due;
const tries = (events: readonly Event[]) =>
  attempts(events).map((a: Attempt) => ({
    text: a.text,
    result: a.results[0]!.result,
    helped: a.helped,
    guess: a.guess,
    sure: a.sure,
  }));
const of = <K extends Event["kind"]>(events: readonly Event[], kind: K) =>
  events.filter((e): e is Event & { kind: K } => e.kind === kind);

/** Opens the app, lets him act, then quits and checks what must hold every time. The record comes back. */
async function journey(
  x: { day: Day; events: Event[]; tutor?: Tutor },
  act: (app: App) => Promise<unknown>,
  last: Day = x.day,
): Promise<Event[]> {
  const before = print(folder);
  const app = await open(x);
  try {
    await act(app);
    await settled(app);
    const seen = await text_(app, ".turns, section.open");
    const calls = app.asks.length;
    const window_ = await app.page.evaluate(async (page) => {
      const { chiron } = window;
      const told = [await chiron.today(), await chiron.page(page)];
      return JSON.stringify([told, document.documentElement.outerHTML, { ...localStorage }]);
    }, RANK);
    await app.quit();
    const saved = app.saved();

    await app.start(last);
    await visit(app, "Rank of a matrix");
    await settled(app);
    assert.equal(await text_(app, ".turns, section.open"), seen, "the page reads the same");
    assert.equal(app.asks.length, calls, "and nothing is asked again");
    await app.quit();
    assert.deepEqual(app.saved(), saved, "nor is anything saved by looking");

    assert.deepEqual(print(folder), before, "his course files are untouched");
    for (const { args } of app.asks)
      assert.match(
        args.join(" "),
        /--allowedTools[ =]WebSearch,WebFetch,mcp__app__reply /,
        "files outside the course's folders are refused",
      );
    const names = new Set(app.asks.flatMap((a) => a.env));
    assert(names.size > 0 || !calls);
    const secret = [...names].filter((n) => /API_KEY|TOKEN|SECRET|^ANTHROPIC/.test(n));
    assert.deepEqual(secret, calls ? ["CLAUDE_CODE_OAUTH_TOKEN"] : [], "no key reaches Claude");
    const theirs = files(app.home).filter((f) => !f.includes("/user/.t3/"));
    assert.deepEqual(theirs.filter(holds(app.token)), [], "its sign-in is kept nowhere");
    assert(!(window_ + app.out).includes(app.token), "nor shown, nor printed");
    const strays = theirs.filter((f) => /\/user\/(?!Library\/)/.test(f));
    assert.deepEqual(strays, [], "nothing is written in his home");
    assert.equal(fs.existsSync(join(app.home, "user/Library/Application Support/Chiron")), false);
    await sleep(500);
    assert.deepEqual([...app.claudes].filter(alive), [], "no Claude is left running");
    assert.doesNotMatch(app.out, /page error|Uncaught|Error occurred/);
    return saved;
  } catch (e) {
    const picture = join(os.tmpdir(), `chiron-failed-${Date.now()}.png`);
    await app.shot(picture).catch(() => {});
    (e as Error).message += `\nThe window then: ${picture}`;
    throw e;
  } finally {
    await app.close();
  }
}

/** A review of rank that went well. */
const reviewed = (day: Day, on: string, id: string, next: object) => [
  w.event(day, RANK, "said", { text: "1", on, helped: false }, id),
  w.event(
    day,
    RANK,
    "reply",
    { to: [id], marks: [w.right(id)], say: "Yes.", done: true, next },
    `${id}r`,
  ),
];

test("J1 a first lesson: a wrong guess before teaching counts for nothing", async () => {
  const tutor = script(
    { ask: w.OPENING },
    (a) => ({ marks: [w.mark(a.said[0]!, "wrong")], say: w.TAUGHT, taught: "rank", ask: w.Q1 }),
    closes(w.Q2),
  );
  const saved = await journey({ day: mon4, events: [w.algebra(folder)], tutor }, async (app) => {
    await visit(app, "Rank of a matrix");
    await shows(app, "How many independent rows");
    await send(app, "2");
    await shows(app, w.TAUGHT);
    await shows(app, "What is the rank of", ".open");
    await settled(app);
    await send(app, "1", "Meta");
    await shows(app, "This comes back on Tuesday 5 January.");
    const told = await app.page.evaluate(async (page) => {
      const { chiron } = window;
      return JSON.stringify([await chiron.today(), await chiron.page(page)]);
    }, RANK);
    assert(!told.includes(JSON.stringify(w.Q2.text)), "the next question waits for its day");
  });
  assert.deepEqual(tries(saved), [
    { text: "1", result: "right", helped: false, guess: false, sure: true },
  ]);
  assert.deepEqual(
    of(saved, "said").map((e) => e.body.text),
    ["2", "1"],
  );
  assert.equal(due(saved, mon4), tue5);
});

test("J1 he answers the new question while its solution is still being written", async () => {
  const answer = "One pivot is left, so the rank is 1. ".repeat(60);
  const tutor = script(
    { ask: w.OPENING },
    (a) =>
      ({
        reply: {
          marks: [w.mark(a.said[0]!, "wrong")],
          say: w.TAUGHT,
          ask: { ...w.Q1, answer },
          taught: "rank",
        },
        pace: 20,
      }) as Step,
    closes(w.Q2),
  );
  const saved = await journey({ day: mon4, events: [w.algebra(folder)], tutor }, async (app) => {
    await visit(app, "Rank of a matrix");
    await shows(app, "How many independent rows");
    await send(app, "2");
    await shows(app, "What is the rank of", ".live [data-k=open]");
    await send(app, "1");
    await shows(app, "1", ".waits .u");
    await shows(app, "This comes back on Tuesday 5 January.");
  });
  assert.deepEqual(tries(saved), [
    { text: "1", result: "right", helped: false, guess: false, sure: false },
  ]);
  assert.equal(attempts(saved)[0]!.asked, w.Q1.text);
});

test("J2 the next day: the review is offered first, and a right answer moves it on", async () => {
  const x = { day: tue5, events: w.taught(folder), tutor: script(closes(w.Q3)) };
  const saved = await journey(x, async (app) => {
    await shows(app, "Due today", ".sr");
    await first(app, "Start Rank of a matrix");
    await shows(app, "What is the rank of", ".open");
    assert.equal(app.asks.length, 0, "its question was ready");
    await send(app, "1");
    await shows(app, "This comes back on Friday 8 January.");
  });
  assert.deepEqual(
    tries(saved).map((a) => a.text),
    ["1", "1"],
  );
  assert.equal(due(saved, tue5), fri8);
});

test("J3 sure and wrong, a hint, then right", async () => {
  const x = {
    day: fri8,
    events: [...w.taught(folder), ...reviewed(tue5, "r3/next", "b1", w.Q3)],
    tutor: script(
      (a) => ({ marks: [w.mark(a.said[0]!, "wrong")], say: "You counted rows." }),
      { hint: true, say: "Eliminate first, then count pivots." },
      closes(w.Q4),
    ),
  };
  const saved = await journey(x, async (app) => {
    await first(app, "Start Rank of a matrix");
    await send(app, "2", "Meta");
    await shows(app, "Not yet, and you were sure", ".mk");
    await settled(app);
    await press(app, "Shift", "Meta", "h");
    await shows(app, "Eliminate first, then count pivots.", ".open .h");
    await settled(app);
    await send(app, "1");
    await shows(app, "Right, with a hint", ".mk");
  });
  assert.deepEqual(tries(saved).slice(2), [
    { text: "2", result: "wrong", helped: false, guess: false, sure: true },
    { text: "1", result: "right", helped: true, guess: false, sure: false },
  ]);
  assert.equal(due(saved, fri8), sat9);
});

const HINT = "Eliminate first, and one pivot is left.";
const cue = {
  reply: { marks: [], say: `${HINT} ${"Then count what is left. ".repeat(60)}` },
  pace: 20,
};
const HELP: [string, Step, (app: App) => Promise<unknown>][] = [
  ["pressed", { reply: { marks: [], say: HINT } }, (app) => press(app, "Shift", "Meta", "h")],
  ["typed, and read before it is saved", cue, (app) => send(app, "give me a hint")],
  ["typed, and read before Claude dies", cue, (app) => send(app, "give me a hint")],
];
for (const [how, step, asks] of HELP)
  test(`J3 a hint ${how}: the right answer after it is a helped one`, async () => {
    const x = { day: tue5, events: w.taught(folder), tutor: script(step, closes(w.Q3)) };
    const saved = await journey(x, async (app) => {
      await first(app, "Start Rank of a matrix");
      await asks(app);
      await shows(app, HINT);
      if (how.endsWith("dies")) {
        process.kill(app.asks[0]!.pid, "SIGKILL");
        await app.page.waitForSelector(".tr");
        await shows(app, HINT);
      } else if (how === "pressed") await settled(app);
      await send(app, "1");
      await shows(app, "Right, with a hint", ".mk");
      await shows(app, "This comes back on Thursday 7 January.");
    });
    assert.equal(tries(saved).at(-1)!.helped, true);
    assert.equal(due(saved, tue5), "2027-01-07");
  });

test("J4 a lucky guess comes back sooner", async () => {
  const x = { day: tue5, events: w.taught(folder), tutor: script(closes(w.Q3)) };
  const saved = await journey(x, async (app) => {
    await first(app, "Start Rank of a matrix");
    await send(app, "1", "Alt");
    await shows(app, "Right, a guess", ".mk");
  });
  assert.equal(tries(saved).at(-1)!.guess, true);
  assert.equal(due(saved, tue5), "2027-01-07");
});

test("J5 killed before sending, after Return, after saving, and after a second message", async () => {
  let let_go = () => {};
  const held = () => new Promise<void>((r) => (let_go = r));
  let wait: Promise<void> | undefined = held();
  const x = {
    day: tue5,
    events: w.taught(folder),
    tutor: async (ask: Ask): Promise<Step> => {
      await wait;
      const marks = ask.said.map((id) => w.right(id));
      return {
        reply: { marks, say: `Read ${ask.said.length}.`, ask: ask.said.length > 1 ? w.Q4 : w.Q3 },
      };
    },
  };
  const saved = await journey(x, async (app) => {
    const again = async (line: string) => {
      const claudes = [...app.claudes];
      await app.kill();
      await sleep(1000);
      assert.deepEqual(claudes.filter(alive), [], "a crash leaves no Claude behind");
      await app.start(tue5);
      await first(app, line);
    };
    await first(app, "Start Rank of a matrix");
    await app.page.keyboard.type("one pivot, so");
    await sleep(100);
    await again("Start Rank of a matrix");
    assert.equal(await box(app), "one pivot, so", "what he was typing is still there");

    await send(app, " 1");
    await app.page.waitForFunction(
      () => !(document.getElementById("ink") as HTMLTextAreaElement).value,
    );
    await again("Carry on with Rank of a matrix");
    assert.equal(await box(app), "");
    let_go();
    await shows(app, "Read 1.");
    await settled(app);

    const calls = app.asks.length;
    await again("Carry on with Rank of a matrix");
    await settled(app);
    assert.equal(app.asks.length, calls, "a saved reply is not asked for again");

    wait = held();
    await send(app, "still 1");
    await shows(app, "still 1", ".u");
    await send(app, "since the rows are parallel");
    await shows(app, "since the rows are parallel", ".u");
    await again("Carry on with Rank of a matrix");
    let_go();
    await shows(app, "Read 2.");
  });
  const mine = of(saved, "said").slice(2);
  assert.deepEqual(
    mine.map((e) => e.body.text),
    ["one pivot, so 1", "still 1", "since the rows are parallel"],
  );
  const to = of(saved, "reply")
    .slice(3)
    .map((e) => e.body.to);
  assert.deepEqual(to, [[mine[0]!.id], [mine[1]!.id, mine[2]!.id]], "one reply each");
  assert.equal(attempts(saved).length, 4);
});

test("J6 he stops the reply, leaves, and returns the next day", async () => {
  const long = Array.from({ length: 40 }, (_, i) => `Sentence ${i + 1} of the answer.`).join(" ");
  const x = {
    day: tue5,
    events: w.taught(folder),
    tutor: script(
      (a) => ({ reply: { marks: [], say: `${long} ${a.said[0]}` }, pace: 20 }) as Step,
      (a) => ({ marks: [w.mark(a.said[0]!, "partial")], say: "Now say why." }),
    ),
  };
  const act = async (app: App) => {
    await first(app, "Start Rank of a matrix");
    const question = await text_(app, ".open .q");
    await send(app, "1");
    await shows(app, "Sentence 2 of the answer.");
    await press(app, "Escape");
    await settled(app);
    assert.equal(await text_(app, ".open .q"), question, "the question is back");
    assert(!(await text_(app)).includes("Sentence 40"));
    await press(app, "Escape");
    await shows(app, "Carry on with Rank of a matrix");
    assert.equal(app.asks.length, 1, "it waits for him");
    await app.quit();
    await app.start(wed6);
    await first(app, "Carry on with Rank of a matrix");
    await shows(app, "Now say why.");
    await settled(app);
    assert.equal(await text_(app, ".open .q"), question);
    await shows(app, "Partly", ".mk");
  };
  const saved = await journey(x, act, wed6);
  assert.equal(of(saved, "cut").length, 1);
  assert.deepEqual(
    tries(saved)
      .slice(1)
      .map((a) => [a.text, a.result]),
    [["1", "partial"]],
  );
  assert.equal(due(saved, wed6), "2027-01-07", "counted from the day he answered");
});

test("J7 he disputes a mark and the tutor agrees", async () => {
  const x = {
    day: sat9,
    events: [
      ...w.taught(folder),
      ...reviewed(tue5, "r3/next", "b1", w.Q3),
      w.event(
        fri8,
        RANK,
        "said",
        { text: "one, by the pivots", on: "b1r/next", helped: false },
        "c1",
      ),
      w.event(
        fri8,
        RANK,
        "reply",
        { to: ["c1"], marks: [w.mark("c1", "wrong")], say: "Count again." },
        "c1r",
      ),
    ],
    tutor: script((ask) => {
      const old = /\[(m\d+)\] him.*: one, by the pivots/.exec(ask.text)![1]!;
      assert.match(
        ask.text,
        /I disagree: one is right\.\n {2}\(about this exchange: him: one, by the/,
      );
      const mark = { ...w.right(old), again: "One pivot is right." };
      return { marks: [mark], say: "You are right.", done: true, next: w.Q4 } as Partial<Reply>;
    }),
  };
  const saved = await journey(x, async (app) => {
    await first(app, "Carry on with Rank of a matrix");
    await shows(app, "Not yet", ".mk");
    await app.page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".mk")].at(-1)!.click(),
    );
    await app.page.waitForFunction(
      () => (document.getElementById("ink") as HTMLTextAreaElement).value,
    );
    assert.equal(await box(app), "I disagree: ");
    await send(app, "one is right.");
    await shows(app, "You are right.");
    await shows(app, "This comes back on Friday 15 January.");
  });
  const a = attempts(saved).at(-1)!;
  assert.deepEqual([a.text, a.results[0]!.result], ["one, by the pivots", "right"]);
  assert.equal(
    of(saved, "reply").find((e) => e.id === "c1r")!.body.marks![0]!.results[0]!.result,
    "wrong",
  );
  assert.equal(due(saved, sat9), "2027-01-15");
});

test("J8 a side question and a skip mark nothing", async () => {
  const x = {
    day: tue5,
    events: w.taught(folder),
    tutor: script({ say: "The first nonzero entry of a row." }, { ask: w.Q3 }),
  };
  const saved = await journey(x, async (app) => {
    await first(app, "Start Rank of a matrix");
    const question = await text_(app, ".open .q");
    await send(app, "what is a pivot?");
    await shows(app, "The first nonzero entry of a row.");
    await settled(app);
    assert.equal(await text_(app, ".open .q"), question);
    await send(app, "skip");
    await app.page.waitForFunction(
      (old) => {
        const q = document.querySelector(".open .q")?.textContent;
        return q && q !== old;
      },
      {},
      question,
    );
  });
  assert.equal(attempts(saved).length, 1);
  assert.equal(of(saved, "said").length, 4);
});

test("a long course name hides nothing, and the keyboard reaches what the mouse does", async () => {
  const events = w.optics(tue5, "Wave Optics and Quantum Light for Physicists");
  const app = await open({ day: tue5, events });
  const { page } = app;
  const focused = () => page.evaluate(() => document.activeElement!.textContent);
  try {
    await shows(app, "Due since 26 Dec", ".sr em");
    const [row, status] = await page.evaluate(() =>
      [".sr", ".sr em"].map((s) => document.querySelector(s)!.getBoundingClientRect().right),
    );
    assert(status! < row!, "the status is inside its row");
    await page.focus(".sh");
    await press(app, "Space");
    await page.waitForSelector(".sk");
    assert.match((await focused())!, /^Coming back/);
    assert.equal(await box(app), "");

    await page.click(".scope");
    await page.click(".menu button:last-child");
    await page.waitForSelector(".cp");
    assert.equal(await page.$eval(".scope", (e) => e.getBoundingClientRect().height), 32);
    await page.click(".ar");
    await page.waitForSelector(".whole .mn");
    await page.focus(".mn");
    assert.equal(await page.$eval(".mn:focus b", (e) => getComputedStyle(e).display), "block");
  } finally {
    await app.close();
  }
});

const soon = Math.floor(Date.now() / 1000) + 3600;
const AWAY: [Step, RegExp][] = [
  [{ fail: "offline" }, /reached.*offline.*Your answer is saved\. Return tries again\./],
  [
    { fail: "limit", until: soon },
    /at its limit until .*\d\d:\d\d\. Your answer is saved\. Return tries again\./,
  ],
  [{ fail: "signed out" }, /signed out.*Your answer is saved\. Return tries again\./],
  [{ fail: "died" }, /Your answer is saved\. Return tries again\./],
];
for (const [step, line] of AWAY)
  test(`J10 Claude is away: ${"fail" in step && step.fail}`, async () => {
    const x = { day: tue5, events: w.taught(folder), tutor: script(step, closes(w.Q3)) };
    const saved = await journey(x, async (app) => {
      await first(app, "Start Rank of a matrix");
      await send(app, "1");
      await app.page.waitForSelector(".tr");
      assert.match(await text_(app, ".tr"), line);
      assert.match(await text_(app, ".turn.last .q"), /What is the rank of/);
      assert.equal(await app.page.$(".open .q"), null, "the question is above his answer, once");
      assert.equal(await box(app), "");
      await press(app, "Enter");
      await shows(app, "This comes back on Friday 8 January.");
      assert.equal(await app.page.$(".tr"), null);
    });
    assert.equal(of(saved, "said").length, 3, "sent once");
    assert.equal(attempts(saved).length, 2);
  });

test("a run from source never opens his own folder, however its name is written", async () => {
  const his = (home: string) => join(home, "user/Library/Application Support/Chiron");
  const ways: ((home: string) => string)[] = [
    his,
    (home) => his(home).toLowerCase().replace(home.toLowerCase(), home),
    (home) => {
      fs.mkdirSync(his(home), { recursive: true });
      fs.symlinkSync(his(home), join(home, "link"));
      return join(home, "link");
    },
  ];
  for (const where of ways)
    await assert.rejects(
      open({ day: tue5, where }).then((app) => app.close()),
      /never opens his own record/,
    );
});

test("J11 a damaged record is never written to, and the last good copy opens", async () => {
  const app = await open({ day: tue5, events: w.taught(folder), tutor: script(closes(w.Q3)) });
  try {
    await first(app, "Start Rank of a matrix");
    await send(app, "1");
    await shows(app, "This comes back on Friday 8 January.");
    await app.quit();
    const good = app.saved();
    const file = join(app.data, "record.sqlite3");
    const bytes = fs.readFileSync(file);
    for (let i = 4096; i < bytes.length; i += 512) bytes.fill(0xa5, i, i + 200);
    fs.writeFileSync(file, bytes);

    await app.start(wed6);
    const line = "Your record is damaged. The copy from 5 January is good. Open it?";
    await shows(app, line, ".under1");
    await app.quit();
    assert(fs.readFileSync(file).equals(bytes), "the damaged file is as it was");
    await app.start(wed6);
    await shows(app, line, ".under1");
    await press(app, "Enter");
    await shows(app, "Systems of equations", ".sr");
    await app.quit();
    assert.deepEqual(app.saved(), good, "every answer is back");
    const aside = fs.readdirSync(app.data).filter((f) => /damaged-\d+$/.test(f));
    assert.equal(aside.length, 1);
    assert(fs.readFileSync(join(app.data, aside[0]!)).equals(bytes));
  } finally {
    await app.close();
  }
});

test("J12 maths is never raw, not even half written, and his words are never altered", async () => {
  const his = "2*30 and *a_1* <b>x</b> \\(y\\) | $5";
  const say = `Write \\(A = \\begin{pmatrix}1&2\\\\2&4\\end{pmatrix}\\) and reduce it.

\\[\\begin{pmatrix}1&2\\\\2&4\\end{pmatrix} \\to \\begin{pmatrix}1&2\\\\0&0\\end{pmatrix}\\]

So \\(\\operatorname{rank} A = 1\\), and \\(a_1 * b_1 * c\\) keeps its stars. *Then* stop.`;
  const x = {
    day: tue5,
    events: w.taught(folder),
    tutor: script({ reply: { marks: [], say, ask: w.Q3 }, pace: 15 }),
  };
  const saved = await journey(x, async (app) => {
    await first(app, "Start Rank of a matrix");
    await app.page.evaluate(() => {
      const raw: string[] = [];
      Object.assign(window, { raw });
      const look = () => {
        for (const e of document.querySelectorAll(".say, .q, .h, .bar, .sr b")) {
          const copy = e.cloneNode(true) as HTMLElement;
          for (const m of copy.querySelectorAll(".katex-mathml")) m.remove();
          const bad = /\\|\$|\{|&|\*[^ ]/.exec(copy.textContent ?? "");
          if (bad || copy.querySelector(".katex-error")) raw.push(copy.textContent!);
        }
      };
      new MutationObserver(look).observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    });
    await send(app, his);
    await shows(app, "keeps its stars");
    await settled(app);
    const raw = await app.page.evaluate(() => (window as unknown as { raw: string[] }).raw);
    assert.deepEqual([...new Set(raw)], []);
    assert.equal(await app.page.$$eval(".u", (all) => all.at(-1)!.textContent), his);
    assert((await app.page.$$(".say .katex-display")).length === 1);
  });
  assert.equal(of(saved, "said").at(-1)!.body.text, his);
  assert.equal(of(saved, "reply").at(-1)!.body.say, say);
});

test("30 kills, from before Return to after the reply: no answer lost, none doubled", async () => {
  const tutor: Tutor = (ask) => ({
    reply: {
      marks: ask.said.map((id) => w.right(id)),
      say: "One pivot. The other row is zero.",
      ask: w.Q3,
    },
    pace: 15,
  });
  const app = await open({ day: tue5, events: w.taught(folder), tutor });
  const typed: string[] = [];
  const where = { box: 0, owed: 0, answered: 0 };
  try {
    await first(app, "Start Rank of a matrix");
    for (let i = 0; i < 30; i++) {
      const text = `answer number ${i}`;
      typed.push(text);
      await app.page.keyboard.type(text);
      if (i > 3) await press(app, "Enter");
      await sleep((i % 4) * 5 + i * 20);
      await app.kill();
      const saved = app.saved();
      const id = of(saved, "said").find((e) => e.body.text === text)?.id;
      const answered = id && of(saved, "reply").some((e) => e.body.to.includes(id));
      where[answered ? "answered" : id ? "owed" : "box"]++;
      await app.start(tue5);
      await first(app, "Rank of a matrix");
      await settled(app);
      if (!id) {
        assert.equal(await box(app), text, "unsent, it is still in the box");
        await press(app, "Enter");
        await shows(app, text, ".u");
        await settled(app);
      }
      assert.equal(await box(app), "");
    }
    await app.quit();
    const saved = app.saved();
    const mine = of(saved, "said").slice(2);
    assert.deepEqual(
      mine.map((e) => e.body.text),
      typed,
      "every answer, once, in order",
    );
    const to = of(saved, "reply").flatMap((e) => e.body.to);
    assert.equal(new Set(to).size, to.length, "one reply each");
    for (const e of mine) assert(to.includes(e.id));
    assert.deepEqual(
      attempts(saved)
        .slice(1)
        .map((a) => a.text),
      typed,
      "one mark each",
    );
    console.log("killed with his words", where);
  } finally {
    await app.close();
  }
});
