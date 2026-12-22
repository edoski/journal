// What the window may ask of main, and what it gets back. The window decides nothing: every text here
// is finished, except maths and Markdown in the fields marked `md`, which prose.tsx draws.
import type { Day } from "./core/log.ts";

/** A page's address: "course/topic". Home's own page is "home". */
export type PageId = string;

export interface Row {
  page: PageId;
  course: string;
  title: string; // md
  reason: string; // one status: "Due today", "New today", "Stopped halfway"
  started: boolean;
  live?: true; // the tutor is writing there: a dot in place of the reason
}
interface Waiting {
  page: PageId;
  course: string;
  title: string; // md
  back: string; // "11 Nov"
}
export interface Today {
  heading: string;
  rows: Row[]; // one per course: what needs him now, in order
  done: Waiting[]; // finished today
  waiting: Waiting[]; // everything taught that is not due, soonest first
  courses: { id: string; title: string; tile: string }[]; // tile: two letters
  next?: { page: PageId; title: string }; // the list is done: what he can go on with
  after?: string; // "Tomorrow: a Linear Algebra review."
  draft: string;
  turns: Turn[]; // today's exchanges typed on Home; the last one shows
  trouble?: string;
  notice?: { text: string; act?: "restore" };
}
export interface His {
  id: string;
  text: string; // plain, exactly as he typed it
  mark?: { text: string; miss?: true; at?: string }; // "Right, a guess"; at: his characters to underline
}
/** What he sent and the reply it got. The tutor is writing while `live`. */
export interface Turn {
  id: string;
  stamp?: string; // the day, when this turn is the first of a new one
  asked?: string; // md: the question he answered, once he has, or while his answer waits for its reply
  hint?: string; // md: the hint he had in front of him
  his: His[];
  say: string; // md
  live?: true;
}
export interface Page {
  page: PageId;
  course: { id: string; title: string };
  title: string; // md
  turns: Turn[];
  waits: His[]; // sent while a reply was on its way: the next turn answers them
  /** Always last, above the box. `stamp`: today, when all above it is from before; `hinting`: its hint is on the way. */
  open?: { id: string; text: string; stamp?: string; hint?: string; hinting?: true }; // text, hint: md
  canHint: boolean;
  closed?: { back?: string }; // finished for today, back on "Tuesday 5 January"
  next?: { page: PageId; title: string }; // after it closed
  draft: string;
  trouble?: string; // "Claude is at its limit until 17:40. Your answer is saved. Return tries again."
}
export interface Topic {
  page: PageId;
  title: string; // md
  needs: PageId[];
  arc: number;
  state: 0 | 1 | 2; // not started, learning, can do alone
  here: boolean;
  fact?: string; // "Back 11 November", "Due today"
}
export interface Course {
  id: string;
  title: string;
  arcs: string[]; // titles, in study order
  topics: Topic[]; // in study order
}
/** The reply as it arrives, whole sentences at a time. `ask` never comes with its answer. */
export interface Words {
  page: PageId;
  turn: string;
  marks: Record<string, NonNullable<His["mark"]>>; // by his message
  say: string; // md, so far
  ask?: string; // md, so far
}
export interface Hit {
  title: string; // md
  fact: string;
  page?: PageId;
  course?: string;
}

export interface Chiron {
  today(): Promise<Today>;
  page(page: PageId): Promise<Page>;
  course(id: string): Promise<Course>;
  find(words: string): Promise<Hit[]>; // topics, courses and words inside pages; at most seven

  /** He is on this page now. Starts the tutor when something is owed, due or new. */
  open(page: PageId): Promise<void>;
  /** Resolves once his words are on disk. The same id twice is one message. */
  say(
    id: string,
    page: PageId,
    text: string,
    how?: { sure?: "guess" | "sure"; about?: string },
  ): Promise<void>;
  hint(page: PageId): Promise<void>;
  stop(page: PageId): Promise<void>;
  retry(page: PageId): Promise<void>;
  draft(page: PageId, text: string): void;
  restore(): Promise<void>;

  onChanged(then: () => void): () => void; // the record changed: read again
  onWords(then: (words: Words) => void): () => void;
  onMenu(then: (item: "new" | "find" | "fold") => void): () => void;
}
declare global {
  interface Window {
    chiron: Chiron;
  }
}

export type { Day };
