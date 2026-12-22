// The budgets a machine can check on every change. Counts can fail; times are only printed, since a busy Mac is slow.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { type App, open, type Tutor } from "./drive.ts";
import * as w from "./world.ts";

const folder = fs.mkdtempSync(join(os.tmpdir(), "chiron-la-"));
after(() => fs.rmSync(folder, { recursive: true }));
const told: string[] = [];
after(() => console.log(told.join("\n")));
const ms = (xs: number[]) => {
  const sorted = xs.map(Math.round).sort((a, b) => a - b);
  return `median ${sorted[Math.floor(sorted.length / 2)]} ms of ${sorted.join(", ")}`;
};
const settled = (app: App) =>
  app.page.waitForFunction(() => !document.querySelector(".lesson .live, .lesson .dot"));

test("Today is on screen before any process or network, and soon", async () => {
  const app = await open({
    day: "2027-01-05",
    events: [...w.optics("2027-01-05"), ...w.taught(folder)],
  });
  const times: number[] = [];
  const spare: number[] = [];
  try {
    for (let run = 0; run < 5; run++) {
      if (run) await app.start("2027-01-05");
      const born = performance.timeOrigin + app.born;
      const paint = 'performance.getEntriesByName("first-contentful-paint")[0]?.startTime';
      await app.page.waitForFunction(paint);
      const shown = (await app.page.evaluate(`performance.timeOrigin + ${paint}`)) as number;
      await new Promise((r) => setTimeout(r, 500));
      await app.quit();
      const calls = [...app.out.matchAll(/^\[(\w+) (\d+)\]/gm)].map(
        (m) => [m[1], Number(m[2])] as const,
      );
      const early = calls
        .filter(([, at]) => at > born && at < shown)
        .map(([name, at]) => `${name} ${Math.round(shown - at)} ms before`);
      assert.deepEqual(early, []);
      const first = calls.find(([, at]) => at >= shown);
      if (first) spare.push(first[1] - shown);
      times.push(shown - born);
    }
    told.push(
      `Icon to Today: ${ms(times)} (budget 1000)`,
      `Claude starts after Today: ${ms(spare)}`,
    );
  } finally {
    await app.close();
  }
});

test("a page switch asks for one paint", async () => {
  const app = await open({
    day: "2027-01-05",
    events: [...w.optics("2027-01-05"), ...w.taught(folder)],
    tutor: () => ({
      reply: { marks: [], say: "A first look.", ask: { ...w.OPENING, topics: ["t0"] } },
    }),
  });
  try {
    const times = await app.page.evaluate(async () => {
      const out: number[] = [];
      for (let i = 0; i < 12; i++) {
        const row = document.querySelectorAll<HTMLElement>(".sr")[i % 2]!;
        const title = row.querySelector("b")!.textContent;
        const from = performance.now();
        row.click();
        while (document.querySelector(".bar b")?.textContent !== title)
          await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        out.push(performance.now() - from);
      }
      return out;
    });
    told.push(`Page switch: ${ms(times.slice(2))} (budget 100)`);
  } finally {
    await app.close();
  }
});

const PARAGRAPH =
  "Eliminate below the first pivot and count what is left, since \\(\\operatorname{rank} A\\) is the number of pivots. ";
test("one call before the first word, a small prompt, and nothing finished is drawn again", async () => {
  // Six full pages cited, which is the most a page may bring.
  const page = (n: number) =>
    Array.from(
      { length: 48 },
      (_, i) =>
        `Line ${i} of page ${n}: the rank of A is the number of its pivots, whatever the order of the rows.`,
    ).join("\n");
  const events = w.taught(folder);
  fs.writeFileSync(join(folder, "notes.pdf"), w.pdf([1, 2, 3, 4, 5, 6].map(page)));
  const course = events[0]!;
  assert(course.kind === "course");
  course.body.map.topics.rank!.refs = [1, 2, 3, 4, 5, 6].map((n) => ({
    source: "notes",
    at: `p. ${n}`,
  }));
  const asked = [w.Q3, w.Q4];
  const tutor: Tutor = (ask) => ({
    reply: {
      marks: ask.said.map(w.right),
      say: PARAGRAPH.repeat(12),
      ask: asked[app.asks.length % 2]!,
    },
    pace: 10,
  });
  const app = await open({ day: "2027-01-05", events, tutor });
  try {
    await app.page.keyboard.press("Enter");
    await app.page.waitForSelector(".open .q");
    const first: number[] = [];
    for (let turn = 1; turn <= 4; turn++) {
      await app.page.keyboard.type(`answer ${turn}`);
      const from = performance.now();
      await app.page.keyboard.press("Enter");
      await app.page.waitForSelector(".live .say", { timeout: 20_000 });
      first.push(performance.now() - from);
      assert.equal(app.asks.length, turn, "one model call a turn");
      await app.page.evaluate(() => {
        const drawn: string[] = [];
        Object.assign(window, { drawn });
        const watch = new MutationObserver((all) => {
          for (const m of all)
            drawn.push(`${m.type} in ${(m.target.textContent ?? "").slice(0, 60)}`);
        });
        const what = { childList: true, subtree: true, characterData: true, attributes: true };
        for (const e of document.querySelectorAll(".turn:not(.live)")) watch.observe(e, what);
        Object.assign(window, { stop: () => watch.disconnect() });
      });
      // Until the last words, not the landing: then its place on the page may change.
      await app.page.waitForFunction(
        () => document.querySelector(".live [data-k=open]") || !document.querySelector(".live"),
      );
      const drawn = await app.page.evaluate(() => {
        const x = window as unknown as { drawn: string[]; stop(): void };
        x.stop();
        return x.drawn;
      });
      assert.deepEqual(drawn, [], `turn ${turn}: finished messages stay as they are`);
      await settled(app);
    }
    const sizes = app.asks.map((a) => a.tokens);
    assert.match(app.asks[0]!.text, /page 6/, "all six pages went along");
    assert(sizes[3]! < 20_000, `the prompt has ${sizes[3]} tokens by turn four`);
    told.push(`Prompt by turn, tokens (estimated): ${sizes.join(", ")} (budget 20000)`);
    told.push(`Return to the first words of a Claude that thinks for no time: ${ms(first)}`);
  } finally {
    await app.close();
  }
});
