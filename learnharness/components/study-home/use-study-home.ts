"use client";

import { useCallback, useMemo } from "react";
import type { ChatListItem, StudyCourse, UnreadableCourse } from "@/src/core";
import { useDayChange } from "@/components/day-change";
import { openSessions, withLessonHere } from "@/components/study-home/study-facts";
import { dataStore, forgetDataStore } from "@/components/store/store";
import { CHATS_READ, STUDY_READ, useData } from "@/components/store/use-data";

/** The home's data: every course's map with its run-up, the sessions to
 *  pick up, and every session (newest first), which a course's line picks
 *  up from. `readAt` is when the courses' read began: a session that
 *  settled since is newer than what the courses say (`needsYouNow`). */
export type StudyHomeState =
	| { status: "loading" }
	| { status: "unavailable"; reason: string }
	| { status: "failed" }
	| { status: "ready"; courses: StudyCourse[]; failed: UnreadableCourse[]; open: ChatListItem[]; chats: ChatListItem[]; readAt?: string };

/** Home from its two reads. Pure. */
function ready(courses: readonly StudyCourse[], failed: UnreadableCourse[], chats: ChatListItem[], readAt: string | undefined): StudyHomeState {
	return { status: "ready", courses: withLessonHere(courses, chats), failed, open: openSessions(chats), chats, ...(readAt ? { readAt } : {}) };
}

/** Forgets what this window read (tests: a new window). */
export function forgetStudyHome(): void {
	forgetDataStore();
}

/**
 * Home's reads, from the window's store (components/store/store.ts): the
 * courses and the sessions each land as they come, so the session list,
 * which reads in milliseconds, never waits on the engine (round 13, 3 N3,
 * 1 n1), and a visit shows what this window last read at once (round 12,
 * 1 m8). The server pushes every change after (a turn, a save, a rename),
 * so nothing here reads again; the study day turning over asks again. A
 * failed read keeps what is shown, and without the sessions the courses
 * show alone. `retry` reads again from the start.
 */
export function useStudyHome(): { state: StudyHomeState; retry: () => void } {
	const study = useData(STUDY_READ);
	const chats = useData(CHATS_READ);
	useDayChange(() => dataStore().refresh());
	const state = useMemo<StudyHomeState>(() => {
		const listing = study.value;
		if (!listing) return study.status === "failed" ? { status: "failed" } : { status: "loading" };
		if (!listing.available) return { status: "unavailable", reason: listing.reason };
		const sessions = chats.value?.chats ?? (chats.status === "failed" ? [] : null);
		if (!sessions) return { status: "loading" };
		return ready(listing.courses, listing.failed, sessions, listing.readAt);
	}, [study.value, study.status, chats.value, chats.status]);
	const retry = useCallback(() => {
		void dataStore().load(STUDY_READ);
		void dataStore().load(CHATS_READ);
	}, []);
	return { state, retry };
}
