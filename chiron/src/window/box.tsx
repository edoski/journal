// Where he writes, at the foot of a lesson and on Home. His words stay here until they are on disk.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PageId } from "../api.ts";
import { Icon } from "./icons.tsx";
import { ink, useKey } from "./keys.ts";
import { Photos } from "./photos.tsx";
import { away, set, useStore } from "./store.ts";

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

/** `on`: what he clicked to write here, when it says more than the page does. */
export function Box({ page, on }: { page: PageId; on?: string }) {
  const lesson = useStore((s) => (s.screen.at === "page" ? s.screen.page : undefined));
  const course = useStore((s) => (s.screen.at === "course" ? s.screen.course : undefined));
  const draft = useStore((s) => (lesson ?? course ?? s.today).draft);
  const asks = useStore((s) => s.today.asks);
  const box = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState(false);
  const [note, setNote] = useState("");
  const [coming, setComing] = useState(0); // photos on their way to disk
  const landed = useRef(Promise.resolve(true)); // whether all that came last were pictures
  const photos = lesson?.photos ?? [];
  const any = typed || !!photos.length;
  const live = lesson?.turns.some((t) => t.live);
  const { chiron } = window;

  useLayoutEffect(() => {
    if (!written.has(page)) written.set(page, { text: draft });
    const { text } = written.get(page)!;
    box.current!.value = text;
    box.current!.focus({ preventScroll: true });
    box.current!.scrollTop = box.current!.scrollHeight;
    setTyped(!!text.trim());
  }, [page]);
  const moved = lesson?.moved;
  useLayoutEffect(() => {
    if (!moved) return;
    const el = box.current!;
    const { value, selectionStart: at } = el;
    el.value = value ? `${value}\n${moved}` : moved;
    if (value) el.setSelectionRange(at, at); // he may be in the middle of it
    wrote(el.value, true);
  }, [moved]);
  useEffect(() => {
    const back = () =>
      document.activeElement === document.body && ink()?.focus({ preventScroll: true });
    addEventListener("focus", back);
    return () => removeEventListener("focus", back);
  }, []);
  useEffect(() => {
    if (!lesson) return;
    const drag = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      if (e.type === "drop") add(e.dataTransfer.files);
    };
    for (const type of ["dragover", "drop"] as const) addEventListener(type, drag);
    return () => {
      for (const type of ["dragover", "drop"] as const) removeEventListener(type, drag);
    };
  }, [page]);

  /** One after another, so that they keep their order. */
  function add(list: FileList) {
    const files = [...list].map((f) => f.bytes()); // the list empties itself
    setNote("");
    setComing((n) => n + 1);
    landed.current = landed.current.then(async () => {
      try {
        await chiron.photo(page, await Promise.all(files));
        return true;
      } catch {
        setNote("That is not a picture Chiron can read.");
        return false;
      } finally {
        setComing((n) => n - 1);
      }
    });
    box.current?.focus({ preventScroll: true });
  }

  function wrote(text: string, took?: true) {
    written.get(page)!.text = text;
    chiron.draft(page, text, took);
    setTyped(!!text.trim());
  }
  async function send(sure?: How["sure"]) {
    if (!any && !coming) return;
    if (coming && !(await landed.current)) return; // he meant to send it with the photo
    const w = written.get(page)!;
    if (w.sent?.on) return;
    const { text } = w;
    const about = text.startsWith(DISPUTE) ? w.about : on;
    const how = { ...(sure && { sure }), ...(about && { about }) };
    // The same words again are the same message: main may have kept them although its answer was lost.
    const same = w.sent?.text === text && w.sent.how.sure === sure;
    const sent = { id: same ? w.sent!.id : crypto.randomUUID(), text, how, on: true };
    w.sent = sent;
    away();
    try {
      await chiron.say(sent.id, page, text.trim(), how);
    } catch {
      sent.on = false;
      return setNote("Not saved. Return tries again.");
    }
    w.sent = w.about = undefined;
    setNote("");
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
    setTyped(!!w.text.trim());
  }
  const hint = () => (lesson?.canHint ? void chiron.hint(page) : false);
  useKey("send", () => (any || coming ? void send() : false)); // with nothing written, Return is the page's
  useKey("guess", () => void send("guess"));
  useKey("sure", () => void send("sure"));
  const pick = () => (lesson ? file.current!.click() : false);
  const discard = (id: string) => {
    void chiron.discard(page, id);
    box.current!.focus({ preventScroll: true }); // the button he pressed goes with the photo
  };
  useKey("hint", hint);
  useKey("photo", pick);

  return (
    <div className="comp">
      <Photos ids={photos} discard={discard} coming={!!coming} />
      <textarea
        id="ink"
        ref={box}
        rows={1}
        spellCheck={false}
        autoComplete="off"
        placeholder={
          lesson
            ? lesson.closed
              ? "Ask about this page"
              : "Your answer"
            : course
              ? "When is the exam, or what changed?"
              : (asks ?? "Ask, or tell me what changed")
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
        onPaste={(e) => {
          const { files } = e.clipboardData;
          if (!lesson || !files.length) return;
          e.preventDefault();
          add(files);
        }}
      />
      <div className="tools">
        {lesson && (
          <button type="button" className="tl" title="Photo  ⇧⌘P" onClick={pick}>
            <Icon of="photo" size={18} />
          </button>
        )}
        <input
          ref={file}
          type="file"
          accept="image/*,.heic,.heif"
          multiple
          hidden
          onChange={(e) => {
            add(e.currentTarget.files!);
            e.currentTarget.value = ""; // so that the same one can be chosen again
          }}
        />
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
          {note && <span>{note}</span>}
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
