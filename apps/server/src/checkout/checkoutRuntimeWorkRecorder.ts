import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import { createHash } from "node:crypto";
import {
  decodeCodeRuntimeWork,
  decodeCodeRuntimeWorkId,
  type CheckoutRuntimeWork,
  type CheckoutRuntimeWorkId,
  type CheckoutRuntimeWorkKind,
  type CheckoutRuntimeRemoteStep,
  type CheckoutRuntimeWorkState,
  type CodeOperationCommand,
  type CodeOperationResult,
  type CodeOperationId,
  type CodeTerminalId,
  type CodeTestRunId,
  type CodeGitOperationId,
  type ThreadId,
  type EventActor,
} from "@octant/contracts";
import type { Journal } from "../persistence/journal";

export const CHECKOUT_RUNTIME_WORK_UPDATED = "thread.checkout.runtime-work-updated@1";

type JournalPort = {
  readonly append: (...args: Parameters<Journal["append"]>) => unknown;
};

export interface CheckoutRuntimeWorkRecorderOptions {
  readonly journal: JournalPort;
  readonly readVersion: (id: CheckoutRuntimeWorkId) => number;
  readonly uuid: () => string;
  readonly clock: () => string;
  readonly actor: typeof EventActor.Type;
}

/**
 * The id of the unit of work itself — a provider turn's operation id, a
 * terminal id, a test-run id, a Git operation id. A runtime work record is that
 * unit seen from the board, so it carries the unit's own identity rather than a
 * second one nothing else can join on.
 */
export type CheckoutRuntimeWorkUnitId =
  | CodeOperationId
  | CodeTerminalId
  | CodeTestRunId
  | CodeGitOperationId;

export type CheckoutRuntimeWorkRecordFailureKind = "invalid-runtime-work" | "journal-unavailable";

export type CheckoutRuntimeWorkRecordOutcome =
  | { readonly status: "recorded" }
  | { readonly status: "unchanged" }
  | { readonly status: "not-owned" }
  | { readonly status: "failed"; readonly kind: CheckoutRuntimeWorkRecordFailureKind };

export type CheckoutRuntimeWorkRecordFailure = Extract<
  CheckoutRuntimeWorkRecordOutcome,
  { readonly status: "failed" }
>;

export interface CheckoutRuntimeWorkPlan {
  readonly id: CheckoutRuntimeWorkUnitId;
  readonly kind: CheckoutRuntimeWorkKind;
  readonly starts: boolean;
  readonly reachesNetwork: boolean;
  /** What the work does on a remote, recorded so a lost outcome can be settled later. */
  readonly remoteStep?: CheckoutRuntimeRemoteStep;
}

/**
 * Appends one `thread.checkout.runtime-work-updated@1` record per unit of runtime work, so
 * the Code board can tell what a thread is doing and what it owes the person
 * looking at it.
 *
 * A record opens `running` when the work starts and closes on its terminal
 * state. A terminal can reopen with the same identity after it exits or the
 * host restarts. The unit's own id is the aggregate id, which is what lets a
 * later state land on the record its work opened rather than on a fresh row.
 *
 * Aggregate versions are counted in memory because this process is the only
 * writer while the work is live. Opening an unowned unit reads its persisted
 * version, including any interruption appended by restart reconciliation.
 * Live records retain their expected version so competing writes still fail.
 */
export class CheckoutRuntimeWorkRecorder {
  readonly #journal: JournalPort;
  readonly #readVersion: (id: CheckoutRuntimeWorkId) => number;
  readonly #uuid: () => string;
  readonly #clock: () => string;
  readonly #actor: typeof EventActor.Type;
  readonly #open = new Map<
    CheckoutRuntimeWorkUnitId,
    {
      readonly version: number;
      readonly state: CheckoutRuntimeWorkState;
      readonly remoteStep: CheckoutRuntimeRemoteStep | undefined;
    }
  >();

  constructor(options: CheckoutRuntimeWorkRecorderOptions) {
    this.#journal = options.journal;
    this.#readVersion = options.readVersion;
    this.#uuid = options.uuid;
    this.#clock = options.clock;
    this.#actor = options.actor;
  }

  /** Open a record for work that has started. */
  open(input: {
    readonly id: CheckoutRuntimeWorkUnitId;
    readonly threadId: ThreadId;
    readonly kind: CheckoutRuntimeWorkKind;
    readonly remoteStep: CheckoutRuntimeRemoteStep | undefined;
  }): CheckoutRuntimeWorkRecordOutcome {
    return this.#record(input.id, input.threadId, input.kind, "running", input.remoteStep);
  }

