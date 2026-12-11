/**
 * The server owns projections and pushes the data (speed round, 11 Dec
 * 2026; speed study "Ranked changes" 4 and Later 1):
 * - every emission has a number in one sequence, a changed value goes out
 *   as a `data` frame carrying it, and a window that dropped its channel
 *   resumes with the newest frame of every key it missed, never a refetch;
 * - after a write the courses' read is read again in the background with
 *   no request, a request meanwhile gets the read from before the write at
 *   once, and the fresh one goes out as data when it lands (d1528b25 made
 *   every page wait on the engine after a save: 1.2 s for the course page,
 *   1.5 s for the calendar, 1.6 s for a topic page, in the desktop app).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-projections-"));
process.env.LH_DATA_DIR = TMP_DATA;
after(() => fs.rmSync(TMP_DATA, { recursive: true, force: true }));

const { emit, eventsCursor, framesSince, publish, subscribe } = await import("../src/core/events.ts");
const { single } = await import("../src/core/index.ts");
const { eventsResponse } = await import("../src/server/events-stream.ts");
const { stores } = await import("../src/server/stores.ts");
const { forgetProjections, project, projectionResponse, studyProjection } = await import("../src/server/projections.ts");
type CourseRecords = import("../src/core/ports.ts").CourseRecords;
type CourseMap = import("../src/core/contracts/course-map.ts").CourseMap;

/** What an SSE response sends until `until` holds, as its frames' text. */
async function framesOf(res: Response, until: (text: string) => boolean): Promise<string> {
	const reader = res.body!.getReader();
	const decoder = new TextDecoder();
	let text = "";
	while (!until(text)) {
		const { value, done } = await reader.read();
		if (done) break;
		text += decoder.decode(value);
	}
	await reader.cancel();
	return text;
}

