/**
 * THE SERVER'S PROJECTIONS (speed round, 11 Dec 2026, after T3 Code: "the
 * server decides and projects first, then notifies subscribers with the
 * result"). What the pages read is kept here, one value per read, and
 * every change to it goes to every window as data (core/events.ts
 * `publish`, keyed as core/projections.ts splits it), so a page never asks
 * again for what it was sent.
 *
 * Two kinds, by what a read costs:
 * - The session list, the background work and a session's jobs read files
 *   the stores keep parsed (store/chats.ts, store/jobs.ts): each is read
 *   again whenever the bus says it moved, and on every request.
 * - The courses' reads (Home's, the calendar's, the course list, a
 *   course's standing, a topic's) run the engine, which replays every
 *   course: seconds on a loaded Mac. Each is kept while the engine's
 *   inputs hold (`CourseRecords.stateKey`) and the session list it was read
 *   with. A request for one gone stale gets the kept read at once and
 *   starts a fresh one in the background, which goes out to every window
 *   when it lands. After a write (`course-changed`, `courses-changed`, a
 *   change in the engine's support folder or his Journal) the reads every
 *   page shows (Home's, the calendar's, the course list and the written
 *   course's standing) are read again at once, in the background, so the
 *   next page he opens finds them warm (speed study, "Ranked changes" 4: a
 *   save left the next calendar 1.4 s on the engine, the topic page 0.6 s).
 *
 * One read per projection runs at a time; a reason to read again during
 * it reads once more after it, if the inputs moved meanwhile. A read that
 * fails keeps the last good one (a failed reread keeps what is shown).
 */
import * as fs from "node:fs";
import { CALENDAR, CHATS, KEYS, STUDY, single, type Projected } from "../core/projections.ts";
import { eventsCursor, publishFamily, subscribe, type ServerEvent } from "../core/events.ts";
import type { ChatListItem } from "../core/contracts/chat.ts";
import type { CalendarListing } from "../core/contracts/calendar.ts";
import type { CourseListing } from "../core/contracts/course.ts";
import type { CourseStandingResponse } from "../core/contracts/course-standing.ts";
import type { StudyListing } from "../core/contracts/study.ts";
import type { CourseMap } from "../core/contracts/course-map.ts";
import type { TopicReadResponse } from "../core/contracts/topic.ts";
import type { JobRecord } from "../core/contracts.ts";
import { engineInputFolders } from "../store/course-records.ts";
import { calendarRead } from "./calendar.ts";
import { courseGone, listCourses } from "./courses.ts";
import { courseStandingRead } from "./course-standing.ts";
import { listJobs } from "./jobs.ts";
import { activityFeed } from "./observability.ts";
import { stores } from "./stores.ts";
import { studyStatus } from "./study.ts";
import { topicRead } from "./topic.ts";
import { isTurnRunning } from "./turn-liveness.ts";

/** One read the server keeps. */
interface Projection<T> {
	key: string;
	projected: Projected<T>;
	read(): Promise<T> | T;
	/** What the read reads, as a key: the kept read holds while it does.
	 *  Absent for a read that is made again on every request. */
	inputs?: () => string;
	/** A read that failed, which never replaces a good one. */
	failed?: (read: T) => boolean;
	/** Read again in the background after a write. */
	afterWrites?: (event: ServerEvent | null) => boolean;
}

interface Kept {
	projection: Projection<unknown>;
	value?: unknown;
	inputs?: string;
	reading?: Promise<unknown>;
	again: boolean;
}

interface ProjectionsGlobal {
	__lhProjections?: { kept: Map<string, Kept>; chatsVersion: number; chatsSeen?: string; wired: boolean; stops: Array<() => void> };
}

function state(): NonNullable<ProjectionsGlobal["__lhProjections"]> {
	const g = globalThis as typeof globalThis & ProjectionsGlobal;
	return (g.__lhProjections ??= { kept: new Map(), chatsVersion: 0, wired: false, stops: [] });
}

/** The frame number each kept read was published at: its answer carries
 *  that number, not the one when the answer is sent, so a read published
 *  after it (a write's read again) is never outranked by it in a window. */
const publishedAt = new WeakMap<object, number>();

function keptOf(projection: Projection<unknown>): Kept {
	const all = state().kept;
	let kept = all.get(projection.key);
	if (!kept) all.set(projection.key, (kept = { projection, again: false }));
	kept.projection = projection;
	return kept;
}

/** Reads the projection, keeps it and sends what changed. A read that
 *  fails keeps the one before and is read once more (`retry`): right after
 *  a course is deleted the engine can fail once (round 20). */
