// Home: one question, the box, and one line that says what Return does with nothing written.
import { type ReactNode, useEffect } from "react";
import type { Notice, PageId, Turn } from "../api.ts";
import { Box } from "./box.tsx";
import { Icon } from "./icons.tsx";
import { ink, useKey } from "./keys.ts";
import { Prose } from "./prose.tsx";
import { away, courseOf, folder, go, readNote, set, useStore } from "./store.ts";

/** The last thing said on Home or on a course's own page, until he moves on from it. Escape stops it. */
export function useReply(page: PageId, turns: Turn[]) {
  const { seen, words } = useStore((s) => s);
  const last = turns.at(-1);
  const live = !!last?.live;
  const say = (live && words[page]?.say) || (last?.id !== seen[page] && last?.say) || "";
  useKey("leave", () => (live ? void window.chiron.stop(page) : say ? readNote() : false));
  useEffect(() => {
    const moved = (e: KeyboardEvent) => !e.metaKey && !e.ctrlKey && e.key !== "Shift" && readNote();
    addEventListener("keydown", moved);
    return () => removeEventListener("keydown", moved);
  }, []);
  return { live, say, line: live && !say ? <i className="sd" /> : <Prose md={say} /> };
}

export const heed = ({ act, course }: Notice) =>
  act === "open" ? go({ at: "course", course: course! }) : window.chiron.heed("act");
/** What the app itself has to say. A click acts on it, and one beside it stops it or puts it away. */
export function Said({ notice, enter }: { notice: Notice; enter?: boolean }) {
  const { text, act, id, over } = notice;
  const Text = act ? "button" : "span";
  return (
    <>
      <Text onClick={act && (() => heed(notice))}>
        <Prose md={text} inline />
        {enter && <kbd>↩</kbd>}
      </Text>
      {id && (
        <button
          type="button"
          className="x"
          title={over ? "Close  ⎋" : "Stop"}
          onClick={() => window.chiron.heed(over ? "away" : "stop", id)}
        >
          <Icon of="x" size={12} />
        </button>
      )}
    </>
  );
}

export function Home() {
  const { today, scope, sel } = useStore((s) => s);
  const rows = today.rows.filter((r) => !scope || courseOf(r.page) === scope);
  const row = rows[Math.min(sel, rows.length - 1)];
  const { notice, trouble, next, after, courses } = today;
  const page = row?.page ?? next?.page;
  useKey("leave", () => {
    if (!ink()?.value) return notice?.over ? away() : false;
    ink()?.select();
    document.execCommand("delete"); // the browser's own, so that one undo brings it back
  });
  const reply = useReply("home", today.turns);
  const busy = reply.live || !!reply.say;
  const open = page ? () => go({ at: "page", page }) : undefined;
  /** The line under the box, and what Return does with nothing written. */
  const offer = (): [ReactNode, (() => unknown)?] => {
    if (trouble) return [trouble, () => window.chiron.retry("home")];
    if (busy) return [reply.line, open];
    if (!page && (courses.length || notice?.over === false)) return [after];
    if (!page) return ["Drop a course’s folder here, or choose one", () => folder()];
    const verb = row ? (row.started ? "Carry on with" : "Start") : `${after ?? ""} Next:`;
    return [<Prose key="" md={`${verb} ${(row ?? next)!.title}`} inline />, open];
  };
  const [line, does] = offer();
  // Return goes to a reading that waits for him, or to the course of one that is over once he has read his reply.
  const first = !trouble && (notice?.act === "heed" || (!busy && notice?.act)) ? notice : undefined;
  const enter = first ? () => heed(first) : does;

  const move = (by: number) => {
    if (ink()?.value || !rows.length) return false;
    away();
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
        {line && (!first || busy) && (
          <div className="under1">
            {does && (trouble || !busy) ? (
              <button type="button" onClick={() => does()}>
                {line}
                <kbd>↩</kbd>
              </button>
            ) : (
              line
            )}
          </div>
        )}
        {notice && (
          <div className="under1">
            <Said notice={notice} enter={notice === first} />
          </div>
        )}
      </div>
    </div>
  );
}
