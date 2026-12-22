// One topic's page: everything said about it, the open question, and the box. One rule: nothing already
// drawn moves while a reply comes, and he scrolls it himself whenever he likes.
import { Component, memo, type ReactNode } from "react";
import type { His, Page, Turn as TurnOf, Words } from "../api.ts";
import { Box, dispute } from "./box.tsx";
import { ink, useKey } from "./keys.ts";
import { Photos } from "./photos.tsx";
import { Prose } from "./prose.tsx";
import { go, useStore } from "./store.ts";

const TOP = 96; // where a turn starts, below the bar
const REST = 32; // between the open question and the box
const EASE = "cubic-bezier(.2,0,0,1)";

function Said({ page, his, mark = his.mark }: { page: string; his: His; mark?: His["mark"] }) {
  const { text } = his;
  const from = mark?.at ? text.indexOf(mark.at) : -1;
  const to = from + (mark?.at?.length ?? 0);
  const [, word, rest] = /^([^,]*)(.*)$/.exec(mark?.text ?? "")!;
  return (
    <div className={`u${text ? "" : " bare"}`} data-k={his.id}>
      <Photos ids={his.photos ?? []} />
      {from < 0 ? (
        text
      ) : (
        <>
          {text.slice(0, from)}
          <span className="brk">{text.slice(from, to)}</span>
          {text.slice(to)}
        </>
      )}
      {mark && (
        <button type="button" className="mk" onClick={() => dispute(page, his.id)}>
          <span className={mark.miss && "not"}>{word}</span>
          {rest}
        </button>
      )}
    </div>
  );
}

const Hint = ({ md, k, half }: { md: string; k: string; half?: boolean }) => (
  <div className="h t" data-k={k}>
    <span>Hint</span>
    <Prose md={md} inline half={half} />
  </div>
);
const Dot = () => (
  <div className="dot" data-k="dot">
    <i className="sd" />
  </div>
);

const Turn = memo(function Turn(x: {
  page: string;
  turn: TurnOf;
  at: number;
  last: boolean;
  words?: Words;
}) {
  const { turn, at, words } = x;
  const say = words?.say || turn.say;
  return (
    <div className={`turn ${x.last ? "last" : "old"}${turn.live ? " live" : ""}`}>
      {turn.stamp && <div className="stamp">{turn.stamp}</div>}
      {turn.asked && (
        <div className="q t" data-k={`q${at}`}>
          <Prose md={turn.asked} />
        </div>
      )}
      {turn.hint && <Hint md={turn.hint} k={`h${at}`} />}
      {turn.his.map((his) => (
        <Said key={his.id} page={x.page} his={his} mark={words?.marks[his.id]} />
      ))}
      {say && (
        <div className="say t" data-k={`s${at}`}>
          <Prose md={say} half={turn.live} />
        </div>
      )}
      {words?.ask && (
        <div className="q" data-k="open">
          <Prose md={words.ask} half />
        </div>
      )}
      {turn.live && !say && !words?.ask && <Dot />}
    </div>
  );
});

interface Scrolled {
  turns: number; // drawn so far
  live?: string; // the turn that is being answered
  hinting?: boolean;
  dim: boolean;
  foot: ReactNode;
  children: ReactNode;
}
/** Where the page rests. The only code that ever scrolls it. */
class Scroll extends Component<Scrolled> {
  root: HTMLDivElement | null = null;
  pad = TOP;
  room = 0; // the lowest line above the box, when it was last measured
  y = 0; // where the page was last put, so that any other scroll is his own
  inView = true; // the question, above the box
  his = false;
  moves = new Map<HTMLElement, Animation>();
  seen = new ResizeObserver(() => this.rest());

