import { inEnglish, type Say } from "./say";
import { subagentRoleWord, subagentStatusWord } from "./subagentWords";

/**
 * What the host wrote into a parent thread when a delegated subagent ended.
 *
 * The host composes that turn's input as plain text (see the delivery prompt in
 * `apps/server/src/agentRun/agentResultDeliveryPrompt.ts`) so the parent agent
 * can read it. A person reads the same turn in the transcript, and the card
 * built from this parse shows what the text says in the words the interface
 * uses elsewhere for a subagent: a role, a model, a result, and ids behind a
 * disclosure.
 *
 * An agent the person started from a side task the thread offered delivers the
 * same way under its own headings, so the parent agent knows it did not
 * delegate that run itself; its task begins with the side task's title.
 *
 * A block this parser cannot read stays a `raw` block, so a change to the
 * delivery wording degrades to showing the text rather than hiding it.
 */
export type ChildResultBlock =
  | {
      readonly kind: "result";
      /** `finished` carries a reply; `ended` stopped without one. */
      readonly outcome: "finished" | "ended";
      /**
       * `side-task`: the person started the agent from a side task the thread
       * offered, rather than the thread's agent delegating it.
       */
      readonly source: "delegated" | "side-task";
      /**
       * The side task's title, when the run's task begins with it on its own
       * line followed by a blank line, as a side-task agent's task does.
       */
      readonly sideTaskTitle: string | undefined;
      readonly role: string;
      readonly providerInstanceId: string;
      readonly modelId: string;
      readonly runId: string;
      readonly generation: string;
      readonly task: string;
      /** How an ended subagent stopped (`failed`, `cancelled`); absent when it finished. */
      readonly status: string | undefined;
      /** The reply, or why the subagent stopped. Absent when none was kept. */
      readonly text: string | undefined;
      readonly truncated: boolean;
    }
  | { readonly kind: "raw"; readonly text: string };

export const CHILD_RESULT_FINISHED_HEADING = "A subagent you delegated has finished.";
export const CHILD_RESULT_ENDED_HEADING = "A subagent you delegated ended without completing.";
export const SIDE_TASK_RESULT_FINISHED_HEADING =
  "An agent the person started from a side task you offered has finished.";
export const SIDE_TASK_RESULT_ENDED_HEADING =
  "An agent the person started from a side task you offered ended without completing.";
const HEADINGS: ReadonlyArray<{
  readonly text: string;
  readonly outcome: "finished" | "ended";
  readonly source: "delegated" | "side-task";
}> = [
  { text: CHILD_RESULT_FINISHED_HEADING, outcome: "finished", source: "delegated" },
  { text: CHILD_RESULT_ENDED_HEADING, outcome: "ended", source: "delegated" },
  { text: SIDE_TASK_RESULT_FINISHED_HEADING, outcome: "finished", source: "side-task" },
  { text: SIDE_TASK_RESULT_ENDED_HEADING, outcome: "ended", source: "side-task" },
];
/** A batch with only delegated runs, and one where at least one came from a side task. */
const BATCH_HEADING = /^\d+ (?:delegated subagents|agents of this thread) have finished\./;
/** The longest title a side task carries, so a prompt's own first line is not taken for one. */
const MAX_SIDE_TASK_TITLE_CHARACTERS = 80;
const BATCH_SEPARATOR = "\n\n--- Child result ---\n";
const TRUNCATED_REPLY = "\n(the reply was truncated)";
const UNAVAILABLE_REPLY = "(the reply is unavailable)";

/** Whether this turn text is a delivery the host composed for a subagent result. */
export function isChildResultDelivery(text: string): boolean {
  return (
    HEADINGS.some((heading) => text.startsWith(heading.text)) ||
    (BATCH_HEADING.test(text) && text.includes(BATCH_SEPARATOR))
  );
}

/** The result blocks in a delivery's text, or none when it is not a delivery. */
export function parseChildResultDelivery(text: string): ReadonlyArray<ChildResultBlock> {
  if (!isChildResultDelivery(text)) return [];
  if (BATCH_HEADING.test(text)) {
    return text
      .split(BATCH_SEPARATOR)
      .slice(1)
      .map((part) => parseBlock(part));
  }
  return [parseBlock(text)];
}

