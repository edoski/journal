// One turn of the tutor. A process is only working memory: what it needs is in the record, so any can be dropped.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ReadableStream } from "node:stream/web";
import {
  createSdkMcpServer,
  query,
  type SDKMessage,
  type SDKUserMessage,
  tool,
} from "@anthropic-ai/claude-agent-sdk";
import type { PageId, Words } from "../api.ts";
import { apply, type Patch, patch, told } from "../core/course.ts";
import type { Course, Day, Event } from "../core/log.ts";
import { marked, page as meaning, pageOf, place, turnId } from "../core/page.ts";
import { read } from "../core/review.ts";
import { mark } from "../core/views.ts";
import { courses, home, names, news, opening, photos } from "./brief.ts";
import {
  accounts,
  DEFAULT,
  environment,
  executable,
  lost,
  reason,
  trouble,
  type Why,
} from "./claude.ts";
import { badMarks, clean, line, type Reply, refusals, reply, unclaimed } from "./tools.ts";
import { type Shown, shown } from "./words.ts";

const KEPT = 3; // live processes: his page, the one before it, and Home or the next row
const FILES = ["Read", "Grep", "Glob"]; // where he keeps a course's sources, and nowhere else
const WEB = ["WebSearch", "WebFetch"];
const isLesson = (page: PageId) => page.includes("/"); // not Home, nor a course's own page
const CHANGE = `Changes a course he told you about. Send only what changes; all else stays.
Only what he said, never a guess: if his words fit two courses, exams, topics or dates, even when one seems likelier, or that date has passed, ask him instead.
A date he states is confirmed; "maybe", or two dates, is not. A day without its month is in the month of the date it replaces, else the next one ahead.`;
const prompt = (file: string) => readFileSync(join(import.meta.dirname, file), "utf8");

interface Live {
  day: Day;
  fresh: boolean; // it has not been told about the page
  courses?: string; // as Home last told them
  send(content: SDKUserMessage["message"]["content"]): void;
  close(): void;
}
interface Turn {
  live: Live;
  day: Day;
  to: string[]; // fixed as it starts: what it answers, and the reply's id
  rows: Event[]; // the page as it starts
  changed: string; // what was saved for these messages, in the app's words
  shown: Shown;
  why: Why;
  refused?: true;
  failed?: boolean; // the last change was refused
  saved?: true;
}

