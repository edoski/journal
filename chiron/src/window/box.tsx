// Where he writes: at the foot of a lesson and of a course, and on Home. His words stay here until they are on disk.
import { useLayoutEffect, useRef, useState } from "react";
import type { How, PageId } from "../api.ts";
import { Bars, Icon, Press } from "./icons.tsx";
import { caret, ink, KEY, useKey } from "./keys.ts";
import { Photos } from "./photos.tsx";
import { away, here, set, useStore } from "./store.ts";

interface Writing {
  text: string;
  sure?: How["sure"];
  asks?: true; // he only asks: it goes back to an answer once he has sent it
  about?: string; // the message whose mark he disputes
  sent?: { id: string; box: string; text: string; how: How; on: boolean }; // box: what he had written. on: it is on its way to disk
}
// What he has written, by page: newer than anything main can answer, and still here when he comes back.
const written = new Map<PageId, Writing>();
const DISPUTE = "I disagree: ";

/** He clicked the mark under one of his answers. */
export function dispute(page: PageId, message: string) {
  const box = ink()!;
  written.get(page)!.about = message;
  caret();
  if (box.value.startsWith(DISPUTE)) return;
  box.setSelectionRange(0, 0);
  type(DISPUTE);
  box.setSelectionRange(box.value.length, box.value.length);
}