/**
 * One delivered result's heading: "Research agent finished", "Review agent
 * failed", or "Agent result" for a block that could not be read.
 */
export function childResultTitle(block: ChildResultBlock, say: Say = inEnglish): string {
  if (block.kind === "raw") return say`Agent result`;
  const state =
    block.outcome === "finished"
      ? "finished"
      : subagentStatusWord(block.status ?? "failed").toLowerCase();
  return say`${subagentRoleWord(block.role)} agent ${state}`;
}

/**
 * A side-task agent's task is the offer's title, a blank line and the prompt,
 * or the prompt alone when both did not fit. The delivery does not say which,
 * so a short one-line first paragraph is read as the title: a prompt sent
 * alone that opens with one shows that line where the title would be.
 */
function sideTaskTitle(task: string): string | undefined {
  const end = task.indexOf("\n\n");
  if (end <= 0) return undefined;
  const title = task.slice(0, end).trim();
  return title.length === 0 || title.length > MAX_SIDE_TASK_TITLE_CHARACTERS || title.includes("\n")
    ? undefined
    : title;
}

const SUBAGENT_LINE = "Subagent: ";

/**
 * The first "Subagent: <role> (<provider>/<model>)" line. It is read by
 * position, since a pattern over a long line can take quadratic time.
 */
function subagentLine(
  text: string,
):
  | { readonly role: string; readonly providerInstanceId: string; readonly modelId: string }
  | undefined {
  for (const line of text.split("\n")) {
    if (!line.startsWith(SUBAGENT_LINE) || !line.endsWith(")")) continue;
    // The role holds at least one character, and the model no slash.
    const open = line.indexOf(" (", SUBAGENT_LINE.length + 1);
    const slash = line.lastIndexOf("/");
    if (open < 0 || slash < open + 2) continue;
    return {
      role: line.slice(SUBAGENT_LINE.length, open),
      providerInstanceId: line.slice(open + 2, slash),
      modelId: line.slice(slash + 1, -1),
    };
  }
  return undefined;
}

function parseBlock(text: string): ChildResultBlock {
  const heading = HEADINGS.find((candidate) => text.startsWith(candidate.text));
  const subagent = subagentLine(text);
  const run = /^Run: (\S+) \(generation (\d+)\)$/m.exec(text);
  const taskStart = text.indexOf("\nTask: ");
  if (heading === undefined || subagent === undefined || run === null || taskStart < 0) {
    return { kind: "raw", text };
  }
  const afterTask = text.slice(taskStart + "\nTask: ".length);
  const outcomeAt = afterTask.search(/\n\n(?:Result:\n|Outcome: )/);
  if (outcomeAt < 0) return { kind: "raw", text };
  const task = afterTask.slice(0, outcomeAt);
  const outcome = afterTask.slice(outcomeAt + 2);
  const { role, providerInstanceId, modelId } = subagent;
  const [, runId = "", generation = ""] = run;
  const base = {
    kind: "result" as const,
    outcome: heading.outcome,
    source: heading.source,
    sideTaskTitle: heading.source === "side-task" ? sideTaskTitle(task) : undefined,
    role,
    task,
    runId,
    generation,
  };
  if (outcome.startsWith("Result:\n")) {
    let reply = outcome.slice("Result:\n".length);
    const truncated = reply.endsWith(TRUNCATED_REPLY);
    if (truncated) reply = reply.slice(0, -TRUNCATED_REPLY.length);
    return {
      ...base,
      providerInstanceId,
      modelId,
      status: undefined,
      text: reply === UNAVAILABLE_REPLY || reply.length === 0 ? undefined : reply,
      truncated,
    };
  }
  // "Outcome: failed — <reason>": the status word is the card's own state, so
  // only what follows it is the reason a person reads.
  const stopped = /^Outcome: ([^—\n]+?)(?: — (.*))?$/s.exec(outcome);
  const reason = stopped?.[2];
  return {
    ...base,
    providerInstanceId,
    modelId,
    status: stopped?.[1],
    text: reason === undefined || reason === "no detail was recorded" ? undefined : reason,
    truncated: false,
  };
}