function readAgain<T>(projection: Projection<T>, retry = true): Promise<T> {
	const kept = keptOf(projection as Projection<unknown>);
	if (kept.reading) {
		kept.again = true;
		return kept.reading as Promise<T>;
	}
	const inputs = projection.inputs?.();
	let failed = false;
	const reading = Promise.resolve()
		.then(() => projection.read())
		.then((value) => {
			if (kept.value !== undefined && projection.failed?.(value)) {
				failed = true;
				return kept.value as T;
			}
			kept.value = value;
			kept.inputs = inputs;
			const sent = publishFamily(projection.projected.family, projection.projected.frames(value));
			if (value !== null && typeof value === "object") publishedAt.set(value, eventsCursor().seq);
			if (sent > 0 && projection.key === CHATS.family) sessionsRead(value as { chats: ChatListItem[] });
			return value;
		})
		.finally(() => {
			kept.reading = undefined;
			if (failed && retry) {
				kept.again = false;
				void readAgain(projection, false).catch(() => {});
				return;
			}
			if (!kept.again) return;
			kept.again = false;
			if (kept.inputs === undefined || kept.inputs !== projection.inputs?.()) void readAgain(projection).catch(() => {});
		});
	kept.reading = reading;
	return reading;
}

/**
 * The projection's read for a request: the kept one while its inputs hold;
 * else, when one is kept, that one at once while a fresh read runs (the
 * fresh one goes to every window when it lands); else the fresh read.
 */
export async function project<T>(projection: Projection<T>): Promise<T> {
	wire();
	const kept = keptOf(projection as Projection<unknown>);
	if (!projection.inputs) return readAgain(projection);
	if (kept.value !== undefined) {
		if (kept.inputs !== projection.inputs()) void readAgain(projection).catch(() => {});
		return kept.value as T;
	}
	return readAgain(projection);
}

/** A course's map as the kept study read holds it (told the lesson in
 *  progress, as Home reads it), or null when none is kept: a lesson opened
 *  right after a save is placed on it instead of waiting on the engine. */
export function keptCourseMap(workspace: string): CourseMap | null {
	const study = state().kept.get(STUDY.family)?.value as StudyListing | undefined;
	if (!study?.available) return null;
	return study.courses.find((c) => c.map.workspace === workspace)?.map ?? null;
}

/** Resolves once no kept read is being read again: what a write left is
 *  what a request is answered with (tests, and a check that must see it). */
export async function projectionsSettled(): Promise<void> {
	for (;;) {
		const reading = [...state().kept.values()].flatMap((kept) => (kept.reading ? [kept.reading.catch(() => {})] : []));
		if (reading.length === 0) return;
		await Promise.all(reading);
	}
}

/** A projection's read as a JSON response, with the frame number its
 *  value was published at (`read`: the kept read, when the body is part of
 *  it), or where the sequence stands for a read never kept: a window keeps
 *  a value it is sent later only when that value is newer
 *  (components/store/store.ts). */
export function projectionResponse(body: unknown, init?: ResponseInit, read: unknown = body): Response {
	const cursor = eventsCursor();
	const boot = cursor.boot;
	const seq = (read !== null && typeof read === "object" ? publishedAt.get(read) : undefined) ?? cursor.seq;
	const headers = new Headers(init?.headers);
	headers.set("x-lh-seq", String(seq));
	headers.set("x-lh-boot", boot);
	return Response.json(body, { ...init, headers });
}

// ── the reads ───────────────────────────────────────────────────────────────

/** A new session list moves the version the engine's reads are kept by,
 *  unless only a turn's running flag changed: the engine never reads it,
 *  so a turn's start or end alone runs it again for nothing. */
function sessionsRead(read: { chats: ChatListItem[] }): void {
	const seen = JSON.stringify(read.chats.map(({ busy: _busy, ...row }) => row));
	if (seen === state().chatsSeen) return;
	state().chatsSeen = seen;
	state().chatsVersion++;
}

/** The engine's inputs and the session list the read was made with. */
const engineInputs = (withSessions: boolean) => () => `${stores.courseRecords.stateKey?.() ?? ""}\n${withSessions ? state().chatsVersion : ""}`;

/** The session list: every session's summary, with whether a teach turn
 *  runs in it now (`busy`) and whether its course was deleted. */
export const chatsProjection: Projection<{ chats: ChatListItem[] }> = {
	key: CHATS.family,
	projected: CHATS,
	read: () => ({
		chats: stores.chatStore.listChats().map((c) => ({ ...c, busy: isTurnRunning(c.id), courseDeleted: courseGone(c.course) })),
	}),
};

/** Home's read of every course, stamped with when it began (`readAt`): a
 *  session that settled since is newer than what the courses say. */
export const studyProjection: Projection<StudyListing & { readAt?: string }> = {
	key: STUDY.family,
	projected: STUDY,
	read: async () => {
		const readAt = new Date().toISOString();
		const listing = await studyStatus();
		return listing.available ? { ...listing, readAt } : listing;
	},
	inputs: engineInputs(true),
	failed: (read) => !read.available,
	afterWrites: () => true,
};

/** The calendar's read of every course. */
export const calendarProjection: Projection<CalendarListing> = {
	key: CALENDAR.family,
	projected: CALENDAR,
	read: () => calendarRead(),
	inputs: engineInputs(true),
	failed: (read) => !read.available,
	afterWrites: () => true,
};

