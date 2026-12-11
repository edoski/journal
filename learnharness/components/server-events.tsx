"use client";

/**
 * THE NOTIFICATION CHANNEL'S CLIENT HALF (push-architecture slice 3,
 * 2026-10-02): ONE EventSource("/api/events") per open window, held for
 * the window's lifetime — the channel that retires the app's poll
 * lattice. Every server-initiated change arrives as a named SSE frame: a
 * `data` frame carries a changed value itself and lands in the window's
 * store (components/store/store.ts); the lifecycle frames (a turn started
 * or settled) reach the views that follow one lesson (src/core/events.ts,
 * server/events-stream.ts).
 *
 * RESUME, NOT RESYNC (speed round, 11 Dec 2026, after T3 Code's
 * `afterSequence`): the page's server render names where the event
 * sequence stood (`cursor`), and the channel opens after it, so the
 * server sends whatever changed between the render and the open; it opens
 * again after the last frame it saw. Its first open therefore runs no
 * resync (round 21's speed study: every page read everything a second time
 * about 300 ms after its first read). An open after a drop runs the
 * resync callbacks, for the views that follow lifecycle frames; and when
 * the server could not resume (it restarted), the store asks again for
 * every read a page shows.
 *
 * This file is the ONE place in the app that knows EventSource exists.
 * Auto-reconnect is EventSource's own (it sends the last frame's id), and
 * where it gives up for good (an answer that is not its stream) the
 * channel opens a new one (openEventsChannel) after the last frame it saw
 * (a dev-server restart self-heals here).
 *
 * Shape: the provider holds a hub (window-local fan-out — the client twin
 * of the server bus; per-window, NOT globalThis: each window's connection
 * is its own) and wires ONE source into it. The hooks are thin: latest-ref
 * callbacks (events fire between renders — never trust a stale closure)
 * plus hub membership for the component's lifetime.
 *
 * TEST SEAM: `connect` injects the source factory — the hub + wiring are
 * plain functions the tests drive directly (no React, no server); the
 * React glue is an adapter seam like lh:turn-state (untested by
 * precedent, components/session.ts).
 */
import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import { EVENTS_RETRY_MS, SERVER_EVENT_TYPES, type ServerEventType, type ServerEvents } from "@/src/core";
import { dataStore } from "@/components/store/store";

/** Where the server's event sequence stood: its boot and the last number. */
export interface EventsCursor {
	boot: string;
	seq: number;
}

/** What the channel's opening frame says: where the sequence stands, and
 *  whether this connection resumed after the last frame the window saw. */
export interface ChannelOpen extends EventsCursor {
	resumed: boolean;
}

/** The minimal source surface the provider consumes — EventSource behind
 *  this in production, fakes in tests. */
export interface NotifySource {
	close(): void;
	onOpen(cb: (open?: ChannelOpen) => void): void;
	onEvent(name: string, cb: (data: string) => void): void;
	/** The connection dropped (EventSource reconnects, or the channel opens anew). */
	onDrop?(cb: () => void): void;
}

/** The minimal EventSource surface the channel drives (a fake in tests). */
export interface EventStream {
	readonly readyState: number;
	onerror: ((ev: Event) => void) | null;
	addEventListener(name: string, cb: (ev: Event) => void): void;
	close(): void;
}

/** The channel's address, opening after the frame `after` names
 *  (`<boot>:<seq>`, a frame's own id), or from now without one. */
export const eventsUrl = (after: string | null): string => (after ? `/api/events?after=${encodeURIComponent(after)}` : "/api/events");

/** EventSource's CLOSED state: it gave up and will not reconnect. */
const CLOSED = 2;