describe("the sequenced bus", () => {
	it("numbers every emission, sends a changed value once, and keeps the newest frame per key", () => {
		const seen: Array<[string, number]> = [];
		const off = subscribe((event, seq) => seen.push([event.type, seq]));
		const a = emit("chats-changed", {});
		const b = publish("chats/one", { title: "One" });
		const same = publish("chats/one", { title: "One" });
		const c = publish("chats/one", { title: "One, renamed" });
		off();
		assert.equal(b, a + 1);
		assert.equal(same, null, "an unchanged value sends nothing");
		assert.equal(c, (b ?? 0) + 1);
		assert.deepEqual(seen, [
			["chats-changed", a],
			["data", b],
			["data", c],
		]);
		const missed = framesSince(a).filter((f) => f.data.includes('"chats/one"'));
		assert.equal(missed.length, 1, "a resume gets a key's newest frame only");
		assert.match(missed[0]!.data, /renamed/);
	});

	it("resumes a dropped window after the number it saw, in the same boot", async () => {
		const { boot } = eventsCursor();
		const before = publish("activity", { jobs: [], runs: [] }) ?? eventsCursor().seq;
		publish("activity", { jobs: [], runs: [{ id: "run" }] });
		const resumed = await framesOf(eventsResponse(new Request(`http://x/api/events?after=${boot}:${before}`)), (t) => t.includes('"activity"'));
		assert.match(resumed, /event: open\ndata: \{[^}]*"resumed":true/);
		assert.match(resumed, /event: data\ndata: \{"key":"activity","value":\{"jobs":\[\],"runs":\[\{"id":"run"\}\]\}/);

		const other = await framesOf(eventsResponse(new Request("http://x/api/events", { headers: { "last-event-id": `another:${before}` } })), (t) => t.includes("event: open"));
		assert.match(other, /"resumed":false/, "another boot's window reads everything once");
		assert.doesNotMatch(other, /event: data/);
	});
});

describe("the courses' read after a write", () => {
	it("is read again with no request, serves the read before the write meanwhile, and pushes the fresh one", async () => {
		forgetProjections();
		let revision = 1;
		let writes = 0;
		let release: () => void = () => {};
		const mapOf = (workspace: string): CourseMap => ({ workspace, title: "Algebra", today: "2026-11-08", revision, exam: null, current: null, focus: null, tasks: [], topics: [], edges: [] });
		const records: CourseRecords = {
			list: async () => ({ available: true, courses: [], unreadable: [], plan: { today: "2026-11-08", courses: [] } }),
			registered: () => ["/s/algebra"],
			map: async (workspace) => {
				// After the write, the engine is slow: the read waits until released.
				if (revision > 1) await new Promise<void>((resolve) => (release = resolve));
				return { ok: true, map: mapOf(workspace) };
			},
			run: async () => ({ ok: false, kind: "io", message: "unused" }),
			create: async () => ({ ok: false, kind: "io", message: "unused" }),
			stateKey: () => String(writes),
		};
		records.list = async () => ({
			available: true,
			courses: [{ workspace: "/s/algebra", title: "Algebra", due: 0, reviews: [], current: null, currentTitle: null, task: null, step: null, exam: null, lastActiveDaysAgo: null }],
			unreadable: [],
			plan: { today: "2026-11-08", courses: [] },
		});
		stores.courseRecords = records;

		const first = await project(studyProjection);
		assert.ok(first.available);
		assert.equal(first.courses[0]!.map.revision, 1);

		const pushed: unknown[] = [];
		const off = subscribe((event) => event.type === "data" && event.key === "study//s/algebra" && pushed.push(event.value));
		// The write: the engine's inputs move and the bus says so.
		revision = 2;
		writes++;
		emit("course-changed", { workspace: "/s/algebra" });
		await new Promise((r) => setTimeout(r, 20));

		const during = await project(studyProjection);
		assert.ok(during.available);
		assert.equal(during.courses[0]!.map.revision, 1, "a request during the fresh read gets the read before the write, at once");
		assert.deepEqual(pushed, [], "nothing is pushed before the fresh read lands");

		release();
		await new Promise((r) => setTimeout(r, 20));
		off();
		assert.equal(pushed.length, 1, "the fresh read went out with no request");
		assert.equal((pushed[0] as unknown as { map: CourseMap }).map.revision, 2);
		const now = await project(studyProjection);
		assert.ok(now.available);
		assert.equal(now.courses[0]!.map.revision, 2);
		forgetProjections();
	});
});

describe("a read again that fails", () => {
	it("keeps the read before it, pushes nothing, and is read once more (round 20: the engine failed once right after a delete)", async () => {
		forgetProjections();
		const course = { workspace: "/s/algebra", title: "Algebra", due: 0, reviews: [], current: null, currentTitle: null, task: null, step: null, exam: null, lastActiveDaysAgo: null };
		const answers = [true, false, true];
		let lists = 0;
		let writes = 0;
		const records: CourseRecords = {
			list: async () => (answers[Math.min(lists++, answers.length - 1)] ? { available: true, courses: [course], unreadable: [], plan: { today: "2026-11-08", courses: [] } } : { available: false, reason: "The learning engine could not start" }),
			registered: () => ["/s/algebra"],
			map: async (workspace) => ({ ok: true, map: { workspace, title: "Algebra", today: "2026-11-08", revision: writes, exam: null, current: null, focus: null, tasks: [], topics: [], edges: [] } as CourseMap }),
			run: async () => ({ ok: false, kind: "io", message: "unused" }),
			create: async () => ({ ok: false, kind: "io", message: "unused" }),
			stateKey: () => String(writes),
		};
		stores.courseRecords = records;
		assert.ok((await project(studyProjection)).available);
		const pushed: unknown[] = [];
		const off = subscribe((event) => event.type === "data" && event.key.startsWith("study") && pushed.push(event.value));
		writes++;
		emit("courses-changed", { deleted: "/s/calculus" });
		const { projectionsSettled } = await import("../src/server/projections.ts");
		await new Promise((r) => setTimeout(r, 0));
		await projectionsSettled();
		off();
		assert.equal(lists, 3, "the read that failed is read once more");
		const now = await project(studyProjection);
		assert.ok(now.available, "the failure never replaced the read");
		assert.ok(pushed.length > 0 && pushed.every((value) => value !== null), "the read once more went out, and the failure removed nothing");
		forgetProjections();
	});
});

describe("a read's answer", () => {
	it("carries the number its value was published at, so a value published after it outranks it in a window", async () => {
		let n = 0;
		const counter = { key: "test-counter", projected: single<{ n: number }>("test-counter"), read: () => ({ n: ++n }), inputs: () => "same" };
		const read = await project(counter);
		const at = eventsCursor().seq;
		publish("test-other", { later: true });
		const res = projectionResponse(read);
		assert.equal(res.headers.get("x-lh-seq"), String(at), "not where the sequence stood when it was answered");
		assert.equal(projectionResponse({ fresh: true }).headers.get("x-lh-seq"), String(eventsCursor().seq), "a read never kept carries the sequence now");
	});
});