/** The course list (the course picker's). */
export const coursesProjection: Projection<CourseListing> = {
	key: KEYS.courses,
	projected: single(KEYS.courses),
	read: () => listCourses(),
	inputs: engineInputs(false),
	failed: (read) => !read.available,
	afterWrites: () => true,
};

/** The background work, in every window. */
export const activityProjection: Projection<ReturnType<typeof activityFeed>> = {
	key: KEYS.activity,
	projected: single(KEYS.activity),
	read: () => activityFeed(),
};

/** One session's jobs, and whether a turn runs in it. */
export function jobsProjection(chatId: string): Projection<{ jobs: JobRecord[]; turnInFlight: boolean }> {
	const key = KEYS.jobs(chatId);
	return { key, projected: single(key), read: () => ({ jobs: listJobs(chatId), turnInFlight: isTurnRunning(chatId) }) };
}

/** Where he stands in one course, with the HTTP status its read answers. */
export function standingProjection(workspace: string): Projection<{ status: 200 | 404; body: CourseStandingResponse }> {
	const key = KEYS.standing(workspace);
	return {
		key,
		projected: { family: key, frames: (read) => [[key, read.body]], assemble: () => undefined },
		read: () => courseStandingRead(workspace),
		inputs: engineInputs(false),
		failed: (read) => read.body.ok && read.body.standing === null,
		// Every course's history feeds his pace, so a write anywhere may move it.
		afterWrites: () => true,
	};
}

/** One topic's read (`topicRead`), by its request's query. */
export function topicProjection(query: URLSearchParams): Projection<{ status: 200 | 400 | 404; body: TopicReadResponse }> {
	const key = KEYS.topic(query);
	return {
		key,
		projected: { family: key, frames: (read) => [[key, read.body]], assemble: () => undefined },
		read: () => topicRead(query.get("workspace") ?? "", query.get("topic") ?? "", query.getAll("task").filter(Boolean), query.getAll("session"), query.get("begun") === "1"),
		inputs: engineInputs(true),
		failed: (read) => !read.body.ok || read.body.record === null,
	};
}

// ── what moves them ────────────────────────────────────────────────────────

/** The kept projections a cause moves, read again now in the background.
 *  The cheap reads follow every change of theirs; an engine read follows a
 *  write when it asks to (`afterWrites`), and a change to the session list
 *  it was read with once that list's new read lands. */
function follow(event: ServerEvent | null): void {
	const { kept } = state();
	const reread = (key: string) => {
		const found = kept.get(key);
		if (found?.value !== undefined) void readAgain(found.projection).catch(() => {});
	};
	const type = event?.type;
	if (type === "turn-started" || type === "turn-settled" || type === "record-changed" || type === "chats-changed" || type === "courses-changed") {
		const before = state().chatsVersion;
		const chats = kept.get(CHATS.family);
		void (chats?.value !== undefined ? readAgain(chats.projection) : Promise.resolve())
			.then(() => {
				if (state().chatsVersion !== before) for (const key of [STUDY.family, CALENDAR.family]) reread(key);
			})
			.catch(() => {});
	}
	if (type === "turn-started" || type === "turn-settled" || type === "jobs-changed") {
		const chatId = (event as { chatId?: string }).chatId;
		// A write that names no session may be any session's.
		if (chatId) reread(KEYS.jobs(chatId));
		else for (const key of kept.keys()) if (key.startsWith(KEYS.jobs(""))) reread(key);
	}
	if (type === "jobs-changed" || type === "activity-changed" || type === "chats-changed") reread(KEYS.activity);
	if (event === null || type === "course-changed" || type === "courses-changed") {
		for (const found of kept.values()) {
			if (found.value !== undefined && found.projection.afterWrites?.(event)) void readAgain(found.projection).catch(() => {});
		}
	}
}

/** Wires the projections to the bus and to the engine's input folders,
 *  once per process. */
function wire(): void {
	const s = state();
	if (s.wired) return;
	s.wired = true;
	s.stops.push(subscribe((event) => event.type !== "data" && follow(event)));
	// His Journal and the engine's support folder change without a write
	// through the app: the Journal app records a study session, he edits
	// his schedule, another host registers a course.
	for (const { folder, counts } of engineInputFolders()) {
		try {
			const watcher = fs.watch(folder, (_event, file) => (file === null || counts(String(file))) && follow(null));
			watcher.on("error", () => watcher.close());
			// The watch never holds the process open on its own.
			watcher.unref();
			s.stops.push(() => watcher.close());
		} catch {
			/* a folder that is not there is read as such */
		}
	}
}

/** Forgets every kept read and unwires (tests). */
export function forgetProjections(): void {
	const s = state();
	for (const stop of s.stops) stop();
	const g = globalThis as typeof globalThis & ProjectionsGlobal;
	g.__lhProjections = undefined;
}
