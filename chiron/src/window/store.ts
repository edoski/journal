// What the window knows: main's last answer, and where he is.
import { useSyncExternalStore } from "react";
import type { Course, Desk, Page, PageId, Row, Today } from "../api.ts";

export interface State {
  today: Today;
  page?: Page; // the lesson he is in
  course?: Course; // or the course. Neither is Home
  topic?: PageId; // the course is open on its arc
  held: Row[]; // the sidebar's list: it holds still while he is in a lesson
  visit: number; // grows each time he goes somewhere
  writing: boolean; // he is typing an answer, so everything else quiets. The box sets it
  finding: boolean;
  scope?: string; // the course the sidebar is filtered to
  sel: number; // the row Home offers
  seen: Record<PageId, string>; // the last reply he has read on Home and on each course's page
  side: number;
  folded: boolean;
}

const { chiron } = window;
export const courseOf = (page: PageId) => page.split("/")[0]!;

let state = {
  visit: 0,
  seen: {},
  writing: false,
  finding: false,
  side: Number(localStorage.getItem("side")) || 256,
  folded: false,
} as State; // the rest comes with the first read
const readers = new Set<() => void>();
export function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  for (const tell of readers) tell();
}
const subscribe = (tell: () => void) => {
  readers.add(tell);
  return () => void readers.delete(tell);
};
export const useStore = () => useSyncExternalStore(subscribe, () => state);
/** The screen he is on. */
export const here = ({ page, course, today }: State): Desk => page ?? course ?? today;

export const fold = () => set({ folded: !state.folded });

let want: { page: PageId; topic?: PageId } = { page: "home" };
let moved = true;
let [reads, newest] = [0, 0];
/** The old screen stays until the new one is here, and nothing older than what is on it is shown. */
async function read() {
  const mine = ++reads;
  const to = want;
  const lesson = to.page.includes("/");
  const [today, page, course] = await Promise.all([
    chiron.today(),
    lesson ? chiron.page(to.page) : undefined,
    lesson || to.page === "home" ? undefined : chiron.course(to.page),
  ]);
  if (to !== want || mine < newest) return;
  newest = mine;
  // The topic he was on is now part of another: that page is his.
  if (page && page.page !== to.page) return go(page.page);
  set({
    today,
    page,
    course,
    topic: to.topic,
    ...(moved && { visit: state.visit + 1, sel: 0, writing: false }),
    ...((moved || !page) && { held: today.rows }),
  });
  moved = false;
}

/** Main reads it, and Home says how far. */
export const folder = async (...dropped: File[]) => (await chiron.folder(...dropped)) && go("home");

/** He has moved on from what a finished reading had to say, if it was on this screen. */
export function away() {
  const { page, course, today } = state;
  const { over, course: about, id } = today.notice ?? {};
  if (over && !page && (!course || course.page === about)) chiron.heed("away", id);
}

/** `topic`: the course's page opens on its arc. */
export function go(page: PageId, topic?: PageId): Promise<void> {
  const course = courseOf(page);
  if (page !== "home" || here(state).page !== "home") away(); // from Home to Home he stays
  readNote();
  set({ finding: false, scope: state.scope === course ? course : undefined });
  want = { page, topic };
  moved = true;
  if (page === "home" || page.includes("/")) chiron.open(page); // a course's own, once he writes there
  return read();
}

/** A reply outside the lessons makes way for what comes next once he has moved on from it. */
export function readNote() {
  const { page, turns } = here(state);
  const last = turns.at(-1);
  // One that is still owed has nothing to read yet, and its reply will come under the same id.
  if (!state.page && last?.say && !last.live && last.id !== state.seen[page])
    set({ seen: { ...state.seen, [page]: last.id } });
}

export async function start() {
  await read();
  new PerformanceObserver((seen, me) => {
    if (!seen.getEntriesByName("first-contentful-paint").length) return;
    me.disconnect();
    chiron.open("home"); // Claude starts once Today is on screen
  }).observe({ type: "paint", buffered: true });
  chiron.onChanged(read);
  addEventListener("resize", () => set({})); // the course is drawn to the window's size
}
