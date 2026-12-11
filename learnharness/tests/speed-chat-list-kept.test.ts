/**
 * The session list keeps each session's summary by its file's stamp (speed
 * study 23 Nov 2026, "Ranked changes" 3): every `/api/chats`, `/api/study`,
 * `/api/activity` and `/api/calendar` read re-read and re-folded all 99 of
 * the seed's records, 14 to 26 ms of blocked event loop per call, so
 * parallel reads queued behind it. A list read now parses only the records
 * written since the last one, and lists exactly what a fresh parse lists.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "lh-chat-list-kept-"));
process.env.LH_DATA_DIR = TMP_DATA;

const { chatStore } = await import("../src/store/chats.ts");
const { newUserMessage } = await import("../src/core/native-messages.ts");

after(() => fs.rmSync(TMP_DATA, { recursive: true, force: true }));

/** The chat records `run` reads from disk. */
function recordReads(run: () => void): string[] {
	const real = fs.readFileSync;
	const read: string[] = [];
	fs.readFileSync = ((file: fs.PathOrFileDescriptor, ...rest: unknown[]) => {
		if (typeof file === "string" && file.startsWith(path.join(TMP_DATA, "chats"))) read.push(path.basename(file));
		return (real as (...a: unknown[]) => unknown)(file, ...rest);
	}) as typeof fs.readFileSync;
	syncBuiltinESMExports();
	try {
		run();
	} finally {
		fs.readFileSync = real;
		syncBuiltinESMExports();
	}
	return read;
}

describe("the session list's kept summaries", () => {
	it("parses only the records written since the last list", () => {
		const chats = Array.from({ length: 5 }, (_, i) => chatStore.createChat(`Session ${i}`));
		const first = recordReads(() => chatStore.listChats());
		assert.equal(first.length, 5, "a first list parses every record");

		const again = recordReads(() => chatStore.listChats());
		assert.deepEqual(again, [], "a second list parses none: nothing was written");

		chatStore.saveMessages(chats[2]!.id, [newUserMessage("What is a basis?")]);
		const after = recordReads(() => chatStore.listChats());
		assert.deepEqual(after, [`${chats[2]!.id}.json`], "a write re-parses its own record only");
	});

	it("lists what a fresh parse lists, a deleted session gone", () => {
		const kept = chatStore.listChats();
		const doomed = kept[0]!;
		chatStore.deleteChat(doomed.id);
		const g = globalThis as { __lhChatSummaries?: Map<string, unknown> };
		const listed = chatStore.listChats();
		g.__lhChatSummaries = new Map();
		assert.deepEqual(listed, chatStore.listChats(), "the kept list is the fresh list");
		assert.ok(!listed.some((c) => c.id === doomed.id), "a deleted session leaves the list");
	});
});
