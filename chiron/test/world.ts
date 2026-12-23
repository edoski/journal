// Invented courses, accounts and answers. Day one is Monday 4 January 2027.
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Course, Day, Event } from "../src/core/log.ts";
import type { Ask } from "./drive.ts";

/** An event as it was saved, in the order they are made. The clock is the real one: only the day is invented. */
const start = Date.now() - 3600e3;
let n = 0;
export const event = (
  day: Day,
  page: string,
  kind: Event["kind"],
  body: object,
  id = `w${++n}`,
) => {
  const [course = "", topic = ""] = page.split("/");
  const at = new Date(start + ++n).toISOString();
  return { id, at, day, course, page: topic, kind, body } as Event;
};

export const PAGES = [
  "Systems of linear equations. Elimination turns A x = b into an upper triangular system.",
  "Definition. The rank of A is the number of pivots, the dimension of its column space.",
  "Definition. The kernel of A is the set of x with A x = 0. Its dimension is n minus the rank.",
];

/** A lecture exported as a web page. */
export const PAGE = `<!doctype html><html><head><title>secret</title><style>p { color: red }</style></head><body>
<script>const secret = "<p>null space</p>";</script>${"<p>Rows and columns of a table.</p>\n".repeat(200)}
<h2 data-x="a > b">The null&nbsp;space of \\(A &lt; B\\) &amp; its <em>basis</em></h2><p>Solve \\(Ax = 0\\).</p></body></html>`;

/** An invented T3 Code in this home, with a token for each account. The first is its own default, whose token this is. */
export function t3(home: string, names = ["Ada"]): string {
  const dir = join(home, ".t3/userdata");
  mkdirSync(join(dir, "secrets"), { recursive: true });
  const name = "CLAUDE_CODE_OAUTH_TOKEN";
  const accounts = names.map((displayName, i) => {
    const id = i ? `claude-${i}` : "claudeAgent";
    const [account, of] = [id, name].map((s) => Buffer.from(s).toString("base64url"));
    const file = join(dir, "secrets", `provider-env-${account}-${of}.bin`);
    writeFileSync(file, `invented-token-Qx7${i || ""}\n`);
    return [id, { driver: "claudeAgent", enabled: true, displayName, environment: [{ name }] }];
  });
  const providerInstances = { ...Object.fromEntries(accounts), codex: { driver: "codex" } };
  writeFileSync(join(dir, "settings.json"), JSON.stringify({ providerInstances }));
  return "invented-token-Qx7";
}

/** A scripted `claude` at this path: `answer` says what it does at each model call. */
export async function claude(path: string, answer: (ask: Ask) => object | Promise<object>) {
  const own = [process.execPath, join(import.meta.dirname, "claude.mjs"), `${path}.sock`];
  const quoted = own.map((s) => `'${s}'`).join(" ");
  writeFileSync(path, `#!/bin/sh\nexec ${quoted} "$@"\n`, { mode: 0o755 });
  const server = createServer(async (socket) => {
    for await (const ask of createInterface(socket.on("error", () => {})))
      socket.write(`${JSON.stringify(await answer(JSON.parse(ask)))}\n`);
  });
  await once(server.listen(`${path}.sock`), "listening");
  return server.unref(); // a start that fails ends the run instead of hanging it
}

