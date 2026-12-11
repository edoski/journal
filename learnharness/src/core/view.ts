/**
 * THE VIEW MODEL (Wave D, owner-approved 2026-09-26): the client's transcript
 * view — native record messages (+ the live turn's working messages) grouped
 * into today's exact render shape. The golden master is the pre-Wave-D UI
 * (owner fork 1): everything the agent produces is ONE continuous document
 * per run — step separators between the loop's steps, artifact and answered
 * cards inline, the teacher's reaction continuing below an answered quiz.
 *
 * This is the grouping canon of the deleted server-side projection
 * (core/projection.ts, Wave B), moved client-side, app-owned, with zero AI-SDK
 * types — plus the LIVE-TURN layer the projection never had: mid-turn tool
 * execution states (input-streaming → input-available/output-error/output),
 * so the dock mounts only after a call clears the validation boundary
 * (tool_execution_end) and the shimmer names the running activity.
 *
 * GROUPING RULE: one assistant view message per GROUP — consecutive assistant
 * + toolResult messages, bounded by user/marker messages; toolResults attach
 * to the tool part of their call (searching backward — an answered quiz's
 * result lands on the part that asked it, even turns later); a group's id is
 * its FIRST assistant message's id.
 *
 * Plan blocks: a plan-block marker has no message of its own — its data part
 * splices into the preceding assistant group, IN FLOW right after the last
 * successful plan_init call (the presentation moment).
 *
 * Question tools on the wire (owner fork 2): the agent's closing
 * tool_execution_end carries the in-memory "Question posed" placeholder —
 * projectView IGNORES clean question executions (the part stays
 * input-available; the learner's answer arrives as a real toolResult). The
 * placeholder never persists, so settled records never see it.
 *
 * Pure and deterministic: client-safe (no node deps), same input → same view.
 */

import type { AssistantMessage, ToolResultMessage } from "@earendil-works/pi-ai";
import type { LhMarkerMessage, LhMessage } from "./native-messages.ts";
import {
	failedOutputCallIds,
	isQuestionRepose,
	modelSolutionForConclude,
	opensTurn,
	PRACTICE_CONCLUDE_TOOL,
	PRACTICE_PROBLEM_TOOL,
	probeOpeningText,
	problemInputForConclude,
	SEND_TO_USER_TOOL,
	sendToUserText,
} from "./native-messages.ts";
import { activeCompactionOf, type CompactionDetails } from "./compaction.ts";
import { QUESTION_TOOLS } from "./pending.ts";
import { photosOf } from "./photos.ts";
import { isSubagentFailure, type SubagentArtifactData, type SubagentResultMeta } from "./contracts/jobs.ts";
import type { PlanBlockData } from "./contracts/chat.ts";

/** A view part — the loose part vocabulary the renderers consume (the same
 *  shape names the pre-Wave-D UIMessage dialect used, so the renderer
 *  switch and the phase/pending scanners transplant unchanged). The common
 *  fields are optional-typed so the pre-Wave-D renderer code compiles
 *  against it with minimal casts; anything else stays `unknown` through
 *  the index signature. */
export interface LhViewPart extends Record<string, unknown> {
	type: string;
	id?: string;
	text?: string;
	state?: string;
	toolCallId?: string;
	/** Native location, retained across display grouping (client-only). */
	sourceMessageId?: string;
	sourceContentIndex?: number;
	input?: unknown;
	output?: unknown;
	rawInput?: unknown;
	errorText?: string;
	data?: unknown;
}

/** A view message: user (bubble) or assistant (one continuous run). */
export interface LhViewMessage {
	id: string;
	role: "user" | "assistant";
	parts: LhViewPart[];
	/** The subagentResult meta the steer cards read (marker details). */
	metadata?: unknown;
}

/** A tool call's live execution outcome (from tool_execution_end). */
export interface LiveExecution {
	isError: boolean;
	/** The clean result's details payload (the card's output). */
	output?: unknown;
	/** The failure text (output-error parts). */
	errorText?: string;
}

