/**
 * THE INPUT-EVENTS CONTRACT (Wave B, owner ruling 2026-09-26: "input
 * events now, in the same pass"): POST /api/chat carries `{chatId, input}`
 * — ONE explicit event, never a client transcript. The server owns the
 * record; a send tells it what HAPPENED, not what the client's list looks
 * like. The 409 merge-retry died with the full-list body (an input event
 * retries idempotently: nothing was appended when a POST is refused).
 *
 * The events (the complete client-originated input taxonomy):
 *   text    — a learner-authored user message (composer send, initial
 *             topic, the demo error-fix loop)
 *   answer  — the pending question's graded result (QuestionAnswerData,
 *             built client-side exactly as today; a dismissal is an answer
 *             carrying its flag). Server-side this becomes the call's
 *             native tool result — fork 1's normal agent history.
 *   continue — run the next turn on the current record (mount
 *             continuations, job-settle re-syncs: the record ends at an
 *             answered question with no teacher reaction yet).
 *   retry   — retry a failed model response (issue #110), without new
 *             input. Failed attempts stay in the record; only the retry's
 *             temporary agent history omits the trailing failures.
 *   tonight — Done for tonight: whatever he left open resolves unanswered
 *             (a question as a dismissal, its answer never shown; a
 *             problem as dismissed, nothing recorded) and the agent closes.
 *
 * (The plan verdict input died 2026-09-26 with the verdict itself — the
 * learner's post-plan reply is a natural text message.)
 *
 * Server-originated delivery (the wake pipeline's steers) is NOT a client
 * input — the handler accepts it on the same path (TurnInput) so every
 * turn rides one composition.
 */

import { dismissedAnswer, picksStop, type LeftDraft, type QuestionAnswerData } from "./question-core.ts";
import { parsePhotos, type Photo } from "./photos.ts";
import { parseQuestionInput } from "./tool-parts.ts";
import type { ContinuedTask, LhMessage } from "./native-messages.ts";
import type { AnswerSaves, SessionMode } from "./contracts/chat.ts";
import {
	activeProblemOf,
	newTaskContinueMessage,
	sessionTasksOf,
	sessionModeOf,
	concludedByDismissalPair,
	danglingQuestionOf,
	newAnswerResult,
	asksWhileOpen,
	toldWhileOpen,
	newNextMessage,
	newDoneTonightMessage,
	newDisputeMessage,
	DISPUTED_HOWS,
	type DisputedHow,
	respondingAgentOf,
	newProblemDismissedMarker,
	newThinkingMessage,
	newPracticeRequestMessage,
	hintsAsked,
	newUserMessage,
	newMessageId,
	malformedQuestionsOf,
	questionCallsOf,
	pendingProblemDismissalOf,
	newUngradedAnswerMessage,
	newStoppedReadMessage,
	ungradedAnswerOf,
	newAskedMessage,
	newUngradedWorkMessage,
	workAwaitingGradeOf,
	NEUTRAL_MARKERS,
} from "./native-messages.ts";
import { sessionEndOf } from "./session-end.ts";
import { readOfStop } from "./turn-cut.ts";
import { QUESTION_TOOLS, toolQuestionKind } from "./pending.ts";
import { markLinks } from "./answer-marks.ts";
import { isMarkResult, MARK_RESULTS, type MarkResult } from "./contracts/marks.ts";
import { CONFIDENCE_STATES, isConfidence, type Confidence } from "./contracts/course.ts";
import { isPracticeRequest, PRACTICE_REQUESTS, type PracticeRequest } from "./contracts/chat.ts";