/** A photographed page of handwriting: a PNG, or, held sideways, a camera's HEIC with the note that says so. */
export function photo(path: string, lines: string[], sideways = false) {
  const draw = `
const page = new Canvas(${sideways ? "4032, 3024" : "3024, 4032"});
${sideways ? "page.translate(0, 3024); page.rotate(-Math.PI / 2);" : ""}
page.fillStyle = "#e9e5da"; page.fillRect(0, 0, 3024, 4032);
page.fillStyle = "#26324f"; page.font = "150px BradleyHandITCTT-Bold";
${JSON.stringify(lines)}.forEach((line, i) => page.fillText(line, 220, 420 + i * 330));
new Output(page, "drawn.${sideways ? "jpg" : "png"}").addToQueue();`;
  const dir = mkdtempSync(join(tmpdir(), "chiron-draw-"));
  const sips = (...args: string[]) => execFileSync("/usr/bin/sips", args, { stdio: "ignore" });
  writeFileSync(join(dir, "draw.js"), draw);
  sips("-j", join(dir, "draw.js"), "-o", dir);
  if (sideways) {
    const jpeg = readFileSync(join(dir, "drawn.jpg"));
    // EXIF, one entry: orientation 6, to be turned a quarter clockwise.
    const exif = "ffe100224578696600004d4d002a00000008000101120003000000010006000000000000";
    const noted = [jpeg.subarray(0, 2), Buffer.from(exif, "hex"), jpeg.subarray(2)];
    writeFileSync(join(dir, "noted.jpg"), Buffer.concat(noted));
    sips("-s", "format", "heic", join(dir, "noted.jpg"), "--out", path);
  } else copyFileSync(join(dir, "drawn.png"), path);
  rmSync(dir, { recursive: true });
}

