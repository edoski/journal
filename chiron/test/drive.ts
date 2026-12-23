// Drives the real app, hidden, on a temporary home and any day, with a scripted `claude`:
//   const app = await open({ day: "2027-01-04", events, tutor: (ask) => ({ reply: {…} }) });
//   await app.page.keyboard.type("1"); await app.shot("rank"); await app.kill(); await app.start("2027-01-05");
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import { join, resolve } from "node:path";
import readline from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import type { Patch } from "../src/core/course.ts";
import type { Bodies, Day, Event } from "../src/core/log.ts";
import { openRecord } from "../src/core/log.ts";
import { t3 } from "./world.ts";

const root = resolve(import.meta.dirname, "..");
const electron = createRequire(import.meta.url)("electron") as unknown as string;

export type Reply = Omit<Bodies["reply"], "to">;
/** One model call, as Claude sees it. `said`: the names of his messages this turn answers. */
export interface Ask {
  pid: number;
  account?: string; // the invented token it is signed in with
  env: string[]; // names only
  args: string[]; // how the app started it
  text: string;
  photos: string[]; // each one's SHA-256
  tokens: number; // the whole prompt so far, estimated
  said: string[];
  back?: string; // what the app said to the call before this one
}
/** What the scripted Claude does. `pace`: milliseconds between two pieces of the reply; without it, all at once. */
export type Step =
  | { reply: Reply | { change?: boolean; say: string }; pace?: number }
  | { course: Partial<Patch> }
  | { found: object } // what a file holds, or the files together
  | { fail: "offline" | "signed out" | "died" }
  | { fail: "limit"; until: number };
export type Tutor = (ask: Ask) => Step | Promise<Step>;

/** Every source has its own build, so a run never replaces the files another run is reading. */
function build(): string {
  const from = ["src", "index.html", "vite.config.ts", "package-lock.json"];
  const hash = createHash("sha256");
  for (const x of from)
    for (const f of fs.statSync(join(root, x)).isDirectory()
      ? fs.globSync(`${x}/**/*.*`, { cwd: root }).sort()
      : [x])
      hash.update(f).update(fs.readFileSync(join(root, f)));
  const at = join(os.tmpdir(), `chiron-build-${hash.digest("hex").slice(0, 12)}`);
  if (fs.existsSync(at)) return at;
  const half = fs.mkdtempSync(`${at}-`);
  for (const x of ["src", "node_modules", "package.json"])
    fs.symlinkSync(join(root, x), join(half, x));
  // Two builds at once are fine: each writes to a folder of its own.
  const own = ["node_modules/vite/bin/vite.js", "build", "--bypass-lock", "--logLevel", "error"];
  const vite = (...args: string[]) =>
    execFileSync(process.execPath, [...own, ...args], {
      cwd: root,
      stdio: ["ignore", "ignore", "inherit"],
    });
  vite("--outDir", join(half, "out/window"), "--emptyOutDir");
  vite("--ssr", "src/main.ts", "--outDir", join(half, "out"));
  try {
    fs.renameSync(half, at);
  } catch {
    fs.rmSync(half, { recursive: true }); // another run built the same source first
  }
  return at;
}

