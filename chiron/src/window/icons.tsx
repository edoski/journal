// The signs, and the button that is only a sign: what it does and its key show when the pointer rests on it.
import type { ButtonHTMLAttributes, ReactNode } from "react";

const PATHS = {
  fold: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>',
  home: '<path d="m4 11 8-6.5 8 6.5v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><path d="M9.8 20v-6h4.4v6"/>',
  find: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.4-4.4"/>',
  keys: '<rect x="2.5" y="6" width="19" height="12.5" rx="2.5"/><path d="M6.5 10h.01M10.2 10h.01M13.8 10h.01M17.5 10h.01M8 14.5h8"/>',
  chev: '<path d="m9 6 6 6-6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor"/>',
  photo:
    '<path d="M14 4H6a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h12a3 3 0 0 0 3-3v-6"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="m4 18 5-4 3 2.5 3.5-3.5 5 4.5M18.5 2.5v6M15.5 5.5h6"/>',
  bulb: '<path d="M9 18h6M10 21h4M8.5 14.5a6 6 0 1 1 7 0c-.6.5-1 1.2-1 2v.5h-5v-.5c0-.8-.4-1.5-1-2z"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  write:
    '<path d="m4.5 19 1-4L16.2 4.3a2 2 0 0 1 2.8 0l.4.4a2 2 0 0 1 0 2.8L8.6 18.1z"/><path d="M14 19.5h6"/>',
  ask: '<path d="M12.2 4a8 8 0 1 1-3.8 15L4 20.2l1.2-4.2a8 8 0 0 1 7-12z"/><path d="M10 10a2.3 2.3 0 1 1 3.4 2c-.8.4-1.2.8-1.2 1.6M12.2 16.3v.1"/>',
  due: '<path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.6"/><path d="M4 4v4.6h4.6M12 8v4.2l2.8 1.6"/>',
  exam: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M8 3v4M16 3v4M3.5 10.5h17"/>',
  right: '<circle cx="12" cy="12" r="8.5"/><path d="m8.4 12.3 2.4 2.4 4.8-5"/>',
  partly: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 12h7"/>',
  wrong: '<circle cx="12" cy="12" r="8.5"/><path d="m9.3 9.3 5.4 5.4M14.7 9.3l-5.4 5.4"/>',
  warn: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.8v5M12 16v.1"/>',
  x: '<path d="m7 7 10 10M17 7 7 17"/>',
};
export type Sign = keyof typeof PATHS;
const Drawn = ({ size, w, children }: { size: number; w: number; children: ReactNode }) => (
  <svg
    className="ic"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={w}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {children}
  </svg>
);
export const Icon = ({ of, size = 16 }: { of: Sign; size?: number }) => (
  <Drawn size={size} w={size < 16 ? 2 : 1.75}>
    <g dangerouslySetInnerHTML={{ __html: PATHS[of] }} />
  </Drawn>
);
/** How sure he is: one bar for a guess, all three for sure. */
export const Bars = ({ lit }: { lit: number }) => (
  <Drawn size={18} w={3}>
    {["M6 18v-3", "M12 18v-7", "M18 18V7"].map((d, i) => (
      <path key={d} d={d} opacity={i < lit ? 1 : 0.3} />
    ))}
  </Drawn>
);

type Pressed = ButtonHTMLAttributes<HTMLButtonElement> & { tip: string; keys?: string };
export const Press = ({ tip, keys, ...own }: Pressed) => (
  <button type="button" aria-label={tip} data-tip={tip} data-keys={keys} {...own} />
);
