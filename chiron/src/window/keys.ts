// Every key of the app, and the one listener behind them.
import { useEffect, useEffectEvent } from "react";
import { flushSync } from "react-dom";

const KEYS = {
  "⌘k": "find",
  "⌘n": "new",
  "⌘b": "fold",
  "⌘1-9": "row", // the sidebar's rows, numbered while ⌘ is held
  "↩": "send", // with nothing written: the action shown on screen
  "⌥↩": "guess",
  "⌘↩": "sure",
  "⇧⌘h": "hint",
  "⇧⌘p": "photo",
  "↑": "up",
  "↓": "down",
  "⎋": "leave", // closes the finder or the menu, stops the tutor, else goes Home
} as const;
type Act = (typeof KEYS)[keyof typeof KEYS];
/** Return false to pass the key on: to an older answer, then to the browser. */
type Answer = (n: number) => unknown;

const answers: [Act, Answer][] = [];
const bind = (act: Act, answer: Answer) => {
  const own: [Act, Answer] = [act, answer];
  answers.push(own);
  return () => void answers.splice(answers.indexOf(own), 1);
};
/** While this component is on screen it answers this key. The newest one is asked first. */
export function useKey(act: Act, answer: Answer) {
  const now = useEffectEvent(answer);
  useEffect(() => bind(act, (n) => now(n)), [act]);
}

/** The box, wherever it is drawn. */
export const ink = () => document.getElementById("ink") as HTMLTextAreaElement | null;
export const caret = () => ink()?.focus({ preventScroll: true });
const NAMES: Record<string, string> = { Enter: "↩", Escape: "⎋", ArrowUp: "↑", ArrowDown: "↓" };
const field = () => document.activeElement?.matches("input, textarea");

function press(e: KeyboardEvent) {
  if (e.isComposing) return;
  const key = NAMES[e.key] ?? e.key.toLowerCase();
  // The menu, or a photo shown large.
  const over = document.querySelector<HTMLElement>(":popover-open:not([hidden])");
  if (over && (key === "⎋" || over.id !== "menu")) {
    over.hidePopover(); // any key puts the photo away
    return e.preventDefault();
  }
  // A button reached with Tab keeps its own Return and Space.
  if (document.activeElement?.matches("button") ? /[↩ ]/.test(key) : key === "↩" && e.repeat)
    return;
  const held = [e.ctrlKey && "⌃", e.altKey && "⌥", e.shiftKey && "⇧", e.metaKey && "⌘"]
    .filter(Boolean)
    .join("");
  const digit = held === "⌘" && /^[1-9]$/.test(key);
  const act = KEYS[(held + (digit ? "1-9" : key)) as keyof typeof KEYS];
  if (act && answers.toReversed().some(([a, f]) => a === act && f(Number(key)) !== false))
    return e.preventDefault();
  // Typing anywhere goes to the box, and to the finder where there is none.
  const types = e.key.length === 1 && !e.ctrlKey && (!e.metaKey || key === "v");
  if (!types || field()) return;
  if (!ink()) flushSync(() => answers.find(([a]) => a === "find")?.[1](0));
  else caret();
}

export function listen(base: Partial<Record<Act, Answer>>) {
  for (const [act, answer] of Object.entries(base)) bind(act as Act, answer);
  addEventListener("keydown", press);
  const holding = (e: Event) =>
    document.body.classList.toggle("cmd", !!(e as KeyboardEvent).metaKey);
  for (const type of ["keydown", "keyup", "blur"]) addEventListener(type, holding);
  // A button never takes the caret away, and a click on nothing gives it back.
  addEventListener("mousedown", (e) => {
    if ((e.target as Element).closest("button")) e.preventDefault();
  });
  addEventListener("mouseup", () =>
    setTimeout(() => {
      if (!field() && getSelection()?.isCollapsed) caret();
    }),
  );
  addEventListener("focus", () => document.activeElement === document.body && caret());
}
