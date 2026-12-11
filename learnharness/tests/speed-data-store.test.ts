/**
 * Speed round (11 Dec 2026), items 1 and 2: the window's one store asks
 * the server for a read once, however many pages and the sidebar read it,
 * keeps what the server pushes by its number, and asks again only when
 * the channel could not resume. The channel's first open fires no resync.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createDataStore, dataStore, forgetDataStore, type Resource } from "../components/store/store.ts";
import { createNotifyHub } from "../components/server-events.tsx";
import { CHATS, single, type ChatListItem } from "../src/core/index.ts";

const CHATS_READ: Resource<{ chats: ChatListItem[] }> = { url: "/api/chats", projected: CHATS };
const COURSES: Resource<{ n: number }> = { url: "/api/courses", projected: single<{ n: number }>("courses") };

const row = (id: string, title: string) => ({ id, title, updatedAt: "2026-12-11T10:00:00Z" }) as unknown as ChatListItem;

/** A server that answers each read with `body` at frame `seq`, counting asks. */
function server(body: () => unknown, seq = () => 0) {
	const asked: string[] = [];
	const fetcher = async (url: string) => {
		asked.push(url);
		return new Response(JSON.stringify(body()), { headers: { "x-lh-seq": String(seq()) } });
	};
	return { asked, fetcher };
}

afterEach(() => forgetDataStore());

test("every reader of a read shares its one request, and the read lands for all", async () => {
	const { asked, fetcher } = server(() => ({ chats: [row("a", "One")] }));
	const store = createDataStore(fetcher);
	const [first, second] = await Promise.all([store.ensure(CHATS_READ), store.ensure(CHATS_READ)]);
	assert.equal(first && second, true);
	assert.deepEqual(asked, ["/api/chats"]);
	assert.deepEqual(store.read(CHATS_READ)?.chats.map((c) => c.title), ["One"]);
	assert.equal(store.read(CHATS_READ), store.read(CHATS_READ), "one object until something changes");
});

test("a page that opens before the channel's first open is served what the window asked for (the desktop app asked Home's reads twice)", async () => {
	const { asked, fetcher } = server(() => ({ n: 1 }));
	const store = createDataStore(fetcher);
	await store.ensure(COURSES);
	await store.ensure(COURSES);
	assert.equal(asked.length, 1, "the open replays what changed since the page's render");
});

test("while the channel is open, a page that opens again is served what the window holds", async () => {
	const { asked, fetcher } = server(() => ({ n: 1 }));
	const store = createDataStore(fetcher);
	store.setLive(true);
	await store.ensure(COURSES);
	await store.ensure(COURSES);
	assert.equal(asked.length, 1);
	store.setLive(false);
	await store.ensure(COURSES);
	assert.equal(asked.length, 2, "with the channel down, it asks again behind what it shows");
});

test("a pushed row changes the read without a request, and an older one never replaces it", async () => {
	const { asked, fetcher } = server(() => ({ chats: [row("a", "One"), row("b", "Two")] }), () => 5);
	const store = createDataStore(fetcher);
	store.setLive(true);
	await store.ensure(CHATS_READ);
	const before = store.read(CHATS_READ)!;
	let drawn = 0;
	store.subscribe(CHATS.family, () => drawn++);
	store.apply("chats/a", row("a", "Renamed"), 7);
	assert.deepEqual(store.read(CHATS_READ)?.chats.map((c) => c.title).sort(), ["Renamed", "Two"]);
	assert.equal(store.read(CHATS_READ)!.chats.find((c) => c.id === "b"), before.chats.find((c) => c.id === "b"), "a row that did not change keeps its object");
	store.apply("chats/a", row("a", "Stale"), 6);
	assert.ok(store.read(CHATS_READ)?.chats.some((c) => c.title === "Renamed"));
	store.apply("chats/b", null, 8);
	assert.deepEqual(store.read(CHATS_READ)?.chats.map((c) => c.id), ["a"], "a removed row leaves");
	assert.equal(drawn, 2);
	assert.equal(asked.length, 1);
});

test("a read that lands after a newer push keeps the push", async () => {
	let release: () => void = () => {};
	const gate = new Promise<void>((r) => (release = r));
	const store = createDataStore(async () => {
		await gate;
		return new Response(JSON.stringify({ n: 1 }), { headers: { "x-lh-seq": "3" } });
	});
	const landing = store.load(COURSES);
	store.apply("courses", { n: 2 }, 4);
	release();
	await landing;
	assert.deepEqual(store.read(COURSES), { n: 2 });
});

test("the first open fires no resync; an open after a drop does; a lost channel asks again for what pages show", async () => {
	const { asked, fetcher } = server(() => ({ n: 1 }));
	const realFetch = globalThis.fetch;
	globalThis.fetch = ((url: string) => fetcher(url)) as typeof fetch;
	try {
		const store = dataStore();
		store.use(COURSES);
		await store.load(COURSES);
		const hub = createNotifyHub();
		let resyncs = 0;
		hub.onResync(() => resyncs++);
		hub.fireOpen({ boot: "b", seq: 4, resumed: true });
		assert.equal(resyncs, 0, "the first open missed nothing");
		assert.equal(asked.length, 1, "and asks for nothing");
		hub.fireOpen({ boot: "b", seq: 9, resumed: true });
		assert.equal(resyncs, 1, "an open after a drop resyncs");
		assert.equal(asked.length, 1, "a resumed channel replayed what changed: no read is asked again");
		hub.fireOpen({ boot: "c", seq: 0, resumed: false });
		assert.equal(resyncs, 2);
		assert.equal(asked.length, 2, "the server restarted: what a page shows is asked again");
	} finally {
		globalThis.fetch = realFetch;
	}
});

test("a first open the server could not resume resyncs", () => {
	const hub = createNotifyHub();
	let resyncs = 0;
	hub.onResync(() => resyncs++);
	hub.fireOpen({ boot: "c", seq: 0, resumed: false });
	assert.equal(resyncs, 1);
});

test("after the server restarts, its reads and frames land though its numbers began again", async () => {
	let n = 1;
	let seq = 300;
	const { asked, fetcher } = server(() => ({ n }), () => seq);
	const store = createDataStore(fetcher);
	const TOPIC: Resource<{ n: number }> = { url: "/api/topic?x", projected: single("topic") };
	store.use(COURSES);
	await store.load(COURSES);
	await store.load(TOPIC);
	store.apply("courses", { n: 2 }, 301);
	// The server restarts: its numbers begin again, and the values changed meanwhile.
	n = 3;
	seq = 4;
	store.lost();
	await new Promise((done) => setTimeout(done, 0));
	await store.ensure(COURSES);
	assert.deepEqual(store.read(COURSES), { n: 3 }, "the read asked again lands");
	store.apply("courses", { n: 4 }, 5);
	assert.deepEqual(store.read(COURSES), { n: 4 }, "and so do the new server's frames");
	const before = asked.length;
	await store.ensure(TOPIC);
	assert.equal(asked.length, before + 1, "a read no page showed is asked again when a page next opens it");
	assert.deepEqual(store.read(TOPIC), { n: 3 });
});