/** One client-originated input event (the POST body's `input`). */
export type ChatInput =
	/** `photos`: his handwritten working (photos.ts). With a photo, the
	 *  text may be empty. */
	| { type: "text"; text: string; photos?: Photo[]; asked?: true }
	| { type: "answer"; toolCallId: string; answer: QuestionAnswerData; photos?: Photo[] }
	| { type: "continue" }
	/** The failed-turn retry (issue #110): the banner's Retry button. */
	| { type: "retry" }
	/** Explicit replacement of the current malformed question batch. */
	| { type: "retry-question"; messageId: string; contentIndex: number; toolCallId: string }
	/** The practice dock's two buttons (owner, 2026-10-04): the learner's
	 *  thinking on the ACTIVE problem — one lane (owner 2026-10-05):
	 *  whether it claims an answer is read from the text. One
	 *  problem may carry many submissions; each is its own turn. */
	| { type: "thinking"; problemCallId: string; text: string; confidence?: Confidence; photos?: Photo[] }
	/** The practice dock's request buttons (Hint, Show me, Explain
	 *  instead) on the ACTIVE problem: a request, never an answer. `text`
	 *  is the work in the field when he pressed it, if any. */
	| { type: "request"; problemCallId: string; request: PracticeRequest; text?: string }
	/** The practice move-on signal (owner round 16): the learner's
	 *  explicit go-ahead during the between-problems pause — the Next
	 *  chip or Enter on an empty composer. Practice sessions only, and
	 *  only with nothing active (mid-problem input rides the dock). */
	| { type: "next" }
	/** Done for tonight: he stops now, whatever is open. `draft` is what he
	 *  had typed in the open question's box (`toolCallId`), kept with the
	 *  question it was left on (`LeftDraft`). */
	| { type: "tonight"; draft?: { toolCallId: string } & LeftDraft }
	/** His dispute of an answer's mark (Edo, 14 Nov 2026): the answer's
	 *  call, the attempts that stood for it when he pressed Dispute, and
	 *  what he said is wrong or the mark he thinks is right (at least one).
	 *  `row` names the one try he disputes on a card of several ("First
	 *  try"), whose attempt alone `observations` holds (round 16, m19). */
	| { type: "dispute"; answerId: string; observations: string[]; row?: string; said?: string; proposed?: MarkResult; proposedHow?: DisputedHow };

/** A wake-pipeline steer delivery — same turn composition, server-origin.
 *  Wave C (2026-09-26): the idle wake carries EVERY queued marker as its
 *  input appends — with claimSteers deleted, the pump's wake is the only
 *  steer appender left (the in-run path hands markers to pi's own
 *  follow-up queue instead, so it never builds an input event). */
export type SteerInput = { type: "steers"; steers: LhMessage[] };

/** Every input the turn composition accepts. */
export type TurnInput = ChatInput | SteerInput;

/** The dismissal event (owner design 2026-10-03, "A2"): NEVER composes a
 *  turn — the silent route appends + persists and wakes nothing. The
 *  answer rides the event (mirroring the answer event) but must actually
 *  BE a dismissal: the silent path must never inject a live answer
 *  wake-free. Parallel question calls each get their own dismiss event;
 *  results reference their calls by id, so the appends stay independent. */
export type DismissInput =
	| { type: "dismiss"; toolCallId: string; answer: QuestionAnswerData }
	/** The problem discard (practice, owner 2026-10-04): ask-style — the
	 *  silent route appends the UI-only marker and wakes nothing; the
	 *  conclude pair rides the user's NEXT input (inputAppends). */
	| { type: "dismiss-problem"; problemCallId: string };

/** Parse and validate a dismissal event off a request body. */
export function parseDismissInput(input: unknown): DismissInput {
	if (typeof input !== "object" || input === null) throw new ChatInputError("input must be an object");
	const i = input as Record<string, unknown>;
	if (i.type === "dismiss-problem") {
		if (typeof i.problemCallId !== "string" || i.problemCallId.length === 0) {
			throw new ChatInputError("dismiss-problem input requires problemCallId");
		}
		return { type: "dismiss-problem", problemCallId: i.problemCallId };
	}
	if (i.type !== "dismiss") throw new ChatInputError(`unknown input type: ${String(i.type)}`);
	if (typeof i.toolCallId !== "string" || i.toolCallId.length === 0) {
		throw new ChatInputError("dismiss input requires toolCallId");
	}
	const answer = i.answer as QuestionAnswerData | undefined;
	if (typeof answer !== "object" || answer === null) {
		throw new ChatInputError("dismiss input requires the dismissal answer object");
	}
	if (answer.dismissed !== true) {
		throw new ChatInputError("dismiss input's answer must be a dismissal (dismissed: true)");
	}
	return { type: "dismiss", toolCallId: i.toolCallId, answer };
}