/** `tutor: "claude"` is the real one, on T3 Code's own sign-in: for the checks by hand. */
export async function open(x: {
  day: Day;
  events?: Event[];
  tutor?: Tutor | "claude";
  where?: (home: string) => string; // another CHIRON_HOME than the usual one
}) {
  const real = x.tutor === "claude";
  const home = fs.mkdtempSync(join(os.tmpdir(), "chiron-")); // stands in for his home folder
  const data = x.where?.(home) ?? join(home, "data");
  const wrapper = join(home, "claude");
  const line = join(home, "line");
  for (const dir of [data, join(home, "user")]) fs.mkdirSync(dir, { recursive: true });
  if (real) fs.symlinkSync(join(os.homedir(), ".t3"), join(home, "user/.t3"));
  const token = real ? "" : t3(join(home, "user"));
  const quoted = [process.execPath, join(root, "test/claude.mjs"), line].map((s) => `'${s}'`);
  fs.writeFileSync(wrapper, `#!/bin/sh\nexec ${quoted.join(" ")} "$@"\n`, { mode: 0o755 });
  if (x.events) {
    const record = openRecord(data);
    for (const e of x.events) record.add(e);
    record.close();
  }
  let child: ChildProcess | undefined;
  let browser: Browser | undefined;
  const app = {
    home,
    data,
    token, // Claude's sign-in here, which nothing else may ever hold
    page: undefined as unknown as Page,
    tutor: typeof x.tutor === "function" ? x.tutor : (): Step => ({ fail: "offline" }),
    asks: [] as Ask[], // every model call since the start
    claudes: new Set<number>(), // every process that made one
    born: 0, // when the app was last started, in performance.now()
    out: "", // what the app printed
    async start(day: Day) {
      const at = build();
      app.born = performance.now();
      child = spawn(
        electron,
        ["-r", join(root, "test/hide.cjs"), "--remote-debugging-port=0", join(at, "out/main.js")],
        {
          cwd: at,
          stdio: "pipe",
          env: {
            PATH: process.env.PATH,
            TMPDIR: process.env.TMPDIR,
            USER: process.env.USER,
            LANG: "en_GB.UTF-8",
            HOME: join(home, "user"),
            CFFIXED_USER_HOME: join(home, "user"),
            CHIRON_HOME: data,
            CHIRON_DAY: day,
            ...(!real && { CHIRON_CLAUDE: wrapper }),
            ANTHROPIC_API_KEY: "sk-never-passed-on",
          },
        },
      );
      const { promise, resolve: found, reject } = Promise.withResolvers<string>();
      const hear = (piece: Buffer) => {
        app.out += piece;
        const url = /DevTools listening on (\S+)/.exec(app.out.slice(from));
        if (url) found(url[1]!);
      };
      const from = app.out.length;
      child.stdout!.on("data", hear);
      child.stderr!.on("data", hear);
      child.once("exit", () => reject(new Error("it stopped by itself")));
      try {
        browser = await puppeteer.connect({
          browserWSEndpoint: await promise,
          defaultViewport: null,
        });
        const target = await browser.waitForTarget((t) => t.url().endsWith("index.html"));
        app.page = (await target.page())!;
        app.page.on("pageerror", (e) => (app.out += `page error: ${e}\n`));
        await app.page.emulateFocusedPage(true);
        // The Mac's own file panel would be on his screen: page.waitForFileChooser() answers instead.
        const cdp = await app.page.createCDPSession();
        await cdp.send("Page.setInterceptFileChooserDialog", { enabled: true });
        await app.page.setViewport({ width: 1512, height: 949, deviceScaleFactor: 2 });
        await app.page.waitForSelector("#ink", { timeout: 20_000 });
      } catch (e) {
        await app.kill();
        throw new Error(`the app did not start:\n${app.out.slice(from)}`, { cause: e });
      }
      return app;
    },
    /** SIGKILL: no handler runs, as in a crash. */
    kill: () => end("SIGKILL"),
    /** As ⌘Q does: the app finishes what it does on leaving. */
    quit: () => end("SIGTERM"),
    /** T3 Code's accounts as the menu bar lists them, with a tick or not, after picking one of them. */
    async account(name = "none"): Promise<[string, boolean][]> {
      const from = app.out.length;
      child!.stdin!.write(name);
      for (;;) {
        const told = /\[account (.*)\]\n/.exec(app.out.slice(from));
        if (told) return JSON.parse(told[1]!);
        await sleep(20);
      }
    },
    /** A picture at his window size, in `shots/` of the temporary home or at a path. */
    async shot(name: string) {
      const path = name.startsWith("/") ? name : join(home, "shots", `${name}.png`);
      fs.mkdirSync(resolve(path, ".."), { recursive: true });
      await app.page.screenshot({ path: path as `${string}.png` });
      return path;
    },
    /** What is saved, read the way the app reads it. Only while it is closed. */
    saved(): Event[] {
      const record = openRecord(data);
      const events = [...record.events()];
      record.close();
      return events;
    },
    /** Quits and forgets everything. */
    async close() {
      await app.quit();
      server.close();
      // Chromium's helpers outlive the app by a moment and may still write here.
      fs.rmSync(home, { recursive: true, force: true, maxRetries: 10 });
    },
  };
  async function end(signal: NodeJS.Signals) {
    if (!child || child.exitCode !== null || child.signalCode) return;
    const gone = once(child, "exit");
    child.kill(signal);
    const late = signal === "SIGKILL" ? 0 : 30_000; // its copy of the record waits for a busy disk
    if (late && (await Promise.race([gone, sleep(late, "late", { ref: false })])) === "late") {
      child.kill("SIGKILL");
      throw new Error("the app did not quit");
    }
    await gone;
    await browser?.disconnect();
  }
  const server = net.createServer(async (socket) => {
    socket.on("error", () => {});
    for await (const said of readline.createInterface(socket)) {
      const ask: Ask = JSON.parse(said);
      const news = ask.text.slice(ask.text.lastIndexOf("New from him:"));
      ask.said = [...news.matchAll(/^\[(m\d+)\] him/gm)].map((m) => m[1]!);
      app.asks.push(ask);
      app.claudes.add(ask.pid);
      socket.write(`${JSON.stringify(await app.tutor(ask))}\n`);
    }
  });
  await once(server.listen(line), "listening");
  server.unref(); // a start that fails ends the run instead of hanging it
  return app.start(x.day).catch(async (e) => {
    await app.close();
    throw e;
  });
}
export type App = Awaited<ReturnType<typeof open>>;
