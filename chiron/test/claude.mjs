// A scripted `claude`: it speaks the stream protocol of the SDK's own copy (recorded on 22 December 2026, SDK 0.3.355)
// and asks drive.ts, over a socket, what to reply. One line there is one model call here.
import { createHash, randomUUID } from "node:crypto";
import net from "node:net";
import readline from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

// Never a real one, which a test by hand would then hold.
const account = /^invented-\S+/.exec(process.env.CLAUDE_CODE_OAUTH_TOKEN ?? "")?.[0];
const socket = net.connect(process.argv[2]).on("error", () => process.exit(1));
const answers = readline.createInterface(socket)[Symbol.asyncIterator]();
const ask = async (x) => {
  socket.write(
    `${JSON.stringify({ pid: process.pid, account, env: Object.keys(process.env), args: process.argv.slice(3), ...x })}\n`,
  );
  const { value, done } = await answers.next();
  return done ? process.exit(1) : JSON.parse(value);
};
const session_id = randomUUID();
const out = (x) =>
  process.stdout.write(`${JSON.stringify({ ...x, session_id, uuid: randomUUID() })}\n`);
const event = (e) => out({ type: "stream_event", event: e, parent_tool_use_id: null });
const say = (role, content, x) =>
  out({
    type: role,
    message: { role, content, ...x?.message },
    parent_tool_use_id: null,
    ...x?.top,
  });
const result = (x) =>
  out({
    type: "result",
    subtype: "success",
    is_error: false,
    num_turns: 1,
    duration_ms: 1,
    duration_api_ms: 1,
    result: "",
    stop_reason: "tool_use",
    total_cost_usd: 0,
    usage: {},
    modelUsage: {},
    permission_denials: [],
    ...x,
  });

let server;
let [reply, course] = []; // the app's two tools
let size = 15_000; // characters of prompt so far; the built-in tools' own schemas come first
let stop = () => {};
let used = () => {}; // the app's answer to the tool call
let rpc = 2; // the manifest spares the handshake, so the first call is number 2

const WHY = {
  offline: [
    "server_error",
    "API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)",
  ],
  limit: ["rate_limit", "You've hit your session limit · resets 5:40pm"],
  "signed out": ["authentication_failed", "Not logged in · Please run /login"],
};
function fail(why, until) {
  if (why === "offline")
    for (const attempt of [1, 2, 3])
      out({
        type: "system",
        subtype: "api_retry",
        attempt,
        max_retries: 3,
        retry_delay_ms: 1,
        error_status: null,
        error: "unknown",
      });
  if (why === "limit")
    out({
      type: "rate_limit_event",
      rate_limit_info: { status: "rejected", resetsAt: until, rateLimitType: "five_hour" },
    });
  const [error, text] = WHY[why];
  const message = {
    id: randomUUID(),
    type: "message",
    model: "<synthetic>",
    stop_reason: "stop_sequence",
    usage: {},
  };
  say("assistant", [{ type: "text", text }], {
    message,
    top: { error, is_api_error_message: true },
  });
  result({
    is_error: true,
    result: text,
    stop_reason: "stop_sequence",
    terminal_reason: "api_error",
  });
}