export function createTutor(x: {
  record: { events(): readonly Event[]; add(e: Event): boolean };
  day(): Day;
  changed(): void;
  words(w: Words): void;
  claude?: string;
  account?(): string | undefined; // the one he picked, T3's default until then
  home: string; // the app's folder: his photos, and Claude's own
}) {
  const lives = new Map<PageId, Live>(); // the page he opened last is last
  const turns = new Map<PageId, Turn>();
  const troubles = new Map<PageId, string>();
  /** Home has no course. */
  const look = (page: PageId): { rows: Event[]; course?: Course } => {
    const { rows, maps } = read(x.record.events(), x.day());
    return {
      rows: rows.filter((e) => pageOf(e) === page),
      course: maps.get(place(page).course),
    };
  };

  function add(page: PageId, turn: Turn, id: string, own: Pick<Event, "kind" | "body">) {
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
    const { course } = look(page);
    const empty = join(x.home, "empty"); // for a course without a folder
    mkdirSync(empty, { recursive: true });
    const cwd = course?.folder && existsSync(course.folder) ? course.folder : empty;
    const sources = Object.values(course?.sources ?? {}).map((s) => dirname(resolve(cwd, s.path)));
    let put!: (m: SDKUserMessage) => void;
    const said = new ReadableStream<SDKUserMessage>({
      start: (to) => {
        put = (m) => to.enqueue(m);
      },
    });
    const save = async (r: object) => finish(page, live, r as Reply);
    const about = "The one thing he sees. Ends your turn.";
    const tools = [
      isLesson(page) ? tool("reply", about, reply, save) : tool("reply", about, line, save),
      tool("course", CHANGE, patch, async (p) => change(page, live, p as Patch)),
    ];
    const run = query({
      prompt: said,
      options: {
        model: "claude-opus-5-6",
        effort: "high",
        systemPrompt: prompt(isLesson(page) ? "tutor.md" : "home.md"),
        tools: isLesson(page) ? [...FILES, ...WEB] : [],
        allowedTools: [...WEB, "mcp__app__reply", "mcp__app__course"],
        permissionMode: "dontAsk", // reading inside these folders needs no asking; anything else is refused
        cwd,
        additionalDirectories: [...new Set(sources)].filter((dir) => existsSync(dir)),
        mcpServers: { app: createSdkMcpServer({ name: "app", tools, alwaysLoad: true }) },
        strictMcpConfig: true,
        settingSources: [],
        persistSession: false,
        includePartialMessages: true,
        env: environment(join(x.home, "claude"), x.account?.()),
        pathToClaudeCodeExecutable: x.claude ?? executable(),
      },
    });
    const live: Live = {
      day: x.day(),
      fresh: true,
      send: (content) =>
        put({ type: "user", parent_tool_use_id: null, message: { role: "user", content } }),
      close: () => run.close(),
    };
    void listen(page, live, run);
    return live;
  }

  async function listen(page: PageId, live: Live, run: AsyncIterable<SDKMessage>) {
    let json = "";
    let replying = false;
    const mine = () => {
      const turn = turns.get(page);
      return turn?.live === live ? turn : undefined;
    };
    try {
      for await (const m of run) {
        const turn = mine();
        if (!turn) continue;
        const why = reason(m);
        if (why?.is !== turn.why?.is) turn.why = why ?? turn.why; // the first to say "limit" also says until when
        const waiting = m.type === "system" && m.subtype === "api_retry" && m.usage_limit; // for hours
        if (m.type === "result" || waiting) end(page, turn);
        if (m.type !== "stream_event") continue;
        const e = m.event;
        if (e.type === "content_block_start") {
          json = "";
          replying = e.content_block.type === "tool_use" && e.content_block.name.endsWith("reply");
        } else if (e.type === "content_block_delta" && e.delta.type === "input_json_delta") {
          json += e.delta.partial_json;
          if (replying && !turn.refused && !turn.saved) show(page, turn, json);
        }
      }
    } catch {
      // It said why before it died, or it was closed.
    }
    if (lives.get(page) === live) lives.delete(page);
    const turn = mine();
    if (turn) end(page, turn);
  }

  /** What he can read of the reply so far, as the saved one will be read: nothing he sees changes when it lands. */
  const unsaved = ({ to, shown }: Turn) =>
    ({ id: turnId(to), kind: "reply", body: { to, ...shown } }) as Event & { kind: "reply" };

  /** Marks are checked before he sees them. The words stay unsaved, and may still be replaced. */
  function show(page: PageId, turn: Turn, json: string) {
    const now = shown(json);
    if (!now) return;
    const marks = now.marks.map((m) => ({ ...m, of: names(turn.rows).long(m.of) }));
    const words = {
      ...now,
      say: honest(page, turn, now),
      marks: badMarks(marks, turn.to, turn.rows).length ? [] : marks,
    };
    if (JSON.stringify(words) === JSON.stringify(turn.shown)) return;
    turn.shown = words;
    const own = unsaved(turn);
    const after = marked([...turn.rows, own]);
    x.words({
      page,
      turn: own.id,
      say: tell(page, turn, words),
      ask: words.ask?.text,
      marks: Object.fromEntries(
        after.filter((a) => words.marks.some((m) => m.of === a.id)).map((a) => [a.id, mark(a)]),
      ),
    });
  }

  /**
   * The tutor's words, without a change it only claims. In a lesson signs change and rows are swapped, so there it is
   * looked for only when a change was asked for and none was saved.
   */
  const honest = (page: PageId, turn: Turn, r: { say: string; change?: boolean }) =>
    isLesson(page) && !turn.failed && (!r.change || turn.changed) ? r.say.trim() : unclaimed(r.say);

  /** What he reads: first what was changed, or that nothing was, which only the app says. */
  function tell(page: PageId, turn: Turn, r: { say: string; change?: boolean }) {
    const fact = turn.changed || ((turn.failed || r.change) && "Nothing was changed.");
    return [fact, r.say].filter(Boolean).join(isLesson(page) ? "\n\n" : " ");
  }

  const answer = (text: string, how: object = { _meta: { "claude/endTurn": true } }) => ({
    content: [{ type: "text" as const, text }],
    ...how,
  });

  /** Applied to the course as it is at this moment, checked, and saved whole. */
  function change(page: PageId, live: Live, p: Patch) {
    const turn = turns.get(page);
    if (turn?.live !== live || turn.saved) return answer("This turn is over.");
    const events = x.record.events();
    try {
      const map = apply(events, x.day(), p);
      const gone = Object.values(map.topics).flatMap((t) => t.was ?? []);
      if (gone.some((t) => turns.has(`${p.course}/${t}`)))
        throw new Error("he is on that topic’s page, so merge the other topic into it");
      const id = `${turnId(turn.to)}/${events.length}`;
      if (!add(p.course, turn, id, { kind: "course", body: { map, why: p.why } }))
        throw new Error("the disk is full");
    } catch (e) {
      const again = turn.failed
        ? "Do not try again: tell him"
        : "Correct only that and send it again";
      turn.failed = true;
      return answer(`Not saved: ${(e as Error).message}. ${again}.`, { isError: true });
    }
    turn.changed = changes(turn.to);
    turn.failed = false;
    // Each was told the old course, and a merge gives his messages other names. The next turn starts from the record.
    for (const [other, l] of lives)
      if (isLesson(other) && place(other).course === p.course) l.day = "";
    x.changed();
    return answer(
      `Saved. He will read: "${turn.changed}" Now \`reply\`. Leave \`say\` empty, unless part of his message is still unanswered.`,
      {},
    );
  }

  function finish(page: PageId, live: Live, { change, ...raw }: Reply & { change?: boolean }) {
    const turn = turns.get(page);
    if (turn?.live !== live || turn.saved) return answer("This turn is over.");
    const { long, hide } = names(turn.rows);
    const read = clean(
      {
        ...raw,
        marks: (raw.marks ?? []).map((m) => ({ ...m, of: long(m.of) })),
        ...(raw.forget && { forget: raw.forget.map(long) }),
      },
      turn.rows,
    );
    const own = honest(page, turn, { say: read.say, change });
    const claims = !turn.changed && own !== read.say.trim();
    const r = { ...read, say: tell(page, turn, { say: own, change: change || claims }) };
    const topics = new Set(Object.keys(look(page).course?.topics ?? {}));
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
    if (
      !bad.length &&
      add(page, turn, turnId(turn.to), { kind: "reply", body: { ...r, to: turn.to } })
    ) {
      turn.saved = true;
      x.changed();
    }
    return answer(turn.saved ? "Saved." : "Not saved.");
  }

  /** The turn is over. Saved, it goes on with what he sent meanwhile; unsaved, it leaves one line and waits. */
  function end(page: PageId, turn: Turn) {
    if (turn.saved) {
      turns.delete(page);
      return start(page);
    }
    cut(page, turn);
    fail(page, turn.why, turn);
  }

  function fail(page: PageId, why: Why, { rows, to }: Pick<Turn, "rows" | "to">) {
    const said = rows.some((e) => e.kind === "said" && to.includes(e.id));
    const others = !!accounts()?.some((a) => a.id !== (x.account?.() ?? DEFAULT));
    troubles.set(page, [changes(to), trouble(why, said, others)].filter(Boolean).join(" "));
    x.changed();
  }

  /** It ends unsaved. What he had read of it is kept, and counts as help; what it was answering stays owed. */
  function cut(page: PageId, turn: Turn) {
    const { to, shown } = turn;
    const say = [shown.say, shown.ask?.text].filter(Boolean).join("\n\n");
    if (say) add(page, turn, `cut:${to[0]}:${Date.now()}`, { kind: "cut", body: { to, say } });
    turns.delete(page);
    close(page);
  }

  function close(page: PageId) {
    lives.get(page)?.close();
    lives.delete(page);
  }

  /** He is on this page, or about to be. */
  function warm(page: PageId): Live {
    if (lives.get(page)?.day !== x.day() && !turns.has(page)) close(page);
    const live = lives.get(page) ?? open(page);
    lives.delete(page);
    lives.set(page, live);
    for (const old of [...lives.keys()].slice(0, -KEPT)) if (!turns.has(old)) close(old);
    return live;
  }

  function start(page: PageId) {
    if (turns.has(page)) return;
    const { rows } = look(page);
    const to = meaning(rows).owed;
    if (!to.length) return;
    const away = lost(x.account?.());
    if (away) return fail(page, away, { rows, to });
    let live: Live;
    try {
      live = warm(page);
    } catch {
      return fail(page, { is: "stopped" }, { rows, to }); // Claude could not even be started
    }
    const turn: Turn = {
      live,
      day: x.day(),
      to,
      rows,
      changed: changes(to),
      shown: { marks: [], say: "" },
      why: { is: "stopped" },
    };
    turns.set(page, turn);
    troubles.delete(page);
    x.changed();
    void ask(page, turn).catch(() => turns.get(page) === turn && end(page, turn));
  }

  async function ask(page: PageId, { live, day, to, rows, changed }: Turn) {
    const events = x.record.events();
    const all = isLesson(page) ? undefined : courses(events, day, page);
    const parts = all
      ? [all !== live.courses && all, home(events, day, page, to)]
      : [live.fresh ? await opening(events, day, page, to) : news(rows, to, day)];
    if (changed) parts.push(`Already done for this, and not to be done again: ${changed}`);
    if (turns.get(page)?.live !== live) return; // stopped while it was reading
    const text = parts.filter(Boolean).join("\n\n");
    live.send([{ type: "text", text }, ...photos(x.home, rows, to, live.fresh)]);
    live.fresh = false;
    live.courses = all;
  }

  return {
    warm(page: PageId) {
      try {
        warm(page);
      } catch {
        // `start` says so, once he needs it.
      }
    },
    start,
    /** The reply he is reading, while it is not saved. */
    seen(page: PageId) {
      const turn = turns.get(page);
      return turn && !turn.saved && (turn.shown.say || turn.shown.ask) ? unsaved(turn) : undefined;
    },
    async stop(page: PageId) {
      const turn = turns.get(page);
      if (!turn || turn.saved) return;
      cut(page, turn);
      const say = turn.changed || "Stopped. Nothing was changed."; // he stopped the reply, not the change
      // Outside a lesson he took back what he asked. In one, his answer still waits for its mark.
      if (!isLesson(page))
        add(page, turn, turnId(turn.to), { kind: "reply", body: { to: turn.to, say } });
      else if (turn.changed) troubles.set(page, say);
      this.warm(page);
      x.changed();
    },
    /** He picked another account. What is idle goes now; where a reply is on its way, the next turn starts anew. */
    renew() {
      for (const [page, live] of [...lives]) {
        if (turns.has(page)) live.day = "";
        else close(page);
      }
    },
    trouble: (page: PageId) => troubles.get(page),
    /** Each page where a reply is on its way, with the messages it answers. */
    busy: () => new Map([...turns].flatMap(([page, t]) => (t.saved ? [] : [[page, t.to]]))),
    quit() {
      for (const [page, turn] of [...turns]) if (!turn.saved) cut(page, turn);
      for (const page of [...lives.keys()]) close(page);
    },
  };
}