/** A mid-turn steer (owner arc 2026-10-03): the learner's composer message
 *  for a RUNNING turn — queued on pi's steering rail (agent.steer, drained
 *  at the next response boundary INSIDE the same run). NOT a follow-up:
 *  it never extends an ended run, and it never composes a turn of its own
 *  (a send with no live turn is a plain text send, which already exists).
 *  The id is client-minted (steer_<localid>): the queued indicator keys on
 *  it, and the drain's message events upsert the real card by the same id. */
export type UserSteerInput = { type: "steer"; id: string; text: string; photos?: Photo[] };

/** Parse and validate a steer event off a request body. */
export function parseUserSteerInput(input: unknown): UserSteerInput {
	if (typeof input !== "object" || input === null) throw new ChatInputError("input must be an object");
	const i = input as Record<string, unknown>;
	if (i.type !== "steer") throw new ChatInputError(`unknown input type: ${String(i.type)}`);
	if (typeof i.id !== "string" || i.id.length === 0) {
		throw new ChatInputError("steer input requires a client-minted id");
	}
	const photos = photosOrThrow(i.photos);
	if (typeof i.text !== "string" || (i.text.trim().length === 0 && photos.length === 0)) {
		throw new ChatInputError("steer input requires non-empty text or a photo");
	}
	return { type: "steer", id: i.id, text: i.text, ...(photos.length ? { photos } : {}) };
}

/** The native appends a dismissal makes (pure — same orphan discipline
 *  as answers: the call must be a DANGLING question call, or — the
 *  practice variant — the ACTIVE problem). */
export function dismissAppends(record: { messages: LhMessage[] }, input: DismissInput): LhMessage[] {
	if (input.type === "dismiss-problem") {
		const active = activeProblemOf(record.messages);
		if (!active || active.toolCallId !== input.problemCallId) {
			throw new ChatInputError("dismiss-problem input targets no active problem");
		}
		return [newProblemDismissedMarker(input.problemCallId)];
	}
	const pending = danglingQuestionOf(record.messages);
	if (!pending || pending.toolCallId !== input.toolCallId) {
		throw new ChatInputError("dismiss input targets no pending question call");
	}
	if (input.answer.kind !== toolQuestionKind(pending.tool)) {
		throw new ChatInputError("dismiss input's answer kind does not match the question");
	}
	return [newAnswerResult(input.toolCallId, pending.tool, input.answer)];
}

/** A malformed input event (the honest 400 — the orphan-trap discipline). */
export class ChatInputError extends Error {}

function photosOrThrow(raw: unknown): Photo[] {
	const photos = parsePhotos(raw);
	if (typeof photos === "string") throw new ChatInputError(photos);
	return photos;
}