async function turn(text, photos) {
  let stopped = false;
  const cut = new Promise((r) => {
    stop = () => {
      stopped = true;
      r();
    };
  });
  const requesting = () => out({ type: "system", subtype: "status", status: "requesting" });
  out({
    type: "system",
    subtype: "init",
    cwd: process.cwd(),
    tools: [reply, course],
    mcp_servers: [{ name: server, status: "connected" }],
    model: "claude-opus-5-6",
    permissionMode: "dontAsk",
    slash_commands: [],
    apiKeySource: "none",
  });
  requesting();
  let also; // another call in the same message
  for (let back; ; requesting()) {
    size += (back ?? text).length;
    const step =
      also ??
      (await Promise.race([ask({ text, photos, back, tokens: Math.round(size / 3) }), cut]));
    if (stopped) break;
    also = step.also;
    if (step.fail === "died") process.exit(1);
    if (step.fail) return fail(step.fail, step.until);
    if (step.found) return result({ structured_output: step.found });
    const id = `msg_${randomUUID()}`;
    const name = step.course ? course : reply;
    const input = step.course ?? { change: false, ...step.reply };
    const call = { type: "tool_use", id: `toolu_${randomUUID()}`, name, input };
    const message = {
      id,
      type: "message",
      model: "claude-opus-5-6",
      stop_reason: null,
      usage: { input_tokens: Math.round(size / 3), output_tokens: 1 },
    };
    event({ type: "message_start", message: { ...message, role: "assistant", content: [] } });
    event({
      type: "content_block_start",
      index: 0,
      content_block: { type: "thinking", thinking: "", signature: "" },
    });
    event({ type: "content_block_stop", index: 0 });
    event({ type: "content_block_start", index: 1, content_block: { ...call, input: {} } });
    const json = JSON.stringify(input);
    size += json.length;
    for (let i = 0; i < json.length && !stopped; i += 16) {
      event({
        type: "content_block_delta",
        index: 1,
        delta: { type: "input_json_delta", partial_json: json.slice(i, i + 16) },
      });
      if (step.pace) await Promise.race([sleep(step.pace), cut]);
    }
    if (stopped) {
      event({ type: "message_stop" });
      break;
    }
    say("assistant", [call], { message });
    event({ type: "content_block_stop", index: 1 });
    const answer = new Promise((r) => {
      used = r;
    });
    const params = {
      name: name.split("__")[2],
      arguments: input,
      _meta: { "claudecode/toolUseId": call.id },
    };
    out({
      type: "control_request",
      request_id: randomUUID(),
      request: {
        subtype: "mcp_message",
        server_name: server,
        message: { method: "tools/call", params, jsonrpc: "2.0", id: rpc++ },
      },
    });
    const { content, isError, _meta } = (await answer).response.mcp_response.result;
    event({
      type: "message_delta",
      delta: { stop_reason: "tool_use" },
      usage: { output_tokens: 1 },
    });
    event({ type: "message_stop" });
    say("user", [{ type: "tool_result", tool_use_id: call.id, content, is_error: isError }]);
    if (_meta?.["claude/endTurn"] && !also) return result({});
    back = content[0].text;
  }
  say("user", [{ type: "text", text: "[Request interrupted by user]" }]);
  result({ subtype: "error_during_execution", is_error: true });
}

let last = Promise.resolve();
for await (const line of readline.createInterface(process.stdin)) {
  const m = JSON.parse(line);
  if (m.type === "control_response") used(m.response);
  if (m.type === "user") {
    const { content } = m.message;
    const text =
      typeof content === "string" ? content : content.map((b) => b.text ?? "").join("\n");
    const photos = [content]
      .flat()
      .flatMap((b) =>
        b.type === "image"
          ? [createHash("sha256").update(b.source.data, "base64").digest("hex")]
          : [],
      );
    last = last.then(() => turn(text, photos));
  }
  if (m.type !== "control_request") continue;
  if (m.request.subtype === "initialize") {
    const [own] = Object.entries(m.request.sdkMcpServerManifests ?? {});
    server = own?.[0]; // none for a call that reads a file: it has no tools
    [reply, course] = own?.[1].toolsListResult.tools.map((t) => `mcp__${server}__${t.name}`) ?? [];
    size += line.length;
  }
  const response =
    m.request.subtype === "interrupt"
      ? { still_queued: [] }
      : { commands: [], models: [], account: {}, agents: [] };
  out({
    type: "control_response",
    response: { subtype: "success", request_id: m.request_id, response },
  });
  if (m.request.subtype === "interrupt") stop();
}
process.exit(0);
