/**
 * THE NOTIFICATION CHANNEL (push-architecture slice 1): GET /api/events is
 * an SSE response over the core event bus — one connection per open
 * window, held open until the view goes away, fed by every emitter
 * (turn lifecycle, job/chat stores, background-run registry).
 *
 * THE DATA, IN SEQUENCE (speed round, 11 Dec 2026): every frame carries
 * its number in the bus's sequence as its SSE `id`, and a `data` frame
 * carries a changed value itself (core/events.ts). The first frame says
 * where the sequence stands (`open`: the boot id and the last number) and
 * whether this connection resumed: a window that names the boot and the
 * last number it saw (`?boot=…&after=…`, or EventSource's own
 * `Last-Event-ID` when it reconnects by itself) gets the newest frame of
 * every key that changed since, before anything new. A window of another
 * boot, or none, resumes nothing: it reads everything once.
 * This is a DESKTOP app talking to localhost: holding N≈1-3
 * connections costs one socket pair each and zero traffic while idle
 * (owner ruling 2026-10-02 — polling's cloud economics don't exist at
 * loopback; the poll lattice it left behind is what this replaces).
 *
 * Wire dialect mirrors the turn stream (pi/ui-stream.ts): text/event-stream,
 * no-cache/no-transform, X-Accel-Buffering off — plus a `: ping` comment
 * every 25s to keep any intermediary from idling the socket out (locally
 * unnecessary, harmless, and it makes dead-connection detection cheap).
 *
 * The DIFFERENCE from the turn stream is lifetime: a turn's stream ends at
 * settle ([DONE]); this channel ends when the CLIENT goes away — cancel()
 * is the only end, and it must leave the bus untouched for other windows.
 * The closure shape (teardown assigned in start, called in cancel) is the
 * ui-stream subscribe() pattern.
 */
import { EVENTS_RETRY_MS, eventsCursor, framesSince, subscribe, type ServerEvent } from "../core/events.ts";

/** Where a window asks to resume: after the number it last saw, in the
 *  boot it saw it in. EventSource's own reconnect sends `Last-Event-ID`
 *  on the URL it first opened, which names the boot. */
export function resumeOf(request: Request | undefined): { boot: string; after: number } | null {
	if (!request) return null;
	const url = new URL(request.url);
	const boot = url.searchParams.get("boot");
	const after = Number(request.headers.get("last-event-id") ?? url.searchParams.get("after"));
	return boot && Number.isInteger(after) && after >= 0 ? { boot, after } : null;
}

/** One window's subscription as an SSE Response. */
export function eventsResponse(request?: Request): Response {
	const encoder = new TextEncoder();
	let teardown: (() => void) | undefined;
	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			let closed = false;
			let heartbeat: ReturnType<typeof setInterval> | undefined;
			let unsubscribe: (() => void) | undefined;

			const stop = () => {
				if (closed) return;
				closed = true;
				unsubscribe?.();
				if (heartbeat) clearInterval(heartbeat);
			};
			// Enqueue is the ONLY place the socket can reject us (the reader
			// died) — any failure routes through stop() so the listener and
			// the heartbeat never outlive the connection.
			const frame = (chunk: string) => {
				if (closed) return;
				try {
					controller.enqueue(encoder.encode(chunk));
				} catch {
					stop();
				}
			};

			// Attach FIRST, synchronously: no event can fall between the
			// resume below and the subscription (single-threaded — the same
			// attach-then-replay law as ui-stream's subscribe()).
			unsubscribe = subscribe((event: ServerEvent, seq) => {
				const { type, ...payload } = event;
				frame(`id: ${seq}\nevent: ${type}\ndata: ${JSON.stringify(payload)}\n\n`);
			});
			// The reconnect wait EventSource uses, the same one the window
			// waits before opening a channel it gave up on
			// (core/events.ts EVENTS_RETRY_MS).
			frame(`retry: ${EVENTS_RETRY_MS}\n\n`);
			const { boot, seq } = eventsCursor();
			const resume = resumeOf(request);
			const resumed = resume !== null && resume.boot === boot && resume.after <= seq;
			frame(`id: ${seq}\nevent: open\ndata: ${JSON.stringify({ boot, seq, resumed })}\n\n`);
			if (resumed) for (const missed of framesSince(resume.after)) frame(`id: ${missed.seq}\nevent: data\ndata: ${missed.data}\n\n`);
			heartbeat = setInterval(() => frame(": ping\n\n"), 25_000);

			teardown = stop;
		},
		cancel() {
			// The view went away: drop the listener + timer. The bus keeps
			// serving every other window untouched.
			teardown?.();
		},
	});
	return new Response(stream, {
		headers: {
			"Content-Type": "text/event-stream",
			"Cache-Control": "no-cache, no-transform",
			"X-Accel-Buffering": "no",
		},
	});
}