/** Parse and validate an input event off a request body. */
export function parseChatInput(input: unknown): ChatInput {
	if (typeof input !== "object" || input === null) throw new ChatInputError("input must be an object");
	const i = input as Record<string, unknown>;
	switch (i.type) {
		case "text": {
			// A photo alone is a message (his working, no words).
			const photos = photosOrThrow(i.photos);
			if (typeof i.text !== "string" || ((i.text as string).trim().length === 0 && photos.length === 0)) {
				throw new ChatInputError("text input requires non-empty text or a photo");
			}
			return { type: "text", text: i.text, ...(photos.length ? { photos } : {}), ...(i.asked === true ? { asked: true as const } : {}) };
		}
		case "answer":
			if (typeof i.toolCallId !== "string" || i.toolCallId.length === 0) {
				throw new ChatInputError("answer input requires toolCallId");
			}
			if (typeof i.answer !== "object" || i.answer === null) {
				throw new ChatInputError("answer input requires the graded answer object");
			}
			{
				const confidence = (i.answer as { confidence?: unknown }).confidence;
				if (confidence !== undefined && !isConfidence(confidence)) {
					throw new ChatInputError(`answer confidence must be one of ${CONFIDENCE_STATES.join(", ")}`);
				}
			}
			{
				const photos = photosOrThrow(i.photos);
				if (photos.length && (i.answer as { dismissed?: unknown }).dismissed === true) {
					throw new ChatInputError("a skipped question carries no photo");
				}
				return { type: "answer", toolCallId: i.toolCallId, answer: i.answer as QuestionAnswerData, ...(photos.length ? { photos } : {}) };
			}
		case "continue":
			return { type: "continue" };
		case "retry":
			return { type: "retry" };
		case "retry-question":
			if (typeof i.messageId !== "string" || !i.messageId || typeof i.toolCallId !== "string" || !i.toolCallId ||
				typeof i.contentIndex !== "number" || !Number.isSafeInteger(i.contentIndex) || i.contentIndex < 0) {
				throw new ChatInputError("retry-question input requires an exact question occurrence");
			}
			return { type: "retry-question", messageId: i.messageId, contentIndex: i.contentIndex, toolCallId: i.toolCallId };
		case "thinking":
			if (typeof i.problemCallId !== "string" || i.problemCallId.length === 0) {
				throw new ChatInputError("thinking input requires problemCallId");
			}
			{
				// A photo of the working alone is a submission.
				const photos = photosOrThrow(i.photos);
				if (typeof i.text !== "string" || (i.text.trim().length === 0 && photos.length === 0)) {
					throw new ChatInputError("thinking input requires non-empty text or a photo");
				}
				if (i.confidence !== undefined && !isConfidence(i.confidence)) {
					throw new ChatInputError(`thinking input confidence must be one of ${CONFIDENCE_STATES.join(", ")}`);
				}
				return {
					type: "thinking",
					problemCallId: i.problemCallId,
					text: i.text,
					...(i.confidence !== undefined ? { confidence: i.confidence } : {}),
					...(photos.length ? { photos } : {}),
				};
			}
		case "request":
			if (typeof i.problemCallId !== "string" || i.problemCallId.length === 0) {
				throw new ChatInputError("request input requires problemCallId");
			}
			if (!isPracticeRequest(i.request)) {
				throw new ChatInputError(`request input must be one of ${PRACTICE_REQUESTS.join(", ")}`);
			}
			if (i.text !== undefined && typeof i.text !== "string") throw new ChatInputError("request input text must be a string");
			return {
				type: "request",
				problemCallId: i.problemCallId,
				request: i.request,
				...(typeof i.text === "string" && i.text.trim() ? { text: i.text } : {}),
			};
		case "next":
			return { type: "next" };
		case "tonight": {
			const draft = i.draft as { toolCallId?: unknown; text?: unknown; confidence?: unknown } | undefined;
			if (draft === undefined) return { type: "tonight" };
			if (!draft || typeof draft.toolCallId !== "string" || !draft.toolCallId || typeof draft.text !== "string") {
				throw new ChatInputError("tonight input draft requires toolCallId and text");
			}
			if (draft.confidence !== undefined && !isConfidence(draft.confidence)) {
				throw new ChatInputError(`tonight input draft confidence must be one of ${CONFIDENCE_STATES.join(", ")}`);
			}
			if (!draft.text.trim()) return { type: "tonight" };
			return { type: "tonight", draft: { toolCallId: draft.toolCallId, text: draft.text, ...(draft.confidence !== undefined ? { confidence: draft.confidence } : {}) } };
		}
		case "dispute": {
			if (typeof i.answerId !== "string" || i.answerId.length === 0) throw new ChatInputError("dispute input requires answerId");
			const observations = Array.isArray(i.observations) ? i.observations : [];
			if (observations.length === 0 || !observations.every((id) => typeof id === "string" && /^o\d+$/.test(id))) {
				throw new ChatInputError("dispute input requires the observation ids (o12) that stand for the answer");
			}
			if (i.row !== undefined && (typeof i.row !== "string" || !i.row.trim())) throw new ChatInputError("dispute input row must name the try");
			if (i.said !== undefined && typeof i.said !== "string") throw new ChatInputError("dispute input said must be a string");
			if (i.proposed !== undefined && !isMarkResult(i.proposed)) throw new ChatInputError(`dispute input proposed must be one of ${MARK_RESULTS.join(", ")}`);
			if (i.proposedHow !== undefined && !(DISPUTED_HOWS as readonly unknown[]).includes(i.proposedHow)) throw new ChatInputError(`dispute input proposedHow must be one of ${DISPUTED_HOWS.join(", ")}`);
			const said = typeof i.said === "string" ? i.said.trim() : "";
			if (!said && i.proposed === undefined && i.proposedHow === undefined) throw new ChatInputError("dispute input requires what he says is wrong, the mark he thinks is right or how it should count");
			return {
				type: "dispute",
				answerId: i.answerId,
				observations: observations as string[],
				...(typeof i.row === "string" ? { row: i.row.trim() } : {}),
				...(said ? { said } : {}),
				...(i.proposed !== undefined ? { proposed: i.proposed } : {}),
				...(i.proposedHow !== undefined ? { proposedHow: i.proposedHow as DisputedHow } : {}),
			};
		}
		default:
			throw new ChatInputError(`unknown input type: ${String(i.type)}`);
	}
}

