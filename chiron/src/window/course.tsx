// A course's page: what it is, what comes next in it, and its graph: the arcs, and beside them one or all of them.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Course as Course_, PageId, Topic } from "../api.ts";
import { Box } from "./box.tsx";
import { across, arcLayout, drop, lights, lineHeight, wholeLayout } from "./graph.ts";
import { useDesk } from "./home.tsx";
import { Icon } from "./icons.tsx";
import { caret, ink, useKey } from "./keys.ts";
import { Prose } from "./prose.tsx";
import { Status, Tile } from "./row.tsx";
import { go, useStore } from "./store.ts";

const WHOLE = -1;
const VERB = { turn: "Continue", due: "Review", new: "Start" };

export function Course({ course, topic }: { course: Course_; topic?: PageId }) {
  const { is, facts, now, exams, short, arcs, topics } = course;
  const here = topics.find((t) => t.here);
  const [picked, setArc] = useState(
    () => (topics.find((t) => t.page === (topic ?? now?.page)) ?? here)?.arc ?? 0,
  );
  const arc = Math.min(picked, arcs.length - 1); // he may just have left out all of the last one
  const [look, setLook] = useState<PageId>();
  const [on, writeOn] = useState<string>(); // the exam he clicked, when there is more than one
  const { folded, side } = useStore();
  const width = Math.min(1120, innerWidth - (folded ? 0 : side) - 96) - 392;

  const whole = arc === WHOLE;
  const shown = whole ? topics : topics.filter((t) => t.arc === arc);
  const all = whole ? wholeLayout(topics, arcs.length, width, innerHeight) : undefined;
  const one = whole ? undefined : arcLayout(shown, width, innerHeight);
  const { at, height: tall } = (all ?? one)!;
  const lit = look === undefined ? undefined : lights(topics, look);
  const glow = (page: PageId) => (lit?.topic(page) ? " lit" : "");

  const { lines, open } = useDesk(now && (() => go(now.page)));
  const show = (to: number) => {
    if (to === arc || to < WHOLE || to >= arcs.length) return;
    // Topics on both pictures glide to their new place; the rest fades.
    const moved = document.startViewTransition(() => flushSync(() => setArc(to)));
    moved.ready.catch(() => {}); // his next key came before it began
  };
  const point = (e: { target: EventTarget }) =>
    setLook((e.target as Element).closest<HTMLElement>("[data-page]")?.dataset.page);
  useKey("up", () => (ink()?.value ? false : show(arc - 1)));
  useKey("down", () => (ink()?.value ? false : show(arc + 1)));
  useKey("leave", () => (on ? writeOn(undefined) : false));
  useEffect(() => writeOn(undefined), [course.turns.length]); // it is sent
  const owed = !course.trouble && course.turns.at(-1)?.say === "";
  useEffect(() => {
    if (owed) window.chiron.open(course.page); // he left while it was still unanswered
  }, []);

  const pane = useRef<HTMLDivElement>(null);
  const node = (page?: PageId) =>
    pane.current!.querySelector<HTMLElement>(`.mn[data-page="${page}"]`);
  useLayoutEffect(() => {
    if (whole) return;
    // Titles wrap to one line or two, so the links are measured once the words stand.
    for (const path of pane.current!.querySelectorAll<SVGPathElement>("path[data-from]")) {
      const { from, to } = path.dataset as Record<string, PageId>;
      const [a, b] = [at.get(from!)!, at.get(to!)!];
      path.setAttribute("d", drop({ x: a.x, y: a.y + node(from)!.offsetHeight }, b));
    }
  });
  useLayoutEffect(() => {
    if (topic) node(topic)?.scrollIntoView({ block: "nearest" });
  }, []);

  const state = new Map(topics.map((t) => [t.page, t.state]));
  const kind = (t: Topic) =>
    (t.here ? " here" : "") +
    (t.state ? "" : t.needs.every((n) => state.get(n) !== 0) ? " ready" : " far");
  const dot = (t: Pick<Topic, "state" | "here">) => `pt s${t.state}${t.here ? " here" : ""}`;
  const dots = [...at.values()];
  const solid = (ts: Topic[]) => `${ts.filter((t) => t.state === 2).length} of ${ts.length}`;
  return (
    <>
      <div className="scroll">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: pointing only lights; each topic is a button */}
        <div
          className={`cp${whole ? " whole" : ""}${lit ? " look" : ""}`}
          style={{ "--r": `${lineHeight(arcs.length, innerHeight)}px` }}
          onMouseOver={point}
          onFocus={point}
          onMouseLeave={() => setLook(undefined)}
        >
          <div className="chead">
            <Tile of={is} />
            <h1>{is.title}</h1>
            <div className="facts">
              {exams.map((exam) => (
                <button
                  type="button"
                  className={`line${exam === on ? " on" : ""}`}
                  key={exam}
                  onClick={() => {
                    if (exams.length > 1) writeOn(exam);
                    caret();
                  }}
                >
                  <Icon of="exam" size={14} />
                  {exam}
                </button>
              ))}
              {facts.map((fact) => (
                <span key={fact}>{fact}</span>
              ))}
            </div>
          </div>
          {short.map((text) => (
            <div className="short" key={text}>
              <Icon of="warn" />
              <span>
                <Prose md={text} inline />
              </span>
            </div>
          ))}
          {now && (
            <button type="button" className="now" onClick={() => go(now.page)}>
              <span>
                <b>
                  <Prose md={now.title} inline />
                </b>
                <Status of={now} />
              </span>
              <i className="go">
                {VERB[now.kind]}
                {open ? <kbd>↩</kbd> : <Icon of="arrow" size={14} />}
              </i>
            </button>
          )}
          <div className="cols">
            <div className="arl">
              <button
                type="button"
                className={`ar${whole ? " on" : ""}`}
                onClick={() => show(WHOLE)}
              >
                <b>Whole course</b>
                <span className="strip">
                  {arcs.length} arc{arcs.length === 1 ? "" : "s"}
                </span>
              </button>
              {arcs.map((title, i) => {
                const own = topics.filter((t) => t.arc === i);
                return (
                  <button
                    type="button"
                    className={`ar${i === arc ? " on" : ""}`}
                    key={i}
                    onClick={() => show(i)}
                    style={{ height: all?.rows[i] }}
                  >
                    <i>{i + 1}</i>
                    <b>{title}</b>
                    <span className="strip">
                      {own.length > 8
                        ? solid(own)
                        : own.map((t) => (
                            <span
                              className={dot(t) + glow(t.page)}
                              data-page={t.page}
                              key={t.page}
                            />
                          ))}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="board">
              <div className="ph">
                <b>{whole ? "Whole course" : arcs[arc]}</b>
                <span className="key">
                  {(["New", "Learning", "Solid"] as const).map((name, state) => (
                    <span key={name}>
                      <i className={`pt s${state}`} />
                      {name}
                    </span>
                  ))}
                </span>
              </div>
              <div className="pane" ref={pane} style={{ height: tall }}>
                <svg className="ln" width={width} height={tall} key={arc} aria-hidden="true">
                  {shown.flatMap((t) =>
                    t.needs
                      .filter((n) => at.has(n))
                      .map((n) => (
                        <path
                          key={`${n} ${t.page}`}
                          className={lit?.link(n, t.page) ? "lit" : ""}
                          data-from={n}
                          data-to={t.page}
                          d={whole ? across(at.get(n)!, at.get(t.page)!, dots) : undefined}
                        />
                      )),
                  )}
                </svg>
                {shown.map((t) => {
                  const { x, y } = at.get(t.page)!;
                  const flip = whole && x > width * 0.6 ? " flip" : "";
                  return (
                    <button
                      type="button"
                      className={`mn${kind(t)}${flip}${glow(t.page)}`}
                      key={t.page}
                      data-page={t.page}
                      onClick={() => go(t.page)}
                      style={
                        one
                          ? { left: x - one.wide / 2, top: y, width: one.wide }
                          : { left: x - 10, top: y - 10 }
                      }
                    >
                      <span className={dot(t)} />
                      <span>
                        <b>
                          <Prose md={t.title} inline />
                        </b>
                        {one && t.fact && <em>{t.fact}</em>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="foot">
        {lines}
        <Box on={on} />
      </div>
    </>
  );
}
