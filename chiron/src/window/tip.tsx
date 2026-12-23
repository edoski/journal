// What a sign does, and its key, beside it once the pointer has rested there. The next one comes at once.
import { useEffect, useState } from "react";
import { keycap } from "./keys.ts";

const REST = 450;
export function Tip() {
  const [on, show] = useState<{ tip: string; keys?: string }>();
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
    const over = (e: PointerEvent) => {
      const to = (e.target as Element).closest<HTMLElement>("[data-tip]");
      if (to === at) return;
      leave();
      at = to;
      const { tip, keys } = to?.dataset ?? {};
      if (!to || !tip) return;
      const open = () => {
        to.style.setProperty("anchor-name", "--tip");
        show({ tip, keys });
      };
      wait = window.setTimeout(open, performance.now() - left < 300 ? 0 : REST);
    };
    const gone = { pointerover: over, pointerdown: leave, keydown: leave, blur: leave };
    for (const [type, then] of Object.entries(gone)) addEventListener(type, then as () => void);
    return () => {
      for (const [type, then] of Object.entries(gone))
        removeEventListener(type, then as () => void);
    };
  }, []);
  if (!on) return null;
  return (
    <div className="tip" role="tooltip">
      {on.tip}
      {on.keys && <kbd>{keycap(on.keys)}</kbd>}
    </div>
  );
}