/**
 * The native appends an input event makes to the record (pure). The caller
 * persists them write-ahead; the agent's context is the record plus these.
 *
 * Answer validation is the orphan-400 discipline: the call must be a
 * DANGLING QUESTION call in the record (posed, never answered) — anything
 * else 400s honestly instead of silently interrupting a question or
 * double-answering.
 */
export function inputAppends(
	record: { messages: LhMessage[]; kind?: SessionMode; answerSaves?: AnswerSaves },
	input: ChatInput,
): LhMessage[] {
	switch (input.type) {
		case "text":
			return [...dismissalConclusion(record), ...ungradedNote(record), ...stoppedReadNote(record), ...askedNote(record, input), newUserMessage(input.text, input.photos)];
		case "answer": {
			const pending = danglingQuestionOf(record.messages);
			if (!pending || pending.toolCallId !== input.toolCallId) {
				throw new ChatInputError("answer input targets no pending question call");
			}
			const result = newAnswerResult(input.toolCallId, pending.tool, input.answer, input.photos, asksWhileOpen(record.messages, pending), toldWhileOpen(record.messages, pending));
			// His pick of the tutor's own stop is his Done for today (round 14,
			// M6: "Stop here for today" sent as a plain answer opened sheet 4).
			return pending.tool === "ask_user_question" && picksStop(pending.input, input.answer)
				? [result, newDoneTonightMessage(respondingAgentOf(record.messages, record.kind))]
				: [result];
		}
		case "continue":
			return [...dismissalConclusion(record), ...stoppedReadNote(record)];
		case "retry":
			// The input already landed write-ahead. retryDrops affects only
			// the temporary agent history — nothing new appends here.
			return [];
		case "retry-question":
			return questionRecoveryAppends(record.messages, input);
		case "thinking": {
			const active = activeProblemOf(record.messages);
			if (!active || active.toolCallId !== input.problemCallId) {
				throw new ChatInputError("thinking input targets no active problem");
			}
			return [...dismissalConclusion(record), newThinkingMessage(input.problemCallId, input.text, input.confidence, input.photos)];
		}
		case "request": {
			const active = activeProblemOf(record.messages);
			if (!active || active.toolCallId !== input.problemCallId) {
				throw new ChatInputError("request input targets no active problem");
			}
			return [newPracticeRequestMessage(input.problemCallId, input.request, input.text, hintsAsked(record.messages, input.problemCallId) + 1)];
		}
		case "next": {
			// Honest 400s, the thinking gate's discipline: the signal is a
			// between-problems affordance — practice mode only, nothing
			// active (mid-problem input rides the dock), and the client gates
			// make violations unreachable in practice anyway.
			if (sessionModeOf(record.messages, record.kind) !== "practice") {
				throw new ChatInputError("next input is a practice-session affordance");
			}
			if (activeProblemOf(record.messages)) {
				throw new ChatInputError("next input requires no active problem");
			}
			return [...dismissalConclusion(record), newNextMessage()];
		}
		case "tonight":
			return tonightAppends(record, input.draft);
		case "dispute":
			return disputeAppends(record, input);
	}
}

