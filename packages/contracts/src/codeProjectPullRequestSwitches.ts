import { threadCommandDecoder, threadCommandKind } from "./threadCommandSchema";
import { THREAD_COMMAND, THREAD_PROTOCOL } from "./threadProtocol";
import { Schema, Struct } from "effect";
import { NonNegativeInt, PositiveInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ThreadId } from "./threadId";
import {
  CodeOwnerMergeUnlockRefusal,
  CodeProjectPullRequestForgeTarget,
  CodeProjectPullRequestLabel,
  CodeProjectPullRequestMergeAllowedBy,
  CodeProjectPullRequestMergeMethod,
} from "./codeProjectPullRequests";
import { UtcTimestamp } from "./events";
import { ForgeRepositoryPath } from "./forgeIdentity";
import { GithubRepositoryName, GithubRepositoryOwner } from "./githubCatalogue";
import { ProjectId } from "./projects";

const encoder = new TextEncoder();
const boundedNonEmptyText = (maximumBytes: number) =>
  Schema.Trimmed.check(
    Schema.isNonEmpty(),
    Schema.makeFilter(
      (value) => encoder.encode(value).byteLength <= maximumBytes && !value.includes("\0"),
    ),
  );

import {
  CODE_PROJECT_PULL_REQUEST_AUTO_FIX_MAX_ATTEMPTS,
  CODE_PROJECT_PULL_REQUEST_WATCH_LIFETIME_DAYS,
  CODE_PROJECT_PULL_REQUEST_WATCH_MAX_WAKES,
  MAX_CODE_PROJECT_PULL_REQUEST_AUTO_FIX_ATTEMPTS_SETTING,
  MAX_CODE_PROJECT_PULL_REQUEST_WATCH_DAYS_SETTING,
  MAX_CODE_PROJECT_PULL_REQUEST_WATCH_WAKES_SETTING,
} from "./octantLimits";

export {
  CODE_PROJECT_PULL_REQUEST_AUTO_FIX_MAX_ATTEMPTS,
  CODE_PROJECT_PULL_REQUEST_WATCH_LIFETIME_DAYS,
  CODE_PROJECT_PULL_REQUEST_WATCH_MAX_WAKES,
  MAX_CODE_PROJECT_PULL_REQUEST_AUTO_FIX_ATTEMPTS_SETTING,
  MAX_CODE_PROJECT_PULL_REQUEST_WATCH_DAYS_SETTING,
  MAX_CODE_PROJECT_PULL_REQUEST_WATCH_WAKES_SETTING,
};
/** Failures one Auto-fix observation or wake names. */
export const MAX_CODE_PROJECT_PULL_REQUEST_AUTO_FIX_FAILURES = 32;
export const CODE_PROJECT_PULL_REQUEST_WATCH_LIFETIME_MS =
  CODE_PROJECT_PULL_REQUEST_WATCH_LIFETIME_DAYS * 24 * 60 * 60 * 1000;
/** Signals one watch baseline or wake names. */
export const MAX_CODE_PROJECT_PULL_REQUEST_WATCH_SIGNALS = 32;

/** The GitHub pull request named by a first-version switch record. */
export const CodeProjectPullRequestSwitchTarget = Schema.Struct({
  projectId: ProjectId,
  repositoryOwner: GithubRepositoryOwner,
  repositoryName: GithubRepositoryName,
  number: PositiveInt,
});
export type CodeProjectPullRequestSwitchTarget = typeof CodeProjectPullRequestSwitchTarget.Type;

/**
 * The target of a `@2` switch record: the repository's path in place of
 * GitHub's owner and name. It stays Project-scoped, with no host, because a
 * Project has one repository host.
 */
export const CodeProjectPullRequestSwitchTargetV2 = Schema.Struct({
  projectId: ProjectId,
  repositoryPath: ForgeRepositoryPath,
  number: PositiveInt,
});
export type CodeProjectPullRequestSwitchTargetV2 = typeof CodeProjectPullRequestSwitchTargetV2.Type;

