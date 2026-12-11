/**
 * The live reply's render cost (speed round, item 5; T3 Code's
 * ThreadLiveEventCoalescer and memoized timeline rows). Each streamed chunk
 * carries the whole message so far; the lesson draws at most once a frame,
 * however many chunks arrive in it, and only the streaming message's row
 * draws: every settled row keeps its message object and is skipped. On
 * d1528b25 each chunk drew the whole transcript again.
 */
import { countRenders, stopCounting } from "./helpers/render-count.ts";
import React, { act } from "react";
(globalThis as Record<string, unknown>).React = React;
import { dom } from "./helpers/radix-dom.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

function memoryStorage(): Storage {
	const kept = new Map<string, string>();
	return {
		get length() { return kept.size; },
		key: (i: number) => [...kept.keys()][i] ?? null,
		getItem: (k: string) => kept.get(k) ?? null,
		setItem: (k: string, v: string) => void kept.set(k, String(v)),
		removeItem: (k: string) => void kept.delete(k),
		clear: () => kept.clear(),
	};
}
for (const [key, value] of Object.entries({ localStorage: memoryStorage(), sessionStorage: memoryStorage() })) {
	Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
	Object.defineProperty(dom.window, key, { value, configurable: true, writable: true });
}
(globalThis as Record<string, unknown>).self = globalThis;
if (!(dom.window as { location?: unknown }).location) {
	const location = new URL("http://localhost/chat/c_stream");
	Object.defineProperty(dom.window, "location", { value: location, configurable: true, writable: true });
	Object.defineProperty(globalThis, "location", { value: location, configurable: true, writable: true });
}
Object.assign(dom.window, { history: { state: null, replaceState() {}, pushState() {} } });
Object.assign(dom.window.HTMLElement.prototype, { scrollTo() {}, scrollBy() {} });

/** Frames run when the test says, as a screen paints between chunks. */
let frames: FrameRequestCallback[] = [];
Object.assign(globalThis, {
	requestAnimationFrame: (cb: FrameRequestCallback) => frames.push(cb),
	cancelAnimationFrame: (id: number) => {
		frames[id - 1] = () => {};
	},
});
const paint = () => {
	const due = frames;
	frames = [];
	for (const cb of due) cb(performance.now());
};

const { createRoot } = await import("./helpers/app-render.tsx");
const { Chat } = await import("../components/chat.tsx");
const { ServerEventsProvider } = await import("../components/server-events.tsx");
type NotifySource = import("../components/server-events.tsx").NotifySource;
const quietSource: NotifySource = { close() {}, onOpen() {}, onEvent() {} };
const { newUserMessage } = await import("../src/core/index.ts");
type LhMessage = import("../src/core/index.ts").LhMessage;

const CHAT = "c_stream";
const t = Date.now() - 3_600_000;
const record: LhMessage[] = Array.from({ length: 12 }, (_, i) => [
	{ ...(newUserMessage(`Question ${i}: why does step ${i} hold?`) as LhMessage), id: `u_${i}` } as LhMessage,
	{ id: `a_${i}`, role: "assistant", content: [{ type: "text", text: `Step ${i} holds because the sum of $x_${i}$ and its neighbour stays fixed.` }], stopReason: "stop", timestamp: t + i } as unknown as LhMessage,
]).flat();
// His question last: the reply streams into a row of its own.
record.push({ ...(newUserMessage("Why does the binomial need the trials to be independent?") as LhMessage), id: "u_last" } as LhMessage);

const originalFetch = globalThis.fetch;
let root: { unmount(): void; render(node: React.ReactNode): void } | null = null;
let host: HTMLElement | null = null;
let stream: ReadableStreamDefaultController<Uint8Array> | null = null;
const encoder = new TextEncoder();
const send = (event: unknown) => stream!.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));

