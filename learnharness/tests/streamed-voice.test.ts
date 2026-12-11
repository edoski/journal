/**
 * The tutor's words stream (Edo, 11 Dec 2026): each sentence of a message
 * shows as soon as it is whole and the voice guard lets it through, by the
 * rules it reads a finished message with; a sentence it refuses never
 * shows and is rewritten, and nothing he has read ever changes.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { createFauxCore, fauxAssistantMessage, fauxToolCall, type FauxResponseStep, type ToolCall } from "@earendil-works/pi-ai";
import { fakeEngine, fakeStreaming, type ScriptedModel } from "./helpers/fake-sdk.ts";
import type { LhMessage } from "../src/core/native-messages.ts";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "lh-streamed-voice-"));
const originalEnv = process.env;
process.env = { ...originalEnv, NODE_ENV: "test", LH_DATA_DIR: path.join(scratch, "data"), HOME: path.join(scratch, "home") };
after(() => {
	process.env = originalEnv;
	fakeStreaming.toolJsonChunk = 0;
	fs.rmSync(scratch, { recursive: true, force: true });
});

const { VoiceGuard } = await import("../src/agent/voice-guard.ts");
const { streamedMessage, wholeSentences } = await import("../src/agent/streamed-message.ts");
const { createTeacherAgent } = await import("../src/agent/teacher-agent.ts");
const { SEND_TO_USER_TOOL, newUserMessage, asAgentMessages } = await import("../src/core/native-messages.ts");
const { projectView } = await import("../src/core/view.ts");
const { replyCutOf } = await import("../src/core/turn-cut.ts");
const { inputAppends } = await import("../src/core/input-events.ts");
const { STOPPED_READ } = await import("../src/core/native-messages.ts");

let n = 0;
const assistant = (content: unknown[]): LhMessage => ({ ...fauxAssistantMessage(""), content, id: `a-${++n}` }) as LhMessage;
const send = (message: string): ToolCall => ({ type: "toolCall", id: `send-${++n}`, name: SEND_TO_USER_TOOL, arguments: { message } });
/** His question, after a lesson step: the tutor answers it directly. */
const asking = (): LhMessage[] => [newUserMessage("Rank"), assistant([send("A step.")]), newUserMessage("why is the number of pivots the same however I row reduce?")];

const FIRST = "Row operations can be undone, so the rows always span the same space.";
const REFUSED = "I'll save your answer now.";
const LAST = "The pivots count the dimension of that space.";

/** The words the lesson column draws. */
const visible = (messages: unknown[]): string =>
	projectView(messages as LhMessage[])
		.flatMap((m) => m.parts)
		.flatMap((p) => (p.type === "text" ? [(p as { text: string }).text] : []))
		.join("\n");

describe("a message read while it streams", () => {
	it("reads the message out of the call's JSON as far as it has come, escapes included", () => {
		assert.equal(streamedMessage('{"mess'), null);
		assert.equal(streamedMessage('{"message": "Two \\"quoted\\" words.\\nA new li'), 'Two "quoted" words.\nA new li');
		assert.equal(streamedMessage('{"message":"A \\u00e9t\\u00'), "A ét");
	});

	it("a start ends on a whole sentence, never inside maths, an abbreviation or a table", () => {
		assert.equal(wholeSentences("One sentence. The next one is still"), "One sentence.");
		assert.equal(wholeSentences("The set $x. y$ is"), "");
		assert.equal(wholeSentences("Use a rule, e.g. the first one"), "");
		assert.equal(wholeSentences("A table:\n\n| a | b |\n| 1 |"), "A table:");
		assert.equal(wholeSentences("No end yet"), "");
	});
});

