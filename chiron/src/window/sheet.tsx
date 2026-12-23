// ⌘/: every key, as keys.ts holds them.
import { KEYS, keycap, useKey } from "./keys.ts";
import { set } from "./store.ts";

const close = () => set({ showing: undefined });
export function Sheet() {
  for (const key of ["leave", "keys", "send"] as const) useKey(key, close);
  return (
    <>
      <button type="button" className="veil" aria-label="Close" tabIndex={-1} onClick={close} />
      <div className="over sheet" role="dialog" aria-label="Keyboard shortcuts">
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
      </div>
    </>
  );
}
