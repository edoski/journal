// The course page is its graph: the arcs, and beside them one arc or the whole course.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Course as Course_, PageId, Topic } from "../api.ts";
import { Box } from "./box.tsx";
import { across, arcLayout, drop, lights, lineHeight, wholeLayout } from "./graph.ts";
import { heed, Said, useReply } from "./home.tsx";
import { ink, useKey } from "./keys.ts";
import { Prose } from "./prose.tsx";
import { go, useStore } from "./store.ts";

const WHOLE = -1;
const open = (page: PageId) => go({ at: "page", page });

/** The exams, to read. A click makes one a line to write on, and what he writes there may change anything. */
function Exams({ course: { id, exams, short, draft, turns, trouble } }: { course: Course_ }) {
  const { chiron } = window;
  const notice = useStore((s) => s.today.notice);
  const [at, setAt] = useState(0); // the line he clicked
  const [writing, write] = useState(!!draft);
  useKey("leave", () => (writing ? write(false) : false));
  const { live, say, line } = useReply(id, turns);
  const asks = !live && say.trimEnd().endsWith("?"); // below the line, so he can answer on it
  const owed = !live && !trouble && turns.at(-1)?.say === ""; // with trouble, it waits for his Return
  useEffect(() => {
    if (writing || owed) chiron.open(id); // Claude starts
  }, [writing]);
  useEffect(() => write((now) => (live ? false : asks || now)), [live, asks]);
  return (
    <>
      {exams.map((exam, i) => {
        const his = i === Math.min(at, exams.length - 1);
        if (his && writing)
          return (
            <div className="line" key={i}>
              <Box page={id} on={exams.length > 1 ? exam : undefined} />
            </div>
          );
        const click = () => {
          setAt(i);
          write(true);
        };
        // What he wrote is answered in the same place, until his next key, so nothing else moves.
        return (
          <button type="button" className="line" key={i} onClick={click}>
            {his && (live || (say && !asks)) ? line : exam}
          </button>
        );
      })}
      {short.map((text) => (
        <div className="line" key={text}>
          <Prose md={text} inline />
        </div>
      ))}
      {trouble ? (
        <button type="button" className="line" onClick={() => chiron.retry(id)}>
          {trouble}
        </button>
      ) : (
        asks && <div className="line">{line}</div>
      )}
      {notice?.course === id && (
        <div className="line">
          <Said notice={notice} />
        </div>
      )}
    </>
  );
}

export function Course({ course, topic }: { course: Course_; topic?: PageId }) {
  const { arcs, topics } = course;
  const here = topics.find((t) => t.here);
  const [picked, setArc] = useState(
    () => (topics.find((t) => t.page === topic) ?? here ?? topics.find((t) => !t.state))?.arc ?? 0,
  );
  const arc = Math.min(picked, arcs.length - 1); // he may just have left out all of the last one
  const [look, setLook] = useState<PageId>();
  const notice = useStore((s) => s.today.notice);
  const height = useStore((s) => s.height);
  const room = useStore((s) => s.width - (s.folded ? 0 : s.side) - 96);
  const width = Math.min(1120, room) - 340;

  const whole = arc === WHOLE;
  const shown = whole ? topics : topics.filter((t) => t.arc === arc);
  const all = whole ? wholeLayout(topics, arcs.length, width, height) : undefined;
  const one = whole ? undefined : arcLayout(shown, width, height);
  const { at, height: tall } = (all ?? one)!;
  const lit = look === undefined ? undefined : lights(topics, look);
  const glow = (page: PageId) => (lit?.topic(page) ? " lit" : "");

  const show = (to: number) => {
    if (to === arc || to < WHOLE || to >= arcs.length) return;
    // Topics on both pictures glide to their new place; the rest fades.
    document.startViewTransition(() => flushSync(() => setArc(to)));
  };
  const point = (e: { target: EventTarget }) =>
    setLook((e.target as Element).closest<HTMLElement>("[data-page]")?.dataset.page);
  useKey("up", () => (ink() ? false : show(arc - 1)));
  useKey("down", () => (ink() ? false : show(arc + 1)));
  useKey("send", () => {
    if (ink()?.value.trim()) return false;
    if (course.trouble) return void window.chiron.retry(course.id);
    if (notice?.course === course.id && notice.act === "heed") return heed(notice);
    if (!ink() && here) open(here.page);
  });

  const pane = useRef<HTMLDivElement>(null);
  const wires = () => {
    if (whole) return;
    const nodes = new Map(
      [...pane.current!.querySelectorAll<HTMLElement>(".mn")].map((e) => [e.dataset.page, e]),
    );
    for (const path of pane.current!.querySelectorAll<SVGPathElement>(".ln path")) {
      const [a, b] = [nodes.get(path.dataset.from!)!, nodes.get(path.dataset.to!)!];
      const mid = (e: HTMLElement) => e.offsetLeft + e.offsetWidth / 2;
      const from = { x: mid(a), y: a.offsetTop + a.offsetHeight + 5 };
      path.setAttribute("d", drop(from, { x: mid(b), y: b.offsetTop - 6 }));
    }
  };
  // Titles wrap to one line or two, so the links are measured once the words stand.
  useLayoutEffect(wires);
  useLayoutEffect(() => {
    const at = topic ?? here?.page;
    pane.current!.querySelector(`.mn[data-page="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, []);
  useEffect(() => {
    document.fonts.addEventListener("loadingdone", wires);
    return () => document.fonts.removeEventListener("loadingdone", wires);
  });

  const state = new Map(topics.map((t) => [t.page, t.state]));
  const kind = (t: Topic) =>
    (t.here ? " here" : "") +
    (t.state ? "" : t.needs.every((n) => state.get(n) !== 0) ? " ready" : " far");
  const dot = (t: Topic) => `pt s${t.state}${t.here ? " here" : ""}`;
  const dots = [...at.values()];
  return (
    <div className="scroll">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: pointing only lights; each topic is a button */}
      <div
        className={`cp${whole ? " whole" : ""}${lit ? " look" : ""}`}
        style={{ "--r": `${lineHeight(arcs.length, height)}px` }}
        onMouseOver={point}
        onFocus={point}
        onMouseLeave={() => setLook(undefined)}
      >
        <h1>{course.title}</h1>
        <Exams course={course} />
        <div className="cols">
          <div className="arl">
            <button type="button" className={`ar${whole ? " on" : ""}`} onClick={() => show(WHOLE)}>
              <i />
              <b>Whole course</b>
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
                    {own.length > 12
                      ? `${own.filter((t) => t.state === 2).length} of ${own.length}`
                      : own.map((t) => (
                          <span className={dot(t) + glow(t.page)} data-page={t.page} key={t.page} />
                        ))}
                  </span>
                </button>
              );
            })}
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
                  onClick={() => open(t.page)}
                  style={
                    one
                      ? { left: x - one.wide / 2, top: y, width: one.wide }
                      : { left: x - 10, top: y - 10 }
                  }
                >
                  <span className={dot(t)} />
                  <b>
                    <Prose md={t.title} inline />
                  </b>
                  {one && t.fact && <em>{t.fact}</em>}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
