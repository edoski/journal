import { homedir } from "node:os";
import type { AgentMessage, AgentTool } from "@earendil-works/pi-agent-core";
import { invalidInputResult, questionResult } from "./tool-execute.ts";
import type { ToolCall, Usage } from "@earendil-works/pi-ai";
import { SdkAgent, type SdkAgentConfig } from "./sdk/agent.ts";
import type { SdkEngine } from "./sdk/engine.ts";
import type { SessionStore } from "./sdk/session-files.ts";
import type { ChatSession } from "../core/sdk-session.ts";
import { courseRecordPrompt, sourcePromptTexts } from "./prompt-segments.ts";
import { courseTools, type CourseToolContext } from "./tools/course.ts";
import {
	askUserQuestionTool,
	createProberTools,
	createTeacherTools,
	type ProbeDoneContext,
	type ProberToolContext,
	type TeacherToolContext,
} from "./tools.ts";
import { practiceTools, type PracticeToolContext } from "./tools/practice.ts";
import { healToolRecord, withArgumentHeal } from "./tools/heal.ts";
import { sendToUserTool } from "./tools/send-to-user.ts";
import { setupTools, type SetupToolContext } from "./tools/setup.ts";
import { jobTools, type JobToolContext } from "./tools/jobs.ts";
import { explainInputObject, explainInputProblems } from "../core/question-core.ts";
import { QUESTION_TOOLS } from "../core/pending.ts";
import { MODE_HANDOFF_TOOLS, PRACTICE_CONCLUDE_TOOL, PRACTICE_PROBLEM_TOOL, SEND_TO_USER_TOOL, danglingQuestionOf, opensTurn, type LhMessage } from "../core/native-messages.ts";
import { LESSON_PROGRESS_TOOL, lessonProgressOf } from "../core/contracts/plan.ts";
import { CHAT_EFFORT, CLAUDE_MODEL } from "../core/contracts/claude.ts";

const PROBE_DONE_TOOL = "probe_done";
/** The prober's `explain`: only the lesson's first step's question. */
const STEP_QUESTION_TOOL = "explain";
import { VoiceGuard } from "./voice-guard.ts";
import { ClosedTurn } from "./closed-turn.ts";
import { showWholeSentences } from "./streamed-message.ts";

/**
 * The two teaching-side agents (docs/probe-teach-split.md): the PROBER and
 * the TEACHER. Same transcript, different prompts and tool sets; the
 * chat-handler constructs ONE per request off the transcript's seam
 * (probe_done = teacher). Each turn builds one from the record and the
 * record's map to the lesson's Claude Code session (sdk/agent.ts): the
 * record is what every page reads, the session is the model's memory.
 *
 * Engines are injectable so tests can pass a scripted fake of the Agent SDK
 * and drive deterministic lessons (see tests/chat-flow.test.ts).
 *
 * System prompts are COMPOSED per agent: system-prompt.md (the shared base:
 * agent, voice, philosophy, accuracy) + every numeric-prefix fragment in
 * that agent's directory (src/agent/prompts/prober/ or
 * src/agent/prompts/teacher/), in sorted filename order, then the shared/
 * fragments as a trailing appendix (question tools, learner files,
 * formatting) — the 2026-09-27 reorder: the agent's job and method lead,
 * the mechanics trail. Joined with `---` separators.
 *
 * ONLY numeric-prefix files load — the loader enforces the convention, so
 * non-fragment documentation (README.md, …) can live in the directories
 * without ever leaking into the model's prompt.
 */

/** Which agent's prompt directory to compose. Practice (2026-10-04)
 *  composes ONLY its own directory — see prompt-segments.ts. */
export type AgentKind = "prober" | "teacher" | "practice" | "setup";

/** Exported for tests: assert what composes into the model's prompt.
 *  Composition order: shared base → the agent's own fragments → shared/
 *  fragments (src/agent/prompt-segments.ts owns the discovery rule). */
export function composeInstructions(kind: AgentKind): string {
	return sourcePromptTexts(kind)
		.map((t) => t.trim())
		.filter(Boolean)
		.join("\n\n---\n\n");
}

// The composition, cached per kind (module-load once).
const composedInstructions: Record<AgentKind, string> = {
	prober: composeInstructions("prober"),
	teacher: composeInstructions("teacher"),
	practice: composeInstructions("practice"),
	setup: composeInstructions("setup"),
};