/**
 * Turns the forge's own auto-merge on or off. Turning it on names the head
 * the person saw, so the forge refuses if the branch moved in between; the
 * method is optional and, when absent, the host picks the first one the
 * repository allows (squash, merge, rebase). The target may be a GitLab merge
 * request; without `forge` it is GitHub's, as before.
 */
export const CodeProjectPullRequestMergeWhenReadyCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("enable"),
    target: CodeProjectPullRequestForgeTarget,
    headSha: boundedNonEmptyText(64),
    method: Schema.optional(CodeProjectPullRequestMergeMethod),
    /**
     * The person's confirmation of the head they saw. A paired phone or web
     * client must send it; a local window's own click stands in for it there.
     */
    confirmed: Schema.optional(Schema.Literal(true)),
  }),
  Schema.Struct({
    kind: Schema.Literal("disable"),
    target: CodeProjectPullRequestForgeTarget,
  }),
]);
export type CodeProjectPullRequestMergeWhenReadyCommand =
  typeof CodeProjectPullRequestMergeWhenReadyCommand.Type;

/** The person's completion conditions for Auto-fix on a linked pull request. */
export const PullRequestBabysitRules = Schema.Struct({
  checks: Schema.Literals(["required", "all"]),
  requiredLabel: Schema.optional(CodeProjectPullRequestLabel),
});
export type PullRequestBabysitRules = typeof PullRequestBabysitRules.Type;

/**
 * Turns Auto-fix on for one thread linked to the pull request, or off. The
 * host refuses a thread that is not linked to that pull request.
 */
export const CodeProjectPullRequestAutoFixCommand = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("enable"),
    target: CodeProjectPullRequestForgeTarget,
    threadId: ThreadId,
    babysit: Schema.optional(PullRequestBabysitRules),
    expectedStoppedAt: Schema.optional(UtcTimestamp),
  }),
  Schema.Struct({
    kind: Schema.Literal("disable"),
    threadId: Schema.optional(ThreadId),
    target: CodeProjectPullRequestForgeTarget,
  }),
]);
export type CodeProjectPullRequestAutoFixCommand = typeof CodeProjectPullRequestAutoFixCommand.Type;

/** What a pull request is waiting on before the forge merges it. */
export const CodeProjectPullRequestMergeWait = Schema.Literals(["checks", "reviews", "conflicts"]);
export type CodeProjectPullRequestMergeWait = typeof CodeProjectPullRequestMergeWait.Type;

export const CodeProjectPullRequestMergeWhenReadyState = Schema.Union([
  Schema.Struct({ status: Schema.Literal("off") }),
  Schema.Struct({
    status: Schema.Literal("on"),
    method: CodeProjectPullRequestMergeMethod,
    enabledAt: UtcTimestamp,
    /** Empty until the host has observed the pull request since it was turned on. */
    waitingOn: Schema.Array(CodeProjectPullRequestMergeWait).check(Schema.isMaxLength(3)),
  }),
  Schema.Struct({
    status: Schema.Literal("merged"),
    observedAt: UtcTimestamp,
  }),
  Schema.Struct({
    status: Schema.Literal("turned-off-by-forge"),
    observedAt: UtcTimestamp,
  }),
]);
export type CodeProjectPullRequestMergeWhenReadyState =
  typeof CodeProjectPullRequestMergeWhenReadyState.Type;

/** Why Auto-fix stopped on its own. */
export const CodeProjectPullRequestAutoFixStopReason = Schema.Literals([
  "attempt-limit",
  "feedback-limit",
  "needs-help",
  "ready",
  "merged",
  "closed",
  "thread-unavailable",
  "authority-lost",
]);
export type CodeProjectPullRequestAutoFixStopReason =
  typeof CodeProjectPullRequestAutoFixStopReason.Type;

