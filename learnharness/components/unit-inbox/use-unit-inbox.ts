"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { STUDY, type ChatListItem, type StudyCourse, type UnreadableCourse } from "@/src/core";
import { useServerEvent } from "@/components/server-events";
import { dataStore } from "@/components/store/store";
import { STUDY_READ, useData } from "@/components/store/use-data";
import { useDayChange } from "@/components/day-change";
import { buildInbox, type FoldedShelf, type UnitInbox } from "@/components/unit-inbox/units";
import { withLessonHere } from "@/components/study-home/study-facts";

/** Without the engine every session is listed under Other, and
 *  `unavailable` says the courses could not be read. `chats` is the
 *  session list the inbox was built from; `unreadable` the courses whose
 *  record the engine could not read, under the course filter. */
export type InboxState =
	| { status: "loading" }
	| {
			status: "ready";
			inbox: UnitInbox;
			courses: readonly StudyCourse[];
			unreadable: readonly UnreadableCourse[];
			chats: readonly ChatListItem[];
			unavailable: boolean;
	  };

type StudyRead = { courses: StudyCourse[]; failed: UnreadableCourse[] };

/** Every course's map, from the window's store (components/store/store.ts):
 *  read once, then kept fresh by what the server pushes (a save, a course
 *  added, renamed or deleted); the study day turning over asks again. A
 *  failed read keeps the last map (round 20, m15: right after a delete,
 *  under load, the list shrank to one course under "Couldn't read your
 *  courses" for over 10 s). Only a window that never read the courses
 *  says it could not. */
function useStudyCourses(): StudyRead | null | "unavailable" {
	const { value, status } = useData(STUDY_READ);
	// A deleted course leaves at once, on the event that flips its open lesson, not after the read (round 21, m8:
	// its card read "Your turn" in both windows for at least 2.4 s).
	useServerEvent("courses-changed", ({ deleted }) => {
		if (deleted) dataStore().patch(STUDY.family, (facts) => ({ ...(facts as object), order: ((facts as { order?: string[] }).order ?? []).filter((w) => w !== deleted) }));
	});
	useDayChange(() => dataStore().refresh());
	return useMemo(() => {
		if (!value) return status === "failed" ? "unavailable" : null;
		return value.available ? { courses: value.courses, failed: value.failed } : "unavailable";
	}, [value, status]);
}

/** One stored value, kept across windows and launches. */
function useStored<T>(key: string, parse: (raw: string | null) => T): [T, (next: T) => void] {
	const event = `lh:stored:${key}`;
	const subscribe = useCallback(
		(onChange: () => void) => {
			window.addEventListener("storage", onChange);
			window.addEventListener(event, onChange);
			return () => {
				window.removeEventListener("storage", onChange);
				window.removeEventListener(event, onChange);
			};
		},
		[event],
	);
	const raw = useSyncExternalStore(
		subscribe,
		() => localStorage.getItem(key),
		() => null,
	);
	const value = useMemo(() => parse(raw), [parse, raw]);
	const set = useCallback(
		(next: T) => {
			localStorage.setItem(key, JSON.stringify(next));
			window.dispatchEvent(new Event(event));
		},
		[key, event],
	);
	return [value, set];
}

function json(raw: string | null): unknown {
	try {
		return JSON.parse(raw ?? "null");
	} catch {
		return null;
	}
}

const parseScope = (raw: string | null): string | null => {
	const v = json(raw);
	return typeof v === "string" ? v : null;
};

/** Whether Sessions is folded. It starts folded, as T3 Code's shelves do:
 *  the list shows what to do, the rest one click away. */
export type Folded = Readonly<Record<FoldedShelf, boolean>>;
const FOLDED: Folded = { sessions: true };
const parseFolded = (raw: string | null): Folded => {
	const v = json(raw);
	const sessions = typeof v === "object" && v !== null ? (v as Record<string, unknown>).sessions : undefined;
	return typeof sessions === "boolean" ? { sessions } : FOLDED;
};

/** The sidebar's topics over the session list it already holds, with the
 *  sessions started on a topic's page linked to it: the course filter
 *  (every course, or one), and whether Sessions is folded. */
export function useUnitInbox(chats: readonly ChatListItem[] | null) {
	const courses = useStudyCourses();
	const [storedScope, setScope] = useStored("lh:unit-inbox-scope", parseScope);
	const [folded, setFolded] = useStored("lh:topic-sidebar-folded", parseFolded);
	const read = courses === "unavailable" ? null : courses;
	const scope = read?.courses.some((c) => c.map.workspace === storedScope) ? storedScope : null;
	const state = useMemo<InboxState>(() => {
		if (courses === null || chats === null) return { status: "loading" };
		// "You are here" as Home places it (round 14, m6).
		const listed = withLessonHere(read?.courses ?? [], chats);
		const unreadable = scope === null ? (read?.failed ?? []) : [];
		return { status: "ready", inbox: buildInbox(listed, chats, scope), courses: listed, unreadable, chats, unavailable: courses === "unavailable" };
	}, [courses, read, chats, scope]);
	const fold = useCallback((shelf: FoldedShelf, next: boolean) => setFolded({ ...folded, [shelf]: next }), [folded, setFolded]);
	return { state, scope, setScope, folded, fold };
}
