import { Schema } from "effect";
import { MAX_THREAD_MESSAGE_STEERED_BODY_CHARACTERS } from "./threadMessageSteering";

/**
 * The query word a reader sends (`reads=approval-answers`) to say it shows
 * what an approval can be answered with. An older client decodes an approval
 * strictly and would refuse it with a field it does not know, so the host
 * sends `answers` (and a Work request's `kept`) only to a reader that asks.
 * A query, not a header: a paired device's forwarding refuses a header it
 * does not list.
 */
export const APPROVAL_ANSWERS_READ = "approval-answers";

/**
 * What a provider runtime's tool-call approval can be answered with beyond
 * Deny and Approve: a decline reason the agent receives (`reason`), and Allow
 * for this session (`session`), offered beside Allow once or, with `only`, as
 * the one answer that proceeds because the agent offers no one-call allow.
 */
export const ApprovalAnswerOffers = Schema.Struct({
  reason: Schema.optional(Schema.Literal(true)),
  session: Schema.optional(Schema.Literals(["offered", "only"])),
});
export type ApprovalAnswerOffers = typeof ApprovalAnswerOffers.Type;

/**
 * Why the person declined, sent with the denial. As long as an ordinary
 * message may be: it is journaled as a message on the asking turn, so it
 * keeps that message's bound.
 */
export const ApprovalDeclineReason = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(MAX_THREAD_MESSAGE_STEERED_BODY_CHARACTERS),
);
export type ApprovalDeclineReason = typeof ApprovalDeclineReason.Type;

/**
 * Whether the runtime took the reason with its denial. `not-delivered` means
 * the answering client sends it as its next message instead.
 */
export const ApprovalDeclineReasonOutcome = Schema.Literals(["delivered", "not-delivered"]);
export type ApprovalDeclineReasonOutcome = typeof ApprovalDeclineReasonOutcome.Type;