/** The question an answer answered: a graded question's text, the
 *  statement of the problem a conclude ended, or for an answer he gave in
 *  words what the tutor asked before it. Null when the record holds no
 *  such answer. Pure. */
export function answeredQuestionText(messages: readonly LhMessage[], answerId: string): string | null {
	const said = messages.findIndex((m) => m.role === "user" && m.id === answerId);
	if (said >= 0) return askedBefore(messages, said);
	const at = messages.findIndex((m) => m.role === "toolResult" && m.toolCallId === answerId && !m.isError);
	if (at < 0) return null;
	const result = messages[at] as LhMessage & { role: "toolResult" };
	if (result.toolName !== "conclude") {
		const text = (result.details as { questionText?: unknown } | null)?.questionText;
		return typeof text === "string" ? text : null;
	}
	for (let i = at - 1; i >= 0; i--) {
		const m = messages[i]!;
		if (m.role !== "assistant") continue;
		const pose = m.content.findLast((b) => b.type === "toolCall" && b.name === "problem");
		if (pose?.type !== "toolCall") continue;
		const args = typeof pose.arguments === "string" ? (JSON.parse(pose.arguments) as unknown) : pose.arguments;
		const statement = (args as { statement?: unknown } | null)?.statement;
		return typeof statement === "string" ? statement : "";
	}
	return "";
}

/** What the tutor asked before an answer he gave in words: the last
 *  paragraph of its newest words before his message ("" when none). */
function askedBefore(messages: readonly LhMessage[], at: number): string {
	for (let i = at - 1; i >= 0; i--) {
		const m = messages[i]!;
		if (m.role !== "assistant") continue;
		const words = m.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("\n").trim();
		if (words) return words.split(/\n\s*\n/).at(-1)!.trim();
	}
	return "";
}

/** A dispute's appends (pure): a pending problem dismissal's conclude
 *  pair, then the dispute itself. Refused when the answer carries no mark
 *  the record links to it (answer-marks.ts). An open question is left as
 *  it is: the agent reads it as set aside and asks it again. */
export function disputeAppends(record: { messages: LhMessage[]; answerSaves?: AnswerSaves }, input: Extract<ChatInput, { type: "dispute" }>): LhMessage[] {
	const question = answeredQuestionText(record.messages, input.answerId);
	if (question === null || !markLinks(record)[input.answerId]) {
		throw new ChatInputError("dispute input targets no marked answer");
	}
	const { answerId, observations, row, said, proposed, proposedHow } = input;
	return [...dismissalConclusion(record), newDisputeMessage({ answerId, observations, ...(row ? { row } : {}), ...(said ? { said } : {}), ...(proposed ? { proposed } : {}), ...(proposedHow ? { proposedHow } : {}) }, question)];
}

/** Done for tonight's appends (pure). Every answerable question in the
 *  newest batch resolves as a dismissal with reason "tonight", adjacent to
 *  its call, so its answer is never revealed and nothing grades it. An
 *  active problem is dropped the way a discard drops it, with its conclude
 *  pair carried now instead of by a later input, unless his work on it
 *  waits for its grade (`workAwaitingGradeOf`): the closing turn grades
 *  that through `conclude`. The marker comes last:
 *  the learner input the turn answers. */