  part = (name: string) => this.root!.querySelector<HTMLElement>(name);
  get page() {
    return this.part(".scroll")!;
  }
  get end() {
    return this.part(".open:not(:empty)") ?? this.part(".turn.last");
  }
  parts = () => [...this.root!.querySelectorAll<HTMLElement>("[data-k]")];
  // Layout only: an element that is still gliding counts as where it will be.
  bottom = () => (this.end ? this.end.offsetTop + this.end.offsetHeight : 0) - this.page.scrollTop;
  to(y: number) {
    const col = this.part(".lesson")!;
    if (y < 0) this.pad -= y;
    col.style.paddingTop = `${this.pad}px`;
    col.style.paddingBottom = "200vh";
    this.page.scrollTop = y;
    this.room = this.part(".foot")!.getBoundingClientRect().top - REST;
    const height = this.page.clientHeight;
    // Enough below that he can always reach the end, and that the page can stay where it is. The one more
    // pixel is for offsets, which come rounded.
    col.style.paddingBottom = `${height - Math.min(this.room, this.bottom()) + 1}px`;
    this.y = this.page.scrollTop;
  }
  /** The box grew or the window changed: a question that was in view above the box stays in view. */
  rest(free = !this.busy) {
    this.to(this.page.scrollTop);
    const over = this.bottom() - this.room;
    if (this.inView && over > 0 && free) this.to(this.y + over);
    this.look();
  }
  look() {
    this.inView = this.bottom() <= this.room + 1;
  }
  get busy() {
    return !!this.props.live || !!this.props.hinting;
  }
  /** His words go to the top, and the reply grows under them. */
  reply() {
    this.pad = TOP;
    this.his = false;
    this.to(0);
    const turn = this.part(".turn.last")!;
    const from = this.part(".turn.last .dot") ?? turn;
    this.to(Math.max(turn.offsetTop - TOP, from.offsetTop - this.page.clientHeight / 2, 0));
  }
  /** The question rests just above the box; a page longer than the window opens at its end. */
  open = () => {
    if (this.his) return;
    if (this.props.live) return this.reply();
    this.pad = TOP;
    this.to(0);
    this.to(this.bottom() - this.room);
    this.look();
  };

  componentDidMount() {
    this.open();
    document.fonts.ready.then(() => this.root && !this.moves.size && this.open());
    for (const part of [".scroll", ".foot"]) this.seen.observe(this.part(part)!);
  }
  componentWillUnmount() {
    this.seen.disconnect();
  }
  /** Where it will rest, and how far it still has to glide. */
  place = (e: HTMLElement) => {
    const off = this.moves.has(e) ? new DOMMatrix(getComputedStyle(e).transform).m42 : 0;
    return { top: e.getBoundingClientRect().top - off, off };
  };
  getSnapshotBeforeUpdate() {
    const said = [...this.root!.querySelectorAll<HTMLElement>(".turns :is(.u, .say)")];
    return {
      at: new Map(this.parts().map((e) => [e.dataset.k!, this.place(e)])),
      y: this.page.scrollTop,
      box: { top: this.part(".comp")!.getBoundingClientRect().top, off: 0 },
      last: said.at(-1)?.dataset.k,
    };
  }
  componentDidUpdate(
    old: Scrolled,
    _: unknown,
    was: ReturnType<Scroll["getSnapshotBeforeUpdate"]>,
  ) {
    const now = this.props;
    const parts = this.parts();
    const idle = !old.live && !old.hinting;
    const words = this.part(".turn.last .u")?.dataset.k;
    const sent = !!words && !was.at.has(words); // just now, so his place is with them
    if (now.live && now.live !== old.live && (sent || !this.his)) this.reply();
    else {
      this.to(was.y);
      // What was said last holds its place, whatever came or went above it.
      const held = parts.find((e) => e.dataset.k === was.last);
      const by = held ? this.place(held).top - was.at.get(was.last!)!.top : 0;
      if (Math.abs(by) > 0.5) this.to(was.y + by);
      if (!idle && !this.busy && !this.his) {
        // It landed: the question comes up to the box, unless that would hide where the reply starts.
        const start = this.part(".turn.last .say") ?? this.part(".turn.last");
        const over = this.bottom() - this.room;
        if (over > 0 && !(start && start.offsetTop - this.y - over < TOP)) this.to(this.y + over);
        this.look();
      } else this.rest(idle); // a hint takes its room as it is asked for, not as it comes
    }
    this.glide(parts, was, now.turns - 1);
  }
  glide(parts: HTMLElement[], was: ReturnType<Scroll["getSnapshotBeforeUpdate"]>, last: number) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // The open question becomes the one above his answer, or comes back from there.
    const FROM: Record<string, string> = {
      [`q${last}`]: "open",
      [`h${last}`]: "hint",
      open: `q${last}`,
      hint: `h${last}`,
    };
    const left = (k = "") => (parts.some((e) => e.dataset.k === k) ? undefined : was.at.get(k));
    for (const e of parts) {
      const k = e.dataset.k!;
      const words = e.matches(".last .u") ? was.box : undefined; // his words leave the box
      const from = was.at.get(k) ?? left(FROM[k]) ?? words;
      const { top, off } = this.place(e);
      const by = from ? from.top + from.off - top : 0;
      if (from ? Math.abs(by - off) < 0.5 : e.matches(".live :is(.say, .q)")) continue;
      this.moves.get(e)?.cancel();
      const frames = from
        ? [{ transform: `translateY(${by}px)` }, { transform: "none" }]
        : [{ opacity: 0 }, { opacity: 1 }];
      const move = e.animate(frames, { duration: from ? 240 : 160, easing: EASE });
      this.moves.set(e, move);
      move.onfinish = () => this.moves.delete(e);
    }
  }
  render() {
    const { dim, foot, children } = this.props;
    return (
      <div
        ref={(e) => {
          this.root = e;
        }}
      >
        <div
          className="scroll"
          onScroll={() => {
            if (Math.abs(this.page.scrollTop - this.y) > 1) this.his = true;
            this.y = this.page.scrollTop;
            this.look();
          }}
        >
          <div className={`col lesson${dim ? " dim" : ""}`}>{children}</div>
        </div>
        <div className="foot">{foot}</div>
      </div>
    );
  }
}

