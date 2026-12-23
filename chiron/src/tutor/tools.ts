// `reply`, which ends every turn, and what may be said in it. Field order matters: `change` and marks before the words, whether it is a hint before a new question, `next` after everything he sees.
import { z } from "zod";
import type { Ask, Event, Mark } from "../core/log.ts";
import { repair } from "./words.ts";

const result = z.enum(["right", "partial", "wrong"]);
const question = { topics: z.array(z.string()).min(1), text: z.string(), answer: z.string() };
const change = z
  .boolean()
  .describe(
    "his message asks to change a course (an exam, a topic, a note), or tells you that one has changed; an answer or a mark is not part of that",
  );
export const reply = {
  change,
  marks: z
    .array(
      z.object({
        of: z.string().describe("id of his message"),
        results: z.array(z.object({ topic: z.string(), result })).min(1),
        helped: z.boolean().optional(),
        guess: z.boolean().optional(),
        note: z.string().describe("one sentence: what he showed, or the first step that broke"),
        at: z.string().optional().describe("his exact characters where it breaks"),
        again: z.string().optional().describe("why, when changing an earlier mark"),
      }),
    )
    .describe("one per finished try; empty when he made none"), // required, so it is written, and shown, first
  say: z.string().describe("what he reads; may be empty when the question says it all"),
  hint: z.literal(true).optional().describe("say is a hint on the open question"),
  ask: z
    .object({
      ...question,
      predict: z.literal(true).optional().describe("asked before teaching: never counted"),
    })
    .optional()
    .describe("a new question; it replaces the open one"),
  taught: z.string().optional().describe("topic id, once its method has been shown"),
  done: z.literal(true).optional().describe("this topic is finished for today"),
  next: z
    .object(question)
    .optional()
    .describe("only with done: his next review question, kept until its day"),
  forget: z.array(z.string()).optional().describe("ids of answers he asked you not to count"),
};
export type Reply = Omit<z.infer<z.ZodObject<typeof reply>>, "change">;

/** As it is shown and saved: maths repaired, and nothing underlined that he did not write. */
export function clean(r: Reply, rows: readonly Event[]): Reply {
  const his = new Map(rows.flatMap((e) => (e.kind === "said" ? [[e.id, e.body.text]] : [])));
  const ask = <Q extends Pick<Ask, "text" | "answer">>(q: Q): Q => ({
    ...q,
    text: repair(q.text),
    answer: repair(q.answer),
  });
  return {
    ...r,
    marks: r.marks.map(({ at, ...m }) => ({
      ...m,
      note: repair(m.note),
      ...(at && his.get(m.of)?.includes(at) && { at }),
    })),
    say: repair(r.say),
    ...(r.ask && { ask: ask(r.ask) }),
    ...(r.next && { next: ask(r.next) }),
  };
}

/** Why these marks cannot be saved. `to`: the messages this turn answers. */
export function badMarks(marks: readonly Mark[], to: readonly string[], rows: readonly Event[]) {
  const asks = new Map<string, Ask>();
  const said = new Map<string, Event & { kind: "said" }>();
  const marked = new Set<string>();
  for (const e of rows) {
    if (e.kind === "said") said.set(e.id, e);
    if (e.kind !== "reply") continue;
    for (const m of e.body.marks ?? []) marked.add(m.of);
    if (e.body.ask) asks.set(e.id, e.body.ask);
    if (e.body.next) asks.set(`${e.id}/next`, e.body.next);
  }
  return marks.flatMap((m) => {
    const his = said.get(m.of);
    const ask = asks.get(his?.body.on ?? "");
    if (!his) return [`marks: he sent no message ${m.of}`];
    if (m.again && !marked.has(m.of)) return [`marks: ${m.of} has no earlier mark to change`];
    if (!m.again && !to.includes(m.of))
      return [`marks: ${m.of} is not new. To change its mark, say why in \`again\``];
    if (!ask) return [`marks: no question was open when he wrote ${m.of}, so leave it out`];
    return m.results
      .filter((r) => !ask.topics.includes(r.topic))
      .map((r) => `marks: the question ${m.of} answers is about ${ask.topics}, not ${r.topic}`);
  });
}

/** Why this reply cannot be saved, in words the tutor can act on. */
export function refusals(
  r: Reply,
  to: readonly string[],
  rows: readonly Event[],
  topics: ReadonlySet<string>,
): string[] {
  const bad = badMarks(r.marks, to, rows);
  for (const [name, q] of [["ask", r.ask] as const, ["next", r.next] as const]) {
    if (!q) continue;
    if (!q.text.trim()) bad.push(`${name}.text is empty`);
    if (!q.answer.trim()) bad.push(`${name}.answer is empty: commit your full solution`);
    for (const t of q.topics) if (!topics.has(t)) bad.push(`${name}.topics: no topic ${t}`);
  }
  if (r.taught && !topics.has(r.taught)) bad.push(`taught: no topic ${r.taught}`);
  for (const id of r.forget ?? [])
    if (!rows.some((e) => e.kind === "said" && e.id === id))
      bad.push(`forget: he sent no message ${id}`);
  if (r.done && r.ask) bad.push("done closes the topic, so it cannot come with ask");
  if (!r.say.trim() && !r.ask) bad.push("say and ask are both empty, so he would see nothing");
  return bad;
}

/** Without a question: Home, and a course's own page. */
export const line = {
  change,
  say: z.string().describe("one short line; may be empty after a change"),
};

const DONE =
  "moves|moved|changed|updated|added|removed|dropped|deleted|merged|combined|renamed|reordered|swapped|recorded|saved|noted|marked|undone|reverted|restored";
const DO = "set|put|move|change|add|remove|drop|merge|rename|hide|note|record|mark";
/** Unless the same sentence has denied it first, or asks. */
const CLAIM = new RegExp(
  `^(?:(?!\\b(?:not?|nothing|never|cannot|if|once|until|which|what)\\b|n[’']t\\b).)*?(?:${[
    `\\b(?:${DONE})\\b`,
    "(?:\\b(?:is|are)|[’']s)\\b(?!.*\\bdue\\b).*\\bnow[.!]*\\s*$",
    "\\bnow (?:on|in|out|has|needs|covers)\\b",
    "(?:\\b(?:has|have)|[’']s) been (?:hidden|set|put|left|taken)\\b",
    "\\bI(?:[’']ve| have) (?:now |just )?(?:hidden|set|put|left|taken)\\b",
    `\\bI(?:[’']ll| will) (?:now )?(?:${DO})\\b`,
    "^\\s*(?:set|confirmed|done|all set|got it|passed)\\b",
  ].join("|")}).*(?<!\\?\\s*)$`,
  "is",
);
/** The tutor's words without any that say a course was changed: only the app says that, from what it saved. */
export const unclaimed = (say: string) =>
  say.replace(/[^.!?\n]+[.!?]*\s*/g, (s) => (CLAIM.test(s) ? "" : s)).trim();
