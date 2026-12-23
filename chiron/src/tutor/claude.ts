// Claude on this Mac: the program, all it is told about the Mac, and one plain line when it cannot answer.
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import {
  type Options,
  query,
  type SDKMessage,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { Day } from "../core/log.ts";

const TOKEN = "CLAUDE_CODE_OAUTH_TOKEN";
/** T3 Code's own default account, his until he picks another. */
export const DEFAULT = "claudeAgent";
interface Held {
  driver: string;
  enabled?: boolean;
  displayName?: string;
  environment?: { name: string }[];
  config?: { homePath?: string };
}

/**
 * T3 Code's Claude accounts that are switched on, read each time: ids and names, and no secret. Without T3 Code there
 * is the Mac's own sign-in, under the same id as T3's default. Nothing comes back while the settings cannot be read.
 */
export function accounts(home = process.env.HOME ?? "") {
  let all: Record<string, Held> | undefined;
  try {
    all = JSON.parse(
      readFileSync(join(home, ".t3/userdata/settings.json"), "utf8"),
    ).providerInstances;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") return undefined;
    all = { [DEFAULT]: { driver: "claudeAgent", displayName: "This Mac’s own sign-in" } };
  }
  return Object.entries(all ?? {}).flatMap(([id, a]) => {
    if (a.driver !== "claudeAgent" || a.enabled === false) return [];
    // An account without a token is signed in to a folder of its own. One whose token has gone is signed out.
    const own = !a.environment?.some((e) => e.name === TOKEN) && a.config?.homePath;
    return [{ id, name: a.displayName ?? id, ...(own && { folder: own.replace(/^~/, home) }) }];
  });
}
/** Why the account he picked cannot be used: another is his to choose, never the app's. */
export function lost(picked?: string): Why | undefined {
  const all = accounts();
  if (!picked || all?.some((a) => a.id === picked)) return undefined;
  return { is: all ? "gone" : "unread" };
}

/** T3 Code has another account he could use. */
export const others = (x: App) => !!accounts()?.some((a) => a.id !== (x.account?.() ?? DEFAULT));

/** The year-long token T3 Code holds for an account, read as each Claude starts and kept nowhere. */
function token(home: string, id: string): string | undefined {
  const [account, name] = [id, TOKEN].map((s) => Buffer.from(s).toString("base64url"));
  const file = join(home, ".t3/userdata/secrets", `provider-env-${account}-${name}.bin`);
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    return undefined; // no T3 Code here, or it may not be read
  }
}

/**
 * Built from nothing, so no API key can reach Claude or be billed. With T3's token, `config` is Claude's own folder and
 * the token its only sign-in. Without one, the account he picked has its own folder, and T3's default is the Mac's
 * sign-in, which USER finds in the keychain. Homebrew holds poppler: without it Claude reads a whole PDF to see one page.
 */
export function environment(
  config: string,
  id = DEFAULT,
  from: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const kept = ["HOME", "USER", "LOGNAME", "TMPDIR", "LANG"].flatMap((k) =>
    from[k] ? [[k, from[k]]] : [],
  );
  const held = token(from.HOME ?? "", id);
  const folder = accounts(from.HOME)?.find((a) => a.id === id)?.folder;
  return {
    ...Object.fromEntries(kept),
    ...(held
      ? { [TOKEN]: held, CLAUDE_CONFIG_DIR: config }
      : id !== DEFAULT && { CLAUDE_CONFIG_DIR: folder ?? config }),
    PATH: `/opt/homebrew/bin:${from.PATH ?? "/usr/bin:/bin:/usr/sbin:/sbin"}`,
    ENABLE_TOOL_SEARCH: "false",
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK: "1", // its replies would arrive all at once
    CLAUDE_CODE_MAX_RETRIES: "2", // offline is said within seconds, not minutes
    DISABLE_AUTOUPDATER: "1",
  };
}