export function tonightAppends(record: { messages: LhMessage[]; kind?: SessionMode }, draft?: { toolCallId: string } & LeftDraft): LhMessage[] {
	const withheld = questionCallsOf(record.messages)
		.filter((call) => call.status === "answerable")
		.map((call) => {
			const left = dismissedAnswer(toolQuestionKind(call.tool), parseQuestionInput(call.tool, call.input)?.question ?? "", "tonight");
			// His half answer stays with the question it was left on.
			const kept = draft?.toolCallId === call.toolCallId ? { text: draft.text, ...(draft.confidence ? { confidence: draft.confidence } : {}) } : null;
			return newAnswerResult(call.toolCallId, call.tool, kept ? { ...left, draft: kept } : left);
		});
	const active = activeProblemOf(record.messages);
	const dropped = !active
		? dismissalConclusion(record)
		: workAwaitingGradeOf(record.messages, active.toolCallId)
			? [newUngradedWorkMessage()]
			: [newProblemDismissedMarker(active.toolCallId), ...concludedByDismissalPair(active.toolCallId, "tonight")];
	return [...withheld, ...dropped, ...ungradedNote(record), newDoneTonightMessage(respondingAgentOf(record.messages, record.kind))];
}

/** The note an answer cut off before its grade rides his next input
 *  with (`ungradedAnswerOf`), so the record holds it however he goes on:
 *  Try again resumes that turn by itself. */
/** A message he sent from Ask goes to the tutor marked as a question:
 *  beside the open problem, or after the question it set aside. */
function askedNote(record: { messages: LhMessage[] }, input: Extract<ChatInput, { type: "text" }>): LhMessage[] {
	if (!input.asked) return [];
	return [newAskedMessage(activeProblemOf(record.messages) && !pendingProblemDismissalOf(record.messages) ? "problem" : "question")];
}

/** The note a reply he stopped mid-message gives his next input: what he
 *  read of it, which the tutor's session never held (`readOfStop`). */
function stoppedReadNote(record: { messages: LhMessage[] }): LhMessage[] {
	const read = readOfStop(record.messages);
	return read.length ? [newStoppedReadMessage(read)] : [];
}

function ungradedNote(record: { messages: LhMessage[] }): LhMessage[] {
	const question = ungradedAnswerOf(record.messages);
	return question === null ? [] : [newUngradedAnswerMessage(question)];
}

/** Validate before any turn effects, then again against current saved truth.
 * Never accepts a failed/aborted generation (the existing Retry/new-message
 * paths own those), a stale occurrence, a batch later input has passed, or
 * an answerable sibling. */
export function questionRecoveryAppends(
	messages: readonly LhMessage[],
	input: Extract<ChatInput, { type: "retry-question" }>,
): LhMessage[] {
	const malformed = malformedQuestionsOf(messages);
	if (!malformed.some(call => call.messageId === input.messageId && call.contentIndex === input.contentIndex && call.toolCallId === input.toolCallId)) {
		throw new ChatInputError("This malformed question is no longer available to retry. Refresh the session.");
	}
	if (questionCallsOf(messages).some(call => call.status === "answerable")) throw new ChatInputError("Answer or discard the remaining question before retrying this one.");
	return malformed.map(call => ({
		id: newMessageId(), role: "toolResult", toolCallId: call.toolCallId, toolName: call.tool,
		content: [{ type: "text", text: `Tool call "${call.tool}" could not be displayed as a complete question. The learner requested a replacement, not an answer: save no attempt for it. Re-issue the question with complete, valid arguments.` }],
		details: { questionRecovery: true }, isError: true, timestamp: Date.now(),
	}));
}

/** The failure owning the ephemeral banner. Plan presentation and
 * compaction do not resolve an error; substantive later input/output does.
 * This is deliberately broader than Retry eligibility below. */
export function failedResponseAtEnd(messages: readonly LhMessage[]): Extract<LhMessage, { role: "assistant" }> | undefined {
	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i]!;
		if (m.role === "custom" && (m.customType === "plan-block" || m.customType === "compaction")) continue;
		return m.role === "assistant" && m.stopReason === "error" ? m : undefined;
	}
	return undefined;
}

