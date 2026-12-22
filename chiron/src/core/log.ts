// The record: one table of things that happened, only ever added to.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pageOf } from "./page.ts";

export type Day = string;
export type Result = "right" | "partial" | "wrong";
export interface Ask {
  topics: string[];
  text: string;
  answer: string;
  predict?: true; // asked before teaching: never counts
}
export interface Mark {
  of: string; // the message it marks
  results: { topic: string; result: Result }[];
  note: string; // one sentence: what he showed, or the first step that broke
  helped?: boolean; // the tutor may add help, never remove it
  guess?: boolean;
  at?: string; // his exact characters, to underline
  again?: string; // why an earlier mark changes
}
export interface Sitting {
  title: string;
  options: Day[];
  confirmed?: Day; // only from his own words
  topics: string[];
  form?: string; // written, five proofs, two hours
  sat?: true; // on its confirmed date, and he has no result yet
  passed?: true; // a failed or missed date is simply removed from options
}
export interface Topic {
  title: string;
  needs: string[];
  refs: { source: string; at?: string }[]; // a page, or words to find in the file
  was?: string[]; // ids of topics merged into this one
  out?: string; // why it is not studied
  extra?: unknown; // whatever an older record held
}
export interface Course {
  title: string;
  folder?: string;
  notes: Record<string, unknown>;
  sources: Record<string, { path: string; title?: string }>;
  topics: Record<string, Topic>;
  chapters: { title: string; topics: string[] }[]; // the study order
  sittings: Record<string, Sitting>;
  archived?: true; // "deleted": hidden, record kept
}
export interface Bodies {
  course: { map: Course; why?: string }; // the whole map, every time
  start: object; // he opened a topic that has no question waiting
  said: {
    text: string;
    photos?: string[];
    sure?: "guess" | "sure";
    on?: string;
    helped?: boolean;
    about?: string;
  };
  hint: { on: string };
  reply: {
    to: string[];
    say: string;
    marks?: Mark[];
    ask?: Ask;
    hint?: true;
    taught?: string;
    done?: true;
    next?: Ask;
    forget?: string[];
  };
  cut: { to: string[]; say: string };
  answer: {
    topics: string[];
    asked: string;
    text: string;
    result: Result;
    helped: boolean;
    guess: boolean;
    note?: string;
  };
}
type Kind = keyof Bodies;
export type Event = {
  [K in Kind]: {
    id: string;
    at: string;
    day: Day;
    course: string;
    page: string;
    kind: K;
    body: Bodies[K];
  };
}[Kind];

export const today = (d = new Date()): Day =>
  [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");

/** Where `kept` holds what he is typing on a page, and the photos with it. */
export const draftOf = (page: string) => `draft/${page}`;
export const photosOf = (page: string) => `photos/${page}`;
/** Words he had not sent on a topic merged into this one, until the box has them. */
export const movedOf = (page: string) => `moved/${page}`;

const VERSION = 1;
const KEPT_COPIES = 30;
const MUST: Record<Kind, string[]> = {
  course: ["map"],
  start: [],
  said: ["text"],
  hint: ["on"],
  reply: ["to", "say"],
  cut: ["to", "say"],
  answer: ["topics", "asked", "text", "result"],
};

export interface Record_ {
  events(): readonly Event[];
  /** The same id again is a retry: nothing is added. What he was writing goes with it, or none of it is done. */
  add(e: Event): boolean;
  kept(key: string): string | undefined;
  keep(key: string, body: string | null): void;
  copy(): void;
  restore(): void;
  close(): void;
  /** Nothing is written while this is set. `day` is the newest good copy's, if there is one. */
  readonly damaged?: { day?: Day };
  readonly unread: readonly string[]; // ids of rows that cannot be read
  readonly uncopied?: string; // why the last copy failed
}

/** Opened for reading only, so a damaged file stays exactly as it was found. */
function inspect(path: string): { version: number; rows: number } | undefined {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(path, { readOnly: true });
    const one = (sql: string) => Object.values(db!.prepare(sql).get()!)[0];
    const version = one("PRAGMA user_version") as number;
    if (version > VERSION) return { version, rows: 0 };
    if (one("PRAGMA integrity_check") !== "ok") return;
    return { version, rows: one("SELECT count(*) FROM event") as number };
  } catch (e) {
    const code = ((e as { errcode?: number }).errcode ?? 0) & 255;
    if ([1, 11, 26].includes(code)) return; // no event table, corrupt, not a database
    throw e;
  } finally {
    db?.close();
  }
}

