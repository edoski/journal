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
import type { Course, Day, Event } from "../core/log.ts";
import { marked, page as meaning, pageOf, place, turnId } from "../core/page.ts";
import { read } from "../core/review.ts";
import { mark } from "../core/views.ts";
import { home, names, news, opening } from "./brief.ts";
import { environment, executable, reason, trouble, type Why } from "./claude.ts";
import { badMarks, clean, line, type Reply, refusals, reply } from "./tools.ts";
import { type Shown, shown } from "./words.ts";

const KEPT = 3; // live processes: his page, the one before it, and Home or the next row
const FILES = ["Read", "Grep", "Glob"]; // where he keeps a course's sources, and nowhere else
const WEB = ["WebSearch", "WebFetch"];
const prompt = (file: string) => readFileSync(join(import.meta.dirname, file), "utf8");

interface Live {
  day: Day;
  fresh: boolean; // it has not been told about the page
  send(text: string): void;
  close(): void;
}
interface Turn {
  live: Live;
  day: Day;
  to: string[]; // fixed as it starts: what it answers, and the reply's id
  rows: Event[]; // the page as it starts
  topics: Set<string>; // what its course holds
  shown: Shown;
  why: Why;
  refused?: true;
  saved?: true;
}

export function createTutor(x: {
  record: { events(): readonly Event[]; add(e: Event): boolean };
  day(): Day;
  changed(): void;
  words(w: Words): void;
  claude?: string;
  home: string; // the app's folder, which holds Claude's own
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

  function open(page: PageId): Live {
    const atHome = page === "home";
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
    const own = atHome ? tool("reply", about, line, save) : tool("reply", about, reply, save);
    const run = query({
      prompt: said,
      options: {
        model: "claude-opus-5-6",
        effort: "high",
        systemPrompt: prompt(atHome ? "home.md" : "tutor.md"),
        tools: atHome ? [] : [...FILES, ...WEB],
        allowedTools: [...WEB, "mcp__app__reply"],
        permissionMode: "dontAsk", // reading inside these folders needs no asking; anything else is refused
        cwd,
        additionalDirectories: [...new Set(sources)].filter((dir) => existsSync(dir)),
        mcpServers: { app: createSdkMcpServer({ name: "app", tools: [own], alwaysLoad: true }) },
        strictMcpConfig: true,
        settingSources: [],
        persistSession: false,
        includePartialMessages: true,
        env: environment(join(x.home, "claude")),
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
    const words = { ...now, marks: badMarks(marks, turn.to, turn.rows).length ? [] : marks };
    if (JSON.stringify(words) === JSON.stringify(turn.shown)) return;
    turn.shown = words;
    const own = unsaved(turn);
    const after = marked([...turn.rows, own]);
    x.words({
      page,
      turn: own.id,
      say: words.say,
      ask: words.ask?.text,
      marks: Object.fromEntries(
        after.filter((a) => words.marks.some((m) => m.of === a.id)).map((a) => [a.id, mark(a)]),
      ),
    });
  }

  function finish(page: PageId, live: Live, raw: Reply) {
    const say = (text: string, over = true) => ({
      content: [{ type: "text" as const, text }],
      ...(over ? { _meta: { "claude/endTurn": true } } : { isError: true }),
    });
    const turn = turns.get(page);
    if (turn?.live !== live || turn.saved) return say("This turn is over.");
    const { long, hide } = names(turn.rows);
    const r = clean(
      {
        ...raw,
        marks: (raw.marks ?? []).map((m) => ({ ...m, of: long(m.of) })),
        ...(raw.forget && { forget: raw.forget.map(long) }),
      },
      turn.rows,
    );
    const bad = refusals(r, turn.to, turn.rows, turn.topics);
    if (bad.length && !turn.refused) {
      turn.refused = true;
      const why = hide(bad.join("; "));
      return say(`Not saved: ${why}. Send the whole reply again, with only that corrected.`, false);
    }
    if (
      !bad.length &&
      add(page, turn, turnId(turn.to), { kind: "reply", body: { ...r, to: turn.to } })
    ) {
      turn.saved = true;
      x.changed();
    }
    return say(turn.saved ? "Saved." : "Not saved.");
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
    troubles.set(page, trouble(why, said));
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
    const { rows, course } = look(page);
    const to = meaning(rows).owed;
    if (!to.length) return;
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
      topics: new Set(Object.keys(course?.topics ?? {})),
      shown: { marks: [], say: "" },
      why: { is: "stopped" },
    };
    turns.set(page, turn);
    troubles.delete(page);
    x.changed();
    void ask(page, turn).catch(() => turns.get(page) === turn && end(page, turn));
  }

  async function ask(page: PageId, { live, day, to, rows }: Turn) {
    const events = x.record.events();
    const text =
      page === "home"
        ? home(events, day, to)
        : live.fresh
          ? await opening(events, day, page, to)
          : news(rows, to);
    if (turns.get(page)?.live !== live) return; // stopped while it was reading
    live.fresh = false;
    live.send(text);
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
      this.warm(page);
      x.changed();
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