export interface App {
  home: string; // the app's folder: his photos, and Claude's own
  claude?: string; // the SDK's own copy, which install.sh puts in the app, unless a test names another
  account?(): string | undefined; // the one he picked, T3's default until then
  day(): Day;
  changed(): void;
}
export type Content = Exclude<SDKUserMessage["message"]["content"], string>[number][];
export type Ask = <T>(content: Content, shape: z.ZodType<T>) => Promise<T>;
/** Where a Claude without a folder starts. */
export function empty(x: App): string {
  const dir = join(x.home, "empty");
  mkdirSync(dir, { recursive: true });
  return dir;
}
/** Starts a Claude: what every one of them has in common, and the file that tells this one what it is for. */
export function launch(x: App, prompt: string, own: Options) {
  const asked = new PassThrough({ objectMode: true }); // open to the end: without the app it dies
  const run = query({
    prompt: asked,
    options: {
      model: "claude-opus-5-6",
      systemPrompt: readFileSync(join(import.meta.dirname, prompt), "utf8"),
      permissionMode: "dontAsk", // reading inside its folders needs no asking; anything else is refused
      strictMcpConfig: true,
      settingSources: [],
      persistSession: false,
      env: environment(join(x.home, "claude"), x.account?.()),
      pathToClaudeCodeExecutable: x.claude,
      ...own,
    },
  });
  const send = (content: Content) => {
    const message = { role: "user", content };
    asked.write({ type: "user", parent_tool_use_id: null, message } as SDKUserMessage);
  };
  return { run, send };
}

export type Why =
  | { is: "limit"; until?: number }
  | { is: "offline" | "signed out" | "stopped" | "gone" | "unread" | "shut" };

/** What a message says about why Claude cannot answer. It is only a reason once the turn has failed. */
export function reason(m: SDKMessage): Why | undefined {
  if (m.type === "rate_limit_event" && m.rate_limit_info.status === "rejected")
    return { is: "limit", until: m.rate_limit_info.resetsAt };
  if (m.type === "system" && m.subtype === "api_retry") {
    if (m.usage_limit) return { is: "limit", until: m.usage_limit.resets_at };
    if (m.error_status === null) return { is: "offline" };
  }
  if (m.type === "assistant") {
    if (m.error === "rate_limit") return { is: "limit" };
    if (/^(auth|oauth|account|verif)/.test(m.error ?? "")) return { is: "signed out" };
    // The network can go without one retry being told.
    const said = m.message.content.map((part) => (part.type === "text" ? part.text : "")).join();
    if (m.error && /can.t reach|connection|network/i.test(said)) return { is: "offline" };
  }
  return undefined;
}

/** The reason so far: the first to say "limit" also says until when. */
export function heard(m: SDKMessage, why: Why): Why {
  const said = reason(m);
  return said && said.is !== why.is ? said : why;
}
/** It is over, or would wait for hours. */
export const ended = (m: SDKMessage) =>
  m.type === "result" || (m.type === "system" && m.subtype === "api_retry" && !!m.usage_limit);

/** `until` is in Unix seconds. */
export function trouble(why: Why, answered: boolean, others: boolean, now = new Date()): string {
  const at = why.is === "limit" && why.until ? new Date(why.until * 1000) : undefined;
  const time = at?.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const day = at?.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const until =
    at && ` until ${at.toDateString() === now.toDateString() ? time : `${day}, ${time}`}`;
  const what = {
    limit: `Claude is at its limit${until ?? ""}.`,
    offline: "Claude can’t be reached. The Mac may be offline.",
    "signed out": "Claude is signed out. Signing in again in T3 Code fixes it.",
    stopped: "Claude stopped before it finished.",
    gone: "The Claude account you picked is no longer in T3 Code.",
    unread: "T3 Code’s accounts can’t be read just now.",
    shut: "Its folder can’t be opened.",
  }[why.is];
  const act =
    why.is === "gone"
      ? "Pick another in the menu bar, under Account, then press Return."
      : `Return tries again${why.is === "limit" && others ? ", or pick another account in the menu bar" : ""}.`;
  return `${what}${answered ? " Your answer is saved." : ""} ${act}`;
}

/** A Claude with no tools, no folder and one turn. When there is no answer, why is thrown. */
export const asking =
  (x: App, stop: AbortController): Ask =>
  async (content, shape) => {
    let why: Why = lost(x.account?.()) ?? { is: "stopped" };
    if (why.is !== "stopped" || stop.signal.aborted) throw why;
    const { run, send } = launch(x, "map.md", {
      cwd: empty(x),
      effort: "medium", // high found the same, no sooner
      tools: [],
      maxTurns: 1,
      outputFormat: { type: "json_schema", schema: z.toJSONSchema(shape, { target: "draft-7" }) },
      abortController: stop,
    });
    send(content);
    try {
      for await (const m of run) {
        why = heard(m, why);
        if (m.type === "result" && "structured_output" in m)
          return shape.parse(m.structured_output);
        if (ended(m)) break;
      }
    } catch {
      // It said why before it died, or it was stopped.
    }
    throw why;
  };