export function openRecord(dir: string): Record_ {
  const file = join(dir, "record.sqlite3");
  const backups = join(dir, "backups");
  const events: Event[] = [];
  const unread: string[] = [];
  let db: DatabaseSync | undefined;
  let damaged: { day?: Day } | undefined;
  let uncopied: string | undefined;

  const copies = () =>
    readdirSync(backups)
      .filter((f) => /^\d{4}-\d\d-\d\d\.sqlite3$/.test(f))
      .sort()
      .reverse();
  const newest = () => {
    for (const name of copies()) {
      const found = inspect(join(backups, name));
      if (found && found.version <= VERSION) return { name, day: name.slice(0, 10), ...found };
    }
  };
  const live = () => {
    if (!db) throw new Error("The record is damaged. Nothing is written to it.");
    return db;
  };

  function load() {
    const empty = !existsSync(file) || statSync(file).size === 0;
    const found = empty ? undefined : inspect(file);
    if (found && found.version > VERSION)
      throw new Error("This record was written by a newer Chiron. Open it with that one.");
    if (!found && (!empty || copies().length)) {
      damaged = { day: newest()?.day };
      return;
    }
    db = new DatabaseSync(file);
    db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; BEGIN;
      CREATE TABLE IF NOT EXISTS event(n INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, at TEXT NOT NULL,
        day TEXT NOT NULL, course TEXT NOT NULL, page TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS kept(key TEXT PRIMARY KEY, body TEXT NOT NULL) STRICT;
      PRAGMA user_version=${VERSION}; COMMIT;`);
    events.length = unread.length = 0;
    const all = db.prepare("SELECT id,at,day,course,page,kind,body FROM event ORDER BY n").all();
    for (const row of all as Record<string, string>[]) {
      try {
        const body = JSON.parse(row.body!);
        if (!MUST[row.kind as Kind].every((k) => k in body)) throw new Error();
        events.push({ ...row, body } as unknown as Event);
      } catch {
        unread.push(row.id!);
      }
    }
    damaged = undefined;
  }

  /** One checked file per study day, named for the last thing in it. */
  function copy() {
    const day = events.at(-1)?.day;
    if (!db || !day) return;
    const part = join(backups, "part");
    try {
      rmSync(part, { force: true });
      db.prepare("VACUUM INTO ?").run(part);
      const [made, last] = [inspect(part), newest()];
      if (!made) throw new Error("the copy did not pass its check");
      if (last && made.rows < last.rows)
        throw new Error(`the copy from ${last.day} holds more than your record does`);
      renameSync(part, join(backups, `${day}.sqlite3`));
      for (const old of copies().slice(KEPT_COPIES)) rmSync(join(backups, old));
      uncopied = undefined;
    } catch (e) {
      uncopied = (e as Error).message; // his answer is still saved; the window says the copy was not
      rmSync(part, { force: true });
    }
  }

  const kept = (key: string) =>
    db?.prepare("SELECT body FROM kept WHERE key=?").get(key)?.body as string | undefined;
  function keep(key: string, body: string | null) {
    if (body === null) db?.prepare("DELETE FROM kept WHERE key=?").run(key);
    else db?.prepare("INSERT OR REPLACE INTO kept VALUES(?,?)").run(key, body);
  }

  /** What he sent leaves the box. What he has not sent on a topic merged into another goes on there. */
  function clear(e: Event) {
    if (e.kind === "said") for (const at of [draftOf, photosOf]) keep(at(pageOf(e)), null);
    if (e.kind !== "course") return;
    for (const [id, { was = [] }] of Object.entries(e.body.map.topics))
      for (const old of was) {
        const [from, to] = [`${e.course}/${old}`, `${e.course}/${id}`];
        const move = (a: string, b: string, join: (own: string, more: string) => string) => {
          const [own, more] = [kept(b), kept(a)];
          if (more) keep(b, own ? join(own, more) : more);
          keep(a, null);
        };
        for (const at of [draftOf, movedOf]) move(at(from), movedOf(to), (a, b) => `${a}\n${b}`);
        move(photosOf(from), photosOf(to), (a, b) =>
          JSON.stringify([...JSON.parse(a), ...JSON.parse(b)]),
        );
      }
  }

  function add(e: Event): boolean {
    const db = live();
    if (events.length && events.at(-1)!.day < e.day) copy();
    while (unread.includes(e.id)) e = { ...e, id: `${e.id}~` }; // an unreadable row still holds its id
    db.exec("BEGIN IMMEDIATE");
    try {
      const { changes } = db
        .prepare(
          "INSERT INTO event(id,at,day,course,page,kind,body) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
        )
        .run(e.id, e.at, e.day, e.course, e.page, e.kind, JSON.stringify(e.body));
      if (changes) clear(e);
      db.exec("COMMIT");
      if (changes) events.push(e);
      return !!changes;
    } catch (error) {
      if (db.isTransaction) db.exec("ROLLBACK");
      throw error;
    }
  }

  mkdirSync(backups, { recursive: true, mode: 0o700 });
  load();
  return {
    events: () => events,
    add,
    kept,
    keep,
    copy,
    /** The newest good copy takes the record's place. The damaged file is set aside, never deleted. */
    restore() {
      const good = damaged && newest();
      if (!good) return;
      const part = join(dir, "part");
      copyFileSync(join(backups, good.name), part);
      const aside = `${file}.damaged-${Date.now()}`;
      for (const end of ["", "-wal", "-shm"])
        if (existsSync(file + end)) renameSync(file + end, aside + end);
      renameSync(part, file);
      load();
    },
    close() {
      db?.close();
      db = undefined;
    },
    get damaged() {
      return damaged;
    },
    unread,
    get uncopied() {
      return uncopied;
    },
  };
}
