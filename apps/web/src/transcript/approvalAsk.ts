import type { ApprovalAnswerOffers } from "@octant/contracts";
import { toolDisplayName, toolKind } from "@octant/domain/tool-kinds";

/** What a card's head can say before it stops being a line a person reads at a glance. */
const HEAD_CALL_CHARACTERS = 120;

export interface ApprovalAsk {
  /** The ask on one line, the call in it cut short: for a list, or the folded card. */
  readonly summary: string;
  /**
   * What the card's head asks in words, where the well under it holds the call:
   * the call stands on the card once. Absent where `summary` is the question.
   */
  readonly question?: string;
  /** The call as it would run, for the card's well; absent when the head says it all. */
  readonly command?: string;
}

/**
 * A host names the whole call an approval gates after its tool ("Bash · cd app
 * && …"): the head asks about it in words, and the well holds it whole. Only a
 * runtime's own call is worded that way, and those are the asks a denial may
 * give a reason to; every other ask is a sentence and stays one. `row` is the
 * line the call's own step shows, cut and folded for a list; it stands in for
 * the call where the host's sentence names none.
 */
export function approvalAsk(
  text: string,
  answers: ApprovalAnswerOffers | undefined,
  row?: string,
): ApprovalAsk {
  const separator = answers?.reason === true ? text.indexOf(" · ") : -1;
  const call = separator < 0 ? "" : text.slice(separator + 3).trim();
  const line = call.replace(/\s+/g, " ");
  const characters = Array.from(line);
  const long = characters.length > HEAD_CALL_CHARACTERS;
  if (call === "") {
    // Octant's own ask may put a question on its first line and what the
    // question covers on the lines under it: those stand in the well, whole.
    const [asked = "", ...under] = text.split("\n");
    const covered = under.join("\n").trim();
    return asked.trimEnd().endsWith("?") && covered !== ""
      ? { summary: asked.trimEnd(), question: asked.trimEnd(), command: covered }
      : { summary: text, ...(row === undefined ? {} : { command: row }) };
  }
  const shown = long
    ? `${characters
        .slice(0, HEAD_CALL_CHARACTERS - 1)
        .join("")
        .trimEnd()}…`
    : line;
  const said = text.slice(0, separator);
  return { summary: `${said} · ${shown}`, question: callQuestion(said, line), command: call };
}

const OUTSIDE = " outside the sandbox";

/**
 * The question for a call whose text stands in the card's well. `said` is what
 * the host put before the call: the tool's name, after any sentence of its own
 * (where the call runs, how long a yes lasts), or the agent's own title for it.
 * A title says more than a tool's name, so it stays; so does every fact the
 * well does not hold.
 */
function callQuestion(said: string, call: string): string {
  const [, before = "", name = said] = /^(.*[.]\s)?(.+)$/s.exec(said) ?? [];
  const outside = name.endsWith(OUTSIDE);
  const tool = outside ? name.slice(0, -OUTSIDE.length) : name;
  // Several words are a title an agent wrote; a tool's name is one, or "File change".
  if (/\s/.test(tool) && tool.toLowerCase() !== "file change") return said;
  const files = / and \d+ more$|, /.test(call) ? "these files" : "this file";
  const act = ((): string => {
    if (/^delete/i.test(tool)) return `Delete ${files}`;
    if (/^move/i.test(tool)) return `Move ${files}`;
    switch (toolKind(tool)) {
      case "command":
        return "Run this command";
      case "edit":
        return `Change ${files}`;
      case "read":
        return `Read ${files}`;
      case "search":
        return "Search the files";
      case "web":
        return "Use the web";
      case "agent":
        return "Start an agent";
      default:
        return `Use ${toolDisplayName(tool)}`;
    }
  })();
  return `${before}${act}${outside ? OUTSIDE : ""}?`;
}

/**
 * Several questions asked at once, in words a person can answer: the first one
 * whole, and how many follow. The host's own text for a set is its headers.
 */
export function questionnaireAsk(
  questions: ReadonlyArray<{ readonly prompt: string }>,
): string | undefined {
  const first = questions[0];
  if (first === undefined) return undefined;
  const more = questions.length - 1;
  return more === 0 ? first.prompt : `${first.prompt} (+${String(more)} more)`;
}

/** A waiting request on one line: a notification, a sidebar card or a list shows no whole call. */
export function askLine(request: {
  readonly kind: string;
  readonly text: string;
  readonly answers?: ApprovalAnswerOffers | undefined;
  readonly questionnaire?:
    | { readonly questions: ReadonlyArray<{ readonly prompt: string }> }
    | undefined;
}): string {
  if (request.kind === "approval") return approvalAsk(request.text, request.answers).summary;
  return questionnaireAsk(request.questionnaire?.questions ?? []) ?? request.text;
}