/** Why Auto-fix is holding a wake back right now. Never journaled. */
export const CodeProjectPullRequestAutoFixPauseReason = Schema.Literals([
  "person-typing",
  "turn-active",
]);
export type CodeProjectPullRequestAutoFixPauseReason =
  typeof CodeProjectPullRequestAutoFixPauseReason.Type;

/** One failure Auto-fix watches for, by kind and a short opaque identity. */
export const CodeProjectPullRequestAutoFixFailure = Schema.Struct({
  kind: Schema.Literals(["check", "review-thread", "conflict", "behind", "feedback"]),
  /** Check name, review thread id, or `base` for a merge conflict. */
  key: boundedNonEmptyText(512),
});
export type CodeProjectPullRequestAutoFixFailure = typeof CodeProjectPullRequestAutoFixFailure.Type;

export const CodeProjectPullRequestAutoFixWakeResult = Schema.Literals([
  "started",
  "refused",
  "unmarked",
]);
export type CodeProjectPullRequestAutoFixWakeResult =
  typeof CodeProjectPullRequestAutoFixWakeResult.Type;

export const CodeProjectPullRequestAutoFixState = Schema.Union([
  Schema.Struct({ status: Schema.Literal("off") }),
  Schema.Struct({
    status: Schema.Literal("on"),
    threadId: ThreadId,
    enabledAt: UtcTimestamp,
    babysit: Schema.optional(PullRequestBabysitRules),
    pausedFor: Schema.optional(CodeProjectPullRequestAutoFixPauseReason),
    lastWake: Schema.optional(
      Schema.Struct({
        at: UtcTimestamp,
        attempt: Schema.Int.check(
          Schema.isBetween({
            minimum: 1,
            maximum: MAX_CODE_PROJECT_PULL_REQUEST_AUTO_FIX_ATTEMPTS_SETTING,
          }),
        ),
        result: CodeProjectPullRequestAutoFixWakeResult,
        failures: Schema.Array(CodeProjectPullRequestAutoFixFailure).check(
          Schema.isMaxLength(MAX_CODE_PROJECT_PULL_REQUEST_AUTO_FIX_FAILURES),
        ),
      }),
    ),
  }),
  Schema.Struct({
    status: Schema.Literal("stopped"),
    threadId: ThreadId,
    reason: CodeProjectPullRequestAutoFixStopReason,
    babysit: Schema.optional(PullRequestBabysitRules),
    readyHeadSha: Schema.optional(boundedNonEmptyText(64)),
    stoppedAt: UtcTimestamp,
  }),
]);
export type CodeProjectPullRequestAutoFixState = typeof CodeProjectPullRequestAutoFixState.Type;

export const CodeProjectPullRequestSwitchesView = Schema.Struct({
  version: Schema.Literal(1),
  /** A GitLab merge request's view names its forge. */
  target: CodeProjectPullRequestForgeTarget,
  mergeWhenReady: CodeProjectPullRequestMergeWhenReadyState,
  autoFix: CodeProjectPullRequestAutoFixState,
  /**
   * Auto-fix's attempts per failure as Settings has it now. Absent from a
   * host older than the setting, which means the former fixed three.
   */
  autoFixAttempts: Schema.optional(
    Schema.Int.check(
      Schema.isBetween({
        minimum: 1,
        maximum: MAX_CODE_PROJECT_PULL_REQUEST_AUTO_FIX_ATTEMPTS_SETTING,
      }),
    ),
  ),
  generatedAt: UtcTimestamp,
});
export type CodeProjectPullRequestSwitchesView = typeof CodeProjectPullRequestSwitchesView.Type;

/**
 * The answer to a switch command. Refusals and an unsupported forge are
 * values, so the pane can say exactly why a switch did not move.
 */
