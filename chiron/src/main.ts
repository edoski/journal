// The app: one window over one record and one tutor. This file only connects them.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  type MenuItemConstructorOptions,
  Notification,
  nativeTheme,
  powerMonitor,
  protocol,
  type Rectangle,
  shell,
} from "electron";
import type { Chiron, PageId } from "./api.ts";
import { draftOf, movedOf, openRecord, photosOf, today } from "./core/log.ts";
import { page as meaning, pageOf, part, place } from "./core/page.ts";
import { read, reveal, today as todays, wants } from "./core/review.ts";
import { courseView, find, notice, pageView, todayView } from "./core/views.ts";
import { addPhoto, photoFile } from "./photos.ts";
import { accounts, DEFAULT } from "./tutor/claude.ts";
import { createReader } from "./tutor/maps.ts";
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
  const changed = () => {
    tell("changed");
    reader.go();
  };
  const account = () => record.kept("account");
  const own = { record, day, changed, claude: env.CHIRON_CLAUDE, account, home };
  const reader = createReader({
    ...own,
    busy: () => tutor.busy().size > 0,
    renew: (course) => tutor.renew(course),
    ready(line) {
      if (win?.isFocused()) return;
      const body = line.replace(/\\[()]|\$/g, ""); // it draws no maths
      new Notification({ title: "Chiron", body }).on("click", show).show();
    },
  });
  const tutor = createTutor({ ...own, words: (w) => tell("words", w), more: reader.more });
  const photos = (page: PageId): string[] => JSON.parse(record.kept(photosOf(page)) ?? "[]");
  const keepPhotos = (page: PageId, ids: string[]) => {
    record.keep(photosOf(page), ids.length ? JSON.stringify(ids) : null);
    changed();
  };
  const now = () => ({
    drafts: (page: PageId) => record.kept(draftOf(page)),
    photos,
    moved: (page: PageId) => record.kept(movedOf(page)),
    busy: tutor.busy(),
    trouble: tutor.trouble,
    notice: (!record.damaged && reader.notice()) || notice(record),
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
    const rows = todays(all, day());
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
  /** Where a page is now: a change typed on Home may have merged its topic into another under him. */
  const here = (id: PageId) => {
    const { course, page } = place(id);
    return pageOf({ course, page: part(read(record.events(), day()).maps.get(course), page) });
  };
  const run = (page: PageId) => {
    tutor.start(here(page));
    changed();
  };

  let first = true;
  const calls: Omit<Chiron, "folder" | "onChanged" | "onWords" | "onMenu"> = {
    async today() {
      return todayView(record.events(), day(), now());
    },
    page: async (page) => pageView(record.events(), day(), here(page), now()),
    course: async (id) => courseView(record.events(), day(), id, now()),
    find: async (words) => find(record.events(), day(), words),
    async open(asked) {
      if (record.damaged) return;
      const page = here(asked);
      if (see(page).begin) record.add({ ...event(page), kind: "start", body: {} });
      tutor.warm(page);
      const next = first && todayView(record.events(), day(), now()).rows[0]?.page;
      if (next) tutor.warm(next); // the window opens Home once Today is on screen
      first = false;
      run(page);
    },
    async say(id, page, text, how = {}) {
      const open = asking(page);
      const sent = photos(page);
      if (!text && !sent.length) return;
      const own = { on: open?.id, helped: open?.helped };
      const body = { text, ...how, ...own, ...(sent.length && { photos: sent }) };
      record.add({ ...event(page, id), kind: "said", body });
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
    draft(page, text, took) {
      if (here(page) !== page) return; // what he wrote there has moved
      record.keep(draftOf(page), text || null);
      if (took) record.keep(movedOf(page), null);
    },
    async photo(page, files) {
      let failed: unknown;
      for (const file of files)
        try {
          const id = await addPhoto(home, file);
          keepPhotos(here(page), [...photos(here(page)), id]);
        } catch (e) {
          failed = e;
        }
      if (failed) throw failed;
    },
    async discard(page, photo) {
      const all = photos(page);
      if (!all.includes(photo)) return; // sent meanwhile, so it is part of the record
      keepPhotos(page, all.toSpliced(all.indexOf(photo), 1));
      rmSync(photoFile(home, photo), { force: true });
    },
    async heed(how, id = "") {
      if (record.damaged) record.restore();
      else reader[how](id);
      changed();
    },
  };
  ipcMain.handle("folder", async (_, ...dropped: string[]) => {
    const from = { properties: ["openDirectory" as const] };
    const all = dropped.length ? dropped : (await dialog.showOpenDialog(win!, from)).filePaths;
    const paths = all.filter(Boolean); // a picture out of a web page has none
    if (!record.damaged) for (const path of paths) void reader.begin(path);
    return !!paths.length;
  });
  for (const [name, call] of Object.entries(calls))
    ipcMain.handle(name, (_, ...args) => (call as (...args: unknown[]) => unknown)(...args));

  // The window's one way to a file: photo:<id>.
  protocol.handle(
    "photo",
    ({ url }) => new Response(readFileSync(photoFile(home, new URL(url).pathname))),
  );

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
  /** T3 Code's accounts, by its names. A tick is on the one in use, and on none if that has gone. */
  const listed = (): MenuItemConstructorOptions[] => {
    const all = accounts();
    if (!all?.length)
      return [{ label: `${all ? "No" : "Can’t read the"} accounts in T3 Code`, enabled: false }];
    return all.map(({ id, name }) => ({
      label: name,
      type: "checkbox",
      checked: id === (record.kept("account") ?? DEFAULT),
      click() {
        record.keep("account", id);
        tutor.renew();
        menu();
      },
    }));
  };
  const menu = () =>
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
        { label: "Account", submenu: listed() },
        { role: "window", submenu: [{ role: "minimize" }, { role: "zoom" }, { role: "close" }] },
      ]),
    );
  menu();
  app.on("did-become-active", menu); // he is back from T3 Code, and only now can the menu be opened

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
    reader.quit();
    record.copy();
    record.close();
  });
  // All of it is saved. Chromium can take minutes to leave a busy Mac, and until then the Dock opens nothing.
  app.on("quit", () => process.kill(process.pid, "SIGKILL"));
  show();
  reader.act(); // he quit while it was reading
}
