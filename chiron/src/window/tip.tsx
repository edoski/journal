// What a sign does, and its key, beside it once the pointer or Tab has rested there. The next one comes at once.
// A row marked data-cut has one only when its words are cut short.
import { useEffect, useState } from "react";
import { keycap } from "./keys.ts";
import { Prose } from "./prose.tsx";

const REST = 450;
const cut = (row: Element) =>
  [...row.querySelectorAll("*")].some((e) => e.scrollWidth > e.clientWidth);
export function Tip() {
  const [on, show] = useState<{ tip: string; keys?: string; where: string }>();
  useEffect(() => {
    let [wait, left] = [0, 0];
    let at: HTMLElement | null = null;
    const leave = () => {
      clearTimeout(wait);
      if (at?.style.getPropertyValue("anchor-name")) left = performance.now();
      at?.style.removeProperty("anchor-name");
      at = null;
      show(undefined);
    };
    const over = ({ type, target }: Event) => {
      const to = (target as Element).closest<HTMLElement>("[data-tip]");
      if (to === at || (type === "focusin" && !to?.matches(":focus-visible"))) return;
      leave();
      at = to;
      const { tip, keys } = to?.dataset ?? {};
      if (!to || !tip || ("cut" in to.dataset && !cut(to))) return;
      const where = to.closest("aside section") ? " beside" : to.closest(".tools") ? " below" : "";
      const open = () => {
        to.style.setProperty("anchor-name", "--tip");
        show({ tip, keys, where });
      };
      wait = window.setTimeout(open, performance.now() - left < 300 ? 0 : REST);
    };
    const gone = {
      pointerover: over,
      focusin: over,
      focusout: leave,
      pointerdown: leave,
      keydown: leave,
      blur: leave,
    };
    for (const [type, then] of Object.entries(gone)) addEventListener(type, then as () => void);
    return () => {
      for (const [type, then] of Object.entries(gone))
        removeEventListener(type, then as () => void);
    };
  }, []);
  if (!on) return null;
  return (
    <div className={`tip${on.where}`} role="tooltip">
      <Prose md={on.tip} inline />
      {on.keys && <kbd>{keycap(on.keys)}</kbd>}
    </div>
  );
}
