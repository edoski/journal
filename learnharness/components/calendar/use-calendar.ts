"use client";

import { useMemo } from "react";
import type { CalendarListing, ChatListItem } from "@/src/core";
import { useDayChange } from "@/components/day-change";
import { dataStore } from "@/components/store/store";
import { CALENDAR_READ, CHATS_READ, useData } from "@/components/store/use-data";

export type CalendarRead =
	| { status: "loading" }
	| { status: "unavailable"; reason: string }
	| { status: "ready"; listing: Extract<CalendarListing, { available: true }>; chats: ChatListItem[] };

/** The courses with their run-ups, the Journal's study windows and every
 *  session, from the window's store, which the server keeps fresh (a
 *  course record, a session, the session list); the study day turning over
 *  asks again. A failed read keeps the last. */
export function useCalendarRead(): CalendarRead {
	const calendar = useData(CALENDAR_READ);
	const sessions = useData(CHATS_READ);
	useDayChange(() => dataStore().refresh());
	return useMemo((): CalendarRead => {
		const listing = calendar.value;
		if (!listing) return calendar.status === "failed" ? { status: "unavailable", reason: "The calendar could not be read" } : { status: "loading" };
		if (!listing.available) return { status: "unavailable", reason: listing.reason };
		const chats = sessions.value?.chats;
		if (!chats) return sessions.status === "failed" ? { status: "unavailable", reason: "The calendar could not be read" } : { status: "loading" };
		return { status: "ready", listing, chats };
	}, [calendar.value, calendar.status, sessions.value, sessions.status]);
}
