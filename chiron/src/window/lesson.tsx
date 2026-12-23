// One topic's page: everything said about it, the open question, and the box. One rule: nothing already
// drawn moves while a reply comes, and he scrolls it himself whenever he likes.
import { Component, createRef, memo, type ReactNode } from "react";
import type { His, Page, Turn as TurnOf } from "../api.ts";
import { Box, dispute } from "./box.tsx";
import { Icon } from "./icons.tsx";
import { ink, KEY, useKey } from "./keys.ts";
import { Photos } from "./photos.tsx";
import { Prose } from "./prose.tsx";
import { Card } from "./row.tsx";
import { go, useStore } from "./store.ts";

const TOP = 96; // where a turn starts, below the bar
const REST = 32; // between the open question and the box
const EASE = "cubic-bezier(.2,0,0,1)";

function Said({ page, his }: { page: string; his: His }) {
  const { text, mark } = his;
  const from = mark?.at ? text.indexOf(mark.at) : -1;
  const to = from + (mark?.at?.length ?? 0);
  const [, word, rest] = /^([^,]*)(.*)$/.exec(mark?.text ?? "")!;
  const sign = mark?.miss ? "wrong" : word === "Partly" ? "partly" : "right";
  return (
    <div className={`u${text ? "" : " bare"}${his.asks ? " asks" : ""}`} data-k={his.id}>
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
        <button
          type="button"
          className={`mk ${sign}`}
          data-tip="Disagree"
          data-keys={KEY.doubt}
          onClick={() => dispute(page, his.id)}
        >
          <Icon of={sign} size={14} />
          <span>{word}</span>
          {rest}
        </button>
      )}
    </div>
  );
}

const Hint = ({ md, k, half }: { md: string; k: string; half?: boolean }) => (
  <div className="h t" data-k={k}>
    <span>
      <Icon of="bulb" size={14} />
      Hint
    </span>
    <Prose md={md} inline half={half} />
  </div>
);
const Dot = () => (
  <div className="dot" data-k="dot">
    <i className="sd" />
  </div>
);

type Drawn = { page: string; turn: TurnOf; at: number };
const Turn = memo(function Turn({ page, turn, at }: Drawn) {
  const { say, ask } = turn;
  return (
    <div className={`turn${turn.live ? " live" : ""}`}>
      {turn.stamp && <div className="stamp">{turn.stamp}</div>}
      {turn.asked && (
        <div className="q t" data-k={`q${at}`}>
          <Prose md={turn.asked} />
        </div>
      )}
      {turn.hint && <Hint md={turn.hint} k={`h${at}`} />}
      {turn.his.map((his) => (
        <Said key={his.id} page={page} his={his} />
      ))}
      {say && (
        <div className="say t" data-k={`s${at}`}>
          <Prose md={say} half={turn.live} />
        </div>
      )}
      {ask && (
        <div className="q" data-k="open">
          <Prose md={ask} half />
        </div>
      )}
      {turn.live && !say && !ask && <Dot />}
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
  root = createRef<HTMLDivElement>();
  pad = TOP;
  room = 0; // the lowest line above the box, when it was last measured
  y = 0; // where the page was last put, so that any other scroll is his own
  inView = true; // the question, above the box
  his = false;
  seen = new ResizeObserver(() => this.rest());

  part = (name: string) => this.root.current!.querySelector<HTMLElement>(name);
  parts = (name = "[data-k]") => [...this.root.current!.querySelectorAll<HTMLElement>(name)];
  get page() {
    return this.part(".scroll")!;
  }
  get end() {
    return this.part(".open:not(:empty)") ?? this.part(".turn:last-child");
  }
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
    const turn = this.part(".turn:last-child")!;
    const from = this.part(".turn:last-child .dot") ?? turn;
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
    document.fonts.ready.then(() => this.root.current && this.open());
    for (const part of [".scroll", ".foot"]) this.seen.observe(this.part(part)!);
  }
  componentWillUnmount() {
    this.seen.disconnect();
  }
  /** Where it will rest, and how far it still has to glide. */
  place = (e: HTMLElement) => {
    const off = new DOMMatrix(getComputedStyle(e).transform).m42;
    return { top: e.getBoundingClientRect().top - off, off };
  };
  getSnapshotBeforeUpdate() {
    return {
      at: new Map(this.parts().map((e) => [e.dataset.k!, this.place(e)])),
      y: this.page.scrollTop,
      box: { top: this.part(".comp")!.getBoundingClientRect().top, off: 0 },
      last: this.parts(".turns :is(.u, .say)").at(-1)?.dataset.k,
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
    const words = this.part(".turn:last-child .u")?.dataset.k;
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
        const start = this.part(".turn:last-child .say") ?? this.part(".turn:last-child");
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
      const words = e.matches(".turn:last-child .u") ? was.box : undefined; // his words leave the box
      const from = was.at.get(k) ?? left(FROM[k]) ?? words;
      const { top, off } = this.place(e);
      const by = from ? from.top + from.off - top : 0;
      if (from ? Math.abs(by - off) < 0.5 : e.matches(".live :is(.say, .q)")) continue;
      const frames = from
        ? [{ transform: `translateY(${by}px)` }, { transform: "none" }]
        : [{ opacity: 0 }, { opacity: 1 }];
      e.animate(frames, { duration: from ? 240 : 160, easing: EASE }); // over one still on its way
    }
  }
  render() {
    const { dim, foot, children } = this.props;
    return (
      <div ref={this.root}>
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
  const { writing } = useStore();
  const { open, closed, next, trouble } = page;
  const live = page.turns.find((t) => t.live);
  const hinting = open?.hinting !== undefined;
  const hint = open?.hinting || open?.hint;
  const onward = () => go(next?.page ?? "home");

  useKey("send", () => {
    if (ink()?.value.trim() || page.photos.length) return false;
    if (trouble) return void window.chiron.retry(id);
    if (closed) return void onward();
  });
  useKey("leave", () => (live || hinting ? void window.chiron.stop(id) : false));
  const last = page.turns.flatMap((t) => t.his).findLast((his) => his.mark);
  useKey("doubt", () => (last ? dispute(id, last.id) : false));

  return (
    <Scroll
      turns={page.turns.length}
      live={live?.id}
      hinting={hinting}
      dim={writing}
      foot={
        <>
          <div className="waits">
            {page.waits.map((his) => (
              <Said key={his.id} page={id} his={his} />
            ))}
          </div>
          <Box />
        </>
      }
    >
      <div className="turns">
        {page.turns.map((turn, at) => (
          <Turn key={at} page={id} turn={turn} at={at} />
        ))}
      </div>
      <section className="open">
        {open && !live && (
          <>
            {open.stamp && <div className="stamp">{open.stamp}</div>}
            <div className="q" data-k="open">
              <Prose md={open.text} />
            </div>
            {hint && <Hint md={hint} k="hint" half={hinting} />}
            {open.hinting === "" && <Dot />}
          </>
        )}
        {trouble && (
          <button
            type="button"
            className="tr"
            data-k="trouble"
            onClick={() => window.chiron.retry(id)}
          >
            <Icon of="warn" />
            <span>{trouble}</span>
          </button>
        )}
        {closed && (
          <>
            {closed.back && (
              <p className="back" data-k="back">
                <Icon of="due" />
                {closed.back}
              </p>
            )}
            <div className="nx" data-k="next">
              {next ? (
                <Card of={next} enter />
              ) : (
                <button type="button" onClick={onward}>
                  Back to Home
                  <kbd>↩</kbd>
                </button>
              )}
            </div>
          </>
        )}
      </section>
    </Scroll>
  );
}
