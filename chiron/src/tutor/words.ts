// The reply while it is still being written: what may be shown of it, in whole sentences.
import type { Ask, Mark } from "../core/log.ts";

const KNOWN = new Set(
  `alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi rho sigma tau
  upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega
  begin end left right middle big Big bigg Bigg bigl bigr Bigl Bigr frac dfrac tfrac binom sqrt sum prod int iint oint lim
  limsup liminf sup inf max min arg argmax argmin det dim ker deg gcd exp log ln sin cos tan sec csc cot arcsin arccos
  arctan sinh cosh tanh Pr bmod pmod mod operatorname
  mathbb mathbf mathcal mathfrak mathit mathrm mathsf mathscr boldsymbol bm text textbf textit textrm hat widehat bar
  overline underline tilde widetilde vec dot ddot overbrace underbrace overset underset stackrel xrightarrow substack
  cdot cdots ldots dots vdots ddots times div pm mp ast star circ bullet oplus otimes odot wedge vee cap cup bigcap bigcup
  setminus subset subseteq supset supseteq in notin ni emptyset varnothing forall exists nexists neg not land lor to
  mapsto gets rightarrow leftarrow Rightarrow Leftarrow leftrightarrow Leftrightarrow longrightarrow Longrightarrow iff
  implies impliedby infty partial nabla le leq ge geq ne neq lt gt ll gg equiv sim simeq approx cong propto perp parallel
  mid nmid vert Vert lVert rVert lvert rvert langle rangle lfloor rfloor lceil rceil quad qquad prime top bot ell Re Im
  aleph hbar square Box blacksquare therefore because colon phantom hline tag boxed`.split(/\s+/),
);

/**
 * Now and then the model doubles every backslash. In a matrix a double one is right (`1 \\ c_2`), so only what cannot
 * be a new row is halved: a known command, and a bracket or space outside an environment.
 */
export function repair(text: string): string {
  let depth = 0;
  return text.replace(/(\\+)([a-zA-Z]+|[()[\]{},;!|])?/g, (whole, slashes: string, after = "") => {
    const doubled =
      slashes.length > 2 || (/^[a-zA-Z]/.test(after) ? KNOWN.has(after) : after && !depth);
    if (after === "begin") depth++;
    if (after === "end") depth--;
    return slashes.length % 2 || !doubled ? whole : slashes.slice(slashes.length / 2) + after;
  });
}

/** Every text with its maths repaired, but for `at`: his own characters stay as he wrote them. */
const texts = (key: string, v: unknown) => (typeof v === "string" && key !== "at" ? repair(v) : v);
export const mended = <T>(x: T): T => JSON.parse(JSON.stringify(x), texts);

/** Whole sentences only, and never half a formula. */
export function sentences(text: string): string {
  const stops =
    /\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\\[([]|(?<!(?:^|\n)\s*\d+|\b(?:e\.g|i\.e|cf|pp?|Eq|Fig|Thm|Def|Ex))[.!?…][*_)"”’]*(?=\s)|\n(?=\s*[^\s\\])/g;
  let end = 0;
  for (const m of text.matchAll(stops)) {
    if (m[0] === "\\(" || m[0] === "\\[") break;
    if (!m[0].startsWith("\\(")) end = m.index + m[0].length;
  }
  return text.slice(0, end).trimEnd();
}

export interface Shown {
  change?: boolean; // he asked for one: outside the lessons it comes before the words
  marks: Mark[]; // only once the whole list is written
  say: string;
  hint?: true;
  ask?: Ask; // its answer is always empty
}
const HALF = "\uE000"; // ends a text that is still being written
/** What he may see of a reply so far; nothing when it stops between two values. `next` and every answer stay here. */
export function shown(json: string): Shown | undefined {
  let close = "";
  let inside = false;
  for (const [c] of json.matchAll(/\\.|["{}[\]]/gs))
    if (c === '"') inside = !inside;
    else if (!inside) close = c === "{" ? `}${close}` : c === "[" ? `]${close}` : close.slice(1);
  let half: Partial<Omit<Shown, "ask">> & { ask?: Partial<Ask> };
  try {
    half = JSON.parse(json + (inside ? `${HALF}"` : "") + close, (key, v) =>
      typeof v === "string" && v.endsWith(HALF) ? sentences(repair(v.slice(0, -1))) : texts(key, v),
    );
  } catch {
    return undefined;
  }
  const { change, marks, say = "", hint, ask } = half;
  return {
    marks: Object.keys(half).at(-1) === "marks" ? [] : (marks ?? []), // Claude may send null for none
    say,
    ...(change && { change }),
    ...(hint && { hint }),
    ...(ask?.text && { ask: { topics: ask.topics ?? [], text: ask.text, answer: "" } }),
  };
}