export const CodeProjectPullRequestSwitchOutcome = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("applied"),
    alreadyActive: Schema.optional(Schema.Literal(true)),
    view: CodeProjectPullRequestSwitchesView,
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: Schema.Literals([
      "not-authorized",
      "not-open",
      "stale",
      "thread-not-linked",
      "already-active",
      "method-not-allowed",
      "failed",
    ]),
  }),
  Schema.Struct({
    status: Schema.Literal("unsupported"),
    reason: Schema.Literal("auto-merge-not-allowed"),
  }),
  Schema.Struct({
    status: Schema.Literal("unavailable"),
    reason: Schema.Literals(["disconnected", "unauthenticated", "unavailable"]),
  }),
  CodeOwnerMergeUnlockRefusal,
]);
export type CodeProjectPullRequestSwitchOutcome = typeof CodeProjectPullRequestSwitchOutcome.Type;

/**
 * A window saying its person is composing in a checkout thread. Auto-fix holds
 * its wake back while this is recent, so it never talks over the person.
 */
export const CheckoutThreadComposerActivity = Schema.Struct({
  threadId: ThreadId,
});
export type CheckoutThreadComposerActivity = typeof CheckoutThreadComposerActivity.Type;

/** Pull requests one thread's waiting row and its details name. */
export const MAX_CHECKOUT_THREAD_PULL_REQUEST_WAITS = 32;

/**
 * One pull request a checkout thread waits on between turns: the agent's own
 * watch, or Auto-fix or babysitting this thread repairs. Merge when ready is
 * the pull request's, so it is never a thread's wait.
 */
export const ThreadPullRequestWait = Schema.Struct({
  kind: Schema.Literals(["watch", "auto-fix", "babysit"]),
  target: CodeProjectPullRequestForgeTarget,
  /** When it was turned on; a stop names it, so it never ends a later one. */
  since: UtcTimestamp,
  /** On, but reading nothing until a window vouches for it or the host reconnects. */
  paused: Schema.Boolean,
  /**
   * What holds a paused wait besides a window not yet vouching for it: forge
   * access is revoked, or the last pass could not read the pull request.
   */
  pausedBy: Schema.optional(
    Schema.Literals(["github-disconnected", "gitlab-disconnected", "unreachable"]),
  ),
  /** Turns it has started, and the count that ends it. */
  wakes: Schema.optional(NonNegativeInt),
  wakeLimit: Schema.optional(
    Schema.Int.check(
      Schema.isBetween({ minimum: 1, maximum: MAX_CODE_PROJECT_PULL_REQUEST_WATCH_WAKES_SETTING }),
    ),
  ),
  endsAt: Schema.optional(UtcTimestamp),
});
export type ThreadPullRequestWait = typeof ThreadPullRequestWait.Type;

export const ThreadPullRequestWaits = Schema.Struct({
  threadId: ThreadId,
  waits: Schema.Array(ThreadPullRequestWait).check(
    Schema.isMaxLength(MAX_CHECKOUT_THREAD_PULL_REQUEST_WAITS),
  ),
});
export type ThreadPullRequestWaits = typeof ThreadPullRequestWaits.Type;

/** The person stops one of a thread's own waits. Babysitting stops as Auto-fix. */
export const StopThreadPullRequestWait = Schema.Struct({
  kind: threadCommandKind(THREAD_COMMAND.checkout.stopPullRequestWait),
  threadId: ThreadId,
  wait: Schema.Literals(["watch", "auto-fix"]),
  target: CodeProjectPullRequestForgeTarget,
  since: UtcTimestamp,
});
export type StopThreadPullRequestWait = typeof StopThreadPullRequestWait.Type;

export const StopThreadPullRequestWaitResult = Schema.Struct({
  kind: Schema.Literal(THREAD_PROTOCOL.pullRequestWaitStopped),
  /** False when that wait had already ended, or a later one took its place. */
  stopped: Schema.Boolean,
});
export type StopThreadPullRequestWaitResult = typeof StopThreadPullRequestWaitResult.Type;

