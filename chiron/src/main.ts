// The app: one window over one record and one tutor. This file only connects them.
import { randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  powerMonitor,
  type Rectangle,
  shell,
} from "electron";
import type { Chiron, PageId } from "./api.ts";
import { draftOf, openRecord, today } from "./core/log.ts";
import { page as meaning, pageOf, place } from "./core/page.ts";
import { read, reveal, today as todays, wants } from "./core/review.ts";
import { courseView, find, notice, pageView, todayView } from "./core/views.ts";
import { createTutor } from "./tutor/tutor.ts";

const his = join(app.getPath("appData"), "Chiron");
const env = app.isPackaged ? {} : process.env;
const home = app.isPackaged ? his : resolve(env.CHIRON_HOME ?? his);
const real = (path: string) => (existsSync(path) ? realpathSync.native(path) : path).toLowerCase(); // as the Mac's disk compares names
if (!app.isPackaged && real(home).startsWith(real(his))) {
  console.error("Set CHIRON_HOME: a run from source never opens his own record.");
  process.exit(1); // at once: app.exit would first let Electron make its folder there
}
app.setPath("userData", join(home, "window"));
nativeTheme.themeSource = "dark";
const day = () => env.CHIRON_DAY ?? today();

if (app.requestSingleInstanceLock()) app.whenReady().then(run).catch(fail);
else app.quit();

function fail(e: Error) {
  if (app.isPackaged) dialog.showErrorBox("Chiron cannot open your record", e.message);
  else console.error(e);
  app.exit(1);
}

function run() {
  const record = openRecord(home);
  let win: BrowserWindow | undefined;
  const tell = (name: string, value?: unknown) => win?.webContents.send(name, value);
  const changed = () => tell("changed");
  const tutor = createTutor({
    record,
    day,
    changed,
    words: (w) => tell("words", w),
    claude: env.CHIRON_CLAUDE,
    home,
  });
  const now = () => ({
    drafts: (page: PageId) => record.kept(draftOf(page)),
    busy: tutor.busy(),
    trouble: tutor.trouble,
    notice: notice(record),
  });
  const event = (page: PageId, id: string = randomUUID()) => ({
    id,
    at: new Date().toISOString(),
    day: day(),
    ...place(page),
  });
  /** The page as he sees it: the question in front of him, and whether the tutor should begin. */
  const see = (page: PageId) => {
    const all = read(record.events(), day());
    const rows = todays(all.items, day());
    const item = all.all.find((x) => x.key === page);
    return { open: item && reveal(item, rows), begin: !!item && wants(item, rows) };
  };
  /** The question he is answering. One he can already read counts, though its reply is not saved yet. */
  const asking = (page: PageId) => {
    const { open } = see(page);
    const now = tutor.seen(page);
    if (!now) return open;
    if (!now.body.ask) return open && { ...open, helped: true }; // he has read words about this one
    const { rows } = read(record.events(), day());
    return meaning([...rows.filter((e) => pageOf(e) === page), now]).open;
  };
  const run = (page: PageId) => {
    tutor.start(page);
    changed();
  };

  let first = true;
  const calls: Omit<Chiron, "onChanged" | "onWords" | "onMenu"> = {
    async today() {
      return todayView(record.events(), day(), now());
    },
    page: async (page) => pageView(record.events(), day(), page, now()),
    course: async (id) => courseView(record.events(), day(), id),
    find: async (words) => find(record.events(), day(), words),
    async open(page) {
      if (record.damaged) return;
      if (see(page).begin) record.add({ ...event(page), kind: "start", body: {} });
      tutor.warm(page);
      const next = first && todayView(record.events(), day(), now()).rows[0]?.page;
      if (next) tutor.warm(next); // the window opens Home once Today is on screen
      first = false;
      run(page);
    },
    async say(id, page, text, how = {}) {
      const open = asking(page);
      const body = { text, ...how, on: open?.id, helped: open?.helped };
      record.send({ ...event(page, id), kind: "said", body });
      run(page);
    },
    async hint(page) {
      const { open } = see(page);
      if (!open || tutor.busy().has(page)) return;
      record.add({ ...event(page), kind: "hint", body: { on: open.id } });
      run(page);
    },
    stop: (page) => tutor.stop(page),
    retry: async (page) => run(page),
    draft: (page, text) => record.keep(draftOf(page), text || null),
    async restore() {
      record.restore();
      changed();
    },
  };
  for (const [name, call] of Object.entries(calls))
    ipcMain.handle(name, (_, ...args) => (call as (...args: unknown[]) => unknown)(...args));

  const browse = (url: string) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
  };
  function show() {
    if (win) return win.show();
    const bounds: Partial<Rectangle> = JSON.parse(record.kept("bounds") ?? "{}");
    const made = new BrowserWindow({
      width: 1512,
      height: 949,
      minWidth: 1080, // the text column beside the widest sidebar
      minHeight: 600,
      ...bounds,
      show: false,
      backgroundColor: "#16171a",
      titleBarStyle: "hiddenInset",
      trafficLightPosition: { x: 16, y: 19 },
      webPreferences: {
        preload: join(import.meta.dirname, "../src/preload.cjs"),
        contextIsolation: true,
        sandbox: true,
      },
    });
    win = made;
    made.once("ready-to-show", () => made.show());
    made.on("close", () => record.keep("bounds", JSON.stringify(made.getNormalBounds())));
    made.on("closed", () => {
      win = undefined;
    });
    made.webContents.on("will-navigate", (e) => {
      e.preventDefault();
      browse(e.url);
    });
    made.webContents.setWindowOpenHandler(({ url }) => {
      browse(url);
      return { action: "deny" };
    });
    made.loadFile(join(import.meta.dirname, "window/index.html"));
  }

  const item = (label: string, key: string, name: "new" | "find" | "fold") => ({
    label,
    accelerator: `Command+${key}`,
    click: () => (win ? tell("menu", name) : show()),
  });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: "appMenu" },
      { role: "editMenu" },
      {
        label: "View",
        submenu: [
          item("New", "N", "new"),
          item("Find", "K", "find"),
          item("Sidebar", "B", "fold"),
          { type: "separator" },
          { role: "resetZoom" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          { type: "separator" },
          { role: "togglefullscreen" },
        ],
      },
      { role: "window", submenu: [{ role: "minimize" }, { role: "zoom" }, { role: "close" }] },
    ]),
  );

  let shown = day();
  const wake = () => {
    if (shown === day()) return;
    shown = day();
    changed();
  };
  powerMonitor.on("resume", wake);
  app.on("browser-window-focus", wake);
  app.on("activate", show);
  app.on("second-instance", show);
  app.on("window-all-closed", () => {}); // a closed window stops no reply; the Dock opens it again
  app.on("will-quit", () => {
    tutor.quit();
    record.copy();
    record.close();
  });
  // All of it is saved. Chromium can take minutes to leave a busy Mac, and until then the Dock opens nothing.
  app.on("quit", () => process.kill(process.pid, "SIGKILL"));
  show();
}
