import type { ApprovalAnswerOffers } from "@octant/contracts";

/** What a card's head can say before it stops being a line a person reads at a glance. */
const HEAD_CALL_CHARACTERS = 120;

export interface ApprovalAsk {
  /** The question in the card's head, the call in it cut to one short line. */
  readonly summary: string;
  /** The call as it would run, for the card's well; absent when the head says it all. */
  readonly command?: string;
}

/**
 * A host names the whole call an approval gates after its tool ("Bash · cd app
 * && …"), and the head and the well each take their part of it. Only a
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
  if (call === "" || (row === undefined && !long && line === call))
    return { summary: text, ...(row === undefined ? {} : { command: row }) };
  const shown = long
    ? `${characters
        .slice(0, HEAD_CALL_CHARACTERS - 1)
        .join("")
        .trimEnd()}…`
    : line;
  return { summary: `${text.slice(0, separator)} · ${shown}`, command: call };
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
