// One thing to study, drawn the same wherever it stands: its course's tile, its title, and why it is here now.
import type { Named, Row } from "../api.ts";
import { Icon } from "./icons.tsx";
import { Prose } from "./prose.tsx";
import { courseOf, go, useStore } from "./store.ts";

/** A course's two letters. Round them, the topics he can do alone, and paler the ones he is learning. */
export function Tile({ of }: { of?: Named }) {
  const [solid, seen] = of?.ring ?? [0, 0];
  return (
    <i className="mo" style={{ "--solid": `${solid * 100}%`, "--seen": `${seen * 100}%` }}>
      {of?.tile}
    </i>
  );
}
const SIGNS = { turn: "ask", due: "due", new: "arrow" } as const;
export const Status = ({ of: { live, kind, reason } }: { of: Row }) =>
  live ? (
    <em className="yours">
      <i className="sd" />
      Writing
    </em>
  ) : (
    <em className={kind}>
      <Icon of={SIGNS[kind]} size={14} />
      {reason}
    </em>
  );

const VERB = { turn: "Continue", due: "Review", new: "Start" };
/** The way on: `enter` when Return takes it too. */
export const Go = ({ of, enter }: { of: Row; enter?: boolean }) => (
  <i className="go">
    {VERB[of.kind]}
    {enter ? <kbd>↩</kbd> : <Icon of="arrow" size={14} />}
  </i>
);

/** `enter`: Return opens it. */
export function Card({ of, enter }: { of: Row; enter?: boolean }) {
  const { today } = useStore();
  return (
    <button type="button" className={`card${enter ? " aim" : ""}`} onClick={() => go(of.page)}>
      <Tile of={today.courses.find((c) => c.id === courseOf(of.page))} />
      <span>
        <b>
          <Prose md={of.title} inline />
        </b>
        <span>{of.course}</span>
      </span>
      <Status of={of} />
      {enter && <Go of={of} enter />}
    </button>
  );
}
