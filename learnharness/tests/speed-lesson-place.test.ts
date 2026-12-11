/**
 * Speed round (11 Dec 2026): a lesson opened right after a save waited on
 * the engine's map (up to its 1.5 s bound) while the server read every
 * course again. It is placed on the map Home's read keeps on the server,
 * the one told the lesson in progress, and asks the engine nothing.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, it } from "node:test";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-speed-lesson-place-"));
process.env.LH_DATA_DIR = TMP_DATA;

const { stores } = await import("../src/server/stores.ts");
const { lessonPlace } = await import("../src/server/lesson-place.ts");
const { forgetProjections, project, studyProjection } = await import("../src/server/projections.ts");
type CourseRecords = import("../src/core/ports.ts").CourseRecords;
type CourseMap = import("../src/core/contracts/course-map.ts").CourseMap;
type ChatListItem = import("../src/core/index.ts").ChatListItem;

after(() => {
	forgetProjections();
	fs.rmSync(TMP_DATA, { recursive: true, force: true });
});

const W = "/s/algebra";

it("a lesson is placed on the map Home's read keeps, with no engine read of its own", async () => {
	const asked: (string | null | undefined)[] = [];
	const records: CourseRecords = {
		list: async () => ({ available: true, courses: [{ workspace: W, title: "Algebra", due: 0, reviews: [], current: null, currentTitle: null, task: null, step: null, exam: null, lastActiveDaysAgo: null }], unreadable: [] }),
		map: async (workspace, here) => {
			asked.push(here);
			const arcs = [{ handle: "spaces", title: "Spaces", state: "learning", entry: [] }];
			const topics = [{ handle: "kernel", title: "Kernel", arc: "spaces" }, { handle: "eigen", title: "Eigen", arc: "spaces" }];
			return { ok: true, map: { workspace, title: "Algebra", today: "2026-11-14", revision: 1, exam: null, current: "kernel", currentArc: "spaces", focus: null, tasks: [], topics, edges: [], arcs } as unknown as CourseMap };
		},
		run: async () => ({ ok: false, kind: "io", message: "no plan" }),
		create: async () => ({ ok: false, kind: "io", message: "unused" }),
		stateKey: () => "unchanged",
	};
	stores.courseRecords = records;
	const lesson = { id: "c1", course: { workspace: W, title: "Algebra" }, messageCount: 4, updatedAt: "2026-11-14T10:00:00Z", kind: "teach", pendingQuestion: true, ownTopics: ["eigen"] } as unknown as ChatListItem;
	stores.chatStore = { ...stores.chatStore, listChats: () => [lesson] };
	await project(studyProjection);
	const before = asked.length;
	assert.ok(before > 0, "Home's read asked the engine");
	const place = await lessonPlace({ course: { workspace: W, title: "Algebra" }, topics: ["kernel"], messages: [] });
	assert.deepEqual(asked.slice(before), [], "the lesson asked the engine nothing");
	assert.deepEqual(place?.topic, { handle: "kernel", title: "Kernel" });
	assert.deepEqual(place?.arc, { number: 1, handle: "spaces", title: "Spaces" });
});
