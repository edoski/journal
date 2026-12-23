// A course from a folder, without a window or Claude: what is sent, and what code alone decides.
import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { after, test } from "node:test";
import { apply } from "../src/core/course.ts";
import type { Course } from "../src/core/log.ts";
import { grow, joinFiles, look, named, readFile } from "../src/tutor/maps.ts";
import * as w from "./world.ts";

const root = fs.mkdtempSync(join(tmpdir(), "chiron-maps-"));
after(() => fs.rmSync(root, { recursive: true }));
const put = (name: string, text = "Some words.") => {
  fs.mkdirSync(dirname(join(root, name)), { recursive: true });
  fs.writeFileSync(join(root, name), text, "latin1");
};
const pdf = (n: number, page = (i: number) => `Page ${i} has words enough to read.`) =>
  w.pdf(Array.from({ length: n }, (_, i) => page(i + 1)));
type Ask = Parameters<typeof readFile>[0];

test("a folder: what is read, what is named as unread, what is passed over, and too much", async () => {
  const read = ["L2.pdf", "L10.pdf", 'it\'s "one",\nè.md', "sub/lab.ipynb"];
  read.push("page.html", "exam_files/2025.md", "Target/T.md"); // a page's own pictures are passed over
  put("c/L2.pdf", pdf(2));
  put("c/L10.pdf", pdf(1));
  put("c/sub/lab.ipynb", JSON.stringify({ cells: [{ source: ["Fit ", "a line."] }] }));
  for (const f of [read[2], ...read.slice(4)]) put(`c/${f}`);
  for (const f of ["broken.pdf", "slides.pptx"]) put(`c/${f}`, "x");
  for (const f of [".git/a.md", "node_modules/b/c.md", "page_files/d.html", "e.py"]) put(`c/${f}`);
  put("elsewhere/f.md");
  fs.symlinkSync(join(root, "elsewhere"), join(root, "c/link"));
  fs.symlinkSync(join(root, "elsewhere/f.md"), join(root, "c/link.md"));
  const { files, unread } = await look(join(root, "c"));
  assert.deepEqual(files.map((f) => f.file).sort(), read.toSorted());
  assert(files.findIndex((f) => f.pages === 2) < files.findIndex((f) => f.file === "L10.pdf"));
  assert.deepEqual(unread.map((p) => basename(p)).sort(), ["broken.pdf", "slides.pptx"]);
  const has = files.map((f) => f.path);
  assert.deepEqual((await look(join(root, "c"), has)).files, [], "nothing is read twice");
  await assert.rejects(look(join(root, "gone")));
  await assert.rejects(look(join(root, "c/L2.pdf")), /is one file: drop its folder/);
  for (let i = 0; i <= 80; i++) put(`many/${i}.txt`);
  await assert.rejects(look(join(root, "many")), /more than 80 files/);
  put("long/a.pdf", pdf(3001));
  await assert.rejects(look(join(root, "long")), /more than 3000 pages/);
});

test("a page without text goes as a picture, 40 a call; of a long file, how each page begins", async () => {
  const sent: Parameters<Ask>[0][] = [];
  const topics = ["4, 44-60, 99", "77"].map((at) => ({ title: "A", at, needs: [] }));
  const ask = (async (content) => {
    sent.push(content);
    return { kind: "lectures", topics, exam: [] };
  }) as Ask;
  const scanned = (i: number) => (i === 3 ? "This page of the scan has words." : "");
  put("p/scan.pdf", pdf(45, scanned));
  const section = (i: number) => `Section ${i}\nIt begins so.\nThe rest of page ${i}.`;
  put("p/book.pdf", pdf(205, section));
  const [book, scan] = (await look(join(root, "p"))).files;
  const found = await readFile(ask, scan!);
  const pictures = sent.map((c) => c.flatMap((b, i) => (b.type === "image" ? [c[i - 1]] : [])));
  const pages = pictures.map((c) => c.map((b) => (b as { text: string }).text.trim()));
  assert.deepEqual([pages[0]!.length, pages[1]!.length], [40, 4]);
  assert.deepEqual([pages[0]![2], pages[1]![3]], ["[page 4]", "[page 45]"]);
  const at = found.topics.slice(0, 2).map((t) => t.at);
  assert.deepEqual(at, ["p. 4, 44-45", ""], "a page it does not have is dropped");
  await readFile(ask, book!);
  assert.equal(sent.length, 3);
  const said = JSON.stringify(sent[2]);
  assert(said.includes("The rest of page 20.") && !said.includes("The rest of page 21."));
  assert(said.includes("[page 205] Section 205 / It begins so."));
});