/** The live turn's execution layer, maintained by the session hook. */
export interface LiveTurnState {
	/** toolCallId → its execution outcome seen so far. */
	executions: ReadonlyMap<string, LiveExecution>;
	/** True while the turn runs — calls with no execution yet render
	 *  input-streaming (the shimmer); settled dangling calls render
	 *  input-available (the dock mounts from the record). */
	inFlight: boolean;
	/** Ids of the messages THIS consume is streaming (optimistic round 3,
	 *  2026-10-02): an arrived-but-empty streaming message projects one
	 *  empty reasoning part — the thinking row — so the placeholder's
	 *  handoff is seamless; settled empty messages stay hidden. */
	streamingIds: ReadonlySet<string>;
}

function textPart(text: string): LhViewPart {
	return { type: "text", text, state: "done" };
}

/** The result a tool part should show, from a native toolResult. */
function applyResult(part: LhViewPart, result: ToolResultMessage): void {
	if (result.isError) {
		part.state = "output-error";
		part.rawInput = part.input;
		const text = result.content.find((c) => c.type === "text");
		part.errorText = text && text.type === "text" ? text.text : "The tool call failed.";
	} else {
		part.state = "output-available";
		part.output = result.details;
		// A photo of his working answered with it (the answered card's strip).
		const photos = photosOf(result.content);
		if (photos.length) part.photos = photos;
	}
}

/** Does this assistant group carry a successful plan_init (the splice target)? */
function lastSuccessfulPlanInit(parts: LhViewPart[]): number {
	let idx = -1;
	parts.forEach((p, i) => {
		if (p.type !== "tool-plan_init") return;
		const ok = (p.output as { ok?: unknown } | undefined)?.ok;
		if (ok === true) idx = i;
	});
	return idx;
}

/** The plain text blocks, as `messageId:contentIndex`, that follow a turn's
 *  last delivered `send_to_user`. The model is told to end the turn there;
 *  what it writes after is talk about the session ("the attempt is saved",
 *  a closing message sent twice), never part of the message. A turn starts
 *  at each learner or automatic input. Text before a later delivery, a
 *  question or a pose stays, and a failed delivery ends nothing. */
function textAfterFinalOutput(messages: readonly LhMessage[], live: LiveTurnState | undefined): ReadonlySet<string> {
	const dropped = new Set<string>();
	const failed = new Set(failedOutputCallIds(messages));
	for (const [id, execution] of live?.executions ?? []) if (execution.isError) failed.add(id);
	let delivered = false;
	let sinceDelivery: string[] = [];
	for (const m of messages) {
		if (m.role !== "assistant") {
			if (opensTurn(m)) {
				delivered = false;
				sinceDelivery = [];
			}
			continue;
		}
		m.content.forEach((block, index) => {
			if (block.type === "text" && delivered) {
				const key = `${m.id}:${index}`;
				dropped.add(key);
				sinceDelivery.push(key);
				return;
			}
			if (block.type !== "toolCall") return;
			const output = block.name === SEND_TO_USER_TOOL && sendToUserText(block) !== undefined;
			if (!output && block.name !== PRACTICE_PROBLEM_TOOL && !(QUESTION_TOOLS as readonly string[]).includes(block.name)) return;
			for (const key of sinceDelivery) dropped.delete(key);
			sinceDelivery = [];
			delivered = !(output && failed.has(block.id));
		});
	}
	return dropped;
}

/** The `send_to_user` calls that repeat, word for word, a message the same
 *  turn already delivered (round 6: Claude Code asked the model to answer
 *  again after a turn that ended on the tool, and it sent the paragraph a
 *  second time). Each message shows once per turn. */