  /**
   * Move an already-open record to a new state. A terminal state closes the
   * record and releases its version, so a unit id that is never reused cannot
   * grow this map without bound.
   *
   * Settling a record this recorder never opened returns `not-owned`: the work
   * either belongs to a different host process or was never observed starting,
   * and inventing an opening event for it would report work that did not run.
   *
   * A comment whose answer was lost is looked for by its pull request and the
   * count taken before it was sent. Without both, no look and no person can
   * ever settle it, so it ends `interrupted` and does not hold the thread; the
   * answer to whoever sent it already said how it ended.
   */
  settle(input: {
    readonly id: CheckoutRuntimeWorkUnitId;
    readonly threadId: ThreadId;
    readonly kind: CheckoutRuntimeWorkKind;
    readonly state: CheckoutRuntimeWorkState;
  }): CheckoutRuntimeWorkRecordOutcome {
    const open = this.#open.get(input.id);
    if (open === undefined) return { status: "not-owned" };
    const step = open.remoteStep;
    const nobodyCanTell =
      input.state === "ambiguous" &&
      step?.kind === "pull-request" &&
      step.action === "comment" &&
      (step.pullRequest === undefined || step.priorMatches === undefined);
    return this.#settle(nobodyCanTell ? { ...input, state: "interrupted" } : input);
  }

  /**
   * Settle a record a previous process opened. Restart reconciliation already
   * rewrites such a unit's row, but a live answer can still need to close work
   * the dead process left `waiting`: ownership is then established by the
   * persisted aggregate rather than this recorder's map — the same rule
   * `open` uses when it reopens a unit after the host restarts. A unit the
   * journal never saw stays `not-owned`.
   */
  settleOrphaned(input: {
    readonly id: CheckoutRuntimeWorkUnitId;
    readonly threadId: ThreadId;
    readonly kind: CheckoutRuntimeWorkKind;
    readonly state: CheckoutRuntimeWorkState;
  }): CheckoutRuntimeWorkRecordOutcome {
    if (this.#open.has(input.id)) return this.#settle(input);
    let version = 0;
    try {
      version = this.#readVersion(decodeCodeRuntimeWorkId(String(input.id)));
    } catch {
      version = 0;
    }
    if (version === 0) return { status: "not-owned" };
    return this.#settle(input);
  }

  #settle(input: {
    readonly id: CheckoutRuntimeWorkUnitId;
    readonly threadId: ThreadId;
    readonly kind: CheckoutRuntimeWorkKind;
    readonly state: CheckoutRuntimeWorkState;
  }): CheckoutRuntimeWorkRecordOutcome {
    const outcome = this.#record(
      input.id,
      input.threadId,
      input.kind,
      input.state,
      this.#open.get(input.id)?.remoteStep,
    );
    if (outcome.status === "recorded" && input.state !== "running" && input.state !== "waiting")
      this.#open.delete(input.id);
    return outcome;
  }

  /**
   * Record what an open unit's remote step turned out to be, once the host
   * has resolved it. A comment learns its pull request and the prior count of
   * matching comments only after the record opened, and both must be durable
   * before the post, or a crash during the post leaves nothing to settle by.
   * A push learns only from Git's answer that it made the branch.
   */
  describeRemoteStep(input: {
    readonly id: CheckoutRuntimeWorkUnitId;
    readonly threadId: ThreadId;
    readonly kind: CheckoutRuntimeWorkKind;
    readonly remoteStep: CheckoutRuntimeRemoteStep;
  }): CheckoutRuntimeWorkRecordOutcome {
    const current = this.#open.get(input.id);
    if (current === undefined) return { status: "not-owned" };
    return this.#record(input.id, input.threadId, input.kind, current.state, input.remoteStep);
  }

  /** Whether this recorder currently owns an open record for the unit. */
  owns(id: CheckoutRuntimeWorkUnitId): boolean {
    return this.#open.has(id);
  }

  #record(
    id: CheckoutRuntimeWorkUnitId,
    threadId: ThreadId,
    kind: CheckoutRuntimeWorkKind,
    state: CheckoutRuntimeWorkState,
    remoteStep: CheckoutRuntimeRemoteStep | undefined,
  ): CheckoutRuntimeWorkRecordOutcome {
    const current = this.#open.get(id);
    // One record per state change. A turn that reports `running` again after it
    // was opened has not moved, and a row saying so would push its work past
    // work that actually finished in between.
    if (
      current?.state === state &&
      JSON.stringify(current.remoteStep) === JSON.stringify(remoteStep)
    )
      return { status: "unchanged" };
    let expectedVersion: number;
    let work: CheckoutRuntimeWork;
    try {
      work = decodeCodeRuntimeWork({
        id: decodeCodeRuntimeWorkId(String(id)),
        threadId,
        kind,
        state,
        updatedAt: this.#clock(),
        ...(remoteStep === undefined ? {} : { remoteStep }),
      });
    } catch {
      // A unit id that is not a work identity is a wiring mistake, not a
      // runtime condition. The work itself still ran, so the operation keeps
      // its own result rather than failing on its board record.
      return { status: "failed", kind: "invalid-runtime-work" };
    }
    try {
      expectedVersion = current?.version ?? this.#readVersion(work.id);
      this.#journal.append({
        aggregate: { aggregateType: THREAD_PROTOCOL.checkoutRuntime, aggregateId: work.id },
        expectedVersion,
        events: [
          {
            eventId: this.#uuid(),
            eventName: CHECKOUT_RUNTIME_WORK_UPDATED,
            eventVersion: 1,
            correlationId: this.#uuid(),
            actor: this.#actor,
            occurredAt: work.updatedAt,
            payload: { kind: "runtime-work-updated", work },
          },
        ],
      });
    } catch {
      // The work itself is not this record. A push that ran must report what it
      // did even on a host whose journal refused the board's view of it, and
      // the record stays unopened so nothing later settles a row that is not
      // there.
      return { status: "failed", kind: "journal-unavailable" };
    }
    this.#open.set(id, { version: expectedVersion + 1, state, remoteStep });
    return { status: "recorded" };
  }
}

