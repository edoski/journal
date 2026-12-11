"use client";

import { useMemo } from "react";
import type { ChatListItem, StudyCourse } from "@/src/core";
import { useDayChange } from "@/components/day-change";
import { dataStore } from "@/components/store/store";
import { CHATS_READ, STUDY_READ, useData } from "@/components/store/use-data";
import { TopicPage } from "@/components/unit-inbox/topic-page/topic-page";
import { PageNotice, PageReading } from "@/components/page-frame/page-frame";
import { WindowPage } from "@/components/page-frame/window-page";
import { CoursesUnavailable } from "@/components/course-picker";
import { withLessonHere } from "@/components/study-home/study-facts";

type Read = { status: "loading" } | { status: "unavailable"; reason: string } | { status: "missing" } | { status: "ready"; course: StudyCourse; courses: StudyCourse[]; chats: ChatListItem[] };

/** The topic's course, every course and every session, from the window's
 *  store, which the server keeps fresh (a turn, the list, a course record).
 *  The study day turning over asks again. A failed read keeps the last one.
 *  "You are here" is placed as Home and the sidebar place it
 *  (`withLessonHere`), so every surface puts it on one topic (round 14, m6:
 *  topic maps said Random variables while Home and the course page said
 *  Poisson). */
export function useUnitRead(workspace: string): Read {
	const study = useData(STUDY_READ);
	const sessions = useData(CHATS_READ);
	useDayChange(() => dataStore().refresh());
	return useMemo((): Read => {
		const listing = study.value;
		const chats = sessions.value?.chats ?? (sessions.status === "failed" ? [] : null);
		if (!listing || !chats) return study.status === "failed" && !listing ? { status: "missing" } : { status: "loading" };
		if (!listing.available) return { status: "unavailable", reason: listing.reason };
		const courses = withLessonHere(listing.courses, chats);
		const course = courses.find((c) => c.map.workspace === workspace);
		return course ? { status: "ready", course, courses, chats } : { status: "missing" };
	}, [study.value, study.status, sessions.value, sessions.status, workspace]);
}

/**
 * The topic page's route body (spec: topic-page/topic-page.md), what a
 * sidebar row or a map node opens: the window's 52px band, then the topic
 * page once its course is read.
 */
export function UnitPage({ workspace, handle }: { workspace: string; handle: string }) {
	const read = useUnitRead(workspace);
	const topic = read.status === "ready" ? read.course.map.topics.find((t) => t.handle === handle) : undefined;
	return (
		<WindowPage>
			{read.status === "loading" ? (
				<PageReading />
			) : read.status === "unavailable" ? (
				<PageNotice>
					<CoursesUnavailable reason={read.reason} />
				</PageNotice>
			) : read.status === "ready" && topic ? (
				<TopicPage course={read.course} courses={read.courses} topic={topic} chats={read.chats} />
			) : (
				<PageNotice>This topic is not in the course record.</PageNotice>
			)}
		</WindowPage>
	);
}
