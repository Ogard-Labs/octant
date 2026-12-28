import type { CodeProjectPullRequestRow } from "@octant/contracts";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { CheckoutThreadFollowUp } from "@octant/contracts/code-operations";
import type { AggregateVersion, UtcTimestamp } from "@octant/contracts/events";

/**
 * Pure follow-up policy for checkout threads. It mirrors the normalized chat/Work
 * `ThreadFollowUp` behavior for the {@link CheckoutThreadFollowUp} aggregate: the
 * marker is a durable user obligation that opens automatically or manually, is
 * evaluated on an edge (not a level), and clears only through an explicit
 * completion. Keeping it isolated from the chat-branded policy avoids widening
 * the chat aggregate's branded types while preserving identical semantics.
 */

export type CodeFollowUpPolicyRejectionCode =
  | "stale-version"
  | "invalid-reason"
  | "follow-up-already-closed"
  | "invalid-acknowledgement";

export class CodeFollowUpPolicyRejected extends Error {
  override readonly name = "CodeFollowUpPolicyRejected";

  constructor(
    readonly code: CodeFollowUpPolicyRejectionCode,
    message: string,
  ) {
    super(message);
  }
}

function reject(code: CodeFollowUpPolicyRejectionCode, message: string): never {
  throw new CodeFollowUpPolicyRejected(code, message);
}

export interface CodeFollowUpTrigger {
  readonly sequence: number;
  readonly reason: string;
  readonly origin: "manual" | "automatic";
  readonly triggeredAt: UtcTimestamp;
}

function normalizeReason(reason: string): string {
  const normalized = reason.trim();
  if (normalized.length === 0) {
    reject("invalid-reason", "Follow-up reason cannot be empty");
  }
  return normalized;
}

/**
 * Applies one edge trigger to the current follow-up state.
 *
 * - No prior marker: open it at the trigger sequence.
 * - Completed marker: reopen only when the trigger sequence is strictly newer
 *   than the acknowledged sequence (a newer actionable trigger reopens exactly
 *   once; a previously acknowledged sequence never does).
 * - Open marker: adopt the newer reason/origin only when the sequence advances.
 *
 * Viewing a thread, ordinary activity, or a duplicate/older/replayed trigger all
 * return the current state unchanged, so the marker never silently clears.
 */
export function evaluateCodeFollowUpTrigger(
  threadId: ThreadId,
  current: CheckoutThreadFollowUp | undefined,
  trigger: CodeFollowUpTrigger,
): CheckoutThreadFollowUp {
  const reason = normalizeReason(trigger.reason);

  if (current === undefined) {
    return {
      threadId,
      state: "open",
      origin: trigger.origin,
      reason,
      triggerSequence: trigger.sequence,
      acknowledgedThroughSequence: 0,
      createdAt: trigger.triggeredAt,
    } as CheckoutThreadFollowUp;
  }

  if (current.state === "completed" && trigger.sequence > current.acknowledgedThroughSequence) {
    const { completedAt: _completedAt, ...rest } = current;
    return {
      ...rest,
      state: "open",
      origin: trigger.origin,
      reason,
      triggerSequence: trigger.sequence,
    } as CheckoutThreadFollowUp;
  }

  if (current.state === "open" && trigger.sequence > current.triggerSequence) {
    return {
      ...current,
      origin: trigger.origin,
      reason,
      triggerSequence: trigger.sequence,
    } as CheckoutThreadFollowUp;
  }

  return current;
}

export interface CompleteCodeFollowUpInput {
  readonly expectedVersion: AggregateVersion;
  readonly acknowledgedThroughSequence: number;
  readonly completedAt: UtcTimestamp;
}

/**
 * Acknowledges the current follow-up obligation. The acknowledgement must match
 * the open marker's current trigger sequence and exceed the previously
 * acknowledged sequence; completing never alters work-item status.
 */
export function completeCodeFollowUp(
  currentVersion: AggregateVersion,
  followUp: CheckoutThreadFollowUp,
  input: CompleteCodeFollowUpInput,
): CheckoutThreadFollowUp {
  if (currentVersion !== input.expectedVersion) {
    reject("stale-version", `Expected version ${input.expectedVersion}, got ${currentVersion}`);
  }

  if (followUp.state !== "open") {
    reject("follow-up-already-closed", "Follow-up is already completed");
  }

  if (
    input.acknowledgedThroughSequence !== followUp.triggerSequence ||
    input.acknowledgedThroughSequence <= followUp.acknowledgedThroughSequence
  ) {
    reject(
      "invalid-acknowledgement",
      "Acknowledged sequence must match the current trigger and exceed the previous acknowledgement",
    );
  }

  return {
    ...followUp,
    state: "completed",
    acknowledgedThroughSequence: input.acknowledgedThroughSequence,
    completedAt: input.completedAt,
  } as CheckoutThreadFollowUp;
}

