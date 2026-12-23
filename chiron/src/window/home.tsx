// Home: the day, what it asks of him, and the box. Return opens the row it stands on.
import { useEffect, useEffectEvent } from "react";
import type { Notice } from "../api.ts";
import { Box } from "./box.tsx";
import { Icon, Press } from "./icons.tsx";
import { ink, useKey } from "./keys.ts";
import { Prose } from "./prose.tsx";
import { Card } from "./row.tsx";
import { away, folder, go, here, readNote, set, useStore } from "./store.ts";

/**
 * Outside a lesson: the last thing said there, until he moves on from it, and what Return and Escape do with nothing
 * written. `onward`: where Return goes when nothing else waits for it, and what `open` then gives back.
 */
export function useDesk(onward?: () => unknown) {
  const { chiron } = window;
  const state = useStore();
  const { page, turns, trouble } = here(state);
  const { today, seen } = state;
  const notice = page === "home" || today.notice?.course === page ? today.notice : undefined;
  const last = turns.at(-1);
  const live = !!last?.live;
  const say = (last?.id !== seen[page] && last?.say) || "";
  const { act, course, over, id } = notice ?? ({} as Partial<Notice>);
  const heed = () => (act === "open" ? go(course!) : chiron.heed("act"));
  // A reading that waits for him comes first, and the course of one that is over once he has read his reply.
  const first = !trouble && (act === "heed" || (act && !live && !say && page === "home"));
  const does = trouble ? () => chiron.retry(page) : first ? heed : onward;

  useKey("send", () => (ink()?.value.trim() ? false : void does?.()));
  useKey("leave", () => {
    if (live) return void chiron.stop(page);
    if (say) return readNote();
    if (page !== "home") return false;
    if (!ink()?.value) return over ? away() : false;
    ink()?.select();
    document.execCommand("delete"); // the browser's own, so that one undo brings it back
  });
  // A question stays above the box while he answers it.
  const moved = useEffectEvent((e: KeyboardEvent) => {
    if (state.showing || e.metaKey || e.ctrlKey || e.key === "Shift") return;
    if (!say.trimEnd().endsWith("?")) readNote();
  });
  useEffect(() => {
    const heard = (e: KeyboardEvent) => moved(e);
    addEventListener("keydown", heard);
    return () => removeEventListener("keydown", heard);
  }, []);

  const Text = act ? "button" : "span";
  const lines = (
    <>
      {trouble ? (
        <div className="under1">
          <Icon of="warn" />
          <button type="button" onClick={does}>
            {trouble}
            <kbd>↩</kbd>
          </button>
        </div>
      ) : (
        (live || say) && (
          <div className="under1">{say ? <Prose md={say} /> : <i className="sd" />}</div>
        )
      )}
      {notice && (
        <div className="under1">
          {/* A click acts on it, and one beside it stops it or puts it away. */}
          <Text onClick={act && heed}>
            <Prose md={notice.text} inline />
            {first && <kbd>↩</kbd>}
          </Text>
          {id && (
            <Press
              className="x"
              tip={over ? "Close" : "Stop"}
              keys={over ? "⎋" : undefined}
              onClick={() => chiron.heed(over ? "away" : "stop", id)}
            >
              <Icon of="x" size={12} />
            </Press>
          )}
        </div>
      )}
    </>
  );
  return { lines, open: does === onward };
}

export function Home() {
  const { today, sel } = useStore();
  const { notice, next, courses } = today;
  const rows = today.rows.length || !next ? today.rows : [next];
  const at = Math.min(sel, rows.length - 1);
  const none = !courses.length && (!notice || notice.over); // nor is one being read, or the record damaged
  const { lines, open } = useDesk(
    rows.length ? () => go(rows[at]!.page) : none ? () => folder() : undefined,
  );
  const move = (by: number) => {
    if (ink()?.value || !rows.length) return false;
    away();
    set({ sel: (at + by + rows.length) % rows.length });
  };
  useKey("up", () => move(-1));
  useKey("down", () => move(1));

  return (
    <div className="scroll">
      <div className="col hm">
        <p>{today.date}</p>
        <h1>{today.heading}</h1>
        {today.after && <p className="after">{today.after}</p>}
        {rows.length > 0 && (
          <div className="rows">
            {rows.map((r, i) => (
              <Card key={r.page} of={r} enter={open && i === at} />
            ))}
          </div>
        )}
        {none && (
          <button type="button" className="drop" onClick={() => folder()}>
            <Icon of="plus" />
            <span>
              <b>Drop a course’s folder here, or choose one</b>
              <span>Claude reads its lectures and makes the topics. Nothing in it is changed.</span>
            </span>
            {open && <kbd>↩</kbd>}
          </button>
        )}
        <Box />
        {lines}
      </div>
    </div>
  );
}