/**
 * The unit of runtime work a command starts, or `undefined` when it starts
 * none.
 *
 * A unit is recorded when it can outlive the call that started it or reaches
 * past the checkout — a shell process, a test process, a mutation of the
 * repository, a pull request on GitHub. Reads (`observe-git`,
 * `observe-pull-request`, `review-run`), index-only edits (`stage-git`,
 * `unstage-git`), drafts, and scaffolds are not: they resolve inside the call,
 * leave nothing running, and are fully re-observable afterwards, so a board
 * record for them could only ever say "already finished".
 *
 * The `file` and `review` kinds are deliberately never started here. A file
 * write already has a durable record with a `saving` lifecycle and its own
 * restart reconciliation (`thread.checkout.file-reference-updated@1`), and a review
 * finding has `thread.checkout.review-finding-updated@1`; a second record would report the
 * same unfinished work twice and let one of the two waits clear while the
 * other did not.
 */
export function checkoutRuntimeWorkStarted(command: CodeOperationCommand):
  | {
      readonly id: CheckoutRuntimeWorkUnitId;
      readonly kind: CheckoutRuntimeWorkKind;
      readonly remoteStep: CheckoutRuntimeRemoteStep | undefined;
    }
  | undefined {
  const plan = checkoutRuntimeWorkPlan(command);
  return plan?.starts === true
    ? { id: plan.id, kind: plan.kind, remoteStep: plan.remoteStep }
    : undefined;
}

/**
 * The unit of runtime work a command reports on without starting it: a later
 * read or stop of a terminal that is already open, or a cancel of a running
 * test. These carry the outcome that closes a record — a shell that exited on
 * its own is only ever learned from the next command that looks at it.
 */
export function checkoutRuntimeWorkObserved(
  command: CodeOperationCommand,
): { readonly id: CheckoutRuntimeWorkUnitId; readonly kind: CheckoutRuntimeWorkKind } | undefined {
  const plan = checkoutRuntimeWorkPlan(command);
  return plan === undefined ? undefined : { id: plan.id, kind: plan.kind };
}

/**
 * Classifies every command that can open or observe a runtime work record.
 * Keeping identity, lifecycle role, and network reach in one plan means the
 * recorder and state mapping cannot drift into different command switches.
 */
