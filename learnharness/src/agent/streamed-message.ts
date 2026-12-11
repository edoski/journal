/**
 * A send_to_user message read while its call streams (Edo, 11 Dec 2026:
 * the tutor's words show as he writes them, a sentence at a time, each
 * once the voice guard lets it through). Its arguments arrive as raw JSON
 * a few characters at a time; these read the message out of them, and the
 * longest start of it that ends on a whole sentence.
 */
import type { ToolCall } from "@earendil-works/pi-ai";
import { SEND_TO_USER_TOOL } from "../core/native-messages.ts";
import { sentences } from "../core/voice-check.ts";

const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" };

/** The `message` string of a call's arguments as far as they have
 *  streamed, its escapes decoded; null before the string starts. */
export function streamedMessage(raw: string): string | null {
	const key = /"message"\s*:\s*"/.exec(raw);
	if (!key) return null;
	let out = "";
	for (let i = key.index + key[0].length; i < raw.length; i++) {
		const c = raw[i]!;
		if (c === '"') return out;
		if (c !== "\\") {
			out += c;
			continue;
		}
		const e = raw[i + 1];
		if (e === undefined) return out;
		if (e === "u") {
			const hex = raw.slice(i + 2, i + 6);
			if (!/^[0-9a-fA-F]{4}$/.test(hex)) return out;
			out += String.fromCharCode(Number.parseInt(hex, 16));
			i += 5;
			continue;
		}
		out += ESCAPES[e] ?? e;
		i++;
	}
	return out;
}

/** Markup a start may not leave open: maths, code and bold. */
function closed(text: string): boolean {
	const fences = text.split("```").length - 1;
	if (fences % 2 === 1) return false;
	const prose = text.replace(/```[\s\S]*?```/g, "").replace(/\\\$/g, "");
	if ((prose.match(/`/g)?.length ?? 0) % 2 === 1) return false;
	if ((prose.match(/\$\$/g)?.length ?? 0) % 2 === 1) return false;
	if ((prose.replace(/\$\$/g, "").match(/\$/g)?.length ?? 0) % 2 === 1) return false;
	if ((prose.match(/\\\(/g)?.length ?? 0) !== (prose.match(/\\\)/g)?.length ?? 0)) return false;
	if ((prose.match(/\\\[/g)?.length ?? 0) !== (prose.match(/\\\]/g)?.length ?? 0)) return false;
	if ((prose.match(/\*\*/g)?.length ?? 0) % 2 === 1) return false;
	// A table shows once its rows are all there.
	const last = text.slice(text.lastIndexOf("\n") + 1);
	return !/^\s*\|/.test(last);
}

/** The longest start of a streamed message, longer than `after`
 *  characters, that ends on a whole sentence as the voice reads sentences
 *  (voice-check.ts `sentences`): the next sentence has begun or a line has
 *  ended, and no maths, code or bold is left open. `after` long or less
 *  when there is none. */
export function wholeSentences(text: string, after = 0): string {
	const ends = [...text.matchAll(/\s+/g)].map((m) => ({ at: m.index, line: m[0].includes("\n") })).filter((e) => e.at > after);
	for (let k = ends.length - 1; k >= 0; k--) {
		const { at, line } = ends[k]!;
		const start = text.slice(0, at);
		if (!line && !/[.?!][)"'’”*_$]*$/.test(start)) continue;
		if (!closed(start)) continue;
		// The voice's own reading: the start ends a sentence (not "e.g.").
		if (sentences(`${start}${line ? "\n" : " "}Next.`).length !== sentences(start).length + 1) continue;
		return start;
	}
	return text.slice(0, after);
}

/** A send_to_user call no guard reads (setting a course up): its message
 *  shows a whole sentence at a time as it streams. */
export function showWholeSentences(call: ToolCall, raw: string): void {
	if (call.name !== SEND_TO_USER_TOOL) return;
	const message = streamedMessage(raw);
	if (message === null) return;
	const before = typeof call.arguments.message === "string" ? call.arguments.message.length : 0;
	const start = wholeSentences(message, before);
	if (start.length > before) call.arguments = { message: start };
}
