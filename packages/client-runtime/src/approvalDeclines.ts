/** An approval card the thread shows, as a message sent now declines it. */
export interface WaitingApproval {
  readonly id: string;
  /** The ask takes a reason with its denial (`answers.reason`). */
  readonly takesReason: boolean;
}

/**
 * What declining one approval did: refused (`false`), or denied with the
 * reason taken by the agent's runtime (`delivered`) or not (`not-delivered`,
 * also a denial that carried no reason).
 */
export type ApprovalDecline = false | "delivered" | "not-delivered";

/**
 * What a message sent now did to the approvals its thread showed:
 * - `none`: nothing waited, so the message is sent as usual;
 * - `declined`: every one was denied and no runtime took the message as its
 *   reason, so the message is sent after the declines, once;
 * - `delivered`: the first ask that takes a reason took the message, and the
 *   host journaled it on the asking turn, so it is not sent again;
 * - `refused`: a denial was refused or a new approval arrived meanwhile, so
 *   nothing is sent and the message stays in the composer.
 */
export type WaitingApprovalsDeclined = "none" | "declined" | "delivered" | "refused";

/**
 * A message sent now declines every approval card its thread shows, each
 * through its own Deny and its own route, as the person would one by one. The
 * first ask whose runtime takes a reason gets the message as its reason. A
 * message with attachments or added context passes no reason: the reason is
 * text only, so that message is sent whole after the declines.
 *
 * A message the agent already took as a reason is done even if a later
 * denial is refused or another approval arrives: sending it again would
 * repeat it to the agent.
 */
export async function declineWaitingApprovals(input: {
  /**
   * The approvals the thread shows now; read again after the declines. A
   * read that fails is taken as no approval found, so the message goes as it
   * did before approvals were declined.
   */
  readonly waiting: () => ReadonlyArray<WaitingApproval> | Promise<ReadonlyArray<WaitingApproval>>;
  /** The message's text, or undefined when it carries more than text. */
  readonly reason: string | undefined;
  readonly decline: (
    approval: WaitingApproval,
    reason: string | undefined,
  ) => Promise<ApprovalDecline>;
}): Promise<WaitingApprovalsDeclined> {
  let shown: ReadonlyArray<WaitingApproval>;
  try {
    shown = await input.waiting();
  } catch {
    return "none";
  }
  if (shown.length === 0) return "none";
  // The host decodes a reason as trimmed text and refuses a padded one, so a
  // message ending in a space or a new line would decline nothing.
  const trimmed = input.reason?.trim();
  const reason = trimmed === "" ? undefined : trimmed;
  const reasonFor = reason === undefined ? undefined : shown.find((ask) => ask.takesReason)?.id;
  let delivered = false;
  for (const approval of shown) {
    let outcome: ApprovalDecline;
    try {
      outcome = await input.decline(approval, approval.id === reasonFor ? reason : undefined);
    } catch {
      outcome = false;
    }
    if (outcome === false) return delivered ? "delivered" : "refused";
    if (outcome === "delivered" && approval.id === reasonFor) delivered = true;
  }
  if (delivered) return "delivered";
  const declined = new Set(shown.map((approval) => approval.id));
  let after: ReadonlyArray<WaitingApproval>;
  try {
    after = await input.waiting();
  } catch {
    after = [];
  }
  return after.some((approval) => !declined.has(approval.id)) ? "refused" : "declined";
}

/**
 * A queued message's text when it is text alone, the only kind a runtime can
 * take as a decline reason; undefined when it carries attachments, mentions,
 * selections or any other context.
 */
export function textOnlyPrompt(payload: Readonly<Record<string, unknown>>): string | undefined {
  for (const [key, value] of Object.entries(payload)) {
    if (key === "mode" || key === "prompt" || key === "typedByPerson") continue;
    if (value === undefined || (Array.isArray(value) && value.length === 0)) continue;
    return undefined;
  }
  return typeof payload["prompt"] === "string" ? payload["prompt"] : undefined;
}