describe("the guard reads each sentence as it streams", () => {
	/** The call streamed a few characters at a time, with every message
	 *  he could read on the way, and its decision once it finished. */
	function stream(guard: InstanceType<typeof VoiceGuard>, message: string) {
		const call: ToolCall = { type: "toolCall", id: `live-${++n}`, name: SEND_TO_USER_TOOL, arguments: {} };
		const raw = JSON.stringify({ message });
		const seen: { read: string; streamed: string }[] = [];
		for (let at = 4; at <= raw.length; at += 4) {
			guard.preview(call, raw.slice(0, at));
			const read = (call.arguments as { message?: string }).message;
			if (read && read !== seen.at(-1)?.read) seen.push({ read, streamed: streamedMessage(raw.slice(0, at)) ?? "" });
		}
		call.arguments = { message };
		guard.screen(call);
		const decision = (guard as unknown as { decisions: Map<string, { isError?: boolean; content: { text: string }[] } | null> }).decisions.get(call.id) ?? null;
		return { call, seen, decision };
	}

	it("an approved sentence shows while the rest is still being written", () => {
		const { seen, call, decision } = stream(new VoiceGuard(asking()), `${FIRST} ${LAST}`);
		assert.equal(seen[0]?.read, FIRST, "the first sentence shows first");
		assert.ok(!seen[0]!.streamed.includes(LAST), "before the next one was written out");
		assert.equal(decision, null);
		assert.deepEqual(call.arguments, { message: `${FIRST} ${LAST}` }, "and the whole message once it is through");
	});

	it("a refused sentence never shows; what he read stays, and only the rest is rewritten", () => {
		const guard = new VoiceGuard(asking());
		const { seen, call, decision } = stream(guard, `${FIRST} ${REFUSED} ${LAST}`);
		assert.ok(seen.every((s) => !s.read.includes("save")), "never, at any point of the stream");
		assert.deepEqual(seen.map((s) => s.read), [FIRST]);
		assert.deepEqual(call.arguments, { message: FIRST }, "the start he read stays as he read it");
		assert.equal(decision?.isError, false, "the start is not taken back");
		assert.match(decision!.content[0]!.text, /^He read the start of this message[\s\S]*The rest breaks the voice:\n- Never narrate[\s\S]*Send only what follows that start/);
		// The rewrite of the rest is read with the start, as one message.
		const rest = stream(guard, LAST);
		assert.equal(rest.decision, null);
		assert.deepEqual(rest.call.arguments, { message: LAST });
	});

	it("a start as long as the message may be is the message, and the rest is dropped", () => {
		const hint = "Look at what each row operation does to the span of the rows.";
		const q: ToolCall = { type: "toolCall", id: `q-${++n}`, name: "explain", arguments: { question: "Why is the rank the same?", type: "check" } };
		const hinted = { id: `r-${++n}`, role: "toolResult", toolCallId: q.id, toolName: "explain", content: [{ type: "text", text: "hint" }], details: { kind: "explain", hintRequested: true }, isError: false, timestamp: 1 } as LhMessage;
		const guard = new VoiceGuard([newUserMessage("Rank"), assistant([q]), hinted]);
		const { call, decision } = stream(guard, `${hint} Then count the pivots again.`);
		assert.deepEqual(call.arguments, { message: hint });
		assert.match(decision!.content[0]!.text, /if the rest had something he needs, send it as a message of its own/);
	});
});

