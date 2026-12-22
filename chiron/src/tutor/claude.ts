// Claude on this Mac: the program, all it is told about the Mac, and one plain line when it cannot answer.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";

/** The SDK's own copy, which install.sh puts in the app. */
export const executable = () =>
  createRequire(import.meta.url).resolve("@anthropic-ai/claude-agent-sdk-darwin-arm64/claude");

const TOKEN = "CLAUDE_CODE_OAUTH_TOKEN";
/** The year-long token T3 Code holds for its own default account, read as each Claude starts and kept nowhere. */
function token(home = ""): string | undefined {
  const [account, name] = ["claudeAgent", TOKEN].map((s) => Buffer.from(s).toString("base64url"));
  const file = join(home, ".t3/userdata/secrets", `provider-env-${account}-${name}.bin`);
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    return undefined; // no T3 Code here, or it may not be read
  }
}

/**
 * Built from nothing, so no API key can reach Claude or be billed. With T3's token, `config` is Claude's own folder and
 * the token its only sign-in; without one, USER finds the Mac's in the keychain. Homebrew holds poppler: without it
 * Claude reads a whole PDF to see one page.
 */
export function environment(config: string, from: NodeJS.ProcessEnv = process.env) {
  const kept = ["HOME", "USER", "LOGNAME", "TMPDIR", "LANG"].flatMap((k) =>
    from[k] ? [[k, from[k]]] : [],
  );
  const held = token(from.HOME);
  return {
    ...Object.fromEntries(kept),
    ...(held && { [TOKEN]: held, CLAUDE_CONFIG_DIR: config }),
    PATH: `/opt/homebrew/bin:${from.PATH ?? "/usr/bin:/bin:/usr/sbin:/sbin"}`,
    ENABLE_TOOL_SEARCH: "false",
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK: "1", // its replies would arrive all at once
    CLAUDE_CODE_MAX_RETRIES: "2", // offline is said within seconds, not minutes
    DISABLE_AUTOUPDATER: "1",
  } as Record<string, string>;
}

export type Why = { is: "limit"; until?: number } | { is: "offline" | "signed out" | "stopped" };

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

/** `until` is in Unix seconds. */
export function trouble(why: Why, answered: boolean, now = new Date()): string {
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
  }[why.is];
  return `${what}${answered ? " Your answer is saved." : ""} Return tries again.`;
}