/**
 * The window's channel, opened after the frame `cursor` names (the page's
 * server render). EventSource reconnects by itself after a dropped
 * connection, sending the last frame's id, but gives up for good on any
 * answer that is not its stream (a restarting app answering an error, a
 * proxy's 502): round 8 found the lesson sitting about 29 s after a
 * restart before it resumed. So when it gives up, the channel opens a new
 * one after the server's `retry` wait, once per failure, until one opens,
 * after the last frame it saw. Each opening frame reaches `onOpen`.
 */
export function openEventsChannel(
	open: (url: string) => EventStream = (url) => new EventSource(url),
	later: (run: () => void, ms: number) => unknown = setTimeout,
	cursor?: EventsCursor,
): NotifySource {
	const opens: ((open: ChannelOpen) => void)[] = [];
	const drops: (() => void)[] = [];
	const events: [string, (data: string) => void][] = [];
	let closed = false;
	let es: EventStream;
	/** The last frame's id the window saw: `<boot>:<seq>`. */
	let seen: string | null = cursor ? `${cursor.boot}:${cursor.seq}` : null;
	const listen = (stream: EventStream, name: string, cb: (data: string) => void) =>
		stream.addEventListener(name, (ev) => {
			const { data, lastEventId } = ev as MessageEvent;
			if (lastEventId) seen = lastEventId;
			cb(data);
		});
	const connect = () => {
		if (closed) return;
		const stream = (es = open(eventsUrl(seen)));
		stream.onerror = () => {
			if (closed) return;
			for (const cb of drops) cb();
			if (stream.readyState === CLOSED) later(connect, EVENTS_RETRY_MS);
		};
		listen(stream, "open", (raw) => {
			let frame: ChannelOpen;
			try {
				frame = JSON.parse(raw) as ChannelOpen;
			} catch {
				return;
			}
			seen = `${frame.boot}:${frame.seq}`;
			for (const cb of opens) cb(frame);
		});
		for (const [name, cb] of events) listen(stream, name, cb);
	};
	connect();
	return {
		close: () => {
			closed = true;
			es.close();
		},
		onOpen: (cb) => void opens.push(cb as (open: ChannelOpen) => void),
		onDrop: (cb) => void drops.push(cb),
		onEvent: (name, cb) => {
			events.push([name, cb]);
			listen(es, name, cb);
		},
	};
}

/** The per-window fan-out: typed subscriptions over one source. Listener
 *  errors are isolated per the bus's law (one bad consumer never breaks
 *  the window), and dispatch iterates a snapshot (an unsubscribe during
 *  dispatch is safe). */
export function createNotifyHub() {
	const byType = new Map<string, Set<(data: never) => void>>();
	const resyncs = new Set<() => void>();
	let opened = 0;
	return {
		subscribe<K extends ServerEventType>(type: K, cb: (payload: ServerEvents[K]) => void) {
			const set = byType.get(type) ?? new Set<(data: never) => void>();
			byType.set(type, set);
			const slot = cb as unknown as (data: never) => void;
			set.add(slot);
			return () => set.delete(slot);
		},
		/** Resync callbacks: fired when the source opens again after a drop —
		 *  "you may have missed lifecycle events while disconnected". The first
		 *  open fires none: the channel opened after the page's own render,
		 *  so it missed nothing (speed item 2). */
		onResync(cb: () => void) {
			resyncs.add(cb);
			return () => resyncs.delete(cb);
		},
		/** One named frame arrived: parse, fan out. Unparseable frames are
		 *  dropped loudly — the channel's payloads are tiny and schemaless,
		 *  a bad frame must never half-fire. */
		dispatch(name: string, raw: string) {
			const set = byType.get(name);
			if (!set) return;
			let payload: unknown;
			try {
				payload = JSON.parse(raw);
			} catch (err) {
				console.error(`[events] unparseable frame for ${name}:`, err);
				return;
			}
			for (const cb of [...set]) {
				try {
					(cb as unknown as (data: unknown) => void)(payload);
				} catch (err) {
					console.error(`[events] ${name} handler failed:`, err);
				}
			}
		},
		/** The source opened: after a drop the resyncs run, and when the
		 *  server could not resume, the store asks again for what it shows. */
		fireOpen(open?: ChannelOpen) {
			opened++;
			if (open) dataStore().setLive(true);
			if (open && !open.resumed) dataStore().lost();
			// The first open missed nothing unless the server could not resume
			// from the page's own render (it restarted in between).
			if (opened === 1 && (open?.resumed ?? true)) return;
			for (const cb of [...resyncs]) {
				try {
					cb();
				} catch (err) {
					console.error("[events] resync handler failed:", err);
				}
			}
		},
	};
}