function stubFetch() {
	globalThis.fetch = (async (input: RequestInfo | URL) => {
		const url = new URL(String(input), "http://localhost");
		if (url.pathname === `/api/chats/${CHAT}/stream`) {
			return new Response(new ReadableStream<Uint8Array>({ start: (c) => void (stream = c) }), { headers: { "Content-Type": "text/event-stream" } });
		}
		if (url.pathname === "/api/models") return Response.json({ account: "claude-subscription", connected: true, contextWindow: 200000 });
		if (url.pathname === `/api/chats/${CHAT}`) return Response.json({ messages: record, turnInFlight: true });
		if (url.pathname === `/api/chats/${CHAT}/marks`) return Response.json({ ok: true, marks: {} });
		if (url.pathname === "/api/jobs") return Response.json({ jobs: [] });
		if (url.pathname === "/api/courses") return Response.json({ available: true, courses: [{ workspace: "pr" }] });
		return Response.json({});
	}) as typeof fetch;
}

const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

afterEach(async () => {
	stopCounting();
	await act(async () => root?.unmount());
	root = null;
	host?.remove();
	host = null;
	globalThis.fetch = originalFetch;
});

const FRAMES = 5;
const CHUNKS_PER_FRAME = 6;
const REPLY = ["Independence is what makes each trial's chance the same.", "Without it, one result would change the next.", "Then the count of successes is no longer binomial."];

test("a streamed reply draws by the frame, and never a settled row (speed round, item 5)", async () => {
	stubFetch();
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
	await act(async () =>
		root!.render(
			<ServerEventsProvider connect={() => quietSource}>
				<Chat chatId={CHAT} title="Binomial" initialMessages={record} initiallyInFlight course={{ workspace: "pr", title: "Probability" }} />
			</ServerEventsProvider>,
		),
	);
	for (let i = 0; i < 4; i++) await tick();
	assert.ok(stream, "the lesson attached to the running turn");
	send({ type: "agent_start" });
	send({ type: "message_start", message: { role: "assistant", content: [], stopReason: "stop", timestamp: Date.now() } });
	await tick();
	await act(async () => paint());

	const renders = countRenders("data-transcript-column", record.map((m) => m.id));
	let chunks = 0;
	for (let f = 0; f < FRAMES; f++) {
		for (let c = 0; c < CHUNKS_PER_FRAME; c++) {
			chunks++;
			// Thinking first, then the reply's sentences as they are released.
			const said = REPLY.slice(0, Math.max(0, chunks - 2 * CHUNKS_PER_FRAME) && Math.ceil((chunks - 2 * CHUNKS_PER_FRAME) / CHUNKS_PER_FRAME)).join(" ");
			const content: unknown[] = [{ type: "thinking", thinking: "Independence: ".repeat(chunks) }];
			if (said) content.push({ type: "toolCall", id: "call_live", name: "send_to_user", arguments: { message: said } });
			send({ type: "message_update", message: { role: "assistant", content, stopReason: "stop", timestamp: Date.now() } });
			await tick();
		}
		await act(async () => paint());
	}
	stopCounting();
	const perChunk = renders.inside / chunks;
	console.log(`streaming renders: ${chunks} chunks, ${renders.commits} commits, ${renders.inside} transcript renders (${perChunk.toFixed(2)} per chunk), ${renders.inKeyed} in settled rows`);
	assert.equal(renders.inKeyed, 0, "no settled row draws while the reply streams");
	// d1528b25: 36 commits and 80.7 transcript renders a chunk, 2280 of them in settled rows. A frame's render
	// can set state from its effects (the dock's height, the reading position), so a frame may commit twice.
	assert.ok(renders.commits / chunks <= 0.5, `the chunks draw by the frame, not each: ${renders.commits} commits for ${chunks} chunks`);
	assert.ok(perChunk <= 4, `only the streaming row draws: ${perChunk.toFixed(2)} transcript renders a chunk`);
	assert.match(host.textContent ?? "", /no longer binomial/, "the latest chunk is the one drawn");
});
