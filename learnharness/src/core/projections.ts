/**
 * THE KEPT VALUES' KEYS (speed round, 11 Dec 2026): how each read the
 * server projects (server/projections.ts) splits into the keyed values the
 * event bus publishes (core/events.ts `publish`), and how a window's store
 * (components/store/store.ts) puts them back together. One module for both
 * sides, as T3 Code folds its stream with the reducer its server uses: a
 * listing the server sends whole over HTTP and the frames it pushes after
 * are the same values under the same keys.
 *
 * A family's keys are the family's name (its listing's own facts, such as
 * the order of its courses) and `family/<id>` (one row each), so a change
 * to one session or one course sends that row alone. A single value is
 * one key.
 *
 * Pure core: no IO.
 */
import type { CalendarCourse, CalendarListing } from "./contracts/calendar.ts";
import type { ChatListItem } from "./contracts/chat.ts";
import type { StudyCourse, StudyListing } from "./contracts/study.ts";

/** How one read splits into keyed values and is put back from them. */
export interface Projected<T> {
	/** The family its keys belong to: `family` and `family/<id>`. */
	family: string;
	/** Every key and value the read is, now. */
	frames(read: T): Array<[string, unknown]>;
	/** The read from its family's values (`get`, over `keys`, every key of
	 *  the family the window holds); undefined while it has none. */
	assemble(get: (key: string) => unknown, keys: readonly string[]): T | undefined;
}

/** A key's row id within its family. */
const rowId = (family: string, key: string): string | null => (key.startsWith(`${family}/`) ? key.slice(family.length + 1) : null);

/** The session list: one row per session, newest first as the server
 *  sorts it (`listChats`), so a turn sends its own session's row. */
export const CHATS: Projected<{ chats: ChatListItem[] }> = {
	family: "chats",
	frames: ({ chats }) => [["chats", { listed: true }], ...chats.map((c): [string, unknown] => [`chats/${c.id}`, c])],
	assemble(get, keys) {
		if (get("chats") === undefined) return undefined;
		const chats = keys.flatMap((key) => (rowId("chats", key) !== null && get(key) ? [get(key) as ChatListItem] : []));
		return { chats: chats.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) };
	},
};

/** A listing of courses: its own facts and its courses' order under the
 *  family's key, each course under `family/<workspace>`. */
function courseListing<C extends { map: { workspace: string } }, L extends { available: true; courses: C[] } | { available: false; reason: string }>(family: string): Projected<L> {
	return {
		family,
		frames(read) {
			if (!read.available) return [[family, read]];
			const { courses, ...facts } = read;
			return [[family, { ...facts, order: courses.map((c) => c.map.workspace) }], ...courses.map((c): [string, unknown] => [`${family}/${c.map.workspace}`, c])];
		},
		assemble(get) {
			const facts = get(family) as { available: boolean; order?: string[] } | undefined;
			if (!facts || !facts.available) return facts as L | undefined;
			const { order = [], ...rest } = facts;
			const courses = order.flatMap((workspace) => {
				const course = get(`${family}/${workspace}`);
				return course ? [course as C] : [];
			});
			return { ...rest, courses } as unknown as L;
		},
	};
}

/** Every course's read for Home (`/api/study`). */
export const STUDY: Projected<StudyListing> = courseListing<StudyCourse, StudyListing>("study");

/** Every course's read for the calendar (`/api/calendar`). */
export const CALENDAR: Projected<CalendarListing> = courseListing<CalendarCourse, CalendarListing>("calendar");

/** A read kept whole under one key. */
export function single<T>(key: string): Projected<T> {
	return {
		family: key,
		frames: (read) => [[key, read]],
		assemble: (get) => get(key) as T | undefined,
	};
}

/** The keys of the single reads, by what they read. A topic's read is
 *  keyed by its request's query, its parameters in one order. */
export const KEYS = {
	courses: "courses",
	/** His settings record: read by the window, never pushed (only this window writes it). */
	settings: "settings",
	activity: "activity",
	standing: (workspace: string) => `standing/${workspace}`,
	topic: (query: URLSearchParams) => `topic/${new URLSearchParams([...query].sort(([a, x], [b, y]) => (a === b ? x.localeCompare(y) : a.localeCompare(b)))).toString()}`,
	jobs: (chatId: string) => `jobs/${chatId}`,
} as const;
