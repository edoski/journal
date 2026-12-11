"use client";

import { useMemo } from "react";
import type { SessionPlan, TopicRecord } from "@/src/core";
import { useServerEvent } from "@/components/server-events";
import { dataStore } from "@/components/store/store";
import { topicRead, useData } from "@/components/store/use-data";

/** What the page keeps of GET /api/topic: the engine's record of the
 *  topic (null when the engine could not be read) and its sessions' plans. */
export interface TopicRead {
	record: TopicRecord | null;
	plans: readonly SessionPlan[];
	/** For a lesson he began, the day the engine's plan first reviews the
	 *  topic; null when it plans none; absent when not asked. */
	firstReview?: string | null;
}

/** The most sessions one read names: the topic's newest. */
const SESSIONS = 20;

/**
 * The topic read (spec: topic-page.md): the engine's attempts and task
 * days for one topic and the plans of its newest sessions, and for a
 * lesson he began (`begun`) the day the plan first reviews it. From the
 * window's store: the page paints the read it last saw at once and asks
 * again as it opens, and again when a turn settles, the list, a record or
 * the course record changes; the server answers with its kept read at once
 * and pushes the fresh one when it lands (server/projections.ts). A failed
 * read is `read: null` the first time and keeps the last good one after.
 */
export function useTopicRead(
	workspace: string,
	handle: string,
	taskKeys: readonly string[],
	sessionIds: readonly string[],
	begun = false,
): { status: "loading" } | { status: "ready"; read: TopicRead | null } {
	const query = new URLSearchParams([
		["workspace", workspace],
		["topic", handle],
		...taskKeys.map((key) => ["task", key]),
		...sessionIds.slice(0, SESSIONS).map((id) => ["session", id]),
		...(begun ? [["begun", "1"]] : []),
	]).toString();
	const resource = useMemo(() => topicRead(new URLSearchParams(query)), [query]);
	const { value, status } = useData(resource);
	const again = () => void dataStore().load(resource);
	useServerEvent("turn-settled", again);
	useServerEvent("chats-changed", again);
	useServerEvent("record-changed", again);
	useServerEvent("course-changed", (p) => p.workspace === workspace && again());
	return useMemo(() => {
		if (value === undefined) return status === "failed" ? { status: "ready", read: null } : { status: "loading" };
		if (!value.ok) return { status: "ready", read: null };
		return { status: "ready", read: { record: value.record, plans: value.plans, ...(value.firstReview !== undefined ? { firstReview: value.firstReview } : {}) } };
	}, [value, status]);
}
