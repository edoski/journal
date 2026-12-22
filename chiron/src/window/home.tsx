// Home: one question, the box, and one line that says what Return does with nothing written.
import { useEffect } from "react";
import { Box } from "./box.tsx";
import { ink, useKey } from "./keys.ts";
import { Prose } from "./prose.tsx";
import { courseOf, go, readNote, set, useStore } from "./store.ts";

export function Home() {
  const { today, scope, sel, seen, words } = useStore((s) => s);
  const rows = today.rows.filter((r) => !scope || courseOf(r.page) === scope);
  const row = rows[Math.min(sel, rows.length - 1)];
  const last = today.turns.at(-1);
  const { notice, trouble, next, after } = today;
  const page = row?.page ?? next?.page;
  const enter = notice?.act
    ? () => window.chiron.restore()
    : trouble
      ? () => window.chiron.retry("home")
      : page
        ? () => go({ at: "page", page })
        : undefined;

  const say = (last?.live && words.home?.say) || (last?.id !== seen && last?.say);
  const line = () => {
    if (notice) return notice.text;
    if (trouble) return trouble;
    if (last?.live && !say) return <i className="sd" />;
    if (say) return <Prose md={say} />;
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
  const acts = notice ? notice.act : enter && (trouble || !(say || last?.live));

  const move = (by: number) => {
    if (ink()?.value || !rows.length) return false;
    set({ sel: (Math.min(sel, rows.length - 1) + by + rows.length) % rows.length });
  };
  useKey("up", () => move(-1));
  useKey("down", () => move(1));
  useKey("leave", () => {
    if (last?.live) return void window.chiron.stop("home");
    if (!ink()?.value) return false;
    ink()?.select();
    document.execCommand("delete"); // the browser's own, so that one undo brings it back
  });
  useKey("send", () => (ink()?.value.trim() ? false : enter?.()));
  useEffect(() => {
    const moved = (e: KeyboardEvent) => !e.metaKey && !e.ctrlKey && e.key !== "Shift" && readNote();
    addEventListener("keydown", moved);
    return () => removeEventListener("keydown", moved);
  }, []);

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
