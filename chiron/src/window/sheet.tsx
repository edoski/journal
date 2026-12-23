// ⌘/: every key, as keys.ts holds them.
import { KEYS, keycap, useKey } from "./keys.ts";
import { close, Over } from "./over.tsx";

export function Sheet() {
  for (const key of ["keys", "send"] as const) useKey(key, close);
  return (
    <Over name="Keyboard shortcuts" is="sheet">
      {KEYS.map(([where, all]) => (
        <section key={where}>
          <h2>{where}</h2>
          {all.map(([keys, , does]) => (
            <div key={keys}>
              {does}
              <kbd>{keycap(keys)}</kbd>
            </div>
          ))}
        </section>
      ))}
    </Over>
  );
}