export const decodeThreadPullRequestWaits = Schema.decodeUnknownSync(
  ThreadPullRequestWaits,
  STRICT_DECODE_OPTIONS,
);
export const decodeStopThreadPullRequestWait = threadCommandDecoder(StopThreadPullRequestWait);

export const CODE_PROJECT_PULL_REQUEST_MERGE_WHEN_READY_RECORDED =
  "checkout.project-pull-request-merge-when-ready-recorded@1";
export const CODE_PROJECT_PULL_REQUEST_AUTO_FIX_RECORDED =
  "checkout.project-pull-request-auto-fix-recorded@1";
export const CODE_PROJECT_PULL_REQUEST_WATCH_RECORDED =
  "checkout.project-pull-request-watch-recorded@1";
/** `@2` of each switch record: written only when the target does not fit `@1`. */
export const CODE_PROJECT_PULL_REQUEST_MERGE_WHEN_READY_RECORDED_V2 =
  "checkout.project-pull-request-merge-when-ready-recorded@2";
export const CODE_PROJECT_PULL_REQUEST_AUTO_FIX_RECORDED_V2 =
  "checkout.project-pull-request-auto-fix-recorded@2";
export const CODE_PROJECT_PULL_REQUEST_WATCH_RECORDED_V2 =
  "checkout.project-pull-request-watch-recorded@2";
/**
 * Every GitHub switch and watch event shares this aggregate type. GitLab's
 * `@2` events live on their own aggregate below, so the GitHub fold
 * never reads a GitLab path as an owner and name.
 */
export const CODE_PROJECT_PULL_REQUEST_SWITCHES_AGGREGATE = "code-project-pull-request-switches";
/** The aggregate type of every GitLab switch and watch record. */
export const CODE_PROJECT_GITLAB_MERGE_WHEN_READY_AGGREGATE =
  "code-project-gitlab-pull-request-switches";

/**
 * One change to a pull request's Merge when ready switch. `enabled` and
 * `disabled` are the person's clicks from a local window; `merged` and
 * `turned-off-by-forge` are what the host later observed.
 */
export const CodeProjectPullRequestMergeWhenReadyRecorded = Schema.Struct({
  target: CodeProjectPullRequestSwitchTarget,
  change: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("enabled"),
      method: CodeProjectPullRequestMergeMethod,
      headSha: boundedNonEmptyText(64),
      /** Set when a paired phone or web client turned it on; absent for the local window. */
      caller: Schema.optional(Schema.Literal("remote-device")),
    }),
    Schema.Struct({ kind: Schema.Literal("disabled") }),
    Schema.Struct({ kind: Schema.Literal("merged") }),
    Schema.Struct({ kind: Schema.Literal("turned-off-by-forge") }),
  ]),
});
export type CodeProjectPullRequestMergeWhenReadyRecorded =
  typeof CodeProjectPullRequestMergeWhenReadyRecorded.Type;

/**
 * One change to a pull request's Auto-fix switch, or one wake it made. A wake
 * records which failures it carried, so the attempt count per failure is
 * rebuilt from the journal alone. Failure text never enters the journal.
 */
export const CodeProjectPullRequestAutoFixRecorded = Schema.Struct({
  target: CodeProjectPullRequestSwitchTarget,
  threadId: ThreadId,
  change: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("enabled"),
      babysit: Schema.optional(PullRequestBabysitRules),
    }),
    Schema.Struct({ kind: Schema.Literal("disabled") }),
    Schema.Struct({
      kind: Schema.Literal("woke"),
      /** The head the failures were observed on. */
      headSha: boundedNonEmptyText(64),
      failures: Schema.Array(CodeProjectPullRequestAutoFixFailure).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(MAX_CODE_PROJECT_PULL_REQUEST_AUTO_FIX_FAILURES),
      ),
      attempt: Schema.Int.check(
        Schema.isBetween({
          minimum: 1,
          maximum: MAX_CODE_PROJECT_PULL_REQUEST_AUTO_FIX_ATTEMPTS_SETTING,
        }),
      ),
      result: CodeProjectPullRequestAutoFixWakeResult,
    }),
    Schema.Struct({
      kind: Schema.Literal("stopped"),
      reason: CodeProjectPullRequestAutoFixStopReason,
      readyHeadSha: Schema.optional(boundedNonEmptyText(64)),
    }),
  ]),
});
export type CodeProjectPullRequestAutoFixRecorded =
  typeof CodeProjectPullRequestAutoFixRecorded.Type;

