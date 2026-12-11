"use client";

import { useMemo } from "react";
import type { CourseStanding } from "@/src/core";
import { standingRead, useData } from "@/components/store/use-data";

/** Where he stands for the exam and what is left to fix, as read: still
 *  reading, or read (`standing` null when the engine cannot say). */
export type StandingRead = { status: "reading" } | { status: "read"; standing: CourseStanding | null };

const READING: StandingRead = { status: "reading" };

/**
 * Where he stands in one course, from the window's store. The course frame
 * reads it beside the course and draws the head once both are in, so the
 * readiness line and Mistakes come with the page instead of pushing it
 * down after (round 8: 2 m7, 1 D14). The first read of a course always
 * settles, a failure as null, so the page never waits on it; after a save
 * the server reads it again and pushes it (server/projections.ts), keeping
 * the last good one when a read fails.
 */
export function useCourseStanding(workspace: string): StandingRead {
	const { value, status } = useData(standingRead(workspace));
	return useMemo((): StandingRead => {
		if (value === undefined) return status === "failed" ? { status: "read", standing: null } : READING;
		return { status: "read", standing: value.ok ? value.standing : null };
	}, [value, status]);
}
