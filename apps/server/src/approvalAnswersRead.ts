import { APPROVAL_ANSWERS_READ, WORKFLOW_QUESTIONS_READ } from "@octant/contracts";
import { boundPrincipalIsAgent } from "./principalRouteContext";

/**
 * Whether a read carries what an approval can be answered with. An older
 * client decodes an approval strictly and refuses one holding a field it does
 * not know, so only a reader that says `reads=approval-answers` gets it, and
 * never an agent's grant, which never answers approvals. The returned URL
 * has the word taken off, so the read's own query checks see what they did
 * before.
 */
export function approvalAnswersRead(
  url: URL,
  request: Request,
): { readonly url: URL; readonly reads: boolean } {
  const words = url.searchParams.getAll("reads");
  if (words.length !== 1 || words[0] !== APPROVAL_ANSWERS_READ) return { url, reads: false };
  const plain = new URL(url);
  plain.searchParams.delete("reads");
  return { url: plain, reads: !boundPrincipalIsAgent(request) };
}

/**
 * The pending-request list's read words. Every known word may come once, in
 * any order, and an unknown or repeated word is not a read, as an older host
 * treats the whole query. The returned query has the words taken off, so the
 * thread filter is checked on what is left.
 */
export function pendingRequestReadWords(query: URLSearchParams):
  | {
      readonly rest: URLSearchParams;
      readonly approvalAnswers: boolean;
      readonly workflowQuestions: boolean;
    }
  | undefined {
  const words = query.getAll("reads");
  const known = [APPROVAL_ANSWERS_READ, WORKFLOW_QUESTIONS_READ];
  if (words.some((word) => !known.includes(word)) || new Set(words).size !== words.length)
    return undefined;
  const rest = new URLSearchParams(query);
  rest.delete("reads");
  return {
    rest,
    approvalAnswers: words.includes(APPROVAL_ANSWERS_READ),
    workflowQuestions: words.includes(WORKFLOW_QUESTIONS_READ),
  };
}

/**
 * The value as a reader that did not ask for approval answers must see it:
 * no `answers` on an approval (a Code `approval-requested` event, a Work
 * request's approval detail, a pending-requests item), no `kept` on a Work
 * request or a Code `approval-answered` event, and no `declineReason` on the
 * journaled result of a Code answer. Everything else is returned as it was.
 */
export function withoutApprovalAnswers<T>(value: T): T {
  return strip(value) as T;
}

function strip(value: unknown): unknown {
  if (Array.isArray(value)) {
    let changed = false;
    const items = value.map((item) => {
      const next = strip(item);
      if (next !== item) changed = true;
      return next;
    });
    return changed ? items : value;
  }
  if (typeof value !== "object" || value === null) return value;
  const record = value as Record<string, unknown>;
  let changed = false;
  const next: Record<string, unknown> = {};
  const approval = record["kind"] === "approval-requested" || record["kind"] === "approval";
  const answered =
    ("requestId" in record && "detail" in record) || record["kind"] === "approval-answered";
  const answerResult = record["kind"] === "provider-turn-state";
  for (const [key, field] of Object.entries(record)) {
    if (
      (approval && key === "answers") ||
      (answered && key === "kept") ||
      (answerResult && key === "declineReason")
    ) {
      changed = true;
      continue;
    }
    const stripped = strip(field);
    if (stripped !== field) changed = true;
    next[key] = stripped;
  }
  return changed ? next : value;
}