function repeatedOutputCalls(messages: readonly LhMessage[]): ReadonlySet<string> {
	const repeated = new Set<string>();
	const failed = failedOutputCallIds(messages);
	let delivered = new Set<string>();
	for (const m of messages) {
		if (m.role !== "assistant") {
			if (opensTurn(m)) delivered = new Set();
			continue;
		}
		if (m.stopReason === "error" || m.stopReason === "aborted") continue;
		for (const block of m.content) {
			const text = block.type === "toolCall" && !failed.has(block.id) ? sendToUserText(block) : undefined;
			if (text === undefined) continue;
			if (delivered.has(text)) repeated.add((block as { id: string }).id);
			else delivered.add(text);
		}
	}
	return repeated;
}

/** A finished demo, visual, research or PDF result, or its abort notice. */
const isJobMarker = (m: LhMessage): boolean => m.role === "custom" && (m.customType === "subagent-steer" || m.customType === "subagent-abort");

/** The record in the order the lesson reads it: a job's result that
 *  joined a run partway (drained at the start of the run his answer
 *  began, or steered in between its messages) is drawn after that run's
 *  last message, so a demo never lands between his answer and the reply
 *  to it, behind "New reply" (round 12, 3 D1); one that opened a wake
 *  run of its own stays where it is, above the words that introduce it.
 *  The record keeps the order the tutor read it in. Pure. */
export function inReadingOrder(messages: readonly LhMessage[]): readonly LhMessage[] {
	const out: LhMessage[] = [];
	let held: LhMessage[] = [];
	let ended = true;
	for (const m of messages) {
		if (isJobMarker(m) && !ended) {
			held.push(m);
			continue;
		}
		// The next input ends the run the held results joined, a question that ended it included.
		if (opensTurn(m) && held.length > 0) {
			out.push(...held);
			held = [];
		}
		out.push(m);
		if (m.role === "assistant") ended = m.stopReason === "stop" || m.stopReason === "error" || m.stopReason === "aborted";
		else if (opensTurn(m)) ended = false;
	}
	return held.length > 0 ? [...out, ...held] : out;
}

/** The next view, each message equal in value to the last view's message
 *  of its id kept as that same object (T3 Code's
 *  `reuseUnchangedThreadShells`): while a reply streams only its own
 *  message is new, so the transcript's memoized rows (transcript-row.tsx)
 *  draw only it. */
export function reuseUnchanged(prior: readonly LhViewMessage[], next: LhViewMessage[]): LhViewMessage[] {
	if (prior.length === 0) return next;
	const byId = new Map(prior.map((m) => [m.id, m]));
	return next.map((m) => {
		const before = byId.get(m.id);
		return before !== undefined && sameValue(before, m) ? before : m;
	});
}

/** Equal plain data: arrays and plain objects by their entries, anything
 *  else only when it is the same value. */
