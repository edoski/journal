// What the window may ask of main, and what it gets back. The window decides nothing: every text here
// is finished, except maths and Markdown in the fields marked `md`, which prose.tsx draws.
/** A page's address: "course/topic". Home's own page is "home", and a course's own page is its id alone. */
export type PageId = string;

export interface Row {
  page: PageId;
  course: string;
  title: string; // md
  reason: string; // one status: "Due today", "New today", "Your turn"
  kind: "turn" | "due" | "new"; // the sign beside it
  live?: true; // the tutor is writing there: a dot in place of the reason
}
interface Waiting {
  page: PageId;
  title: string; // md
  back: string; // "11 Nov"
}
export interface Named {
  id: string;
  title: string;
  tile: string; // two letters
  count: string; // "12 of 40": the topics he can do alone
  ring: [number, number]; // of the way round, from 0 to 1: those, and with them the ones he is learning
  exam?: string; // "8 Feb", or "8 Feb?" until he confirms it
  finished?: true; // every exam of it is passed
}
/** What the app itself has to say. */
export interface Notice {
  text: string; // md
  act?: "heed" | "open"; // what a click does, and Return: `heed`, or its course opens
  course?: string; // the one it is about
  id?: string; // the reading it tells of: a click beside it stops that one
  over?: boolean; // it has ended: this goes once he has moved on, or with Escape
}
export interface Today extends Desk {
  date: string; // "Monday 4 January"
  heading: string;
  rows: Row[]; // one per course: what needs him now, in order
  waiting: Waiting[]; // everything taught that is not due, soonest first
  courses: Named[]; // the nearest exam first
  next?: Row; // the list is done: what he can go on with
  after?: string; // "Tomorrow: a Linear Algebra review."
  asks?: string; // about an exam whose day has passed: Home's box answers it
  notice?: Notice;
}
export interface His {
  id: string;
  text: string; // plain, exactly as he typed it; empty when he sent only photos
  photos?: string[]; // ids
  asks?: true; // it is never marked
  mark?: { text: string; miss?: true; at?: string }; // "Right, a guess"; at: his characters to underline
}
/** What he sent and the reply it got. The tutor is writing while `live`. */
export interface Turn {
  id: string;
  stamp?: string; // the day, when this turn is the first of a new one
  asked?: string; // md: the question he answered, once he has, or while his answer waits for its reply
  hint?: string; // md: the hint he had in front of him
  his: His[];
  say: string; // md, in whole sentences while `live`
  ask?: string; // md: the next question so far, while `live`. It never comes with its answer
  live?: true;
}
/** Where he writes. On Home and on a course's own page `turns` are today's, and the last one shows. */
export interface Desk {
  page: PageId;
  draft: string;
  turns: Turn[];
  trouble?: string; // "Claude is at its limit until 17:40. Your answer is saved. Return tries again."
}
export interface Page extends Desk {
  course: string;
  title: string; // md
  waits: His[]; // sent while a reply was on its way: the next turn answers them
  /** Always last, above the box. `stamp`: today, when all above it is from before; `hinting`: a hint on its way, so far. */
  open?: { text: string; stamp?: string; hint?: string; hinting?: string }; // all but stamp: md
  canHint: boolean;
  closed?: { back?: string }; // finished for today: "This comes back on Tuesday 5 January."
  next?: Row; // after it closed
  moved?: string; // what he was writing on a topic now merged into this one: the box takes it in
  photos: string[]; // ids: added to the draft, and his until he sends
}
export interface Topic {
  page: PageId;
  title: string; // md
  needs: PageId[]; // one he left out may be among them, and is not in the list
  arc: number;
  state: 0 | 1 | 2; // not started, learning, can do alone
  here: boolean;
  fact?: string; // "Back 11 November", "Due today", "Not due before the exam"
}
export interface Course extends Desk {
  is: Named;
  facts: string[]; // "12 of 40 topics solid", "5 learning"
  now?: Row; // what he does here next
  exams: string[]; // a line each: "Exam 8 or 22 February, not confirmed"; "No exam date" when there is none
  short: string[]; // md: "At this pace 3 topics won’t fit before 8 February: …"
  arcs: string[]; // titles, in study order
  topics: Topic[]; // in study order
}
export interface Hit {
  title: string; // md
  fact: string;
  page: PageId;
}

export interface How {
  sure?: "guess" | "sure";
  asks?: true | "how";
  about?: string;
}
export interface Chiron {
  today(): Promise<Today>;
  page(page: PageId): Promise<Page>;
  course(id: string): Promise<Course>;
  find(words: string): Promise<Hit[]>; // topics, courses and words inside pages; at most seven

  /** He is on this page now. Starts the tutor when something is owed, due or new. */
  open(page: PageId): Promise<void>;
  /**
   * Resolves once his words are on disk, with the photos in the draft. The same id twice is one message.
   * `asks`: he only asks, so it is never marked; "how": he is shown, so his next answer had help. `about`: the message whose mark he disputes, or, of a course's
   * exam lines, the one he wrote on.
   */
  say(id: string, page: PageId, text: string, how?: How): Promise<void>;
  hint(page: PageId): Promise<void>;
  stop(page: PageId): Promise<void>;
  retry(page: PageId): Promise<void>;
  draft(page: PageId, text: string, took?: true): void; // took: with what `moved` held
  /** Into the draft, in this order, once each is on disk. Fails when one of them is not a picture. */
  photo(page: PageId, files: Uint8Array[]): Promise<void>;
  /** Out of the draft, and off the disk. */
  discard(page: PageId, photo: string): Promise<void>;

  /** Reads a course from a folder, or what is new in one he has: Home's notice says how far. False: he chose none. */
  folder(...dropped: File[]): Promise<boolean>; // without one, the Mac's own panel asks
  /** Does what Home's notice offers, stops the reading it tells of, or puts away the line of one that is over. */
  heed(how: "act" | "stop" | "away", id?: string): Promise<void>;

  onChanged(then: () => void): () => void; // the record changed, or a reply grew: read again
  onMenu(then: (item: "new" | "find" | "fold" | "keys") => void): () => void;
}
declare global {
  interface Window {
    chiron: Chiron;
  }
}
