// Every key of the app, and the one listener behind them.
import { useEffect, useEffectEvent } from "react";
import { flushSync } from "react-dom";

type Act =
  | "new"
  | "find"
  | "row"
  | "fold"
  | "keys"
  | "up"
  | "down"
  | "send"
  | "leave"
  | "guess"
  | "sure"
  | "more"
  | "less"
  | "asks"
  | "hint"
  | "show"
  | "photo"
  | "doubt";
/** As the sheet lists them. One without an act is the box's own. */
export const KEYS: [string, [string, Act | undefined, string][]][] = [
  [
    "Anywhere",
    [
      ["⌘N", "new", "Home"],
      ["⌘K", "find", "Search"],
      ["⌘1-9", "row", "Open a row of Today"],
      ["⌘B", "fold", "Show or hide the sidebar"],
      ["⌘/", "keys", "These shortcuts"],
    ],
  ],
  [
    "On Home and in a course",
    [
      ["↑", "up", "The row or arc above"],
      ["↓", "down", "The row or arc below"],
      ["↩", "send", "Do what the line with ↩ says"],
    ],
  ],
  [
    "In a lesson",
    [
      ["↩", "send", "Send"],
      ["⇧↩", undefined, "New line"],
      ["⌘↩", "sure", "Send, sure of it"],
      ["⌥↩", "guess", "Send as a guess"],
      ["⌥↑", "more", "More sure"],
      ["⌥↓", "less", "Less sure"],
      ["⇧⌘A", "asks", "Answer, or only ask"],
      ["⇧⌘H", "hint", "Hint"],
      ["⇧⌘S", "show", "Show me how"],
      ["⇧⌘P", "photo", "Photo of your working"],
      ["⇧⌘M", "doubt", "Disagree with the last mark"],
      ["⎋", "leave", "Stop the tutor, else go Home"],
    ],
  ],
];
const ACTS = new Map(
  KEYS.flatMap(([, all]) => all.map(([keys, act]) => [keys.toLowerCase(), act] as const)),
);
/** The keys of each act, for the sign that does the same. */
export const KEY = Object.fromEntries(
  KEYS.flatMap(([, all]) => all.map(([keys, act]) => [act, keys])),
) as Record<Act, string>;
const ANYWHERE = new Set(KEYS[0]![1].map(([, act]) => act));
/** As he reads them on a keyboard. */
export const keycap = (keys: string) => keys.replace("⎋", "Esc").replace("-", "–");
/** Return false to pass the key on: to an older answer, then to the browser. */
type Answer = (n: number) => unknown;

/** What is over everything: the finder or the sheet. The screen behind it rests, and so do its keys. */
const over = () => !!document.querySelector("dialog");
const answers: [Act, Answer, over: boolean][] = [];
const bind = (act: Act, answer: Answer) => {
  const own: (typeof answers)[number] = [act, answer, over()];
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
  const photo = document.querySelector<HTMLElement>(":popover-open");
  if (photo) {
    photo.hidePopover(); // any key puts it away
    return e.preventDefault();
  }
  // A button reached with Tab keeps its own Return and Space.
  if (document.activeElement?.matches("button") ? /[↩ ]/.test(key) : key === "↩" && e.repeat)
    return;
  const shift = e.shiftKey && key !== "/"; // some keyboards have it above the 7
  const held = [e.ctrlKey && "⌃", e.altKey && "⌥", shift && "⇧", e.metaKey && "⌘"]
    .filter(Boolean)
    .join("");
  const digit = held === "⌘" && /^[1-9]$/.test(key);
  const act = ACTS.get(held + (digit ? "1-9" : key));
  const on = over();
  const heard = ([a, f, above]: (typeof answers)[number]) =>
    a === act && (above === on || ANYWHERE.has(a)) && f(Number(key)) !== false;
  if (act && answers.toReversed().some(heard)) return e.preventDefault();
  // Typing anywhere goes to the box, and to the finder where there is none.
  const types = e.key.length === 1 && !e.ctrlKey && (!e.metaKey || key === "v");
  if (!types || on || field()) return;
  if (!ink()) flushSync(() => answers.find(([a]) => a === "find")?.[1](0));
  else caret();
}

export function listen(base: Partial<Record<Act, Answer>>) {
  for (const [act, answer] of Object.entries(base)) bind(act as Act, answer);
  addEventListener("keydown", press);
  // The rows of Today show their numbers once ⌘ is held, not at every ⌘C.
  let hold = 0;
  const holding = ({ type, key }: Event & { key?: string }) => {
    clearTimeout(hold);
    const { classList } = document.body;
    if (type !== "keydown" || key !== "Meta") return classList.remove("cmd");
    hold = window.setTimeout(() => classList.add("cmd"), 300);
  };
  for (const type of ["keydown", "keyup", "blur"]) addEventListener(type, holding as () => void);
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