export function checkoutRuntimeWorkPlan(
  command: CodeOperationCommand,
): CheckoutRuntimeWorkPlan | undefined {
  switch (command.kind) {
    case "start-terminal":
      return { id: command.terminalId, kind: "terminal", starts: true, reachesNetwork: false };
    case "attach-terminal":
    case "write-terminal":
    case "resize-terminal":
    case "stop-terminal":
      return { id: command.terminalId, kind: "terminal", starts: false, reachesNetwork: false };
    case "run-repository-test":
      return { id: command.testRunId, kind: "test", starts: true, reachesNetwork: false };
    case "cancel-repository-test":
      return { id: command.testRunId, kind: "test", starts: false, reachesNetwork: false };
    case "commit-git":
    case "pull-git":
    case "push-git":
    case "reverse-git-hunks":
    case "discard-git-changes":
    case "restore-git-checkpoint":
    case "merge-run":
      return {
        id: command.gitOperationId,
        kind: "git",
        starts: true,
        // A pull fetches its branch before it fast-forwards.
        reachesNetwork: command.kind === "push-git" || command.kind === "pull-git",
        ...(command.kind === "push-git"
          ? {
              remoteStep: {
                kind: "push",
                remote: command.remote,
                remoteRef: command.remoteRef,
                commitOid: command.expectedHeadOid,
                ...(command.authorization.kind === "standing" &&
                command.force?.mode === "with-lease"
                  ? {
                      replaced: {
                        commitOid: command.force.expectedRemoteOid,
                        allowedBy: command.authorization.allowedBy,
                      },
                    }
                  : {}),
              },
            }
          : {}),
      };
    case "create-pull-request":
    case "update-pull-request":
    case "comment-pull-request":
    case "merge-pull-request":
      return {
        id: command.operationId,
        kind: "delivery",
        starts: true,
        reachesNetwork: true,
        remoteStep:
          command.kind === "comment-pull-request"
            ? {
                kind: "pull-request",
                action: "comment",
                commentDigest: pullRequestCommentDigest(command.body),
                ...(command.reviewThreadId === undefined
                  ? {}
                  : { reviewThreadId: command.reviewThreadId }),
              }
            : {
                kind: "pull-request",
                action:
                  command.kind === "create-pull-request"
                    ? "create"
                    : command.kind === "update-pull-request"
                      ? "update"
                      : "merge",
              },
      };
    default:
      return undefined;
  }
}

/**
 * What identifies a comment's text on GitHub. GitHub keeps a posted body with
 * its line endings normalised and its surrounding whitespace dropped, so the
 * digest is taken over the same form or a posted comment would never match.
 */
export function pullRequestCommentDigest(body: string): string {
  return createHash("sha256").update(body.replace(/\r\n?/g, "\n").trim(), "utf8").digest("hex");
}

/**
 * The state a result leaves its unit of work in, or `undefined` when the result
 * says nothing new — a terminal or test still running keeps the record it
 * already has rather than restating it.
 *
 * `waiting` is a decision the host is owed before the work may run.
 * `ambiguous` is reserved for an outcome the host genuinely could not
 * establish, and only the two units that reach the network can produce one: a
 * push and a pull request may have landed on the remote even though this host
 * never learned that they did. Everything else resolves inside the checkout,
 * where "it did not work" is a fact rather than a question, and closes `failed`.
 */
export function checkoutRuntimeWorkStateFrom(
  command: CodeOperationCommand,
  result: CodeOperationResult,
): CheckoutRuntimeWorkState | undefined {
  switch (result.kind) {
    case "terminal-state":
      switch (result.state) {
        case "running":
          return undefined;
        case "exited":
          return "completed";
        case "interrupted":
          return "interrupted";
        default:
          return "failed";
      }
    case "repository-test-state":
      switch (result.state) {
        case "running":
          return undefined;
        case "completed":
          // A failing suite is a run that finished. Its verdict is evidence the
          // thread carries elsewhere; it is not work still owed to anyone.
          return "completed";
        case "interrupted":
          return "interrupted";
        default:
          return "failed";
      }
    case "git-mutation-state":
      // A rejection is Git declining to move: the checkout is untouched and the
      // caller was told exactly why, so nothing is left unresolved. A push
      // whose connection broke is different: Git never said whether the
      // remote took it, so it is owed the same remote check a lost push gets.
      if (result.state === "completed") return "completed";
      return result.unconfirmed === true ? "ambiguous" : "failed";
    case "pull-request-state":
      switch (result.state) {
        case "unavailable":
          // A code names why Octant or the forge refused, so nothing is left
          // open. Without one the answer was lost and the change may be there.
          return result.failureCode === undefined ? "ambiguous" : "failed";
        case "failed":
          return "failed";
        default:
          return "completed";
      }
    case "operation-failed":
      // `waiting` is the host refusing until someone approves the effect. The
      // operation's own state event says the same thing, and the person is
      // owed a decision until they give one — an approved retry carries the
      // same unit id, so it continues this record rather than opening another.
      if (result.failure.category === "waiting") return "waiting";
      return checkoutRuntimeWorkPlan(command)?.reachesNetwork === true &&
        result.failure.category === "unavailable"
        ? "ambiguous"
        : "failed";
    default:
      return "failed";
  }
}