/** Where photos come in: chosen, dropped or pasted. Only a lesson's box draws it, so it also says he is in one. */
const door = () => document.querySelector<HTMLInputElement>("input[type=file]");
/** What he dropped or pasted, as if he had chosen it. False outside a lesson. */
export function attach(files: FileList) {
  const to = door();
  if (!to) return false;
  to.files = files;
  return to.dispatchEvent(new Event("change", { bubbles: true }));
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

const LEVELS = ["guess", undefined, "sure"] as const;
const SURE = ["A guess", "How sure are you?", "Sure of it"];

/** `on`: what he clicked to write about here. `sent`: his words are on disk. */
export function Box({ on, sent }: { on?: string; sent?: () => void }) {
  const state = useStore();
  const { page: lesson, course, today } = state;
  const { page, draft, turns } = here(state);
  const box = useRef<HTMLTextAreaElement>(null);
  const [note, setNote] = useState("");
  const [coming, setComing] = useState(0); // photos on their way to disk
  const landed = useRef(Promise.resolve(true)); // whether all that came last were pictures
  const [w] = useState(() => written.get(page) ?? { text: draft }); // it never becomes another page's box
  const [typed, setTyped] = useState(!!w.text.trim());
  const [{ sure, asks }, setMode] = useState<Pick<Writing, "sure" | "asks">>(w);
  const photos = lesson?.photos ?? [];
  const any = typed || !!photos.length;
  const live = turns.at(-1)?.live || lesson?.open?.hinting !== undefined;
  const answers = !!lesson && !lesson.closed;
  const { chiron } = window;

  useLayoutEffect(() => {
    written.set(page, w);
    box.current!.value = w.text;
    caret();
    box.current!.scrollTop = box.current!.scrollHeight;
  }, []);
  const moved = lesson?.moved;
  useLayoutEffect(() => {
    if (!moved) return;
    const el = box.current!;
    const { value, selectionStart: at } = el;
    el.value = value ? `${value}\n${moved}` : moved;
    if (value) el.setSelectionRange(at, at); // he may be in the middle of it
    wrote(el.value, true);
  }, [moved]);

  /** One after another, so that they keep their order. */
  function add(from: HTMLInputElement) {
    const files = [...from.files!].map((f) => f.bytes());
    from.value = ""; // so that the same one can be chosen again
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
    caret();
  }

  function wrote(text: string, took?: true) {
    if (course && text && !w.text) chiron.open(page); // Claude starts
    w.text = text;
    chiron.draft(page, text, took);
    setTyped(!!text.trim());
  }
  function mode(to: Pick<Writing, "sure" | "asks">) {
    Object.assign(
      w,
      { sure: undefined, asks: undefined, ...(!w.sent?.on && { sent: undefined }) },
      to,
    );
    setMode(to);
  }
  /** The last ones did not reach the disk, and he has changed nothing since. */
  const failed = () => w.sent?.box === w.text;
  /** `as`: how sure he is, when a key says it. `show`: he wants it shown to him, after what he has written. */
  async function send(as = sure, show = false) {
    if (!any && !coming && !show && !failed()) return;
    if (coming && !(await landed.current)) return; // he meant to send it with the photo
    if (w.sent?.on) return;
    const { text } = w;
    if (show || as !== sure || !failed()) {
      const about = text.startsWith(DISPUTE) ? w.about : on;
      const kind: How = show ? { asks: "how" } : asks && answers ? { asks } : { sure: as };
      const how = Object.fromEntries(Object.entries({ ...kind, about }).filter(([, is]) => is));
      const words = [text.trim(), show && "Show me how."].filter(Boolean).join("\n\n");
      // The same words again are the same message: main may have kept them although its answer was lost.
      const same = w.sent?.text === words && JSON.stringify(w.sent.how) === JSON.stringify(how);
      const id = same ? w.sent!.id : crypto.randomUUID();
      w.sent = { id, box: text, text: words, how, on: true };
    }
    const now = w.sent!;
    now.on = true;
    away();
    try {
      await chiron.say(now.id, page, now.text, now.how);
    } catch {
      now.on = false;
      return setNote("Not saved. Return tries again.");
    }
    w.sent = w.about = undefined;
    sent?.();
    setNote("");
    set({ writing: false });
    mode({});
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
  const level = LEVELS.indexOf(sure);
  const step = (by: number) =>
    answers && !asks ? mode({ sure: LEVELS[Math.max(0, Math.min(2, level + by))] }) : false;
  const turn = () => (answers ? mode(asks ? {} : { asks: true }) : false);
  const hint = () => (lesson?.canHint ? void chiron.hint(page) : false);
  const show = () => (lesson?.canHint ? void send(undefined, true) : false);
  const pick = () => (lesson ? door()!.click() : false);
  const stop = () => void chiron.stop(page);
  const discard = (id: string) => {
    void chiron.discard(page, id);
    caret(); // the button he pressed goes with the photo
  };
  useKey("send", () => (any || coming || failed() ? void send() : false)); // with nothing written, Return is the page's
  useKey("guess", () => void send("guess"));
  useKey("sure", () => void send("sure"));
  useKey("more", () => step(1));
  useKey("less", () => step(-1));
  useKey("asks", turn);
  useKey("hint", hint);
  useKey("show", show);
  useKey("photo", pick);

  const wait = lesson?.canHint ? "tl" : "tl wait";
  const place = !lesson
    ? (on?.includes(": ") && `${on.split(": ")[0]}: when is it, or what changed?`) ||
      (course
        ? "When is the exam, or what changed?"
        : (today.asks ?? "Ask, or tell me what changed"))
    : !answers
      ? "Ask about this page"
      : asks
        ? "Ask anything. The question stays open."
        : "Your answer";
  return (
    <div className={`comp${lesson ? "" : " one"}`}>
      <Photos ids={photos} discard={discard} coming={!!coming} />
      <textarea
        id="ink"
        ref={box}
        rows={1}
        spellCheck={false}
        autoComplete="off"
        placeholder={place}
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
          if (files.length && attach(files)) e.preventDefault();
        }}
      />
      <div className="tools">
        {lesson && (
          <>
            <Press tip="Photo of your working" keys={KEY.photo} className="tl" onClick={pick}>
              <Icon of="photo" size={18} />
            </Press>
            <input
              type="file"
              accept="image/*,.heic,.heif"
              multiple
              hidden
              onChange={(e) => add(e.currentTarget)}
            />
          </>
        )}
        {answers && (
          <>
            <Press tip="Hint" keys={KEY.hint} className={wait} onClick={hint}>
              <Icon of="bulb" size={18} />
            </Press>
            <Press tip="Show me how" keys={KEY.show} className={wait} onClick={show}>
              <Icon of="eye" size={18} />
            </Press>
          </>
        )}
        <span className="r">
          {note && <span>{note}</span>}
          {answers && (
            <>
              <Press
                tip={SURE[level]!}
                keys={`${KEY.more} ${KEY.less}`}
                className={`tl sure${sure ? " set" : ""}${asks ? " off" : ""}`}
                onClick={() => mode({ sure: LEVELS[(level + 1) % 3] })}
              >
                {sure && <span>{SURE[level]}</span>}
                <Bars lit={level + 1} />
              </Press>
              <span className="pair">
                <Press
                  tip="Answer"
                  keys={KEY.asks}
                  className="tl"
                  aria-pressed={!asks}
                  onClick={() => asks && turn()}
                >
                  <Icon of="write" size={18} />
                </Press>
                <Press
                  tip="Only ask. It is never marked"
                  keys={KEY.asks}
                  className="tl"
                  aria-pressed={!!asks}
                  onClick={() => asks || turn()}
                >
                  <Icon of="ask" size={18} />
                </Press>
              </span>
            </>
          )}
          {live && !any ? (
            <Press tip="Stop" keys={KEY.leave} className="send" onClick={stop}>
              <Icon of="stop" size={18} />
            </Press>
          ) : (
            <Press
              tip="Send"
              keys={KEY.send}
              className={`send${any ? "" : " off"}`}
              onClick={() => void send()}
            >
              <Icon of="up" size={18} />
            </Press>
          )}
        </span>
      </div>
    </div>
  );
}