// Money channel (wave 4): the chat-handler passes a per-turn collector;
// every model call's usage lands in the chat record's turns log
// (ChatStore.appendTurnUsage). The narrow param keeps the seam honest.
export type StepUsageCollector = (usage: Usage) => void;

/** Per-request construction options (the handler wires all of these). */
export interface AgentBuildOptions {
	/** The Agent SDK engine: tests inject a scripted fake. */
	engine?: SdkEngine;
	/** The record the turn runs on. */
	messages?: AgentMessage[];
	/** Money channel: one call per model request. */
	onUsage?: StepUsageCollector;
	/** Tests may pass a bare tool registry to drive deterministic flows. */
	tools?: Record<string, AgentTool<any>>;
	/** The record's map to the lesson's Claude Code session. */
	session?: ChatSession;
	/** Where the app keeps its copy of that session. */
	sessionStore?: SessionStore;
	/** What the summary keeps when Claude Code compacts the session. */
	compactionInstructions?: (messages: LhMessage[]) => string;
	/** The session's course link: present = the course-record tools join
	 *  the registry and the course doctrine joins the prompt, for every
	 *  agent kind. Absent = no course (nothing changes). */
	course?: CourseToolContext;
	/** The process started for this turn while he thought (prestart.ts). */
	claim?: SdkAgentConfig["claim"];
	/** A setup session: the folders his study material is kept in, each
	 *  with what it holds, for the setup agent to look in first. */
	setup?: { places: readonly string[] };
}

/**
 * The turn's question-stop rule: a question tool call (explain / recall /
 * ask_user_question) that resolved cleanly ends the turn, and the learner's
 * answer arrives with the next input. A call that failed authoring
 * validation does not: the model retries within the same turn. Practice's
 * problem pose and the mode handoffs have the same wait-for-the-answer
 * contract, mixed batches included (sdk/agent.ts holds a clean pose until
 * every pose of its reply resolved cleanly). The prober's clean probe_done
 * ends its turn too: the teacher opens the lesson next, and closing words
 * after it were only written to be withheld (round 9: 7 s of the 70 s
 * before teaching). A lesson's first question may come before its plan,
 * which he reads while the plan is made (round 20, M1): its result does not
 * end the turn (`questionBeforePlanResult`), and the plan after it does.
 * The prober poses that question itself, with the step, in the reply that
 * concludes the probe (round 21, carry-in (a)): its `explain` goes on to the
 * save and `probe_done`, and the teacher's plan, made while he answers,
 * ends the teacher's turn (`asked`: a question waits on him as it starts).
 */
export function endsTurnFor(kind: AgentKind, asked = false): (toolName: string, earlier?: readonly ToolCall[]) => boolean {
	return (name, earlier = []) =>
		((QUESTION_TOOLS as readonly string[]).includes(name) && !(kind === "prober" && name === STEP_QUESTION_TOOL)) ||
		(kind === "practice" && name === PRACTICE_PROBLEM_TOOL) ||
		(kind === "prober" && name === PROBE_DONE_TOOL) ||
		(kind === "teacher" && name === "plan_init" && (asked || earlier.some((c) => (QUESTION_TOOLS as readonly string[]).includes(c.name)))) ||
		MODE_HANDOFF_TOOLS[name] !== undefined ||
		(name === SEND_TO_USER_TOOL && closedBefore(kind, earlier));
}

/** Whether this turn already closed what it was for, so the words after it
 *  are its last: practice's clean conclude ("Then you END YOUR TURN") and
 *  the lesson's close (`lesson_progress` with `close`, "then write your
 *  closing words"). The model's own end after those words was one more
 *  call that wrote only ordinary text the voice guard withholds: 6 to 16 s
 *  with nothing on his screen after a practice problem (round 13, 4 #2). */
function closedBefore(kind: AgentKind, earlier: readonly ToolCall[]): boolean {
	if (kind === "practice") return earlier.some((c) => c.name === PRACTICE_CONCLUDE_TOOL);
	if (kind === "teacher") return earlier.some((c) => c.name === LESSON_PROGRESS_TOOL && lessonProgressOf(c.arguments)?.close === true);
	return false;
}

