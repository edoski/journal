/**
 * THE EVENT BUS (push-architecture slice 1, owner ruling 2026-10-02: go
 * directly to the endgame — no standing polls).
 *
 * One bus, every layer: server emits turn lifecycle here, the store
 * adapters emit job/chat mutations, the agent layer's background
 * registries (lesson digests, course maps) emit activity changes — and
 * GET /api/events turns every emission into an SSE frame for any open
 * window.
 *
 * THE SERVER PUSHES THE DATA, NOT A POKE (speed round, 11 Dec 2026, after
 * T3 Code's sequenced stream; this reverses the first design's "events
 * carry the FACT, never the data: consumers fetch truth on receipt"). The
 * server decides and projects (server/projections.ts): what every page
 * reads (the session list's rows, the courses' reads, the calendar's, a
 * course's standing, the background work, a session's jobs) is kept as
 * keyed values, and each change goes out as a `data` frame carrying the
 * new value itself (`publish`). Every emission takes the next number of
 * one sequence (`emit` returns it), so a window that dropped its channel
 * resumes after the last number it saw: the server sends the newest frame
 * of every key that changed since (`framesSince`), never a refetch. The
 * process's boot id (`eventsCursor`) tells a window the numbers began
 * again, after a restart: then it reads everything once. The lifecycle
 * facts (a turn started or settled, a record changed without a turn) stay
 * small frames for the views that follow one lesson's live turn.
 *
 * WHY globalThis (the turn-liveness discipline, same rationale): Next
 * dev compiles each route as its own module entry, so a module-level
 * singleton is a DIFFERENT instance in the page render, the events
 * route, and every emitter's entry — they would each hold a private
 * listener set and nothing would propagate. globalThis spans module
 * instances within the process; it is the standard Next singleton
 * channel (see src/server/turn-liveness.ts for the original incident).
 *
 * Pure core by law: no React, no IO, no imports — the one layer that
 * server, store, and agent may all depend on.
 */

/** The full event vocabulary — fixed from day one (slice plan, 2026-10-02). */
export interface ServerEvents {
	/** A teach turn began server-side (beginTurn) — client-initiated sends,
	 *  wake turns, other-tab turns: every origin rides the same event. */
	"turn-started": { chatId: string };
	/** A turn settled (endTurn — AFTER persistTurn, so any fetch triggered
	 *  by this event reads a durable record; ordering is guaranteed in
	 *  chat-handler's onFinish). */
	"turn-settled": { chatId: string };
	/** A job record changed (dispatch, progress, settle, abort, recovery).
	 *  chatId when known — consumers that own one chat filter on it. */
	"jobs-changed": { chatId?: string };
	/** A background run started, changed phase or ended (activity dock). */
	"activity-changed": Record<string, never>;
	/** The session list changed (create, delete, title). `named` carries a
	 *  session's new title when its first plan named it, so its open header
	 *  shows the one name the list does. `deleted` names a session just
	 *  deleted, so a window that has it open says so at once. */
	"chats-changed": { named?: { id: string; title: string }; deleted?: string };
	/** The course list changed: a course was created, renamed or deleted.
	 *  `deleted` names a course just deleted, so a lesson of it says so at
	 *  once, with no read of the list (round 13, 4 #4: the other window
	 *  learned of a delete 8.6 s later, after an engine read of every
	 *  course). */
	"courses-changed": { deleted?: string };
	/** A course's engine record changed: a save through the app, or another
	 *  host's (Claude Code, Claude Desktop) seen on disk. Views of that
	 *  course's levels, reviews and tasks refetch. */
	"course-changed": { workspace: string };
	/** A chat's record changed WITHOUT a turn (the silent dismissal write).
	 *  Same notify-then-fetch contract as the turn events: open views of
	 *  the chat refetch and adopt the durable record. */
	"record-changed": { chatId: string };
	/** The server is setting up a turn it starts itself (a handoff to
	 *  practice, a job's result): waking=true before its course brief,
	 *  false once the turn is running or was refused. The lesson shows
	 *  its working line meanwhile (round 8: about 10 s of nothing before
	 *  practice woke). */
	"turn-waking": { chatId: string; waking: boolean };
	/** Work he started finished (server/work-finished.ts): a course's topic
	 *  map saved (`at`, when: one build, one notice), or a new lesson's
	 *  opening turn settled. The Mac app tells him while none of its windows
	 *  is focused. */
	"work-finished": { kind: "course-map"; workspace: string; title: string; at: string } | { kind: "lesson"; chatId: string; title: string };
	/** One kept value the server projects changed (`publish`): its key
	 *  (core/projections.ts names them), the value itself, null when it is
	 *  gone, and the emission's number in the sequence. */
	data: { key: string; value: unknown; seq: number };
}

export type ServerEventType = keyof ServerEvents;

