/**
 * The performance budget (speed round, 11 Dec 2026, Later item 5, after
 * T3 Code's transfer budget test): what each page asks the server for
 * when a window opens on it, in the demo world, with the window's channel
 * opening as the app's does after the page's own render. A page asks for
 * each read once, and the reads and their kilobytes stay within the
 * page's budget. At d1528b25 Home asked 13 times for 719 KB in Edo's
 * world (16 and 897 in the seeded one): the sessions five times, Home's
 * read five times, the settings and the background work twice each.
 *
 * A budget is what the page needs, counted by read: raise one only with
 * the read that page now needs, never to let a repeat through.
 */
import { demoWorldMissing, hasDemoSeed, openDemoApp, type DemoApp } from "./helpers/demo-app.tsx";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

const missing = demoWorldMissing();
const skip = missing && (!process.env.LH_REQUIRE_REAL_ENGINE || !hasDemoSeed()) ? missing : false;

/** Each page's reads and their kilobytes on a window's first load, in the
 *  demo world. Every page asks for the window's own three: the session
 *  list (the sidebar), the background work and the settings; and the
 *  study read (the sidebar's topic cards and every course page). */
const BUDGET = {
	// The window's four, the course list for the composer and the account.
	home: { reads: 6, kb: 200 },
	// The window's four and the course's standing.
	course: { reads: 5, kb: 200 },
	// The window's four and the topic's own read.
	topic: { reads: 5, kb: 200 },
	// The window's four and the calendar's read.
	calendar: { reads: 5, kb: 330 },
	// The window's four, the course list, the session's marks and its jobs.
	lesson: { reads: 7, kb: 200 },
} as const;

interface Load {
	url: string;
	bytes: number;
}

describe("each page's first load stays within its budget", { skip, concurrency: false, timeout: 600_000 }, () => {
	let app: DemoApp;
	const loads: Load[] = [];
	let pages: Record<keyof typeof BUDGET, string>;

	before(async () => {
		app = await openDemoApp();
		const answer = globalThis.fetch;
		globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const res = await answer(input, init);
			const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url, "http://localhost");
			const method = (init?.method ?? "GET").toUpperCase();
			if (method === "GET" && url.pathname.startsWith("/api/") && !res.headers.get("content-type")?.includes("event-stream")) {
				loads.push({ url: `${url.pathname}${url.search}`, bytes: (await res.clone().arrayBuffer()).byteLength });
			}
			return res;
		}) as typeof fetch;
		const { unitHref, courseHref } = await import("../components/unit-inbox/unit-href.ts");
		const { stores } = await import("../src/server/stores.ts");
		const study = (await (await answer("/api/study")).json()) as { available: boolean; courses: Array<{ map: { workspace: string; topics: Array<{ handle: string }> } }> };
		assert.ok(study.available && study.courses.length > 0, `the demo world has courses: ${JSON.stringify(study).slice(0, 400)}`);
		const course = study.courses[0]!.map;
		const lesson = stores.chatStore.listChats().find((c) => c.course?.workspace === course.workspace) ?? stores.chatStore.listChats()[0]!;
		pages = {
			home: "/",
			course: courseHref(course.workspace),
			topic: unitHref(course.workspace, course.topics[0]!.handle),
			calendar: "/calendar",
			lesson: `/chat/${lesson.id}`,
		};
	});
	after(async () => {
		await app?.unmount();
	});

	/** What a new window on `page` asks for. */
	async function firstLoad(page: keyof typeof BUDGET): Promise<Load[]> {
		await app.unmount();
		loads.length = 0;
		const pathname = pages[page];
		const ready: Record<keyof typeof BUDGET, () => boolean> = {
			home: () => app.homeLines().length > 0 || !!document.querySelector('[data-slot="day-heading"]'),
			course: () => !!document.querySelector('[data-slot="course-topic-row"]'),
			topic: () => !!document.querySelector('[data-slot="pickup-section"]'),
			calendar: () => !!document.querySelector('[data-slot="calendar"]'),
			lesson: () => true,
		};
		if (page === "lesson") {
			// A new window: it holds nothing an earlier page read.
			const { forgetStudyHome } = await import("../components/study-home/use-study-home.ts");
			forgetStudyHome();
			await app.lesson(pathname, () => app.settle());
		}
		else await app.visit(pathname, { fresh: true, ready: ready[page] });
		return [...loads];
	}

	for (const page of Object.keys(BUDGET) as (keyof typeof BUDGET)[]) {
		it(`${page}: each read once, within ${BUDGET[page].reads} reads and ${BUDGET[page].kb} KB`, async (t) => {
			const asked = await firstLoad(page);
			const urls = asked.map((l) => l.url);
			const kb = Math.round(asked.reduce((sum, l) => sum + l.bytes, 0) / 1024);
			const seen = `${urls.length} reads, ${kb} KB: ${urls.join(", ")}`;
			t.diagnostic(seen);
			assert.deepEqual(urls.filter((url, i) => urls.indexOf(url) !== i), [], `a read asked twice (${seen})`);
			assert.ok(urls.length <= BUDGET[page].reads, `over the read budget (${seen})`);
			assert.ok(kb <= BUDGET[page].kb, `over the KB budget (${seen})`);
		});
	}
});
