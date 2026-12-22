// Where he writes, at the foot of a lesson and on Home. His words stay here until they are on disk.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PageId } from "../api.ts";
import { Icon } from "./icons.tsx";
import { ink, useKey } from "./keys.ts";
import { set, useStore } from "./store.ts";

type How = { sure?: "guess" | "sure"; about?: string };
interface Writing {
  text: string;
  about?: string; // the message whose mark he disputes
  sent?: { id: string; text: string; how: How; on: boolean }; // on: it is on its way to disk
}
// What he has written, by page: newer than anything main can answer, and still here when he comes back.
const written = new Map<PageId, Writing>();
const DISPUTE = "I disagree: ";

/** He clicked the mark under one of his answers. */
export function dispute(page: PageId, message: string) {
  const box = ink();
  if (!box || !written.has(page)) return;
  written.get(page)!.about = message;
  box.focus({ preventScroll: true });
  if (box.value.startsWith(DISPUTE)) return;
  box.setSelectionRange(0, 0);
  type(DISPUTE);
  box.setSelectionRange(box.value.length, box.value.length);
}

// The browser's own insertion, so that one undo takes it back.
const type = (text: string) => document.execCommand("insertText", false, text);
const TIDY: [RegExp, number, string][] = [
  [/<=$/, 2, "≤"],
  [/>=$/, 2, "≥"],
  [/(^|[^\w)\]!])!=$/, 2, "≠"],
  [/->$/, 2, "→"],
  [/\^2$/, 2, "²"],
  [/(^|[^a-z])sqrt$/i, 4, "√"],
];
function tidy(box: HTMLTextAreaElement) {
  const at = box.selectionStart;
  if (at !== box.selectionEnd) return;
  const found = TIDY.find(([typed]) => typed.test(box.value.slice(0, at)));
  if (!found) return;
  box.setSelectionRange(at - found[1], at);
  type(found[2]);
}

export function Box({ page }: { page: PageId }) {
  const lesson = useStore((s) => (s.screen.at === "page" ? s.screen.page : undefined));
  const draft = useStore((s) => (lesson ?? s.today).draft);
  const box = useRef<HTMLTextAreaElement>(null);
  const [any, setAny] = useState(false);
  const [failed, setFailed] = useState(false);
  const live = lesson?.turns.some((t) => t.live);
  const { chiron } = window;

  useLayoutEffect(() => {
    if (!written.has(page)) written.set(page, { text: draft });
    const { text } = written.get(page)!;
    box.current!.value = text;
    box.current!.focus({ preventScroll: true });
    box.current!.scrollTop = box.current!.scrollHeight;
    setAny(!!text.trim());
  }, [page]);
  useEffect(() => {
    const back = () =>
      document.activeElement === document.body && ink()?.focus({ preventScroll: true });
    addEventListener("focus", back);
    return () => removeEventListener("focus", back);
  }, []);

  function wrote(text: string) {
    written.get(page)!.text = text;
    chiron.draft(page, text);
    setAny(!!text.trim());
  }
  async function send(sure?: How["sure"]) {
    const w = written.get(page)!;
    if (w.sent?.on) return;
    const { text } = w;
    if (!text.trim()) return;
    const about = text.startsWith(DISPUTE) ? w.about : undefined;
    const how = { ...(sure && { sure }), ...(about && { about }) };
    // The same words again are the same message: main may have kept them although its answer was lost.
    const same = w.sent?.text === text && w.sent.how.sure === sure;
    const sent = { id: same ? w.sent!.id : crypto.randomUUID(), text, how, on: true };
    w.sent = sent;
    try {
      await chiron.say(sent.id, page, text.trim(), how);
    } catch {
      sent.on = false;
      return setFailed(true);
    }
    w.sent = w.about = undefined;
    setFailed(false);
    set({ writing: false });
    // Only what he sent leaves the box. Words typed since then stay.
    if (!w.text.startsWith(text)) return;
    w.text = w.text.slice(text.length);
    if (w.text) chiron.draft(page, w.text);
    const el = box.current;
    if (!el) return;
    const at = Math.max(0, el.selectionStart - text.length);
    el.value = w.text;
    el.setSelectionRange(at, at);
    setAny(!!w.text.trim());
  }
  const hint = () => (lesson?.canHint ? void chiron.hint(page) : false);
  useKey("send", () => void send());
  useKey("guess", () => void send("guess"));
  useKey("sure", () => void send("sure"));
  useKey("hint", hint);

  return (
    <div className="comp">
      <textarea
        id="ink"
        ref={box}
        rows={1}
        spellCheck={false}
        autoComplete="off"
        placeholder={
          !lesson ? "Ask about today" : lesson.closed ? "Ask about this page" : "Your answer"
        }
        onInput={(e) => {
          const el = e.currentTarget;
          const { inputType } = e.nativeEvent as InputEvent;
          if (inputType === "insertText") tidy(el);
          // Undo leaves what it brought back selected, and the next letter would replace it.
          if (inputType === "historyUndo") el.setSelectionRange(el.selectionEnd, el.selectionEnd);
          wrote(el.value);
          if (lesson && !live && el.value) set({ writing: true });
        }}
      />
      <div className="tools">
        {lesson && !lesson.closed && (
          <button
            type="button"
            className={`tl${lesson.canHint ? "" : " wait"}`}
            title="Hint  ⇧⌘H"
            onClick={hint}
          >
            <Icon of="bulb" size={18} />
          </button>
        )}
        <span className="r">
          {failed && <span>Not saved. Return tries again.</span>}
          {lesson && !lesson.closed && (
            <button
              type="button"
              className={`tl${any ? "" : " off"}`}
              title="Send as a guess  ⌥↩"
              onClick={() => send("guess")}
            >
              <Icon of="guess" size={18} />
            </button>
          )}
          <button
            type="button"
            className={`send${any ? "" : " off"}`}
            aria-label="Send"
            title={lesson ? "Send  ↩    Sure of it  ⌘↩" : "Send  ↩"}
            onClick={() => send()}
          >
            <Icon of="up" size={18} />
          </button>
        </span>
      </div>
    </div>
  );
}