/** The vocabulary's runtime names — the client wires one listener per
 *  name (types are erased; this list is the single source of truth for
 *  what the SSE channel can carry). */
/** The reconnect wait of the events channel: the `retry` the server sends
 *  and the wait before a window opens a channel EventSource gave up on
 *  (round 8). */
export const EVENTS_RETRY_MS = 1000;

export const SERVER_EVENT_TYPES = [
	"turn-started",
	"turn-settled",
	"jobs-changed",
	"activity-changed",
	"chats-changed",
	"courses-changed",
	"course-changed",
	"record-changed",
	"turn-waking",
	"work-finished",
	"data",
] as const satisfies readonly ServerEventType[];

/** One notification: the type discriminates the payload (distributed over
 *  the names, so checking `type` narrows it). */
export type ServerEvent<K extends ServerEventType = ServerEventType> = K extends ServerEventType ? { type: K } & ServerEvents[K] : never;

export type ServerEventListener = (event: ServerEvent, seq: number) => void;

/** A kept value as the bus last sent it: its JSON, and its frame's number. */
interface KeptFrame {
	seq: number;
	json: string;
}

interface LhEventsGlobal {
	__lhEventBus?: {
		listeners: Set<ServerEventListener>;
		/** The number of the last emission. */
		seq: number;
		/** This process's id: the sequence begins again with it. */
		boot: string;
		/** Every key's newest frame, for a window that resumes. */
		frames: Map<string, KeptFrame>;
	};
}

/** The shared bus — globalThis-backed so every Next module entry (and
 *  every layer) sees ONE bus. A process restart drops the listeners with
 *  their connections, and the sequence begins again under a new boot id. */
function bus(): NonNullable<LhEventsGlobal["__lhEventBus"]> {
	const g = globalThis as typeof globalThis & LhEventsGlobal;
	return (g.__lhEventBus ??= { listeners: new Set(), seq: 0, boot: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`, frames: new Map() });
}

/** Listen. Returns the unsubscribe function — the SSE route's cancel and
 *  any test cleanup call it; a dropped listener leaks nothing. */
export function subscribe(listener: ServerEventListener): () => void {
	const set = bus().listeners;
	set.add(listener);
	return () => set.delete(listener);
}

/** Notify every listener, and return the emission's number. Zero
 *  subscribers is a no-op (no window open — the emission was for the
 *  stores' own bookkeeping anyway). One listener throwing must never break
 *  the others or the emitter: each call is isolated, the failure logged,
 *  the loop continues. */
export function emit<K extends ServerEventType>(type: K, payload: ServerEvents[K]): number {
	const state = bus();
	const seq = ++state.seq;
	// Snapshot: a listener that unsubscribes (or subscribes) mid-emit must
	// not mutate the set under iteration.
	for (const listener of [...state.listeners]) {
		try {
			listener({ type, ...payload } as ServerEvent, seq);
		} catch (err) {
			console.error(`[events] listener failed on ${type}:`, err);
		}
	}
	return seq;
}

/** Send a kept value's new state to every window, unless it is what was
 *  last sent for its key; null says the value is gone. Returns the frame's
 *  number, or null when nothing changed. */
export function publish(key: string, value: unknown): number | null {
	const state = bus();
	const json = JSON.stringify(value ?? null);
	if (state.frames.get(key)?.json === json) return null;
	const seq = state.seq + 1;
	state.frames.set(key, { seq, json });
	emit("data", { key, value: value ?? null, seq });
	return seq;
}

/** Publish a family of kept values whole: `frames` are every key it has
 *  now, so a key of the family (`family` itself, or `family/…`) that is no
 *  longer there is sent as gone. Returns how many frames went out. */
export function publishFamily(family: string, frames: ReadonlyArray<readonly [string, unknown]>): number {
	const now = new Set(frames.map(([key]) => key));
	let sent = 0;
	for (const [key, kept] of bus().frames) {
		if ((key === family || key.startsWith(`${family}/`)) && !now.has(key) && kept.json !== "null" && publish(key, null) !== null) sent++;
	}
	for (const [key, value] of frames) if (publish(key, value) !== null) sent++;
	return sent;
}

/** Where the sequence stands: this process's boot id and the last number. */
export function eventsCursor(): { boot: string; seq: number } {
	const { boot, seq } = bus();
	return { boot, seq };
}

/** The newest frame of every key sent after `seq`, oldest first, as the
 *  `data` payload's JSON: what a window that saw `seq` missed. */
export function framesSince(seq: number): Array<{ seq: number; data: string }> {
	return [...bus().frames]
		.filter(([, kept]) => kept.seq > seq)
		.sort((a, b) => a[1].seq - b[1].seq)
		.map(([key, kept]) => ({ seq: kept.seq, data: `{"key":${JSON.stringify(key)},"value":${kept.json},"seq":${kept.seq}}` }));
}
