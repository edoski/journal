/**
 * THE WINDOW'S ONE STORE (speed round, 11 Dec 2026, after T3 Code's client
 * runtime: one cache per entity, fed by the server's stream). Every page
 * and the sidebar read what the server projects from here, never with a
 * fetch of their own:
 * - a read is asked for once per window: every reader of it shares the
 *   one request in flight, and the value it lands;
 * - after that the server pushes each change as data (core/events.ts),
 *   which lands here by its key, so going back to a page paints what was
 *   last seen at once, and a save never makes a page read again;
 * - a value carries the number of the frame or request it came with, and
 *   an older one never replaces a newer;
 * - when the window's channel could not resume (the server restarted),
 *   every read in use is asked for again, once, and every other one when
 *   a page next opens it; what the window holds then yields to whatever
 *   the server sends, since a new server's numbers begin again.
 *
 * The keys and how a read splits into them are core/projections.ts's, the
 * server's own. Plain functions over an injected fetch: the React glue is
 * components/store/use-data.ts.
 */
import type { Projected } from "@/src/core";

/** One read a window asks the server for. */
export interface Resource<T> {
	/** The request: one in flight per `url`. */
	url: string;
	/** How the read splits into keyed values (the server's own split). */
	projected: Projected<T>;
	/** Asked again each time a page that reads it opens: for a read the
	 *  server keeps only while asked (a topic's), not one it pushes. */
	askEachOpen?: boolean;
	/** What readers are shown of the read (what the window itself knows,
	 *  over what the server last sent). */
	shown?: (value: T) => T;
}

interface Entry {
	value: unknown;
	json: string;
	seq: number;
}

export type DataStatus = "loading" | "ready" | "failed";

export type DataStore = ReturnType<typeof createDataStore>;

/** A frame's key against a family: the family's own key or one of its rows. */
const inFamily = (family: string, key: string): boolean => key === family || key.startsWith(`${family}/`);