/** A PDF of plain text. */
export function pdf(pages: readonly string[]): string {
  const kids = pages.map((_, i) => `${4 + 2 * i} 0 R`).join(" ");
  const parts = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...pages.flatMap((page, i) => {
      const lines = page.replace(/[()\\]/g, "\\$&").replaceAll("\n", ") Tj 0 -13 Td (");
      const text = `BT /F1 11 Tf 40 740 Td (${lines}) Tj ET`;
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${5 + 2 * i} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
        `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
      ];
    }),
  ];
  let out = "%PDF-1.4\n";
  const at = parts.map((part, i) => {
    const start = out.length;
    out += `${i + 1} 0 obj\n${part}\nendobj\n`;
    return start;
  });
  const table = at.map((x) => `${String(x).padStart(10, "0")} 00000 n \n`).join("");
  return `${out}xref\n0 ${at.length + 1}\n0000000000 65535 f \n${table}trailer\n<< /Size ${at.length + 1} /Root 1 0 R >>\nstartxref\n${out.length}\n%%EOF\n`;
}

/** Linear Algebra: systems, rank, kernel, and its notes in `folder`. */
export function algebra(folder: string, day: Day = "2027-01-04"): Event {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "notes.pdf"), pdf(PAGES));
  const topic = (title: string, needs: string[], page: number) => ({
    title,
    needs,
    refs: [{ source: "notes", at: `p. ${page}` }],
  });
  const map: Course = {
    title: "Linear Algebra",
    folder,
    notes: {},
    sources: { notes: { path: "notes.pdf", title: "Notes" } },
    topics: {
      systems: topic("Systems of equations", [], 1),
      rank: topic("Rank of a matrix", ["systems"], 2),
      kernel: topic("Kernel of \\(A\\)", ["rank"], 3),
    },
    chapters: [{ title: "Linear maps", topics: ["systems", "rank", "kernel"] }],
    sittings: {},
  };
  return event(day, "la", "course", { map });
}

const ARCS: Record<string, string> = {
  "Light as rays":
    "Rays and shadows; Reflection at a plane mirror < 0; Refraction and Snell’s law < 0; Total internal reflection < 2; Prisms and dispersion < 2",
  "Lenses and images":
    "The thin lens equation < 2; Real and virtual images < 1 5; Magnification < 5 6; Combining two lenses < 7",
  "Light as a wave":
    "Travelling waves; Superposition < 9; Phase and path difference < 10; Coherence < 11",
  Interference:
    "Young’s two slits < 11 12; Thin films < 3 11; The Michelson interferometer < 13; Fringes of equal thickness < 14",
  Diffraction:
    "Huygens’ principle < 9; A single slit < 11 17; Gratings < 13 18; Resolving power of an instrument < 7 18; Diffraction from a circular aperture < 18",
  Polarisation:
    "Linear and circular polarisation < 10; Malus’s law < 22; Brewster’s angle < 2 22; Birefringence < 22; Wave plates < 25",
  "Fourier optics":
    "Spatial frequency < 19; A lens as a Fourier transform < 5 27; Filtering an image < 28",
  "Lasers and beams":
    "Stimulated emission < 12; The optical cavity < 15 30; Gaussian beams < 21 31; Mode locking < 31",
  "Quantum light":
    "Photon statistics < 30; The Hanbury Brown and Twiss experiment < 12 34; Squeezed light < 34",
};

/** Optics: about as big as a course gets, 9 arcs, with topics in every state, for the graph. */
export function optics(day: Day = "2027-01-04", title = "Optics"): Event[] {
  const names = Object.values(ARCS).flatMap((arc) => arc.split("; "));
  const id = (i: number) => `t${i}`;
  const topics = Object.fromEntries(
    names.map((name, i) => {
      const [title = "", needs] = name.split(" < ");
      return [id(i), { title, needs: needs?.split(" ").map((x) => id(Number(x))) ?? [], refs: [] }];
    }),
  );
  let at = 0;
  const chapters = Object.entries(ARCS).map(([title, arc]) => {
    const size = arc.split("; ").length;
    at += size;
    return { title, topics: Array.from({ length: size }, (_, i) => id(at - size + i)) };
  });
  const map: Course = { title, notes: {}, sources: {}, topics, chapters, sittings: {} };
  const back = (days: number) =>
    new Date(Date.parse(day) - days * 864e5).toISOString().slice(0, 10);
  const answer = (days: number, i: number, result: string) =>
    event(back(days), `op/${id(i)}`, "answer", {
      topics: [id(i)],
      asked: "An older question.",
      text: "An older answer.",
      result,
      helped: false,
      guess: false,
    });
  return [
    event(back(30), "op", "course", { map }),
    ...Array.from({ length: 12 }, (_, i) => answer(20 - i, i, "right")),
    ...Array.from({ length: 9 }, (_, i) => answer(8, i, i % 4 === 3 ? "wrong" : "right")),
  ];
}

/** Rank as J1 leaves it: taught on the 4th, answered once, its review question kept for the 5th. */
export function taught(folder: string): Event[] {
  const day = "2027-01-04";
  const page = "la/rank";
  const said = (text: string, on: string, id: string, sure?: string) =>
    event(day, page, "said", { text, on, helped: false, ...(sure && { sure }) }, id);
  return [
    algebra(folder),
    event(day, page, "start", {}, "s1"),
    event(day, page, "reply", { to: ["s1"], marks: [], say: "", ask: OPENING }, "r1"),
    said("2", "r1", "a1"),
    event(
      day,
      page,
      "reply",
      { to: ["a1"], marks: [], say: TAUGHT, taught: "rank", ask: Q1 },
      "r2",
    ),
    said("1", "r2", "a2", "sure"),
    event(
      day,
      page,
      "reply",
      { to: ["a2"], marks: [right("a2")], say: "Yes, one pivot.", done: true, next: Q2 },
      "r3",
    ),
  ];
}
export const right = (of: string) => mark(of, "right");
export const mark = (of: string, result: "right" | "partial" | "wrong") => ({
  of,
  results: [{ topic: "rank", result }],
  note: result === "right" ? "Counted the pivots." : "Counted rows, not pivots.",
});
const ask = (text: string, answer: string) => ({ topics: ["rank"], text, answer });
export const OPENING = {
  ...ask(
    "How many independent rows does \\(\\begin{pmatrix}1&2\\\\2&4\\end{pmatrix}\\) have?",
    "One.",
  ),
  predict: true as const,
};
export const TAUGHT = "The second row is twice the first, so elimination leaves one pivot.";
export const Q1 = ask("What is the rank of \\(\\begin{pmatrix}1&2\\\\2&4\\end{pmatrix}\\)?", "1");
export const Q2 = ask("What is the rank of \\(\\begin{pmatrix}1&3\\\\2&6\\end{pmatrix}\\)?", "1");
export const Q3 = ask("What is the rank of \\(\\begin{pmatrix}2&1\\\\4&2\\end{pmatrix}\\)?", "1");
export const Q4 = ask("What is the rank of \\(\\begin{pmatrix}5&5\\\\1&1\\end{pmatrix}\\)?", "1");
