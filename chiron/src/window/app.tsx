// The frame: the sidebar, the bar, and whichever screen he is on.
import "katex/dist/katex.min.css";
import "./styles.css";
import { createRoot } from "react-dom/client";
import { Course } from "./course.tsx";
import { Find } from "./find.tsx";
import { Home } from "./home.tsx";
import { Icon } from "./icons.tsx";
import { listen } from "./keys.ts";
import { Lesson } from "./lesson.tsx";
import { Prose } from "./prose.tsx";
import { Side } from "./side.tsx";
import { fold, go, set, start, useStore } from "./store.ts";

const home = () => go({ at: "home" });
const find = () => set({ finding: true });

declare module "react" {
  interface CSSProperties {
    [name: `--${string}`]: string;
  }
}

function App() {
  const { screen, visit, side, folded, finding } = useStore((s) => s);
  const page = screen.at === "page" ? screen.page : undefined;
  return (
    <div className="shell" style={{ "--side": `${folded ? 0 : side}px` }}>
      {screen.at === "home" && <Home />}
      {screen.at === "course" && <Course key={visit} {...screen} />}
      {page && <Lesson key={page.page} page={page} />}
      <div className="topfade" />
      <header className="bar">
        {page && (
          <>
            <button
              type="button"
              onClick={() => go({ at: "course", course: page.course.id, topic: page.page })}
            >
              {page.course.title}
            </button>
            <i>/</i>
            <b>
              <Prose md={page.title} inline />
            </b>
          </>
        )}
      </header>
      <Side />
      <button
        type="button"
        className="fold"
        aria-label="Sidebar"
        title="Sidebar  ⌘B"
        onClick={fold}
      >
        <Icon of="fold" />
      </button>
      {finding && <Find />}
    </div>
  );
}

await start();
createRoot(document.getElementById("app")!).render(<App />);
listen({ find, new: home, fold, leave: home });
window.chiron.onMenu((item) => ({ find, new: home, fold })[item]());
