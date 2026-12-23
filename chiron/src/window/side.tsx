// The sidebar, by T3 Code's rule: a topic is in one list. What needs him today comes first, then his courses;
// the rest waits below and comes back by itself.
import { type ReactNode, useState } from "react";
import type { Row } from "../api.ts";
import { Icon, Press, type Sign } from "./icons.tsx";
import { KEY, useKey } from "./keys.ts";
import { Prose } from "./prose.tsx";
import { Status, Tile } from "./row.tsx";
import { courseOf, folder, go, set, useStore } from "./store.ts";

interface Line {
  sign: Sign;
  name: string;
  keys: string;
  on?: boolean;
  click: () => unknown;
}
const Line = ({ sign, name, keys, on, click }: Line) => (
  <button type="button" className={`ln1${on ? " on" : ""}`} onClick={click}>
    <Icon of={sign} />
    <span>{name}</span>
    <kbd>{keys}</kbd>
  </button>
);

export function Side() {
  const { today, held, page, course, writing } = useStore();
  const [shut, setShut] = useState<string[]>(JSON.parse(localStorage.getItem("shut") ?? "[]"));
  const here = page?.page ?? course?.page;
  const waiting = today.waiting.filter((x) => !held.some((r) => r.page === x.page));

  const status = (row: Row) => {
    const now = today.rows.find((r) => r.page === row.page);
    if (now) return <Status of={now} />;
    // Done since he came in: it stays in its place until he goes on.
    const back = today.waiting.find((x) => x.page === row.page)?.back;
    if (!back) return <Status of={row} />;
    return (
      <em>
        <Icon of="right" size={14} />
        Back {back}
      </em>
    );
  };
  const section = (name: string, count: number, rows: ReactNode[], more?: ReactNode) => {
    const open = !shut.includes(name);
    const fold = () => {
      const now = open ? [...shut, name] : shut.filter((x) => x !== name);
      localStorage.setItem("shut", JSON.stringify(now));
      setShut(now);
    };
    return (
      <section>
        <header>
          <button type="button" className="sh" aria-expanded={open} onClick={fold}>
            <span>{name}</span>
            {!open && count > 0 && <span>{count}</span>}
            <Icon of="chev" size={12} />
          </button>
          {more}
        </header>
        {open && rows}
      </section>
    );
  };
  useKey("row", (n) => held[n - 1] && go(held[n - 1]!.page));

  return (
    <aside className={writing && page ? "soft" : ""}>
      <div className="sin">
        <div className="lights" />
        <Line sign="home" name="Home" keys={KEY.new} on={!here} click={() => go("home")} />
        <Line sign="find" name="Search" keys={KEY.find} click={() => set({ showing: "find" })} />
        <div className="sscroll">
          {(held.length > 0 || today.courses.length > 0) &&
            section(
              "Today",
              held.length,
              held.length
                ? held.map((r, i) => {
                    return (
                      <button
                        type="button"
                        key={r.page}
                        className={`sr${r.page === here ? " on" : ""}`}
                        data-tip={`${r.title} · ${r.course}`}
                        data-cut
                        onClick={() => go(r.page)}
                      >
                        <b>
                          <Prose md={r.title} inline />
                        </b>
                        <span>
                          <span>{r.course}</span>
                          {status(r)}
                          {i < 9 && <kbd>⌘{i + 1}</kbd>}
                        </span>
                      </button>
                    );
                  })
                : [
                    <div className="snone" key="">
                      <Icon of="right" size={14} />
                      Done for today
                    </div>,
                  ],
            )}
          {section(
            "Courses",
            today.courses.length,
            today.courses.map((c) => (
              <button
                type="button"
                key={c.id}
                className={`sc${c.id === here ? " on" : ""}${c.finished ? " past" : ""}`}
                data-tip={c.title}
                data-cut
                onClick={() => go(c.id)}
              >
                <Tile of={c} />
                <span>
                  <b>{c.title}</b>
                  <span>
                    <span>{c.count}</span>
                    {c.finished ? (
                      <em>
                        <Icon of="right" size={14} />
                        Passed
                      </em>
                    ) : (
                      c.exam && (
                        <em>
                          <Icon of="exam" size={14} />
                          {c.exam}
                        </em>
                      )
                    )}
                  </span>
                </span>
              </button>
            )),
            <Press tip="New course from a folder" className="plus" onClick={() => folder()}>
              <Icon of="plus" size={14} />
            </Press>,
          )}
          {!!waiting.length &&
            section(
              "Coming back",
              waiting.length,
              waiting.map((x) => (
                <button
                  type="button"
                  key={x.page}
                  className={`sk${x.page === here ? " on" : ""}`}
                  data-tip={`${x.title} · ${today.courses.find((c) => c.id === courseOf(x.page))?.title}`}
                  onClick={() => go(x.page)}
                >
                  <span>
                    <Prose md={x.title} inline />
                  </span>
                  <em>{x.back}</em>
                </button>
              )),
            )}
        </div>
        <footer>
          <Line
            sign="keys"
            name="Keyboard shortcuts"
            keys={KEY.keys}
            click={() => set({ showing: "keys" })}
          />
        </footer>
      </div>
      <div
        className="grip"
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          document.body.classList.add("drag");
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId))
            set({ side: Math.max(220, Math.min(380, e.clientX)) });
        }}
        onLostPointerCapture={(e) => {
          document.body.classList.remove("drag");
          localStorage.setItem("side", String(Math.max(220, Math.min(380, e.clientX))));
        }}
      />
    </aside>
  );
}