const file = (file: string, kind: "lectures" | "book" | "exercises", ...titles: string[]) => ({
  ...{ path: join(root, file), key: file, file, pages: 9, kind, exam: [] },
  topics: titles.map((title, i) => ({ title, at: `p. ${i + 1}`, needs: [] })),
});

test("the joining: what is wrong goes back once, a date is never confirmed, a past one is none", async () => {
  const none = { notes: {}, sources: {}, topics: {}, chapters: [], sittings: {} };
  const base: Course = { title: "Stats", folder: root, ...none };
  const files = named([
    file("book.pdf", "book", "Chapter 1"),
    file("sheet.pdf", "exercises", "Sheet 1"),
    file("L1.pdf", "lectures", "Mean", "Variance"),
  ]);
  const mean = { title: "Mean", arc: "One", from: ["f1.1", "f2.1", "f3.1"], needs: [] };
  const variance = { ...mean, title: "Variance", from: ["f3.2"], needs: ["mean"], out: "No" };
  const written = { title: "Written", options: ["2026-02-04", "2027-02-04"], confirmed: true };
  const ghost = { ...mean, title: "Home", from: [], out: "No" }; // from no file
  const right = { title: "Statistics", topics: { mean, variance, ghost }, exams: { written } };
  const asked: string[] = [];
  const answers = [{ ...right, topics: { mean: { ...mean, needs: ["nothing"] } } }, right];
  const ask: Ask = async (content, shape) => {
    asked.push(JSON.stringify(content));
    return shape.parse(answers.shift());
  };
  const x = { events: [], day: "2027-01-04", id: "stats", base, files };
  const made = await joinFiles(ask, x);
  assert.match(asked[1]!, /cannot be saved: f3\.2 is in no topic; .*nothing/);
  const c = grow(x, made);
  const cited = c.topics.mean!.refs.map((r) => r.source);
  assert.deepEqual(cited, ["L1.pdf", "sheet.pdf", "book.pdf"], "lectures first");
  assert.deepEqual(c.sittings.written!.options, ["2027-02-04"]);
  assert(!c.sittings.written!.confirmed && c.topics.variance!.out);
  assert.deepEqual(Object.keys(c.topics), ["mean", "variance"], "nothing made up");

  // New files on it, while he moves the mean to another arc.
  const course = (map: Course) => w.event("2027-01-04", "stats", "course", { map });
  const events = [course(c)];
  const spread = { title: "Spread", arc: "One" };
  const his = { variance: { needs: [] }, mean: { arc: "Two" }, spread };
  events.push(course(apply(events, x.day, { course: "stats", why: "", topics: his })));
  const more = [file("L2.pdf", "lectures", "Mean", "Mode"), file("more.pdf", "book", "Mean")];
  const mode = { ...mean, title: "Mode", from: ["f1.2"] };
  const back = { title: "Variance", arc: "One", from: ["f2.1"], needs: [] };
  const topics = { mean: { ...mean, from: ["f1.1", "f2.1"] }, mode, variance: back };
  const y = { ...x, events, base: c, files: named(more) };
  const grown = grow(y, { title: "", exams: {}, topics });
  const sources = grown.topics.mean!.refs.map((r) => r.source).join(" ");
  assert.equal(sources, "L2.pdf L1.pdf sheet.pdf book.pdf more.pdf", "a new lecture goes first");
  assert.deepEqual(grown.chapters[0], { title: "One", topics: ["variance", "spread", "mode"] });
  assert(grown.topics.variance!.out, "what is left out stays out");
});