/** Claude Code's own file tools, which every tutor agent reads his files with. */
const FILE_TOOLS = ["Read", "Grep", "Glob"] as const;

/** Where his files are, for the file tools' paths: his home and, in a
 *  course, the course folder a search starts in; in a setup session, where
 *  his study material is kept. */
function foldersPrompt(course: CourseToolContext | undefined, setup?: AgentBuildOptions["setup"]): string {
	return [
		`His home folder: ${homedir()}`,
		...(course ? [`This course's folder: ${course.course.workspace}`] : []),
		...(setup ? ["Where his study material is kept, to look in first:", ...setup.places.map((p) => `- ${p}`)] : []),
	].join("\n");
}

/** A lesson turn's effort: `CHAT_EFFORT`, save the turn the probe's end
 *  wakes, which writes the lesson's plan at CLAUDE_MODEL's effort. */
export function turnEffort(messages: readonly LhMessage[]): "high" | "medium" {
	const input = messages.findLast(opensTurn);
	return input?.role === "custom" && input.customType === "probe-handoff" ? CLAUDE_MODEL.thinkingLevel : CHAT_EFFORT;
}

function baseAgentOptions(kind: AgentKind, opts: AgentBuildOptions, tools: AgentTool<any, any>[]) {
	if (!opts.engine) throw new Error(`no engine injected for the ${kind}`);
	const engine = opts.engine;
	const composed = composedInstructions[kind]!;
	const systemPrompt = [composed, ...(opts.course ? [courseRecordPrompt(kind, { arcs: opts.course.arcs })] : []), foldersPrompt(opts.course, opts.setup)].join("\n\n---\n\n");
	// Every message and question of the turn is read against the voice
	// before he sees it, and one that breaks it is rewritten.
	const courses = opts.course?.courses;
	const titles = courses ? () => courses().then((maps) => maps.flatMap((map) => map.topics.map((topic) => topic.title))) : undefined;
	// A question already waits on him: the teacher's plan, made while he answers, ends its turn.
	const endsTurn = endsTurnFor(kind, danglingQuestionOf((opts.messages ?? []) as LhMessage[]) !== null);
	const voice = new VoiceGuard((opts.messages ?? []) as LhMessage[], endsTurn, opts.course?.review === true, opts.course !== undefined, titles);
	// The guard's budgets and refusals are a lesson's (a teaching turn, an
	// answer, a hint): setting something up teaches nothing, so its messages
	// keep to the voice its prompt carries, unchecked by them.
	const lesson = kind !== "setup";
	const spoken = (tool: AgentTool<any, any>) => (lesson && voice.guards(tool.name) ? voice.wrap(tool) : tool);
	// Nothing new starts once the session closed for today in this turn.
	const closing = new ClosedTurn((opts.messages ?? []) as LhMessage[]);
	return new SdkAgent({
		engine,
		systemPrompt,
		// Conditional registry inclusion: when a tool's gate is closed, neither
		// the tool nor its usage instructions reach the model. Explicit
		// registries opt out of send_to_user.
		tools: [
			...tools,
			...(opts.course ? Object.values(courseTools(opts.course)) : []),
			...(opts.tools === undefined ? [withArgumentHeal(sendToUserTool)] : []),
		].map(spoken).map((tool) => closing.wrap(tool)),
		screen: (call, reply) => {
			closing.screen(call);
			if (lesson) voice.screen(call, reply);
		},
		// His words show as they stream, a whole sentence at a time, each
		// once the guard lets it through (unguarded: as they come).
		preview: (call, raw, reply) => (lesson ? voice.preview(call, raw, reply) : showWholeSentences(call, raw)),
		settle: (message) => voice.settle(message),
		heard: () => voice.heard(),
		// Ordinary text never reaches him where send_to_user is his channel.
		...(opts.tools === undefined ? { screenText: (text: string) => voice.screenText(text), beforeEnd: () => voice.beforeEnd() } : {}),
		builtins: FILE_TOOLS,
		effort: turnEffort((opts.messages ?? []) as LhMessage[]),
		messages: opts.messages ?? [],
		endsTurn,
		session: opts.session,
		sessionStore: opts.sessionStore,
		compactionInstructions: opts.compactionInstructions,
		onUsage: opts.onUsage,
		claim: opts.claim,
	});
}