/** Wire one source into a hub — the provider's ENTIRE effect body, factored
 *  out so the wiring is testable without React. Returns the disconnect. */
export function wireSource(source: NotifySource, hub: ReturnType<typeof createNotifyHub>): () => void {
	for (const name of SERVER_EVENT_TYPES) source.onEvent(name, (raw) => hub.dispatch(name, raw));
	source.onOpen((open) => hub.fireOpen(open));
	source.onDrop?.(() => dataStore().setLive(false));
	// The data the server pushes lands in the window's store.
	const off = hub.subscribe("data", ({ key, value, seq }) => dataStore().apply(key, value, seq));
	return () => {
		off();
		source.close();
	};
}

// ── the React glue ──────────────────────────────────────────────────────────

const EventsContext = createContext<ReturnType<typeof createNotifyHub> | null>(null);

/** Transport adapters may also be mounted in isolation with an injected bridge. */
export function useNotifyHub() { return useContext(EventsContext); }

export function ServerEventsProvider({ children, connect, cursor }: { children: ReactNode; connect?: () => NotifySource; cursor?: EventsCursor }) {
	const hub = useMemo(() => createNotifyHub(), []);
	const at = useRef(cursor);
	useEffect(() => wireSource(connect ? connect() : openEventsChannel(undefined, undefined, at.current), hub), [hub, connect]);
	useEffect(() => {
		const off = hub.subscribe("courses-changed", (p) => void (p.deleted && deletedHere.add(p.deleted)));
		return () => void off();
	}, [hub]);
	return <EventsContext.Provider value={hub}>{children}</EventsContext.Provider>;
}

/** The courses this window heard deleted. Back serves a lesson's page as
 *  it was before its course was deleted, so the page reads this to draw
 *  the deleted notice from its first frame, not after a course read that
 *  took seconds under load (round 20, m15: a live "Your answer" box for
 *  about 3 s). */
const deletedHere = new Set<string>();

export function deletedInThisWindow(workspace: string | undefined): boolean {
	return workspace !== undefined && deletedHere.has(workspace);
}

/** Subscribe to one event type for this component's lifetime. The callback
 *  is a latest-ref: pass inline closures freely — the freshest render's
 *  closure runs, so state captured at the last completed render is safe to
 *  read (the provider re-stores it every render). */
export function useServerEvent<K extends ServerEventType>(type: K, cb: (payload: ServerEvents[K]) => void): void {
	const hub = useContext(EventsContext);
	if (!hub) throw new Error("useServerEvent requires <ServerEventsProvider>");
	const cbRef = useRef(cb);
	cbRef.current = cb;
	useEffect(() => {
		const off = hub.subscribe(type, (payload) => cbRef.current(payload));
		return () => {
			off();
		};
	}, [hub, type]);
}

/** Refetch truth on every (re)connect of the window's channel — the
 *  self-heal seam for EventSource reconnects and dev-server restarts. */
export function useServerResync(cb: () => void): void {
	const hub = useContext(EventsContext);
	if (!hub) throw new Error("useServerResync requires <ServerEventsProvider>");
	const cbRef = useRef(cb);
	cbRef.current = cb;
	useEffect(() => {
		const off = hub.onResync(() => cbRef.current());
		return () => {
			off();
		};
	}, [hub]);
}
