// The frame: the sidebar, the bar, and whichever screen he is on.
import "katex/dist/katex.min.css";
import "./styles.css";
import { createRoot } from "react-dom/client";
import { attach } from "./box.tsx";
import { Course } from "./course.tsx";
import { Find } from "./find.tsx";
import { Home } from "./home.tsx";
import { Icon } from "./icons.tsx";
import { listen } from "./keys.ts";
import { Lesson } from "./lesson.tsx";
import { Prose } from "./prose.tsx";
import { Side } from "./side.tsx";
import { courseOf, fold, folder, go, set, start, useStore } from "./store.ts";

const home = () => go("home");
const find = () => set({ finding: true });

declare module "react" {
  interface CSSProperties {
    [name: `--${string}`]: string;
  }
}

function App() {
  const { page, course, topic, visit, side, folded, finding } = useStore();
  return (
    <div className="shell" style={{ "--side": `${folded ? 0 : side}px` }}>
      {page ? (
        <Lesson key={page.page} page={page} />
      ) : course ? (
        <Course key={visit} course={course} topic={topic} />
      ) : (
        <Home />
      )}
      <div className="topfade" />
      <header className="bar">
        {page && (
          <>
            <button type="button" onClick={() => go(courseOf(page.page), page.page)}>
              {page.course}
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
for (const type of ["dragover", "drop"] as const)
  addEventListener(type, (e) => {
    const { files, types } = e.dataTransfer!;
    if (!types.includes("Files")) return;
    e.preventDefault();
    if (type === "drop") attach(files) || folder(...files); // in a lesson the box takes them, as photos
  });