describe("a real turn on the Agent SDK, its calls streamed in pieces", () => {
	function scripted(steps: FauxResponseStep[]) {
		const faux = createFauxCore({ provider: "anthropic", models: [{ id: "claude-opus-5-5" }] });
		faux.setResponses(steps);
		const model: ScriptedModel = { model: faux.getModel(), streamFn: faux.streamSimple };
		return { engine: fakeEngine(model), faux };
	}

	it("he reads the first sentence before the reply ends, never the refused one, then the rewrite after what he read", async () => {
		fakeStreaming.toolJsonChunk = 6;
		let told = "";
		const { engine } = scripted([
			fauxAssistantMessage([fauxToolCall(SEND_TO_USER_TOOL, { message: `${FIRST} ${REFUSED} ${LAST}` }, { id: "m1" })], { stopReason: "toolUse" }),
			(context) => {
				const result = context.messages.find((m) => m.role === "toolResult" && m.toolCallId === "m1");
				told = result?.role === "toolResult" ? (result.content[0] as { text: string }).text : "";
				return fauxAssistantMessage([fauxToolCall(SEND_TO_USER_TOOL, { message: LAST }, { id: "m2" })], { stopReason: "toolUse" });
			},
			fauxAssistantMessage(""),
		]);
		const agent = createTeacherAgent(undefined, { engine, messages: asAgentMessages(asking()) });
		const views: { text: string; ended: boolean }[] = [];
		let ended = false;
		agent.subscribe((event) => {
			if (event.type === "message_end") ended = true;
			if (event.type === "message_update") views.push({ text: visible(agent.state.messages.concat(event.message)), ended });
		});
		try {
			await agent.continue();
		} finally {
			fakeStreaming.toolJsonChunk = 0;
		}
		const first = views.findIndex((v) => v.text.includes(FIRST));
		assert.ok(first >= 0 && !views[first]!.ended, "the first sentence shows while the first reply streams");
		assert.ok(views.every((v) => !v.text.includes("save")), "the refused sentence never shows");
		assert.match(told, /^He read the start of this message/);
		const shown = visible(agent.state.messages);
		assert.ok(shown.indexOf(FIRST) >= 0 && shown.indexOf(LAST) > shown.indexOf(FIRST), "the rewrite follows what he read");
		assert.ok(!shown.includes("save"));
	});
});

describe("Stop while a message streams", () => {
	it("keeps every sentence he already read, on screen and in the saved session", async () => {
		fakeStreaming.toolJsonChunk = 6;
		const faux = createFauxCore({ provider: "anthropic", models: [{ id: "claude-opus-5-5" }] });
		faux.setResponses([fauxAssistantMessage([fauxToolCall(SEND_TO_USER_TOOL, { message: `${FIRST} ${LAST}` }, { id: "m1" })], { stopReason: "toolUse" })]);
		const engine = fakeEngine({ model: faux.getModel(), streamFn: faux.streamSimple });
		const agent = createTeacherAgent(undefined, { engine, messages: asAgentMessages(asking()) });
		let read = "";
		agent.subscribe((event) => {
			if (event.type !== "message_update" || read) return;
			const now = visible(agent.state.messages.concat(event.message));
			// He presses Stop the moment the first sentence shows.
			if (now.includes(FIRST)) {
				read = now;
				agent.abort();
			}
		});
		try {
			await agent.continue();
		} finally {
			fakeStreaming.toolJsonChunk = 0;
		}
		assert.ok(read.includes(FIRST) && !read.includes(LAST), "the stop came after the first sentence showed, before the second");
		const stopped = agent.state.messages.at(-1) as LhMessage;
		assert.equal(stopped.role === "assistant" && stopped.stopReason, "aborted", "the reply was stopped");
		assert.ok(visible(agent.state.messages).includes(FIRST), "the sentence he read stays on screen");
		// The saved session is the record as JSON: a reload reads it back.
		const saved = JSON.parse(JSON.stringify(agent.state.messages)) as LhMessage[];
		assert.ok(visible(saved).includes(FIRST), "and in the saved session");
		assert.ok(!visible(saved).includes(LAST), "never the sentence he did not read");
		// Try again finishes the reply, and the tutor is told what he read:
		// its session never held the stopped reply.
		assert.equal(replyCutOf(saved), "stopped-mid");
		for (const input of [{ type: "continue" as const }, { type: "text" as const, text: "go on" }]) {
			const note = inputAppends({ messages: saved }, input).find((m) => m.role === "custom" && m.customType === STOPPED_READ);
			assert.ok(note && note.role === "custom" && note.content.includes(FIRST) && !note.content.includes(LAST), `${input.type} carries what he read`);
		}
	});
});