export function createDataStore(fetcher: (url: string, init?: RequestInit) => Promise<Response> = (url, init) => fetch(url, init)) {
	const entries = new Map<string, Entry>();
	const listeners = new Map<string, Set<() => void>>();
	const versions = new Map<string, number>();
	const inflight = new Map<string, Promise<boolean>>();
	const asked = new Set<string>();
	const failed = new Set<string>();
	const used = new Map<string, { resource: Resource<unknown>; readers: number }>();
	const assembled = new Map<string, { version: number; value: unknown }>();
	/** Whether the window's channel is open, so the server's pushes keep
	 *  what it holds fresh, and how many times it dropped. A read asked
	 *  before the channel first opens stays fresh (the open replays what
	 *  changed since the page's render); after a drop, a page that opens
	 *  shows what the window holds and asks again behind it, once. */
	let live = false;
	let drops = 0;
	const askedAt = new Map<string, number>();
	/** Reads held from before the channel was lost, asked again when a page next opens them. */
	const owed = new Set<string>();
	/** Every family read or followed: each keeps a version its reads are memoized on. */
	const families = new Set<string>();

	const touch = (key: string) => {
		for (const family of families) {
			if (!inFamily(family, key)) continue;
			versions.set(family, (versions.get(family) ?? 0) + 1);
			for (const cb of [...(listeners.get(family) ?? [])]) cb();
		}
	};

	/** Keeps a value unless the window holds a newer one; an equal value
	 *  keeps its object, so a row that did not change draws nothing. */
	function apply(key: string, value: unknown, seq: number): void {
		const held = entries.get(key);
		if (held && held.seq > seq) return;
		const json = JSON.stringify(value ?? null);
		if (held?.json === json) {
			held.seq = seq;
			return;
		}
		if (value === null || value === undefined) entries.delete(key);
		else entries.set(key, { value, json, seq });
		touch(key);
	}

	/** Asks the server for the read; true when it landed. */
	function load<T>(resource: Resource<T>): Promise<boolean> {
		const running = inflight.get(resource.url);
		if (running) return running;
		asked.add(resource.url);
		owed.delete(resource.url);
		askedAt.set(resource.url, drops);
		const { family } = resource.projected;
		const loading = fetcher(resource.url, { cache: "no-store" })
			.then(async (res) => {
				const seq = Number(res.headers.get("x-lh-seq") ?? 0);
				const read = (await res.json()) as T;
				const frames = resource.projected.frames(read);
				const now = new Set(frames.map(([key]) => key));
				// What the read no longer holds is gone, unless a frame newer than it said otherwise.
				for (const [key, held] of [...entries]) if (inFamily(family, key) && !now.has(key) && held.seq <= seq) apply(key, null, seq);
				for (const [key, value] of frames) apply(key, value, seq);
				failed.delete(resource.url);
				return true;
			})
			.catch(() => {
				failed.add(resource.url);
				return false;
			})
			.finally(() => {
				// Done asking: its readers draw what it landed, or that it failed.
				inflight.delete(resource.url);
				touch(family);
			});
		inflight.set(resource.url, loading);
		return loading;
	}

	function read<T>(resource: Resource<T>): T | undefined {
		const { family } = resource.projected;
		families.add(family);
		const version = versions.get(family) ?? 0;
		const kept = assembled.get(resource.url);
		if (kept && kept.version === version) return kept.value as T;
		const keys = [...entries.keys()].filter((key) => inFamily(family, key));
		const whole = resource.projected.assemble((key) => entries.get(key)?.value, keys);
		const value = whole !== undefined && resource.shown ? resource.shown(whole) : whole;
		assembled.set(resource.url, { version, value });
		return value;
	}

	return {
		apply,
		load,
		read,
		/** The read as the window holds it, and whether it is still asked for
		 *  or could not be read at all. */
		status<T>(resource: Resource<T>): DataStatus {
			if (read(resource) !== undefined) return "ready";
			return failed.has(resource.url) && !inflight.has(resource.url) ? "failed" : "loading";
		},
		/** Asks for the read unless the window holds it or asks already and
		 *  nothing was missed since (the channel dropped after it was asked);
		 *  a read asked each open asks again. */
		ensure<T>(resource: Resource<T>): Promise<boolean> {
			const stale = !live && (askedAt.get(resource.url) ?? -1) < drops;
			if (resource.askEachOpen || stale || owed.has(resource.url) || (!asked.has(resource.url) && read(resource) === undefined)) return load(resource);
			return inflight.get(resource.url) ?? Promise.resolve(read(resource) !== undefined);
		},
		/** The window's channel opened (`true`) or dropped. */
		setLive(open: boolean): void {
			if (live && !open) drops++;
			live = open;
		},
		/** Changes a value here at once (a rename, a turn starting), until the
		 *  server's next frame for it. */
		patch(key: string, change: (value: unknown) => unknown): void {
			const held = entries.get(key);
			if (!held) return;
			const value = change(held.value);
			const json = JSON.stringify(value ?? null);
			if (json === held.json) return;
			if (value === null || value === undefined) entries.delete(key);
			else entries.set(key, { value, json, seq: held.seq });
			touch(key);
		},
		/** Every key the window holds of a family. */
		keys(family: string): string[] {
			return [...entries.keys()].filter((key) => inFamily(family, key));
		},
		/** Follow a family's changes; returns the unsubscribe. */
		subscribe(family: string, cb: () => void): () => void {
			families.add(family);
			const set = listeners.get(family) ?? new Set();
			listeners.set(family, set);
			set.add(cb);
			return () => {
				set.delete(cb);
				if (set.size === 0) listeners.delete(family);
			};
		},
		/** A page reads the resource while mounted (`readers`). */
		use<T>(resource: Resource<T>): () => void {
			const found = used.get(resource.url) ?? { resource: resource as Resource<unknown>, readers: 0 };
			found.readers++;
			used.set(resource.url, found);
			return () => {
				found.readers--;
				if (found.readers === 0) used.delete(resource.url);
			};
		},
		/** The window could not resume its channel: every read a page shows
		 *  is asked for again, and every other one when a page next opens it. */
		lost(): void {
			// A restarted server numbers its frames from the start again, so
			// nothing held may outrank what it sends from now on.
			for (const held of entries.values()) held.seq = -1;
			for (const url of [...asked]) if (!used.has(url)) owed.add(url);
			for (const { resource } of used.values()) void load(resource);
		},
		/** Asks again for every read a page shows (the study day turned over). */
		refresh(): void {
			for (const { resource } of used.values()) void load(resource);
		},
	};
}

/** The window's store: one per window, made at its first use. */
let windowStore: DataStore | null = null;

export function dataStore(): DataStore {
	return (windowStore ??= createDataStore());
}

/** A new window's store (tests, and a visit that must not see the last). */
export function forgetDataStore(): void {
	windowStore = null;
}
