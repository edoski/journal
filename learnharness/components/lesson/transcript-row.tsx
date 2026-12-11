"use client";

/**
 * One message of the lesson's transcript, memoized (T3 Code's
 * `TimelineRowContent = memo(...)` in MessagesTimeline.tsx). While the
 * tutor's reply streams, only its own row draws again: every settled row
 * keeps its message object (session-core `getState` reuses it) and its
 * facts (`rowFacts`, compared by value), so React skips it.
 *
 * The row reads only its message and its facts: whatever the lesson knows
 * that a row draws (a step's anchor, the open question, the active problem)
 * enters through `rowFacts`, so a change to it draws the row again.
 */

import { Fragment, memo } from "react";
import { Message, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import { MalformedQuestion } from "@/components/malformed-question";
import { artifactRenderers } from "@/components/artifacts";
import { SubagentSteerCard } from "@/components/artifacts/steer-card";
import { GraphContextCard, type GraphContextData } from "@/components/graph-context-card";
import { SectionBreak } from "@/components/lesson/section-break";
import { TaskContinueLine } from "@/components/lesson/task-continue-line";
import { DoneTonightLine } from "@/components/lesson/done-tonight";
import { partKey } from "@/components/lesson/roadmap-facts";
import { ProseQuestion } from "@/components/lesson/prose/prose-question";
import { DisputeBubble, ProseConclude, ProseProblem, RequestBubble, ThinkingBubble, type PracticeThinkingData } from "@/components/lesson/prose/prose-practice";
import { LearnerBubble } from "@/components/lesson/prose/learner-bubble";
import { messageAnchorId, textPartMessageId } from "@/src/core";
import type { ArtifactPartProps, ContinuedTask, DisputeDetails, LhViewMessage, LhViewPart, Photo, PracticeRequestDetails, QuestionAnswerData } from "@/src/core";

/** The task his Continue picked up, as its marker names it: its title,
 *  step and the part's text, or null for any other message and for a
 *  marker that names none. */
export function continuedTaskIn(m: LhViewMessage): ContinuedTask | null {
	if (m.role !== "user") return null;
	const data = m.parts.find((p) => p.type === "data-task-continue")?.data as Partial<ContinuedTask> | undefined;
	return typeof data?.title === "string" ? { title: data.title, step: data.step ?? null, passage: data.passage ?? null } : null;
}

/** A wake-pipeline steer message: user-role delivery whose metadata marks it
 * as a sub-agent result — rendered as an artifact card, never a bubble. */
export function isSubagentSteer(m: LhViewMessage): boolean {
	return (m.metadata as { subagentResult?: unknown } | undefined)?.subagentResult != null;
}

const QUESTION_PARTS = new Set(["tool-quiz", "tool-probe", "tool-ask_user_question", "tool-explain", "tool-recall"]);

/** What the lesson knows about one part that its row draws. */
export interface PartFacts {
	/** Where a plan step was first taught (roadmap-facts.ts). */
	stepAnchor?: string;
	/** The anchor of the first text part of its source message. */
	sourceAnchor?: string;
	/** A malformed question he can ask again (none while a turn runs). */
	malformed?: boolean;
	open?: boolean;
	repeat?: boolean;
	askedBelow?: boolean;
	spoken?: boolean;
	/** The open practice problem. */
	active?: boolean;
	/** A close drawn above his Done for today instead (marks-before-done.ts). */
	moved?: boolean;
}

/** What the lesson knows about one row that the row draws. */
export interface RowFacts {
	/** The resumed day's divider above it, by its day's label. */
	resumedDay: string | null;
	/** The app's opening words for a pressed start: no row. */
	opening: boolean;
	parts: readonly PartFacts[];
	/** The closes of his answers drawn above his Done for today's line. */
	doneBefore: ReadonlyArray<{ key: string; part: LhViewPart }>;
	courseGone: boolean;
	/** A question waits on him: a malformed one can't be asked again yet. */
	pending: boolean;
}

/** The lesson's facts a row reads, for every row. */
export interface TranscriptFacts {
	messages: readonly LhViewMessage[];
	resumedBefore: string | null;
	resumedDay: string | null;
	openingAt: number;
	anchors: ReadonlyMap<string, string>;
	sourceTextParts: ReadonlyMap<string, string>;
	/** The malformed questions, or null while a turn runs. */
	malformed: ReadonlyArray<{ messageId: string; contentIndex: number; toolCallId: string }> | null;
	pendingCallId: string | null;
	reasked: ReadonlySet<string>;
	leftBelow: ReadonlySet<string>;
	spoken: ReadonlySet<string>;
	activeProblemCallId: string | null;
	doneMarks: { before: ReadonlyMap<number, ReadonlyArray<{ message: number; part: number }>>; moved: ReadonlySet<string> };
	courseGone: boolean;
}

const NO_PARTS: readonly PartFacts[] = [];
const NO_DONE: ReadonlyArray<{ key: string; part: LhViewPart }> = [];

export function rowFacts(m: LhViewMessage, mi: number, t: TranscriptFacts): RowFacts {
	const parts = m.role === "assistant" ? m.parts.map((part, pi) => partFacts(part, mi, pi, t)) : NO_PARTS;
	const marks = m.parts.some((p) => p.type === "data-done-tonight") ? t.doneMarks.before.get(mi) : undefined;
	return {
		resumedDay: m.id === t.resumedBefore ? t.resumedDay : null,
		opening: mi === t.openingAt,
		parts,
		doneBefore: marks ? marks.map(({ message, part }) => ({ key: `${message}:${part}`, part: t.messages[message]!.parts[part]! })) : NO_DONE,
		courseGone: t.courseGone,
		pending: t.pendingCallId !== null,
	};
}

function partFacts(part: LhViewPart, mi: number, pi: number, t: TranscriptFacts): PartFacts {
	const key = partKey(mi, pi);
	const facts: PartFacts = { stepAnchor: t.anchors.get(key) };
	if (part.type === "text") {
		const sourceId = textPartMessageId(part.id);
		if (sourceId && t.sourceTextParts.get(sourceId) === part.id) facts.sourceAnchor = messageAnchorId(sourceId);
	} else if (QUESTION_PARTS.has(part.type)) {
		const id = part.toolCallId!;
		facts.malformed = !!t.malformed?.some((call) => call.messageId === part.sourceMessageId && call.contentIndex === part.sourceContentIndex && call.toolCallId === id);
		facts.open = t.pendingCallId === id && part.state !== "output-available";
		facts.repeat = t.reasked.has(id);
		facts.askedBelow = t.leftBelow.has(id);
		facts.spoken = t.spoken.has(id);
	} else if (part.type === "tool-problem") {
		facts.active = part.toolCallId === t.activeProblemCallId;
	} else if (part.type === "tool-conclude") {
		facts.moved = t.doneMarks.moved.has(key);
	}
	return facts;
}

const PART_FACTS: ReadonlyArray<keyof PartFacts> = ["stepAnchor", "sourceAnchor", "malformed", "open", "repeat", "askedBelow", "spoken", "active", "moved"];

export function sameRowFacts(a: RowFacts, b: RowFacts): boolean {
	if (a.resumedDay !== b.resumedDay || a.opening !== b.opening || a.courseGone !== b.courseGone || a.pending !== b.pending) return false;
	if (a.parts.length !== b.parts.length || a.doneBefore.length !== b.doneBefore.length) return false;
	for (let i = 0; i < a.parts.length; i++) for (const k of PART_FACTS) if (a.parts[i]![k] !== b.parts[i]![k]) return false;
	return a.doneBefore.every((d, i) => d.key === b.doneBefore[i]!.key && d.part === b.doneBefore[i]!.part);
}

export interface TranscriptRowProps {
	m: LhViewMessage;
	mi: number;
	facts: RowFacts;
	/** Ask a malformed question again (stable across renders). */
	onRetryMalformed: (call: { messageId: string; contentIndex: number; toolCallId: string }) => void;
}

function Row({ m, mi, facts, onRetryMalformed }: TranscriptRowProps) {
	const rowKey = m.id || `m-${mi}`;
	const body =
		m.role === "user" && isSubagentSteer(m) ? (
			// Sub-agent delivery (wake-pipeline steer): NO message bubble — the
			// artifact card sits in the transcript column directly, full width
			// and centered like the teacher's artifacts (contracts.ts "THE ASYNC
			// PROTOCOL" §4).
			<SubagentSteerCard message={m} figures="inline" />
		) : facts.opening ? (
			// The app's opening words for a pressed start (Start, Review, a
			// topic's name) are its instruction to the tutor, not his message:
			// no bubble (round 9).
			null
		) : continuedTaskIn(m) ? (
			// His Continue on a task: where he picks it up, before the tutor's
			// turn writes the step out (round 17, M8).
			<TaskContinueLine {...continuedTaskIn(m)!} />
		) : m.role === "user" && m.parts.some((p) => p.type === "data-session-resume" || p.type === "data-task-continue" || p.type === "data-probe-handoff" || p.type === "data-mode-handoff") ? (
			// The seams between the opening questions, planning, teaching and
			// practice draw nothing: the lesson names no phase (Edo, 14 Nov
			// 2026), and where he is in the plan is the top bar's roadmap.
			null
		) : m.role === "user" && m.parts.length > 0 && m.parts.every((p) => p.type.startsWith("data-")) ? (
			// Marker cards (custom messages, 2026-10-04): user-side scaffolding
			// renders as cards in the transcript column directly, NO chat bubble.
			<>
				{m.parts.map((part, pi) => {
					switch (part.type) {
						case "data-graph-context":
							return <GraphContextCard key={pi} data={part.data as GraphContextData} />;
						case "data-practice-thinking":
							return <ThinkingBubble key={pi} data={part.data as PracticeThinkingData} />;
						case "data-practice-request":
							return <RequestBubble key={pi} data={part.data as PracticeRequestDetails} />;
						case "data-practice-next":
							// The learner's move-on signal (owner round 16).
							return <SectionBreak key={pi} testId="practice-next-line" label="Next problem" />;
						case "data-done-tonight":
							return (
								<Fragment key={pi}>
									{facts.doneBefore.map(({ key, part: conclude }) => (
										<ProseConclude key={key} toolCallId={conclude.toolCallId!} input={conclude.input} output={conclude.output} reveal={conclude.reveal} state={conclude.state} />
									))}
									<DoneTonightLine />
								</Fragment>
							);
						case "data-dispute":
							return <DisputeBubble key={pi} data={part.data as DisputeDetails} />;
						// Compaction (the moment and the cut) is the tutor's
						// bookkeeping and draws nothing (round 8).
						default:
							return null;
					}
				})}
			</>
		) : m.role === "user" ? (
			// His words: a bubble on the right, with the mark of an answer he
			// gave in words (HIS_MESSAGE) under it.
			<LearnerBubble text={m.parts.filter((p) => p.type === "text").map((p) => p.text).join("\n")} photos={m.parts.filter((p) => p.type === "photos").flatMap((p) => p.data as Photo[])} markId={m.id} />
		) : (
			<Message from="assistant" className="max-w-full">
				{/* Visible overflow: a quiet row's hover fill reaches past the
				    text's edge (choice rows, disclosures), and the clip cut its
				    rounded corners square. Wide math and tables scroll in their
				    own boxes. */}
				<MessageContent className="w-full overflow-visible">
					{m.parts.map((part, pi) => <AssistantPart key={part.id || pi} part={part} pi={pi} facts={facts.parts[pi]!} pending={facts.pending} courseGone={facts.courseGone} onRetryMalformed={onRetryMalformed} />)}
				</MessageContent>
			</Message>
		);
	return (
		<>
			{facts.resumedDay !== null && <SectionBreak key={`resumed-${m.id}`} testId="resumed-day" label={facts.resumedDay} />}
			<Fragment key={rowKey}>{body}</Fragment>
		</>
	);
}

function AssistantPart({ part, pi, facts, pending, courseGone, onRetryMalformed }: { part: LhViewPart; pi: number; facts: PartFacts; pending: boolean; courseGone: boolean; onRetryMalformed: TranscriptRowProps["onRetryMalformed"] }) {
	const stepAnchor = facts.stepAnchor;
	// A tool call that errored BACK TO THE AGENT (validation failure,
	// malformed args) is invisible work — the agent reads the error and
	// retries; the lesson keeps that loop out of the column, and the turn's
	// own activity line covers it. Aborts are terminal and stay silent.
	if (part.state === "output-error" && part.type.startsWith("tool-") && part.errorText !== "Operation aborted") return null;
	switch (part.type) {
		case "text": {
			const sourceId = textPartMessageId(part.id);
			return (
				<div id={facts.sourceAnchor} data-source-message-id={sourceId ?? undefined} data-step-anchor={stepAnchor} className="lh-source-passage">
					<MessageResponse>{part.text}</MessageResponse>
				</div>
			);
		}
		case "reasoning":
			// Agent chrome out (owner): the tutor's thinking never shows in the lesson.
			return null;
		case "step-start":
			return null;
		case "data-plan-block":
			// The plan lives in the top bar's roadmap; the tutor's own words introduce it here.
			return null;
		// quiz/probe: the removed multiple-choice tools, drawn as an answered
		// question when an old transcript holds one.
		case "tool-quiz":
		case "tool-probe":
		case "tool-ask_user_question":
		case "tool-explain":
		case "tool-recall": {
			if (facts.malformed)
				return (
					<MalformedQuestion
						disabled={pending}
						reason={pending ? "Answer or discard the remaining question first." : undefined}
						onRetry={() => onRetryMalformed({ messageId: part.sourceMessageId as string, contentIndex: part.sourceContentIndex as number, toolCallId: part.toolCallId! })}
					/>
				);
			// The question is the end of the tutor's message, open or answered (prose-question.tsx).
			return (
				<ProseQuestion
					tool={part.type.slice("tool-".length)}
					toolCallId={part.toolCallId!}
					input={part.input}
					output={part.state === "output-available" ? (part.output as QuestionAnswerData) : undefined}
					photos={part.photos as Photo[] | undefined}
					open={facts.open === true}
					history={courseGone}
					stepAnchor={stepAnchor}
					repeat={facts.repeat === true}
					askedBelow={facts.askedBelow === true}
					spoken={facts.spoken === true}
				/>
			);
		}
		default: {
			// A tool call being WRITTEN: the turn's one working line below says
			// what the tutor is doing (round 16, m1). On settling, the
			// registry's card takes over below.
			if (part.type.startsWith("tool-") && part.state === "input-streaming") return null;
			// A problem is the tutor's words, its end a mark and a disclosure (prose-practice.tsx).
			if (part.type === "tool-problem") return <ProseProblem input={part.input} active={!courseGone && facts.active === true} />;
			if (part.type === "tool-conclude") {
				if (facts.moved) return null;
				return <ProseConclude toolCallId={part.toolCallId!} input={part.input} output={part.output} reveal={part.reveal} state={part.state} />;
			}
			// Artifact extension point (contracts.ts): job parts and future
			// artifacts render via the registry — add renderers there, not here.
			if (part.type.startsWith("tool-")) {
				const Renderer = artifactRenderers[part.type.slice("tool-".length)];
				if (Renderer) return <Renderer part={part as ArtifactPartProps["part"]} />;
			}
			return null;
		}
	}
}

export const TranscriptRow = memo(Row, (a, b) => a.m === b.m && a.mi === b.mi && a.onRetryMalformed === b.onRetryMalformed && sameRowFacts(a.facts, b.facts));