/**
 * The PROBER (agent A): recall (no nodeId) + ask + probe_done, lean on
 * probing doctrine. Its whole job is bracketing the learner's edge and
 * concluding with the assessment (probe_done) — which also queues the
 * handoff wake (see tools/probe.ts) and is the transcript seam the
 * handler keys teacher construction on.
 */
export function createProberAgent(ctx: ProberToolContext, opts: AgentBuildOptions = {}) {
	return baseAgentOptions("prober", opts, Object.values(createProberTools({ ...ctx, course: opts.course !== undefined })));
}

/**
 * The TEACHER (agent B): enters at planning (the probe is already
 * concluded — its assessment is in the transcript), owns plan_init and the
 * full toolset (teach questions with validated nodeId, the map, research,
 * demos).
 */
export function createTeacherAgent(
	// Optional so tests can construct a bare mock-driven agent (no storage
	// wiring): without ctx the tools fall back to the validation-free
	// question set. The handler ALWAYS passes ctx (the composition root).
	ctx?: TeacherToolContext,
	opts: AgentBuildOptions = {},
) {
	const tools = opts.tools ?? (ctx ? createTeacherTools({ ...ctx, ...(opts.course ? { course: opts.course } : {}) }) : bareQuestionTools());
	return baseAgentOptions("teacher", opts, Object.values(tools));
}

/** The bare teach question set (tests, bare agents): explain with the
 *  commitment check (explainInputProblems, run in execute — returns an
 *  invalidInputResult isError result the model retries on, pi 1.0
 *  convention) but NO per-session nodeId check (no record to read),
 *  plus ask. */
export function bareQuestionTools(): Record<string, AgentTool<any>> {
	// A typed const (not an inline literal): the specific AgentTool typing
	// gives execute its precise Static input; heterogeneous records take
	// AgentTool<any>, whose loose Static would smudge it to unknown.
	const explain: AgentTool<typeof explainInputObject> = {
		name: "explain",
		label: "explain",
		description: "Ask the learner a graded free-response question.",
		parameters: explainInputObject,
		executionMode: "sequential",
		execute: async (_toolCallId, input) => {
			const problems = explainInputProblems(input);
			if (problems.length > 0) return invalidInputResult("explain", problems);
			return questionResult();
		},
	};
	return healToolRecord({
		explain,
		ask_user_question: askUserQuestionTool,
	});
}

/**
 * The PRACTITIONER (practice sessions, owner design 2026-10-04): built
 * from turn 1 of a kind:"practice" session — no prober→teacher split,
 * no plan tools, no question tools. Its ENTIRE registry is
 * problem + conclude (tools/practice.ts); the doctrine prompt
 * (prompts/practice/) carries the method. A successful problem pose ends
 * the run, natively for a problem-only batch and via the shared stop hook
 * for a mixed batch (for example, send_to_user + problem).
 */
export function createPracticeAgent(ctx: PracticeToolContext, opts: AgentBuildOptions = {}) {
	const tools = opts.tools ?? practiceTools(ctx, opts.course);
	return baseAgentOptions("practice", opts, Object.values(tools));
}

/**
 * The SETUP agent (22 Nov 2026): sets up something new to learn by
 * conversation, a course or a self-study. It finds his material itself
 * (his files through Claude Code's file tools, the web through a research
 * job), sorts it with the material survey, asks him only what it cannot
 * find, creates it, and hands the session to its first lesson when he
 * wants to start. Once created, the course tools join (opts.course) for
 * corrections.
 */
export function createSetupAgent(ctx: SetupToolContext & { jobs: JobToolContext }, opts: AgentBuildOptions = {}) {
	const jobs = jobTools(ctx.jobs);
	const tools = opts.tools ?? healToolRecord({ ask_user_question: askUserQuestionTool, research: jobs.research!, ...setupTools(ctx) });
	return baseAgentOptions("setup", opts, Object.values(tools));
}

export type ProberAgent = ReturnType<typeof createProberAgent>;
export type TeacherAgent = ReturnType<typeof createTeacherAgent>;
export type PracticeAgent = ReturnType<typeof createPracticeAgent>;
export type SetupAgent = ReturnType<typeof createSetupAgent>;
export type TeachingAgent = ProberAgent | TeacherAgent | PracticeAgent | SetupAgent;

