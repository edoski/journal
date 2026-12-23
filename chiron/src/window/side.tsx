// The sidebar, by T3 Code's rule: a page is in exactly one place. What needs him today is the list;
// the rest waits in a folded shelf and comes back by itself.
import { type ReactNode, useEffect, useEffectEvent, useState } from "react";
import type { PageId, Row } from "../api.ts";
import { Icon } from "./icons.tsx";
import { useKey } from "./keys.ts";
import { Prose } from "./prose.tsx";
import { courseOf, folder, go, set, useStore } from "./store.ts";

const open = (page: PageId) => go({ at: "page", page });

function Menu({ close, children }: { close: () => void; children: ReactNode }) {
  useKey("leave", close);
  const away = useEffectEvent((e: MouseEvent) => {
    if (!(e.target as Element).closest(".menu, .scope")) close();
  });
  useEffect(() => {
    const down = (e: MouseEvent) => away(e);
    addEventListener("mousedown", down);
    return () => removeEventListener("mousedown", down);
  }, []);
  return <div className="menu">{children}</div>;
}

export function Side() {
  const { today, held, screen, scope, sel, writing } = useStore((s) => s);
  const [menu, setMenu] = useState(false);
  const [shelves, setShelves] = useState<string[]>([]);
  const course = (id: string) => today.courses.find((c) => c.id === id);
  const tile = (id: string) => <i className="mo">{course(id)?.tile}</i>;
  const inScope = (x: { page: PageId }) => !scope || courseOf(x.page) === scope;
  const here = screen.at === "page" ? screen.page.page : undefined;
  const list = held.filter(inScope);
  const waiting = today.waiting.filter((x) => inScope(x) && !held.some((r) => r.page === x.page));

  const status = ({ page, reason }: Row) => {
    const row = today.rows.find((r) => r.page === page);
    if (!row) {
      const back = [...today.done, ...today.waiting].find((x) => x.page === page)?.back;
      return back ? `Back ${back}` : reason;
    }
    if (page === here) return; // he is looking at it
    return row.live ? <i className="sd" /> : row.reason;
  };
  const shelf = (name: string, rows: ReactNode[]) => {
    const on = shelves.includes(name);
    if (!rows.length) return;
    return (
      <>
        <button
          type="button"
          className={`sh${on ? " open" : ""}`}
          onClick={() => setShelves(on ? shelves.filter((x) => x !== name) : [...shelves, name])}
        >
          <Icon of="chev" size={12} />
          <span>{name}</span>
          <em>{rows.length}</em>
        </button>
        {on && rows}
      </>
    );
  };
  const pick = (id?: string) => {
    setMenu(false);
    if (!id) return void (screen.at === "course" ? go({ at: "home" }) : set({ scope: undefined }));
    set({ scope: id });
    go({ at: "course", course: id });
  };

  const fresh = () => {
    setMenu(false);
    folder();
  };

  useKey("row", (n) => list[n - 1] && open(list[n - 1]!.page));

  return (
    <aside className={writing && here ? "soft" : ""}>
      <div className="sin">
        <div className="lights" />
        <div className="stop">
          <button type="button" className="ss" onClick={() => set({ finding: true })}>
            <Icon of="find" />
            <span>Search</span>
            <kbd>⌘K</kbd>
          </button>
          <button
            type="button"
            className={`snew${screen.at === "home" ? " on" : ""}`}
            title="New  ⌘N"
            onClick={() => go({ at: "home" })}
          >
            <Icon of="pen" />
          </button>
        </div>
        <button type="button" className="scope" onClick={() => setMenu(!menu)}>
          {scope && tile(scope)}
          <span>{scope ? course(scope)?.title : "All courses"}</span>
          <Icon of="chev" size={12} />
        </button>
        {menu && (
          <Menu close={() => setMenu(false)}>
            <button type="button" onClick={() => pick()}>
              All courses
            </button>
            {today.courses.map(
              (c) =>
                !c.finished && (
                  <button type="button" key={c.id} onClick={() => pick(c.id)}>
                    {tile(c.id)}
                    <span>{c.title}</span>
                    <em>{c.exam}</em>
                  </button>
                ),
            )}
            <button type="button" onClick={fresh}>
              New course from a folder…
            </button>
          </Menu>
        )}
        <div className="sscroll">
          {list.map((r, i) => {
            const aim = screen.at === "home" && i === sel;
            return (
              <button
                type="button"
                key={r.page}
                className={`sr${r.page === here ? " on" : aim ? " aim" : ""}`}
                onClick={() => open(r.page)}
              >
                <span>
                  {tile(courseOf(r.page))}
                  <span>{r.course}</span>
                  <em>{status(r)}</em>
                  {i < 9 && <kbd>⌘{i + 1}</kbd>}
                </span>
                <b>
                  <Prose md={r.title} inline />
                </b>
              </button>
            );
          })}
          {!list.length && !!today.courses.length && <div className="snone">Done for today</div>}
          <div className="sgap" />
          {shelf(
            "Coming back",
            waiting.map((x) => (
              <button
                type="button"
                key={x.page}
                className={`sk${x.page === here ? " on" : ""}`}
                onClick={() => open(x.page)}
              >
                {tile(courseOf(x.page))}
                <span>
                  <Prose md={x.title} inline />
                </span>
                <em>{x.back}</em>
              </button>
            )),
          )}
          {!scope &&
            shelf(
              "Finished",
              today.courses
                .filter((c) => c.finished)
                .map(({ id, title }) => (
                  <button type="button" key={id} className="sk" onClick={() => pick(id)}>
                    {tile(id)}
                    <span>{title}</span>
                  </button>
                )),
            )}
        </div>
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