export function Lesson({ page }: { page: Page }) {
  const id = page.page;
  const words = useStore((s) => s.words[id]);
  const dim = useStore((s) => s.writing);
  const { open, closed, next, trouble } = page;
  const live = page.turns.find((t) => t.live);
  const onward = () => go(next ? { at: "page", page: next.page } : { at: "home" });

  useKey("send", () => {
    if (ink()?.value.trim() || page.photos.length) return false;
    if (trouble) return void window.chiron.retry(id);
    if (closed) return void onward();
  });
  useKey("leave", () => (live || open?.hinting ? void window.chiron.stop(id) : false));

  const said = (open?.hinting && words?.say) || open?.hint;
  return (
    <Scroll
      turns={page.turns.length}
      live={live?.id}
      hinting={open?.hinting}
      dim={dim}
      foot={
        <>
          <div className="waits">
            {page.waits.map((his) => (
              <Said key={his.id} page={id} his={his} />
            ))}
          </div>
          <Box page={id} />
        </>
      }
    >
      <div className="turns">
        {page.turns.map((turn, at) => (
          <Turn
            key={at}
            page={id}
            turn={turn}
            at={at}
            last={at === page.turns.length - 1}
            words={turn.live && words?.turn === turn.id ? words : undefined}
          />
        ))}
      </div>
      <section className="open">
        {open && !live && (
          <>
            {open.stamp && <div className="stamp">{open.stamp}</div>}
            <div className="q" data-k="open">
              <Prose md={open.text} />
            </div>
            {said && <Hint md={said} k="hint" half={open.hinting} />}
            {open.hinting && !words?.say && <Dot />}
          </>
        )}
        {trouble && (
          <button
            type="button"
            className="tr"
            data-k="trouble"
            onClick={() => window.chiron.retry(id)}
          >
            {trouble}
          </button>
        )}
        {closed && (
          <>
            {closed.back && (
              <p className="back" data-k="back">
                {closed.back}
              </p>
            )}
            <button type="button" className="nx" data-k="next" onClick={onward}>
              {next ? (
                <>
                  Next: <Prose md={next.title} inline />
                </>
              ) : (
                "Today"
              )}
              <kbd>↩</kbd>
            </button>
          </>
        )}
      </section>
    </Scroll>
  );
}