/**
 * The last definitively observed checks summary for one linked pull request on
 * one owning thread. `unknown` is deliberately not representable: an unknown
 * observation says the snapshot lost sight of the checks, not that they
 * changed, so it never advances this state.
 */
export type LinkedPullRequestDefinitiveChecks = "pending" | "passing" | "failing";

export interface FailingChecksFollowUpTrigger {
  readonly threadId: ThreadId;
  readonly reason: string;
  readonly origin: "automatic";
  /**
   * Opaque identity of the (thread, pull request) pair whose edge produced
   * this trigger. A caller that fails to persist the trigger restores this
   * key's previous entry in `lastDefinitiveChecks` so the edge re-fires on the
   * next observation instead of being lost.
   */
  readonly observationKey: string;
}

function linkedPullRequestChecksKey(threadId: string, row: CodeProjectPullRequestRow): string {
  if (row.linkId !== undefined) return `${threadId}|link:${String(row.linkId)}`;
  return `${threadId}|${String(row.projectId)}:${row.repositoryOwner.toLowerCase()}/${row.repositoryName.toLowerCase()}:${row.number}`;
}

/**
 * Edge detection for "a linked pull request's checks started failing", fed by
 * successive read-only snapshot observations. A trigger fires per owning
 * thread when a pull request's checks are observed `failing` and the pair's
 * last definitive state was anything else (including never observed, so a
 * first observation of `unknown → failing` and a pull request already failing
 * when its thread link first appears both count). Re-observing the same
 * failing state, non-failing checks, unlinked pull requests, a thread that
 * only read the pull request, and `unknown` observations never trigger. The returned map is the caller's next
 * `lastDefinitiveChecks`; it is process-local by design, matching the snapshot
 * it observes.
 */
export function deriveFailingChecksFollowUpTriggers(input: {
  readonly rows: ReadonlyArray<CodeProjectPullRequestRow>;
  readonly lastDefinitiveChecks: ReadonlyMap<string, LinkedPullRequestDefinitiveChecks>;
}): {
  readonly triggers: ReadonlyArray<FailingChecksFollowUpTrigger>;
  readonly lastDefinitiveChecks: ReadonlyMap<string, LinkedPullRequestDefinitiveChecks>;
} {
  const next = new Map(input.lastDefinitiveChecks);
  const triggers: FailingChecksFollowUpTrigger[] = [];
  for (const row of input.rows) {
    if (row.checks === "unknown") continue;
    for (const linked of row.linkedThreads) {
      // A thread that only read the pull request does not own its checks.
      if (linked.viewedOnly === true) continue;
      const key = linkedPullRequestChecksKey(String(linked.threadId), row);
      if (row.checks === "failing" && next.get(key) !== "failing") {
        triggers.push({
          threadId: linked.threadId,
          origin: "automatic",
          reason: failingChecksFollowUpReason(row),
          observationKey: key,
        });
      }
      next.set(key, row.checks);
    }
  }
  return { triggers, lastDefinitiveChecks: next };
}

/** The reason an automatic follow-up uses when a linked pull request's checks fail. */
export function failingChecksFollowUpReason(input: {
  readonly number: number;
  readonly title: string;
}): string {
  return `CI is failing on PR #${input.number}: ${input.title}`;
}

/**
 * The draft a person sends to start a fix. It reuses the follow-up reason and
 * adds the check, the branch, and the repository. The pull-request list names a
 * failing check but carries no failure text, so the draft quotes none. It does
 * not start a turn. On GitLab #12 is an issue, so a merge request's draft names
 * it "merge request !12" instead.
 */
export function buildCiFailureFollowUpDraft(input: {
  readonly forge?: "gitlab" | undefined;
  readonly number: number;
  readonly title: string;
  readonly checkName: string;
  readonly branch: string;
  readonly repository: string;
}): string {
  return [
    input.forge === "gitlab"
      ? `CI is failing on merge request !${input.number}: ${input.title}`
      : failingChecksFollowUpReason(input),
    "",
    `Check: ${input.checkName}`,
    `Branch: ${input.branch}`,
    `Repository: ${input.repository}`,
  ].join("\n");
}