/** Does the record end in a failure with input that can be retried?
 * Aborts are deliberate stops; compaction after a failure requires new
 * learner input rather than a retry using a changed context. */
export function endsInFailedTurn(messages: readonly LhMessage[]): boolean {
	const { ids, before } = failedTail(messages);
	return ids.size > 0 && before !== undefined && before.role !== "assistant";
}

/** The ids omitted ONLY from the retry's temporary agent history.
 * Failed attempts (including partial text and their ids) stay on disk.
 * Pi's provider conversion already skips error/aborted responses, but
 * continue() rejects an assistant tail BEFORE conversion. Omitting the
 * trailing failures lets that continuation start from the saved input or
 * completed tool results without replaying tools or resubmitting input.
 * Plan blocks may follow the failure and stay; later compaction blocks
 * Retry without changing compaction itself. */
export function retryDrops(messages: readonly LhMessage[]): Set<string> {
	const { ids, before } = failedTail(messages);
	if (ids.size === 0) {
		const failure = failedResponseAtEnd(messages);
		if (failure) {
			throw new ChatInputError(`${failure.errorMessage ?? "An error occurred."}\n\nThis response cannot be retried after compaction. Send a new message to continue.`);
		}
		throw new ChatInputError("retry input requires a failed turn to retry");
	}
	if (!before || before.role === "assistant") throw new ChatInputError("retry input leaves no input to continue from");
	return ids;
}

/** Walk back over failed assistants and UI-only plan blocks. A compaction
 * is a boundary, not a marker Retry may cross. A failure AFTER a compaction
 * can still retry: that compacted context was already its starting state. */
function failedTail(messages: readonly LhMessage[]): { ids: Set<string>; before: LhMessage | undefined } {
	const ids = new Set<string>();
	let i = messages.length - 1;
	for (; i >= 0; i--) {
		const m = messages[i]!;
		if (m.role === "assistant" && m.stopReason === "error") ids.add(m.id);
		else if (!(m.role === "custom" && m.customType === "plan-block")) break;
	}
	return { ids, before: messages[i] };
}

/** The deferred conclude synthesis (owner ruling, 2026-10-04): a
 *  problem-dismissal marker waits for the user's next input — the pair
 *  (synthetic conclude call + ack) rides ahead of it, so the agent reads
 *  the dismissal through its own vocabulary and the slot frees. Pure;
 *  empty when nothing dismissals pend. */
function dismissalConclusion(record: { messages: LhMessage[] }): LhMessage[] {
	const problemCallId = pendingProblemDismissalOf(record.messages);
	return problemCallId ? concludedByDismissalPair(problemCallId) : [];
}

/** Is this tool name a question tool (dock-owned, answer-gated)? */
export function isQuestionTool(name: string): boolean {
	return (QUESTION_TOOLS as readonly string[]).includes(name);
}

/** Continue on the task a session holds, as the chat opens (pure): the
 *  line that shows the step he left it at (`task`, the server's read of the
 *  map), with no turn, as Resume poses a left question again (round 21, m7).
 *  None unless it holds an open task, nothing in it waits on him or owes him
 *  a reply (a posed question or problem is where he goes on, and a cut reply
 *  waits for Try again), and his last Continue is not still the record's
 *  end: a reload or a second press draws it once. */
export function taskContinueAppends(record: { messages: LhMessage[] }, task: ContinuedTask): LhMessage[] {
	const { messages } = record;
	const tasks = sessionTasksOf(messages);
	if (tasks.length === 0 || danglingQuestionOf(messages) || activeProblemOf(messages) || sessionEndOf(messages, undefined) === "cut") return [];
	for (let i = messages.length - 1; i >= 0; i--) {
		const m = messages[i]!;
		if (m.role !== "custom" || !NEUTRAL_MARKERS.includes(m.customType)) break;
		if (m.customType === "task-continue") return [];
	}
	return [...dismissalConclusion(record), newTaskContinueMessage(tasks, task)];
}
