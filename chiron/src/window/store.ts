// What the window knows: main's last answer, where he is, and the reply as it arrives.
import { useSyncExternalStore } from "react";
import type { Course, Page, PageId, Row, Today, Turn, Words } from "../api.ts";

type Place =
  { at: "home" } | { at: "page"; page: PageId } | { at: "course"; course: string; topic?: PageId }; // topic: open on its arc
type Screen =
  { at: "home" } | { at: "page"; page: Page } | { at: "course"; course: Course; topic?: PageId };
export interface State {
  today: Today;
  held: Row[]; // the sidebar's list: it holds still while he is in a lesson
  screen: Screen;
  visit: number; // grows each time he goes somewhere
  words: Record<PageId, Words>; // streamed so far; shown while that turn is live
  writing: boolean; // he is typing an answer, so everything else quiets. The box sets it
  finding: boolean;
  scope?: string; // the course the sidebar is filtered to
  sel: number; // the row Home offers
  seen: Record<PageId, string>; // the last reply he has read on Home and on each course's page
  side: number;
  folded: boolean;
  width: number;
  height: number;
}

const { chiron } = window;
export const courseOf = (page: PageId) => page.slice(0, page.indexOf("/"));

let state: State;
const readers = new Set<() => void>();
export function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  for (const tell of readers) tell();
}
const subscribe = (tell: () => void) => {
  readers.add(tell);
  return () => void readers.delete(tell);
};
export const useStore = <T>(pick: (s: State) => T): T =>
  useSyncExternalStore(subscribe, () => pick(state));

export const fold = () => set({ folded: !state.folded });

let want: Place = { at: "home" };
let moved = true;
let reads = 0;
/** The old screen stays until the new one is here, and only the newest read is shown. */
async function read() {
  const mine = ++reads;
  const to = want;
  const [today, screen] = await Promise.all([
    chiron.today(),
    to.at === "page"
      ? chiron.page(to.page).then((page): Screen => ({ at: "page", page }))
      : to.at === "course"
        ? chiron.course(to.course).then((course): Screen => ({ ...to, course }))
        : to,
  ]);
  if (mine !== reads) return;
  // The topic he was on is now part of another: that page is his.
  if (to.at === "page" && screen.at === "page" && screen.page.page !== to.page)
    return go({ at: "page", page: screen.page.page });
  const words = { ...state?.words };
  const settle = (page: PageId, turns: Turn[]) => {
    if (!turns.some((t) => t.live && t.id === words[page]?.turn)) delete words[page];
  };
  settle("home", today.turns);
  if (screen.at === "page") settle(screen.page.page, screen.page.turns);
  if (screen.at === "course") settle(screen.course.id, screen.course.turns);
  set({
    today,
    screen,
    words,
    ...(moved && { visit: (state?.visit ?? 0) + 1, sel: 0, writing: false }),
    ...((moved || to.at !== "page") && { held: today.rows }),
  });
  moved = false;
}

/** Main reads it, and Home says how far. */
export const folder = async (...dropped: File[]) =>
  (await chiron.folder(...dropped)) && go({ at: "home" });

/** He has moved on from what a finished reading had to say, if it was on this screen. */
export function away() {
  const { screen, today } = state;
  const { over, course, id } = today.notice ?? {};
  if (over && (screen.at === "home" || (screen.at === "course" && screen.course.id === course)))
    chiron.heed("away", id);
}

export function go(to: Place): Promise<void> {
  if (to.at !== "home" || state.screen.at !== "home") away();
  const course = to.at === "page" ? courseOf(to.page) : to.at === "course" ? to.course : undefined;
  readNote();
  set({ finding: false, scope: state.scope === course ? course : undefined });
  want = to;
  moved = true;
  if (to.at !== "course") chiron.open(to.at === "page" ? to.page : "home");
  return read();
}

/** A reply outside the lessons makes way for what comes next once he has moved on from it. */
export function readNote() {
  const { screen, today, seen } = state;
  if (screen.at === "page") return;
  const [page, turns] =
    screen.at === "home" ? ["home", today.turns] : [screen.course.id, screen.course.turns];
  const last = turns.at(-1);
  // One that is still owed has nothing to read yet, and its reply will come under the same id.
  if (last?.say && !last.live && last.id !== seen[page])
    set({ seen: { ...seen, [page]: last.id } });
}

export async function start() {
  state = {
    words: {},
    seen: {},
    writing: false,
    finding: false,
    side: Number(localStorage.getItem("side")) || 256,
    folded: false,
    width: innerWidth,
    height: innerHeight,
  } as State;
  await read();
  new PerformanceObserver((seen, me) => {
    if (!seen.getEntriesByName("first-contentful-paint").length) return;
    me.disconnect();
    chiron.open("home"); // Claude starts once Today is on screen
  }).observe({ type: "paint", buffered: true });
  chiron.onChanged(read);
  chiron.onWords((w) => set({ words: { ...state.words, [w.page]: w } }));
  for (const type of ["dragover", "drop"] as const)
    addEventListener(type, (e) => {
      const { files, types } = e.dataTransfer!;
      if (state.screen.at === "page" || !types.includes("Files")) return; // in a lesson the box takes photos
      e.preventDefault();
      if (type === "drop") folder(...files);
    });
  addEventListener("resize", () => set({ width: innerWidth, height: innerHeight }));
}
