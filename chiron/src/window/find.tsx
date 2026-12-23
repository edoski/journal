// ⌘K: topics, courses and words inside pages. The last line asks the tutor instead.
import { useEffect, useState } from "react";
import type { Hit } from "../api.ts";
import { useKey } from "./keys.ts";
import { close, Over } from "./over.tsx";
import { Prose } from "./prose.tsx";
import { go } from "./store.ts";

export function Find() {
  const [words, setWords] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [sel, setSel] = useState(0);
  const asked = words.trim();
  useEffect(() => {
    let old = false;
    window.chiron.find(asked).then((found) => old || setHits(found));
    return () => {
      old = true;
    };
  }, [asked]);

  const list = asked ? [...hits, { title: "", fact: "", page: "" }] : hits;
  const pick = (hit?: Hit) => {
    if (!hit) return;
    if (hit.page) return go(hit.page);
    window.chiron.say(crypto.randomUUID(), "home", asked);
    go("home");
  };
  const move = (by: number) => list.length && setSel((sel + by + list.length) % list.length);
  useKey("up", () => move(-1));
  useKey("down", () => move(1));
  useKey("send", () => pick(list[sel]));
  useKey("find", close);

  return (
    <Over name="Search" is="finder">
      <input
        // biome-ignore lint/a11y/noAutofocus: it opens to be typed in
        autoFocus
        value={words}
        placeholder="Find a topic, a course, or words you wrote"
        spellCheck={false}
        onChange={(e) => {
          setWords(e.target.value);
          setSel(0);
        }}
      />
      {list.map((hit, i) => (
        <button
          type="button"
          className={`fr${i === sel ? " sel" : ""}`}
          key={hit.page}
          onPointerMove={() => i !== sel && setSel(i)}
          onClick={() => pick(hit)}
        >
          <span>{hit.page ? <Prose md={hit.title} inline /> : `Ask: ${asked}`}</span>
          <span className="fact">{hit.fact}</span>
        </button>
      ))}
    </Over>
  );
}
