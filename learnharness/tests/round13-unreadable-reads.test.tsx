/**
 * Round 13, 4 minor 5: the restored-record notice cleared 12.6 s after the
 * record read again. The lesson read the whole course list again on every
 * write of the session, each read the engine running over every course,
 * all at once during a turn. Now the window holds the one list the server
 * pushes (speed round, 11 Dec 2026).
 */

import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;

import "./helpers/radix-dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createRoot, type Root } from "react-dom/client";
import { ServerEventsProvider, type NotifySource } from "../components/server-events.tsx";
import { CourseUnreadableLine } from "../components/lesson/course-unreadable.tsx";
import { forgetDataStore } from "../components/store/store.ts";

const WS = "/study/real-analysis";
const CHAT = "chat_series";

const originalFetch = globalThis.fetch;
let root: Root | null = null;
afterEach(async () => {
	await act(async () => root?.unmount());
	root = null;
	document.body.innerHTML = "";
	globalThis.fetch = originalFetch;
	forgetDataStore();
});

const listing = (unreadable: boolean) => ({ available: true, courses: unreadable ? [] : [{ workspace: WS, title: "Real Analysis" }], unreadable: unreadable ? [{ workspace: WS, title: "Real Analysis", problem: "denied" }] : [], roots: ["/study"] });

describe("a lesson's unreadable-record notice", () => {
	// Speed round (11 Dec 2026): the lesson asks for the course list once; the
	// server reads it again after a write and pushes it, so a session's writes
	// make no reads at all, and the notice clears with the pushed list.
	it("reads the course list once, and clears with the list the server pushes once the record reads", async () => {
		let asked = 0;
		globalThis.fetch = ((input: string) => {
			assert.equal(String(input), "/api/courses");
			asked++;
			return Promise.resolve(Response.json(listing(true)));
		}) as typeof fetch;
		const handlers = new Map<string, (data: string) => void>();
		const source: NotifySource = { close() {}, onOpen() {}, onEvent: (name, cb) => void handlers.set(name, cb) };
		const host = document.createElement("div");
		document.body.appendChild(host);
		root = createRoot(host);
		await act(async () => root!.render(<ServerEventsProvider connect={() => source}><CourseUnreadableLine workspace={WS} /></ServerEventsProvider>));
		const fire = (name: string, payload: unknown) => act(async () => handlers.get(name)!(JSON.stringify(payload)));
		const notice = () => document.querySelector("[data-testid=course-unreadable]");
		assert.ok(notice(), "the record can't be read");

		await fire("course-changed", { workspace: WS });
		for (let i = 0; i < 4; i++) await fire("record-changed", { chatId: CHAT });
		assert.equal(asked, 1, "the session's writes ask for nothing");
		await fire("data", { key: "courses", value: listing(false), seq: 1 });
		assert.ok(notice() === null, "the notice clears with the list the server pushes");
		assert.equal(asked, 1);
	});
});