function sameValue(a: unknown, b: unknown): boolean {
	if (Object.is(a, b)) return true;
	if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
	if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => sameValue(v, b[i]));
	const proto = Object.getPrototypeOf(a);
	if ((proto !== Object.prototype && proto !== null) || Object.getPrototypeOf(b) !== proto) return false;
	const ka = Object.keys(a);
	const kb = Object.keys(b);
	return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && sameValue((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Project the native record (+ live turn working list) into the client's
 *  view messages, in reading order (`inReadingOrder`). Pure: the same
 *  input always projects to the same list. */
export function projectView(record: readonly LhMessage[], live?: LiveTurnState): LhViewMessage[] {
	const messages = inReadingOrder(record);
	const out: LhViewMessage[] = [];
	// Output calls become text rather than tool parts, so read settled
	// failures up front: a failed call must retain the normal error path.
	const outputErrors = new Map<string, ToolResultMessage>();
	// A probe_done the tool refused ended nothing, so its opening never shows.
	const refusedProbes = new Set<string>();
	for (const message of messages) {
		if (message.role === "toolResult" && message.toolName === SEND_TO_USER_TOOL && message.isError) {
			outputErrors.set(message.toolCallId, message);
		}
		if (message.role === "toolResult" && message.toolName === "probe_done" && (message.isError || (message.details as { ok?: unknown } | null)?.ok === false)) {
			refusedProbes.add(message.toolCallId);
		}
	}

	const afterFinalOutput = textAfterFinalOutput(messages, live);
	const repeatedOutputs = repeatedOutputCalls(messages);

	const lastAssistant = (): LhViewMessage | undefined => {
		const last = out[out.length - 1];
		return last && last.role === "assistant" ? last : undefined;
	};
	const findToolPart = (toolCallId: string): LhViewPart | undefined => {
		for (let i = out.length - 1; i >= 0; i--) {
			// NEWEST-FIRST part scan within a group (the Lacan heal, 2026-10-04):
			// a result pairs with the most RECENT call carrying its id. Unique
			// ids (the uniquifier guarantees them for new turns) make scan order
		// irrelevant; for legacy duplicate-id records (DeepSeek's per-response
		// `call_0`) this routes each answer to its own call instead of letting
		// a later result overwrite an earlier question's card.
			const parts = out[i]!.parts;
			for (let p = parts.length - 1; p >= 0; p--) {
				const part = parts[p]!;
				if (part.type.startsWith("tool-") && part.toolCallId === toolCallId) return part;
			}
		}
		return undefined;
	};

	// The active compaction (owner round 14): the fold emits the CUT
	// DIVIDER — the longer, at-the-seam marker — immediately BEFORE the
	// first kept message, so the transcript shows exactly where history
	// was summarized away. Everything before it stays visible to the
	// user (full history is never hidden); only the MODEL's context jumps.
	const compaction = activeCompactionOf(messages);

	for (const m of messages) {
		const role = (m as { role?: string }).role;

		// Claude Code's own compaction keeps no verbatim tail (an empty
		// firstKeptMessageId): its cut is the marker itself.
		const cutHere = compaction && (compaction.details.firstKeptMessageId === "" ? m === compaction : m.id === compaction.details.firstKeptMessageId);
		if (compaction && cutHere) {
			out.push({
				id: `cut_${compaction.id}`,
				role: "user",
				parts: [
					{
						type: "data-compaction-cut",
						id: `cc_${compaction.id}`,
						data: { content: compaction.content, details: compaction.details },
					},
				],
			});
		}

		if (role === "user") {
			const content = m.content as string | Array<{ type: string; text?: string }>;
			const texts =
				typeof content === "string"
					? [content]
					: content.filter((c) => c.type === "text").map((c) => (c as { text: string }).text);
			// His photos follow his words, one part for the strip.
			const photos = photosOf(content);
			out.push({ id: m.id, role: "user", parts: [...texts.map(textPart), ...(photos.length ? [{ type: "photos", id: `ph_${m.id}`, data: photos }] : [])] });
			continue;
		}

		if (role === "custom") {
			projectMarker(m as LhMarkerMessage, out);
			continue;
		}

		if (role === "toolResult") {
			applyResultTo(findToolPart((m as ToolResultMessage).toolCallId), m as ToolResultMessage);
			continue;
		}

		if (role === "assistant") {
			const assistant = m as AssistantMessage;
			// OWNER RULING (2026-09-26): reasoning ALWAYS renders above the
			// message it belongs to. Providers emit trailing reasoning tokens
			// (GLM fires a final reasoning burst after the answer), which
			// lands the thinking block AFTER the text in the persisted
			// content — presenting arrival order verbatim put the reasoning
			// UNDER the message. The view canon owns presentation order:
			// stable-partition each assistant message, reasoning parts first
			// (their own order kept), then everything else.
			const rest: LhViewPart[] = [];
			const reasoning: LhViewPart[] = [];
			let textN = 0;
			let reasoningN = 0;
			// LIVE IS POSITIVE EVIDENCE (owner, 2026-10-05): a call renders
			// live ONLY when its own message is streaming THIS turn — session
			// busyness alone can never resurrect a settled call (the practice
			// bug: a thinking submission flipped the POSE turn's problem call
			// back to a spinner mid-transcript; live cards belong at the
			// bottom, and this gate is what puts them there by construction).
			const streamingMessage = live?.streamingIds.has(m.id) === true;
			for (const [contentIndex, block] of assistant.content.entries()) {
				if (block.type === "text") {
					// Ordinary text shows only from a settled reply: the voice guard
					// takes the tutor's out as each block ends (an empty block).
					if (streamingMessage || !block.text || afterFinalOutput.has(`${m.id}:${contentIndex}`)) continue;
					rest.push({ type: "text", id: `${m.id}-t${textN++}`, text: block.text, state: "done" });
				} else if (block.type === "thinking") {
					reasoning.push({ type: "reasoning", id: `${m.id}-r${reasoningN++}`, text: block.thinking, state: "done" });
				} else if (block.type === "toolCall") {
					const part = toolPartOf(block, live, streamingMessage);
					if ((QUESTION_TOOLS as readonly string[]).includes(block.name)) {
						part.sourceMessageId = m.id;
						part.sourceContentIndex = contentIndex;
					}
					if (block.name === SEND_TO_USER_TOOL) {
						// Failed generations never execute their calls; the
						// provider error UI already owns that outcome. A reply he
						// stopped keeps what it had shown him (failedOutputCallIds).
						if (assistant.stopReason === "error" || repeatedOutputs.has(block.id)) continue;
						const error = outputErrors.get(block.id);
						if (error) applyResult(part, error);
						if (part.state === "output-error") {
							rest.push(part);
						} else {
							const text = sendToUserText(block);
							if (text !== undefined) {
								// Streaming while its reply does: words still arriving.
								rest.push({ type: "text", id: `${m.id}-t${textN++}`, text, state: streamingMessage ? "streaming" : "done" });
							}
						}
						// No live tool card or acknowledgement: this channel is
						// ordinary prose, including while its arguments stream.
						continue;
					}
					// The conclusion's reveal join (owner round, 2026-10-05): the
					// hero of a conclude card is the modelSolution committed at POSE
					// time — a record fold, enriched here so the card renders pure.
					if (block.name === PRACTICE_CONCLUDE_TOOL) {
						part.reveal = modelSolutionForConclude(messages, block.id);
						part.problemInput = problemInputForConclude(messages, block.id);
					}
					rest.push(part);
					// The lesson's opening on the probe's end (round 19, M7): his
					// first step, read while the teacher plans, as ordinary prose.
					const opening = block.name === "probe_done" && assistant.stopReason !== "error" && assistant.stopReason !== "aborted" && !refusedProbes.has(block.id) ? probeOpeningText(block) : null;
					if (opening) rest.push({ type: "text", id: `${m.id}-t${textN++}`, text: opening, state: streamingMessage ? "streaming" : "done" });
				}
			}
			const parts: LhViewPart[] = [...reasoning, ...rest];
			if (parts.length === 0) {
				// An arrived-but-silent STREAMING message (owner, optimistic
				// round 3, 2026-10-02): the turn's first applied event can
				// carry empty content — project ONE empty reasoning part so
				// the message's ARRIVAL renders the thinking row (chat.tsx's
				// Reasoning isStreamings the last part: the same spinner +
				// shimmer as the placeholder it replaces — the handoff is
				// seamless and the two can never double). Settled empty
				// messages stay hidden (presentation-only).
				if (live?.streamingIds.has(m.id)) {
					parts.push({ type: "reasoning", id: `${m.id}-r0`, text: "", state: "done" });
				} else {
					continue;
				}
			}
			// The app's re-pose of his left questions opens its own run: it is
			// asked on the day he comes back, under that day's divider
			// (session-end.ts `resumedOn`).
			const group = isQuestionRepose(m) ? undefined : lastAssistant();
			if (group) {
				// Same group: the step separator renders between the steps.
				group.parts.push({ type: "step-start" }, ...parts);
			} else {
				out.push({ id: m.id, role: "assistant", parts: [{ type: "step-start" }, ...parts] });
			}
			continue;
		}
	}

	return out;
}

/** The dock-owned tools: question tools (client-owned results — the dock
 *  mounts on the dangling call) and the practice pose (its ack is FINAL —
 *  details: null, never replaced — and the card + dock read the call's
 *  input; the placeholder must never flip the part to output-available).
 *  PRACTICE (2026-10-04): problem joins the placeholder fork; conclude is
 *  a NORMAL tool part (its result acks with no payload, details null —
 *  but the ConcludeCard reads the call's input, and output-available with
 *  output undefined renders fine). */
function isPlaceholderResultTool(name: string): boolean {
	return (QUESTION_TOOLS as readonly string[]).includes(name) || name === "problem";
}

/** A tool call block → its view part, with the live execution layer.
 * `streamingMessage` — POSITIVE EVIDENCE (owner, 2026-10-05): this call's
 * own message is streaming THIS turn. The input-streaming shimmer keys on
 * it, never on session busyness: a call from a settled message can never
 * render live, whatever else is running. */
function toolPartOf(
	block: { id: string; name: string; arguments?: unknown },
	live: LiveTurnState | undefined,
	streamingMessage: boolean,
): LhViewPart {
	const part: LhViewPart = {
		type: `tool-${block.name}`,
		toolCallId: block.id,
		input: block.arguments,
	};
	const exec = live?.executions.get(block.id);
	const isQuestion = isPlaceholderResultTool(block.name);
	if (exec) {
		if (exec.isError) {
			// An invalid call NEVER becomes input-available — the dock's mount
			// gate keys on the clean execution end (the live modal-realism
			// crash: a malformed quiz must never mount).
			part.state = "output-error";
			part.rawInput = block.arguments;
			part.errorText = exec.errorText ?? "The tool call failed.";
		} else if (isQuestion) {
			// Fork 2: the clean "Question posed" placeholder is IGNORED —
			// question tools are client-owned; the dock mounts on the clean
			// end, the answer arrives as a real toolResult.
			part.state = "input-available";
		} else {
			part.state = "output-available";
			part.output = exec.output;
		}
	} else {
		// No execution yet: live ONLY on positive evidence — the call's own
		// message is streaming this turn (its arguments may literally be
		// mid-write). Anything else is a dangling call from a settled
		// message — the dock's pending state, never a shimmer.
		part.state = streamingMessage ? "input-streaming" : "input-available";
	}
	return part;
}

function applyResultTo(part: LhViewPart | undefined, result: ToolResultMessage): void {
	if (part) {
		// Fork 2 (owner, Wave D): the clean "Question posed" placeholder
		// (details: null — tool-execute questionResult) is client-owned
		// question territory. The dock mounts on the dangling call; the
		// AnsweredCard renders only the learner's REAL answer (details set).
		// Flipping the part to output-available on the placeholder would hand
		// AnsweredCard a null and crash the render (the live crash, 2026-09-26).
		const tool = part.type.startsWith("tool-") ? part.type.slice("tool-".length) : part.type;
		const isQuestion = isPlaceholderResultTool(tool);
		if (isQuestion && !result.isError && result.details == null) {
			// The placeholder fork (fork 2) stands: the clean pose/ask ack carries
			// no card data — NEVER output-available. But the call IS settled
			// (the practice bug, 2026-10-05: this early-return left the part on
			// whatever toolPartOf guessed, which mid-turn resurrected a settled
			// problem as a live spinner). input-available is the settled truth:
			// the ProblemCard reads the call's input, the dock keys on the
			// native fold — neither wants the ack's (null) payload.
			part.state = "input-available";
			return;
		}
		applyResult(part, result);
	}
	// A result with no visible part (e.g. a call whose assistant message
	// rendered nothing) is dropped from the view — the record keeps it.
}

/** A marker's projected message (handoff/steers) or splice (plan block). */
/** A delivered demo or figure, joined onto the tool part that called for
 *  it (`artifact`): the steer's id carries its saved invert switch. */
export interface PlacedArtifact {
	messageId: string;
	data: SubagentArtifactData;
}

/** A built demo or figure: what the lesson draws at its call. A failure
 *  keeps its own note where it was read. */
function placedAtCall(artifact: { kind: SubagentArtifactData["kind"]; result: SubagentArtifactData["result"] }): boolean {
	return (artifact.kind === "demo" || artifact.kind === "visual") && artifact.result !== undefined && !isSubagentFailure(artifact.kind, artifact.result);
}

/** The tool part of a call, newest first. */
function callPart(out: readonly LhViewMessage[], toolCallId: string | undefined): LhViewPart | undefined {
	if (!toolCallId) return undefined;
	for (let i = out.length - 1; i >= 0; i--) {
		const part = out[i]!.parts.findLast((p) => p.type.startsWith("tool-") && p.toolCallId === toolCallId);
		if (part) return part;
	}
	return undefined;
}

function projectMarker(marker: LhMarkerMessage, out: LhViewMessage[]): void {
	switch (marker.customType) {
		case "course-context":
		case "setup-note":
			return; // model-facing (the course brief, the setup's findings): nothing to render
		case "ungraded-answer":
			return; // model-facing: grade the answer a stop cut off
		case "stopped-read":
			return; // model-facing: what he read of a reply he stopped
		case "session-mode":
			return; // the creation's starting mode: nothing to render
		case "graph-context": {
			// The session's map context (owner, 2026-10-04): user-side —
			// a minimal collapsible card ABOVE the first user message;
			// never a text bubble (scaffolding, like the thinking card).
			out.push({
				id: marker.id,
				role: "user",
				parts: [{ type: "data-graph-context", id: `gc_${marker.id}`, data: marker.details }],
			});
			return;
		}
		case "task-continue": {
			// His Continue on the task: its title, the part's text and the step
			// he left it at when the record names them (TaskContinueLine), else a seam that
			// draws nothing, as a session's resume. The model reads the content.
			out.push({
				id: marker.id,
				role: "user",
				parts: [{ type: "data-task-continue", id: `tc_${marker.id}`, data: marker.details }],
			});
			return;
		}
		case "session-resume": {
			out.push({
				id: marker.id,
				role: "user",
				parts: [{ type: "data-session-resume", id: `sr_${marker.id}`, data: marker.details }],
			});
			return;
		}
		case "probe-handoff": {
			out.push({
				id: marker.id,
				role: "user",
				parts: [{ type: "data-probe-handoff", id: `ph_${marker.id}`, data: marker.details }],
			});
			return;
		}
		case "mode-handoff": {
			out.push({
				id: marker.id,
				role: "user",
				parts: [{ type: "data-mode-handoff", id: `mh_${marker.id}`, data: marker.details }],
			});
			return;
		}
		case "subagent-steer": {
			const meta = marker.details as SubagentResultMeta;
			const artifact = marker.details as {
				kind: SubagentArtifactData["kind"];
				result: SubagentArtifactData["result"];
				ui?: SubagentArtifactData["ui"];
			};
			// A built demo or figure is drawn where the tutor called for it,
			// from its job the moment the job is done, before the tutor reads
			// it (round 13, 3 N1): its result draws there, never again here.
			const call = placedAtCall(artifact) ? callPart(out, meta.toolCallId) : undefined;
			if (call) {
				call.artifact = { messageId: marker.id, data: { kind: artifact.kind, result: artifact.result, ui: artifact.ui } } satisfies PlacedArtifact;
				out.push({ id: marker.id, role: "user", metadata: { subagentResult: meta, atCall: true }, parts: [textPart(marker.content)] });
				return;
			}
			out.push({
				id: marker.id,
				role: "user",
				metadata: { subagentResult: meta },
				parts: [
					textPart(marker.content),
					{
						type: "data-subagent-artifact",
						id: `sa_${marker.id}`,
						data: { kind: artifact.kind, result: artifact.result, ui: artifact.ui },
					},
				],
			});
			return;
		}
		case "subagent-abort": {
			const meta = marker.details as SubagentResultMeta & { aborted: true };
			out.push({
				id: marker.id,
				role: "user",
				metadata: { subagentResult: meta },
				parts: [textPart(marker.content), { type: "data-subagent-aborted", id: `sa_${marker.id}`, data: meta }],
			});
			return;
		}
		case "practice-thinking": {
			// The learner's working trace / committed answer (practice
			// sessions): a user-side card keyed on the structured details
			// (problemCallId, commit, text) — the register lives in the card,
			// not re-parsed from content.
			out.push({
				id: marker.id,
				role: "user",
				parts: [{ type: "data-practice-thinking", id: `pt_${marker.id}`, data: marker.images?.length ? { ...(marker.details as object), photos: marker.images } : marker.details }],
			});
			return;
		}
		case "practice-request": {
			// The dock's Hint, Show me or Explain instead: a learner row naming
			// the request (and the work he had written), never an answer card.
			out.push({
				id: marker.id,
				role: "user",
				parts: [{ type: "data-practice-request", id: `pr_${marker.id}`, data: marker.details }],
			});
			return;
		}
		case "practice-next": {
			// The learner's explicit move-on signal (owner round 16): a compact
			// centered system line — the mono-caps chrome register, not prose.
			// The model reads the marker's content; the transcript never shows
			// it (the label is chrome, single-sourced in the renderer).
			out.push({
				id: marker.id,
				role: "user",
				parts: [{ type: "data-practice-next", id: `pn_${marker.id}`, data: null }],
			});
			return;
		}
		case "done-tonight": {
			// His Done for tonight: a quiet section break, its words in the
			// renderer. The model reads the content; the transcript never does.
			out.push({
				id: marker.id,
				role: "user",
				parts: [{ type: "data-done-tonight", id: `dt_${marker.id}`, data: null }],
			});
			return;
		}
		case "dispute": {
			// His dispute of a mark: a learner row with what he said or
			// picked. The model reads the content; the row reads the details.
			out.push({
				id: marker.id,
				role: "user",
				parts: [{ type: "data-dispute", id: `dp_${marker.id}`, data: marker.details }],
			});
			return;
		}
		case "problem-dismissed":
			// UI-only (the ask-style dismissal): the synthesized conclude
			// pair — which rides the NEXT input — carries the record's face.
			return;
		case "compaction": {
			// THE MOMENT DIVIDER (owner round 14): minimal centered small
			// text at the compaction moment — where the user currently is
			// (the marker appends at the record's tail). Clicking opens the
			// full summary. The cut divider is emitted by the fold loop at
			// the kept boundary (see projectView).
			out.push({
				id: marker.id,
				role: "user",
				parts: [
					{
					type: "data-compaction",
					id: `cm_${marker.id}`,
					data: { content: marker.content, details: marker.details as CompactionDetails },
				},
				],
			});
			return;
		}
		case "plan-block": {
			// No message of its own: splice into the preceding assistant
			// group, IN FLOW after the last successful plan_init call.
			const group = out[out.length - 1];
			if (!group || group.role !== "assistant") return;
			const idx = lastSuccessfulPlanInit(group.parts);
			if (idx === -1) return;
			const { block } = marker.details as { planCallId: string; block: PlanBlockData };
			group.parts.splice(idx + 1, 0, { type: "data-plan-block", id: marker.id, data: block });
			return;
		}
	}
}
