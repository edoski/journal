// One turn of the tutor. A process is only working memory: what it needs is in the record, so any can be dropped.
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import type { PageId } from "../api.ts";
import { apply, type Patch, patch, told } from "../core/course.ts";
import type { Course, Day, Event } from "../core/log.ts";
import { marked, place, turnId } from "../core/page.ts";
import { read } from "../core/review.ts";
import type { Words } from "../core/views.ts";
import { courses, home, names, news, opening, photos } from "./brief.ts";
import {
  type App,
  empty,
  ended,
  heard,
  launch,
  lost,
  others,
  trouble,
  type Why,
} from "./claude.ts";
import { badMarks, line, type Reply, refusals, reply, unclaimed } from "./tools.ts";
import { mended, type Shown, shown } from "./words.ts";

const KEPT = 3; // live processes: his page, the one before it, and Home or the next row
const FILES = ["Read", "Grep", "Glob"]; // where he keeps a course's sources, and nowhere else
const WEB = ["WebSearch", "WebFetch"];
const NOTHING: Shown = { marks: [], say: "" }; // this very object, until he can read something of the reply
const isLesson = (page: PageId) => page.includes("/"); // not Home, nor a course's own page
const CHANGE = `Changes a course he told you about. Send only what changes; all else stays.
Only what he said, never a guess: if his words fit two courses, exams, topics or dates, even when one seems likelier, or that date has passed, ask him instead.
A date he states is confirmed; "maybe", or two dates, is not. A day without its month is in the month of the date it replaces, else the next one ahead.`;

/** The Claude of one page. */
interface Live extends ReturnType<typeof launch> {
  page: PageId;
  day: Day; // it was started on; "" once what it was told is old
  fresh: boolean; // it has not been told about the page
  courses?: string; // as Home last told them
  busy?: boolean; // it takes no message until it has ended the last one
  turn?: Turn; // until its reply is saved
}
interface Turn {
  page: PageId;
  day: Day;
  to: string[]; // fixed as it starts: what it answers, and the reply's id
  rows: readonly Event[]; // the page as it starts
  changed: string; // what was saved for these messages, in the app's words
  more?: string; // and what is new in a folder
  shown: Shown; // what he can read of the reply so far
  why: Why;
  refused?: true;
  failed?: boolean; // the last change was refused
}

