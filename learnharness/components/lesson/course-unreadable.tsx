"use client";

import type { CourseListing, UnreadableProblem } from "@/src/core";
import { COURSES_READ, useData } from "@/components/store/use-data";
import { LESSON_WORDS } from "@/components/study-words";
import { unreadableLine } from "@/components/study-home/unreadable-course";

/** Why a course's record can't be read, from the course list, or null when
 *  it reads (or the list can't be had). Pure. */
export function unreadableProblem(listing: CourseListing | null, workspace: string): UnreadableProblem | null {
	if (!listing?.available) return null;
	return (listing.unreadable ?? []).find((c) => c.workspace === workspace)?.problem ?? null;
}

/** Whether this lesson's course record can't be read now, from the
 *  window's course list, which the server pushes again whenever a course
 *  or its record changes (round 13, 4 minor 5: a read per write had the
 *  engine read every course over and over during a turn). */
function useUnreadable(workspace: string | undefined): UnreadableProblem | null {
	const { value } = useData(workspace ? COURSES_READ : null);
	return workspace ? unreadableProblem(value ?? null, workspace) : null;
}

/** A lesson whose course record can't be read (round 4: it taught on with
 *  no notice while every save failed): Home's line for that course, and
 *  that what he answers is not saved until it can be read. Nothing while
 *  the record reads. */
export function CourseUnreadableLine({ workspace }: { workspace: string | undefined }) {
	const problem = useUnreadable(workspace);
	if (!problem) return null;
	return (
		<p role="status" data-testid="course-unreadable" className="text-body text-muted-foreground">
			{unreadableLine(problem)} {LESSON_WORDS.unreadableNotSaved}
		</p>
	);
}
