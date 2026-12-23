// Home: one question, the box, and one line that says what Return does with nothing written.
import { useEffect } from "react";
import type { PageId, Turn } from "../api.ts";
import { Box } from "./box.tsx";
import { ink, useKey } from "./keys.ts";
import { Prose } from "./prose.tsx";
import { courseOf, go, readNote, set, useStore } from "./store.ts";

/** The last thing said on Home or on a course's own page, until he moves on from it. Escape stops it. */
export function useReply(page: PageId, turns: Turn[]) {
  const { seen, words } = useStore((s) => s);
  const last = turns.at(-1);
  const live = !!last?.live;
  const say = (live && words[page]?.say) || (last?.id !== seen[page] && last?.say) || "";
  useKey("leave", () => (live ? void window.chiron.stop(page) : false));
  useEffect(() => {
    const moved = (e: KeyboardEvent) => !e.metaKey && !e.ctrlKey && e.key !== "Shift" && readNote();
    addEventListener("keydown", moved);
    return () => removeEventListener("keydown", moved);
  }, []);
  return { live, say, line: live && !say ? <i className="sd" /> : <Prose md={say} /> };
}

export function Home() {
  const { today, scope, sel } = useStore((s) => s);
  const rows = today.rows.filter((r) => !scope || courseOf(r.page) === scope);
  const row = rows[Math.min(sel, rows.length - 1)];
  const { notice, trouble, next, after } = today;
  const page = row?.page ?? next?.page;
  const enter = notice?.act
    ? () => window.chiron.restore()
    : trouble
      ? () => window.chiron.retry("home")
      : page
        ? () => go({ at: "page", page })
        : undefined;

  useKey("leave", () => {
    if (!ink()?.value) return false;
    ink()?.select();
    document.execCommand("delete"); // the browser's own, so that one undo brings it back
  });
  const reply = useReply("home", today.turns);
  const busy = reply.live || !!reply.say;
  const line = () => {
    if (notice) return notice.text;
    if (trouble) return trouble;
    if (busy) return reply.line;
    if (row)
      return (
        <>
          {row.started ? "Carry on with" : "Start"} <Prose md={row.title} inline />
        </>
      );
    if (!next) return after;
    return (
      <>
        {after} Next: <Prose md={next.title} inline />
      </>
    );
  };
  const acts = notice ? notice.act : enter && (trouble || !busy);

  const move = (by: number) => {
    if (ink()?.value || !rows.length) return false;
    set({ sel: (Math.min(sel, rows.length - 1) + by + rows.length) % rows.length });
  };
  useKey("up", () => move(-1));
  useKey("down", () => move(1));
  useKey("send", () => (ink()?.value.trim() ? false : enter?.()));

  return (
    <div className="scroll">
      <div className="col hm">
        <h1>{today.heading}</h1>
        <Box page="home" />
        <div className="under1">
          {acts ? (
            <button type="button" onClick={enter}>
              {line()}
              <kbd>↩</kbd>
            </button>
          ) : (
            line()
          )}
        </div>
      </div>
    </div>
  );
}