export function createTutor(
  x: App & {
    record: { events(): readonly Event[]; add(e: Event): boolean };
    more?(course: string): Promise<string>; // reads what is new in its folder: the line he reads
  },
) {
  const lives = new Map<PageId, Live>(); // the page he opened last is last
  const troubles = new Map<PageId, string>();
  const now = () => read(x.record.events(), x.day());
  const courseOf = (page: PageId) => now().maps.get(place(page).course); // Home has none

  function add(turn: Turn, id: string, own: Pick<Event, "kind" | "body">, page = turn.page) {
    const at = new Date().toISOString();
    try {
      return x.record.add({ ...own, id, at, day: turn.day, ...place(page) } as Event);
    } catch {
      return false; // a full disk: his message is still owed, and the trouble line says so
    }
  }

  /** From the record, so that a turn that died after its change neither hides it nor makes it twice. */
  function changes(to: readonly string[]): string {
    const maps = new Map<string, Course>();
    const own = new Map<string, [Course, Course]>(); // before the first change and after the last
    for (const { id, course, kind, body } of x.record.events()) {
      if (kind !== "course") continue;
      if (id.startsWith(`${turnId(to)}/`))
        own.set(course, [own.get(course)?.[0] ?? maps.get(course)!, body.map]);
      maps.set(course, body.map);
    }
    return [...own.values()].map(([before, after]) => told(before, after)).join(" ");
  }

  function open(page: PageId): Live {
    const course = courseOf(page);
    const cwd = [course?.folder, empty(x)].find((dir) => dir && existsSync(dir))!;
    const dirs = Object.values(course?.sources ?? {}).map((s) => dirname(resolve(cwd, s.path)));
    const save = async (r: object) => finish(live, r as Reply);
    const about = "The one thing he sees. Ends your turn.";
    const tools = [
      isLesson(page) ? tool("reply", about, reply, save) : tool("reply", about, line, save),
      tool("course", CHANGE, patch, async (p) => change(live, p as Patch)),
    ];
    const own = launch(x, isLesson(page) ? "tutor.md" : "home.md", {
      cwd,
      effort: "high",
      tools: isLesson(page) ? [...FILES, ...WEB] : [],
      allowedTools: [...WEB, "mcp__app__reply", "mcp__app__course"],
      additionalDirectories: [...new Set(dirs)].filter((dir) => existsSync(dir)),
      mcpServers: { app: createSdkMcpServer({ name: "app", tools, alwaysLoad: true }) },
      includePartialMessages: true,
    });
    const live: Live = { ...own, page, day: x.day(), fresh: true };
    void listen(live);
    return live;
  }

  async function listen(live: Live) {
    let json: string | undefined; // the reply, while it is being written
    try {
      for await (const m of live.run) {
        const { turn } = live;
        if (turn) turn.why = heard(m, turn.why);
        if (live.busy && ended(m)) end(live);
        if (m.type !== "stream_event") continue;
        const e = m.event;
        if (e.type === "content_block_start") {
          const { content_block: block } = e;
          json = block.type === "tool_use" && block.name.endsWith("reply") ? "" : undefined;
        } else if (e.type === "content_block_delta" && e.delta.type === "input_json_delta") {
          if (json !== undefined) json += e.delta.partial_json;
          if (json && turn && !turn.refused) show(turn, json);
        }
      }
    } catch {
      // It said why before it died, or it was closed.
    }
    if (lives.get(live.page) !== live) return; // closed
    lives.delete(live.page);
    if (live.busy) end(live);
  }

  /** What he can read of the reply so far, as the saved one will be read: nothing he sees changes when it lands. */
  const unsaved = ({ to, shown }: Turn) =>
    ({ id: turnId(to), kind: "reply", body: { to, ...shown } }) as Event & { kind: "reply" };

  /** Marks are checked before he sees them. The words stay unsaved, and may still be replaced. */
  function show(turn: Turn, json: string) {
    const all = shown(json);
    if (!all) return;
    const marks = all.marks.map((m) => ({ ...m, of: names(turn.rows).long(m.of) }));
    const words = {
      ...all,
      say: honest(turn, all),
      marks: badMarks(marks, turn.to, turn.rows).length ? [] : marks,
    };
    if (JSON.stringify(words) === JSON.stringify(turn.shown)) return;
    turn.shown = words;
    x.changed();
  }

  /**
   * The tutor's words, without a change it only claims. In a lesson signs change and rows are swapped, so there it is
   * looked for only when a change was asked for and none was saved.
   */
  const honest = (turn: Turn, r: { say: string; change?: boolean }) =>
    isLesson(turn.page) && !turn.failed && (!r.change || turn.changed)
      ? r.say.trim()
      : unclaimed(r.say);

  /** What he reads: first what was changed, or that nothing was, which only the app says. */
  function tell(turn: Turn, r: { say: string; change?: boolean }) {
    const fact = turn.changed || ((turn.failed || r.change) && "Nothing was changed.");
    return [fact, r.say].filter(Boolean).join(isLesson(turn.page) ? "\n\n" : " ");
  }

  /** What a tool says back. It ends the turn, unless `how` says something else. */
  const answer = (text: string, how: object = { _meta: { "claude/endTurn": true } }) => ({
    content: [{ type: "text" as const, text }],
    ...how,
  });

  /** Applied to the course as it is at this moment, checked, and saved whole. */
  async function change({ turn }: Live, { read: more, ...p }: Patch) {
    if (!turn) return answer("This turn is over.");
    const edits = Object.keys(p).length > 2; // more than its course and why
    if (!more || edits)
      try {
        const events = x.record.events();
        const map = apply(events, x.day(), p);
        const gone = Object.values(map.topics).flatMap((t) => t.was ?? []);
        if (gone.some((t) => lives.get(`${p.course}/${t}`)?.busy))
          throw new Error("he is on that topic’s page, so merge the other topic into it");
        const id = `${turnId(turn.to)}/${events.length}`;
        if (!add(turn, id, { kind: "course", body: { map, why: p.why } }, p.course))
          throw new Error("the disk is full");
        turn.failed = false;
        renew(p.course);
      } catch (e) {
        const again = turn.failed
          ? "Do not try again: tell him"
          : "Correct only that and send it again";
        turn.failed = true;
        return answer(`Not saved: ${(e as Error).message}. ${again}.`, { isError: true });
      }
    if (more) turn.more = await x.more?.(p.course);
    turn.changed = [changes(turn.to), turn.more].filter(Boolean).join(" ");
    x.changed();
    return answer(
      `Saved. He will read: "${turn.changed}" Now \`reply\`. Leave \`say\` empty, unless part of his message is still unanswered.`,
      {},
    );
  }

  function finish(live: Live, { change, ...raw }: Reply & { change?: boolean }) {
    const { page, turn } = live;
    if (!turn) return answer("This turn is over.");
    const { long, hide } = names(turn.rows);
    const read: Reply = mended({
      ...raw,
      marks: (raw.marks ?? []).map((m) => ({ ...m, of: long(m.of) })),
      ...(raw.forget && { forget: raw.forget.map(long) }),
    });
    const own = honest(turn, { say: read.say, change });
    const claims = !turn.changed && own !== read.say.trim();
    const r = { ...read, say: tell(turn, { say: own, change: change || claims }) };
    const topics = new Set(Object.keys(courseOf(page)?.topics ?? {}));
    const bad = refusals(r, turn.to, turn.rows, topics);
    if (claims && !turn.refused)
      bad.push(
        "no change was saved, so do not say that one was: call `course` first, or leave it out",
      );
    if (bad.length && !turn.refused) {
      turn.refused = true;
      const why = hide(bad.join("; "));
      const again = `Not saved: ${why}. Send the whole reply again, with only that corrected.`;
      return answer(again, { isError: true });
    }
    const body = { ...r, to: turn.to };
    if (bad.length || !add(turn, turnId(turn.to), { kind: "reply", body }))
      return answer("Not saved.");
    live.turn = undefined;
    x.changed();
    return answer("Saved.");
  }

  /** It takes messages again. Saved, it goes on with what he sent meanwhile; unsaved, it leaves one line and waits. */
  function end(live: Live) {
    const { page, turn } = live;
    if (turn) {
      close(live);
      return fail(turn, turn.why);
    }
    live.busy = false;
    start(page);
  }

  function fail({ page, rows, to }: Pick<Turn, "page" | "rows" | "to">, why: Why) {
    const said = rows.some((e) => e.kind === "said" && to.includes(e.id));
    troubles.set(page, [changes(to), trouble(why, said, others(x))].filter(Boolean).join(" "));
    x.changed();
  }

  /** What he had read of a reply that is not saved is kept, and counts as help; what it was answering stays owed. */
  function close(live: Live) {
    const { page, turn } = live;
    if (turn) {
      const { to, shown } = turn;
      const say = [shown.say, shown.ask?.text].filter(Boolean).join("\n\n");
      if (say) add(turn, `cut:${to[0]}:${Date.now()}`, { kind: "cut", body: { to, say } });
    }
    live.turn = undefined;
    live.busy = false; // whatever it still says ends nothing
    live.run.close();
    lives.delete(page);
  }

  // He picked another account, or this course changed: its tutors know the old one, and a merge renames his messages.
  // The next turn on each page starts from the record.
  function renew(course?: string) {
    for (const live of lives.values())
      if (!course || (isLesson(live.page) && place(live.page).course === course)) live.day = "";
  }

  /** He is on this page, or about to be. Nothing comes back when Claude could not even be started. */
  function warm(page: PageId): Live | undefined {
    const old = lives.get(page);
    if (old && !old.busy && old.day !== x.day()) close(old);
    try {
      const live = lives.get(page) ?? open(page);
      lives.delete(page);
      lives.set(page, live);
      for (const other of [...lives.values()].slice(0, -KEPT)) if (!other.busy) close(other);
      return live;
    } catch {
      return undefined;
    }
  }

  function start(page: PageId) {
    if (lives.get(page)?.busy) return;
    const { rows, owed: to } = now().page(page);
    if (!to.length) return;
    const away = lost(x.account?.());
    const live = away ? undefined : warm(page);
    if (!live) return fail({ page, rows, to }, away ?? { is: "stopped" });
    const turn: Turn = {
      page,
      day: x.day(),
      to,
      rows,
      changed: changes(to),
      shown: NOTHING,
      why: { is: "stopped" },
    };
    live.turn = turn;
    live.busy = true;
    troubles.delete(page);
    x.changed();
    void ask(live, turn).catch(() => live.turn === turn && end(live));
  }

  async function ask(live: Live, { page, day, to, rows, changed }: Turn) {
    const events = x.record.events();
    const all = isLesson(page) ? undefined : courses(events, day, page);
    const parts = all
      ? [all !== live.courses && all, home(events, day, page, to)]
      : [live.fresh ? await opening(events, day, page, to) : news(rows, to, day)];
    if (changed) parts.push(`Already done for this, and not to be done again: ${changed}`);
    if (lives.get(page) !== live) return; // stopped while it was reading
    const text = parts.filter(Boolean).join("\n\n");
    live.send([{ type: "text", text }, ...photos(x.home, rows, to, live.fresh)]);
    live.fresh = false;
    live.courses = all;
  }

  return {
    warm: (page: PageId) => void warm(page),
    start,
    /** The reply he is reading, while it is not saved. */
    seen(page: PageId) {
      const turn = lives.get(page)?.turn;
      return turn && (turn.shown.say || turn.shown.ask) ? unsaved(turn) : undefined;
    },
    words(page: PageId): Words | undefined {
      const turn = lives.get(page)?.turn;
      if (!turn || turn.shown === NOTHING) return undefined;
      const marks = marked([...turn.rows, unsaved(turn)]).filter((a) => turn.to.includes(a.id));
      return { say: tell(turn, turn.shown), ask: turn.shown.ask?.text, marks };
    },
    async stop(page: PageId) {
      const live = lives.get(page);
      const turn = live?.turn;
      if (!live || !turn) return;
      close(live);
      const say = turn.changed || "Stopped. Nothing was changed."; // he stopped the reply, not the change
      // Outside a lesson he took back what he asked. In one, his answer still waits for its mark.
      if (!isLesson(page))
        add(turn, turnId(turn.to), { kind: "reply", body: { to: turn.to, say } });
      else if (turn.changed) troubles.set(page, say);
      warm(page);
      x.changed();
    },
    renew,
    trouble: (page: PageId) => troubles.get(page),
    /** Each page where a reply is on its way, with the messages it answers. */
    busy: () =>
      new Map([...lives.values()].flatMap(({ page, turn }) => (turn ? [[page, turn.to]] : []))),
    quit() {
      for (const live of [...lives.values()]) close(live);
    },
  };
}