/**
 * One thing that happened on a watched pull request, by kind and a short
 * opaque identity: the head SHA for settled checks, a conflict, a branch
 * behind its base, a workflow run awaiting approval and a close; the decision
 * for a review decision; the forge's id for a review, a comment or a merge
 * queue removal; and the merge commit (or the head SHA when the forge names
 * none) for a merge.
 */
export const CodeProjectPullRequestWatchSignal = Schema.Struct({
  kind: Schema.Literals([
    "checks-passed",
    "checks-failed",
    "review-decision",
    "review",
    "comment",
    "conflict",
    "behind",
    "workflow-approval",
    "merge-queue-removed",
    "merged",
    "closed",
  ]),
  key: boundedNonEmptyText(512),
});
export type CodeProjectPullRequestWatchSignal = typeof CodeProjectPullRequestWatchSignal.Type;

/** How long an agent watch stays active before auto-stopping on check settlement. */
export const CodeProjectPullRequestWatchUntil = Schema.Literals(["checks", "merged"]);
export type CodeProjectPullRequestWatchUntil = typeof CodeProjectPullRequestWatchUntil.Type;

/** Why a watch ended on its own. */
export const CodeProjectPullRequestWatchStopReason = Schema.Literals([
  "merged",
  "closed",
  "thread-unavailable",
  "authority-lost",
  "expired",
  "wake-limit",
]);
export type CodeProjectPullRequestWatchStopReason =
  typeof CodeProjectPullRequestWatchStopReason.Type;

/**
 * One change to a thread's watch on its own pull request, or one wake it
 * made. `enabled` and `disabled` are the thread's agent (turning it on took
 * the person's approval of that act); `woke` and `stopped` are the host. The
 * baseline is what was already true when the watch began, so it never wakes
 * for that; a wake records its signals, so what already woke the thread is
 * rebuilt from the journal alone. Forge text never enters the journal.
 */
export const CodeProjectPullRequestWatchRecorded = Schema.Struct({
  target: CodeProjectPullRequestSwitchTarget,
  threadId: ThreadId,
  change: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("enabled"),
      baseline: Schema.Array(CodeProjectPullRequestWatchSignal).check(
        Schema.isMaxLength(MAX_CODE_PROJECT_PULL_REQUEST_WATCH_SIGNALS),
      ),
      until: Schema.optional(CodeProjectPullRequestWatchUntil),
    }),
    Schema.Struct({
      kind: Schema.Literal("mode-updated"),
      until: CodeProjectPullRequestWatchUntil,
    }),
    Schema.Struct({ kind: Schema.Literal("disabled") }),
    Schema.Struct({
      kind: Schema.Literal("woke"),
      /** The head the signals were observed on. */
      headSha: boundedNonEmptyText(64),
      signals: Schema.Array(CodeProjectPullRequestWatchSignal).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(MAX_CODE_PROJECT_PULL_REQUEST_WATCH_SIGNALS),
      ),
      wake: Schema.Int.check(
        Schema.isBetween({
          minimum: 1,
          maximum: MAX_CODE_PROJECT_PULL_REQUEST_WATCH_WAKES_SETTING,
        }),
      ),
      result: CodeProjectPullRequestAutoFixWakeResult,
    }),
    Schema.Struct({
      kind: Schema.Literal("stopped"),
      reason: CodeProjectPullRequestWatchStopReason,
    }),
  ]),
});
export type CodeProjectPullRequestWatchRecorded = typeof CodeProjectPullRequestWatchRecorded.Type;

