// Over everything: the finder and the keys. The Mac's own dialog, so the screen behind it can be neither clicked nor
// reached with Tab, and keys.ts rests its keys.
import { type ReactNode, useEffect, useRef } from "react";
import { caret, useKey } from "./keys.ts";
import { set } from "./store.ts";

export const close = () => set({ showing: undefined });
export function Over({ name, is, children }: { name: string; is: string; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current!.showModal();
    return caret; // the box has it again
  }, []);
  useKey("leave", close);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape does it too
    <dialog
      ref={dialog}
      className={`over ${is}`}
      aria-label={name}
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      <div>{children}</div>
    </dialog>
  );
}
