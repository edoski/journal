// The course's graph as plain maths: where each topic goes, and what lights with it. No DOM.
import type { PageId, Topic } from "../api.ts";

interface Point {
  x: number;
  y: number;
}
type Places = Map<PageId, Point>;
const clamp = (low: number, n: number, high: number) => Math.max(low, Math.min(high, n));
const index = (ts: Topic[]) => new Map(ts.map((t) => [t.page, t]));

/** How many steps each topic rests on, counting only links inside the set. */
function depths(ts: Topic[]): Map<PageId, number> {
  const by = index(ts);
  const out = new Map<PageId, number>();
  const depth = (t: Topic): number => {
    if (!out.has(t.page)) {
      out.set(t.page, 0); // a loop in the map ends here
      const under = t.needs.flatMap((n) => by.get(n) ?? []);
      out.set(t.page, Math.max(0, ...under.map((n) => depth(n) + 1)));
    }
    return out.get(t.page)!;
  };
  ts.forEach(depth);
  return out;
}

/** One arc: layers top to bottom, each topic under what it rests on. `at` is its top middle. */
export function arcLayout(ts: Topic[], width: number, height: number) {
  const deep = depths(ts);
  const most = Math.max(2, Math.floor(width / 168));
  const layers = Map.groupBy(ts, (t) => deep.get(t.page)!);
  const lines = [...layers]
    .sort(([a], [b]) => a - b)
    .flatMap(([, l]) =>
      Array.from({ length: Math.ceil(l.length / most) }, (_, i) =>
        l.slice(i * most, i * most + most),
      ),
    );
  const step = Math.min(256, width / Math.max(1, ...lines.map((l) => l.length)));
  const pitch = clamp(112, (height - 200) / lines.length, 144);
  const at: Places = new Map();
  const pull = (t: Topic) => {
    const above = t.needs.flatMap((n) => at.get(n)?.x ?? []);
    return above.length ? above.reduce((a, b) => a + b) / above.length : width / 2;
  };
  lines.forEach((line, y) => {
    const order = line.map((t) => ({ t, x: pull(t) })).sort((a, b) => a.x - b.x);
    order.forEach(({ t }, i) => {
      at.set(t.page, { x: width / 2 + (i - (line.length - 1) / 2) * step, y: y * pitch });
    });
  });
  return { at, wide: Math.min(216, step - 24), height: lines.length * pitch - 30 };
}

/** The height of one arc's line in the list beside the graph. */
export const lineHeight = (arcs: number, height: number) =>
  Math.round(clamp(34, (height - 230) / (arcs + 1), 50));

/** The whole course: a line per arc, level with its name; left to right is how much each topic
 *  rests on. Topics too many for their place stack, and that arc's line grows with them. */
export function wholeLayout(ts: Topic[], arcs: number, width: number, height: number) {
  const deep = depths(ts);
  const step = (width - 60) / (Math.max(...deep.values(), 0) + 1 || 1);
  const across = Math.max(1, Math.floor(step / 24));
  const cells = Map.groupBy(ts, (t) => `${t.arc}.${deep.get(t.page)}`);
  const down = (cell: Topic[]) => Math.ceil(cell.length / across);
  const line = lineHeight(arcs, height);
  const rows = Array.from({ length: arcs }, (_, arc) =>
    Math.max(
      line,
      ...[...cells.values()].filter((c) => c[0]!.arc === arc).map((c) => down(c) * 20 + 10),
    ),
  );
  const at: Places = new Map();
  for (const cell of cells.values()) {
    const { arc, page } = cell[0]!;
    const middle = line + rows.slice(0, arc).reduce((a, b) => a + b, 0) + rows[arc]! / 2;
    cell.forEach((t, i) => {
      at.set(t.page, {
        x: 20 + deep.get(page)! * step + (i % across) * 24,
        y: middle + (Math.floor(i / across) - (down(cell) - 1) / 2) * 20,
      });
    });
  }
  return { at, rows, height: line + rows.reduce((a, b) => a + b, 0) };
}

/** A link in the whole course. Along one line it bows over the topics it does not touch. */
export function across(a: Point, b: Point, dots: Point[]): string {
  const mid = (a.x + b.x) / 2;
  if (a.y !== b.y) return `M${a.x} ${a.y}C${mid} ${a.y} ${mid} ${b.y} ${b.x} ${b.y}`;
  const over = dots.some((p) => p.y === a.y && p.x > a.x + 1 && p.x < b.x - 1);
  return `M${a.x} ${a.y}Q${mid} ${a.y - (over ? 24 : 0)} ${b.x} ${b.y}`;
}

/** A link in one arc: it leaves under a topic's words and lands on the next dot. */
export function drop(a: Point, b: Point): string {
  const k = Math.max(18, (b.y - a.y) * 0.6);
  return `M${a.x} ${a.y}C${a.x} ${a.y + k} ${b.x} ${b.y - k} ${b.x} ${b.y}`;
}

/** Pointing at a topic lights everything it rests on, in every arc, and what it opens next. */
export function lights(ts: Topic[], page: PageId) {
  const by = index(ts);
  const under = new Set([page]);
  for (const n of under) for (const m of by.get(n)?.needs ?? []) under.add(m);
  const lit = new Set([...under, ...ts.filter((t) => t.needs.includes(page)).map((t) => t.page)]);
  return {
    topic: (p: PageId) => lit.has(p),
    link: (a: PageId, b: PageId) => a === page || (under.has(a) && under.has(b)),
  };
}