/**
 * `@2` of {@link CodeProjectPullRequestMergeWhenReadyRecorded}. Only `@2`
 * says who turned it on, since an agent may turn GitLab's on; `@1`'s decoder
 * keeps refusing that field.
 */
export const CodeProjectPullRequestMergeWhenReadyRecordedV2 = Schema.Struct({
  target: CodeProjectPullRequestSwitchTargetV2,
  change: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("enabled"),
      method: CodeProjectPullRequestMergeMethod,
      headSha: boundedNonEmptyText(64),
      caller: Schema.optional(Schema.Literal("remote-device")),
      allowedBy: Schema.optional(CodeProjectPullRequestMergeAllowedBy),
    }),
    Schema.Struct({ kind: Schema.Literal("disabled") }),
    Schema.Struct({ kind: Schema.Literal("merged") }),
    Schema.Struct({ kind: Schema.Literal("turned-off-by-forge") }),
  ]),
});
export type CodeProjectPullRequestMergeWhenReadyRecordedV2 =
  typeof CodeProjectPullRequestMergeWhenReadyRecordedV2.Type;

/** `@2` of {@link CodeProjectPullRequestAutoFixRecorded}. */
export const CodeProjectPullRequestAutoFixRecordedV2 = Schema.Struct({
  ...CodeProjectPullRequestAutoFixRecorded.mapFields(Struct.omit(["target"])).fields,
  target: CodeProjectPullRequestSwitchTargetV2,
});
export type CodeProjectPullRequestAutoFixRecordedV2 =
  typeof CodeProjectPullRequestAutoFixRecordedV2.Type;

/** `@2` of {@link CodeProjectPullRequestWatchRecorded}. */
export const CodeProjectPullRequestWatchRecordedV2 = Schema.Struct({
  ...CodeProjectPullRequestWatchRecorded.mapFields(Struct.omit(["target"])).fields,
  target: CodeProjectPullRequestSwitchTargetV2,
});
export type CodeProjectPullRequestWatchRecordedV2 =
  typeof CodeProjectPullRequestWatchRecordedV2.Type;

export const decodeCodeProjectPullRequestMergeWhenReadyRecordedV2 = Schema.decodeUnknownSync(
  CodeProjectPullRequestMergeWhenReadyRecordedV2,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestAutoFixRecordedV2 = Schema.decodeUnknownSync(
  CodeProjectPullRequestAutoFixRecordedV2,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestWatchRecordedV2 = Schema.decodeUnknownSync(
  CodeProjectPullRequestWatchRecordedV2,
  STRICT_DECODE_OPTIONS,
);

export const decodeCodeProjectPullRequestSwitchTarget = Schema.decodeUnknownSync(
  CodeProjectPullRequestSwitchTarget,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestMergeWhenReadyCommand = Schema.decodeUnknownSync(
  CodeProjectPullRequestMergeWhenReadyCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestAutoFixCommand = Schema.decodeUnknownSync(
  CodeProjectPullRequestAutoFixCommand,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestSwitchesView = Schema.decodeUnknownSync(
  CodeProjectPullRequestSwitchesView,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestSwitchOutcome = Schema.decodeUnknownSync(
  CodeProjectPullRequestSwitchOutcome,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutThreadComposerActivity = Schema.decodeUnknownSync(
  CheckoutThreadComposerActivity,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestMergeWhenReadyRecorded = Schema.decodeUnknownSync(
  CodeProjectPullRequestMergeWhenReadyRecorded,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestAutoFixRecorded = Schema.decodeUnknownSync(
  CodeProjectPullRequestAutoFixRecorded,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeProjectPullRequestWatchRecorded = Schema.decodeUnknownSync(
  CodeProjectPullRequestWatchRecorded,
  STRICT_DECODE_OPTIONS,
);
