"use client";

/**
 * The window store's React glue and its reads (components/store/store.ts):
 * `useData(resource)` draws a read as the window holds it, asks the server
 * for it once if the window has none, and draws again when the server
 * pushes a change to it.
 */
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { CALENDAR, CHATS, KEYS, STUDY, single } from "@/src/core";
import type { CalendarListing, ChatListItem, CourseListing, CourseStandingResponse, JobRecord, StudyListing, TopicReadResponse, UserSettings } from "@/src/core";
import type { ActivityFeed } from "@/components/activity-dock";
import { dataStore, type DataStatus, type Resource } from "@/components/store/store";
import { deletedInThisWindow } from "@/components/server-events";

// A course deleted in this window stays deleted in what it shows: a read
// the server began before the delete can land after it (round 21, m8).
const keptCourses = <L extends { available: boolean }>(listing: L): L => {
	if (!listing.available) return listing;
	const { courses } = listing as unknown as { courses: Array<{ map: { workspace: string } }> };
	return courses.some((c) => deletedInThisWindow(c.map.workspace)) ? { ...listing, courses: courses.filter((c) => !deletedInThisWindow(c.map.workspace)) } : listing;
};
const historyOfDeleted = (read: { chats: ChatListItem[] }) =>
	read.chats.some((c) => !c.courseDeleted && deletedInThisWindow(c.course?.workspace))
		? { chats: read.chats.map((c) => (!c.courseDeleted && deletedInThisWindow(c.course?.workspace) ? { ...c, courseDeleted: true } : c)) }
		: read;

/** Every session's summary, newest first. */
export const CHATS_READ: Resource<{ chats: ChatListItem[] }> = { url: "/api/chats", projected: CHATS, shown: historyOfDeleted };

/** Every course's read for Home, the sidebar and the topic pages. */
export const STUDY_READ: Resource<StudyListing> = { url: "/api/study", projected: STUDY, shown: keptCourses };

/** Every course's read for the calendar. */
export const CALENDAR_READ: Resource<CalendarListing> = { url: "/api/calendar", projected: CALENDAR, shown: keptCourses };

/** The course list, for the picker and a lesson's course. */
export const COURSES_READ: Resource<CourseListing> = { url: "/api/courses", projected: single<CourseListing>(KEYS.courses) };

/** The background work. */
export const ACTIVITY_READ: Resource<ActivityFeed> = { url: "/api/activity", projected: single<ActivityFeed>(KEYS.activity) };

/** His settings record (null before the first save), asked once per
 *  window and again after each save here (AppearanceProvider). */
export const SETTINGS_READ: Resource<{ settings: UserSettings | null }> = { url: "/api/settings", projected: single<{ settings: UserSettings | null }>(KEYS.settings) };

/** A read as the window holds it, asked for first if it holds none. */
export async function readNow<T>(resource: Resource<T>): Promise<T | undefined> {
	const store = dataStore();
	await store.ensure(resource);
	return store.read(resource);
}

const reads = new Map<string, Resource<unknown>>();
/** One resource object per address, so a page's read is the same object on every render. */
function readOf<T>(url: string, make: () => Resource<T>): Resource<T> {
	let found = reads.get(url);
	if (!found) reads.set(url, (found = make() as Resource<unknown>));
	return found as Resource<T>;
}

/** Where he stands in one course. */
export function standingRead(workspace: string): Resource<CourseStandingResponse> {
	const url = `/api/course-standing?${new URLSearchParams({ workspace })}`;
	return readOf(url, () => ({ url, projected: single<CourseStandingResponse>(KEYS.standing(workspace)) }));
}

/** One topic's read, by its query. The server keeps it only while asked,
 *  so a page that opens asks again (and paints what it holds meanwhile). */
export function topicRead(query: URLSearchParams): Resource<TopicReadResponse> {
	const url = `/api/topic?${query}`;
	return readOf(url, () => ({ url, projected: single<TopicReadResponse>(KEYS.topic(query)), askEachOpen: true }));
}

/** One session's jobs, and whether a turn runs in it. */
export function jobsRead(chatId: string): Resource<{ jobs: JobRecord[]; turnInFlight: boolean }> {
	const url = `/api/jobs?${new URLSearchParams({ chatId })}`;
	return readOf(url, () => ({ url, projected: single<{ jobs: JobRecord[]; turnInFlight: boolean }>(KEYS.jobs(chatId)) }));
}

const noRead = () => () => {};

/** A read as the window holds it, drawn again on every change. */
export function useData<T>(resource: Resource<T> | null): { status: DataStatus; value: T | undefined } {
	const store = dataStore();
	const family = resource?.projected.family;
	const subscribe = useCallback((cb: () => void) => (family ? store.subscribe(family, cb) : noRead()), [store, family]);
	const value = useSyncExternalStore(
		subscribe,
		() => (resource ? store.read(resource) : undefined),
		() => undefined,
	);
	const status = useSyncExternalStore(
		subscribe,
		(): DataStatus => (resource ? store.status(resource) : "loading"),
		(): DataStatus => "loading",
	);
	const url = resource?.url;
	useEffect(() => {
		if (!resource) return;
		const release = store.use(resource);
		void store.ensure(resource);
		return release;
		// The resource is one object per address (readOf), so its address names it.
	}, [store, url]);
	return { status, value };
}
