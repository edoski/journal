// A scripted `claude`: it speaks the stream protocol of the SDK's own copy (recorded on 22 December 2026, SDK 0.3.355)
// and asks drive.ts, over a socket, what to reply. One line there is one model call here.
import { randomUUID } from "node:crypto";
import net from "node:net";
import readline from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

const socket = net.connect(process.argv[2]).on("error", () => process.exit(1));
const answers = readline.createInterface(socket)[Symbol.asyncIterator]();
const ask = async (x) => {
  socket.write(
    `${JSON.stringify({ pid: process.pid, env: Object.keys(process.env), args: process.argv.slice(3), ...x })}\n`,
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
let tool;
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

async function turn(text) {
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
    tools: [tool],
    mcp_servers: [{ name: server, status: "connected" }],
    model: "claude-opus-5-6",
    permissionMode: "dontAsk",
    slash_commands: [],
    apiKeySource: "none",
  });
  requesting();
  for (let refused; ; requesting()) {
    size += (refused ?? text).length;
    const step = await Promise.race([ask({ text, refused, tokens: Math.round(size / 3) }), cut]);
    if (stopped) break;
    if (step.fail === "died") process.exit(1);
    if (step.fail) return fail(step.fail, step.until);
    const id = `msg_${randomUUID()}`;
    const call = { type: "tool_use", id: `toolu_${randomUUID()}`, name: tool, input: step.reply };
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
    const json = JSON.stringify(step.reply);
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
      name: tool.split("__")[2],
      arguments: step.reply,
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
    if (_meta?.["claude/endTurn"]) return result({});
    refused = content[0].text;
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
    last = last.then(() => turn(text));
  }
  if (m.type !== "control_request") continue;
  if (m.request.subtype === "initialize") {
    [[server, tool]] = Object.entries(m.request.sdkMcpServerManifests).map(([k, v]) => [
      k,
      `mcp__${k}__${v.toolsListResult.tools[0].name}`,
    ]);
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
