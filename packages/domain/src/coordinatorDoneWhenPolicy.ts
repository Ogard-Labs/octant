import type { CoordinatorDoneWhen, CoordinatorDoneWhenItem } from "@octant/contracts";

/**
 * Pure evaluation and backoff schedule for a coordinator's host-checked
 * "done when" condition (docs/design/coordinator-threads.md). Nothing here
 * reads storage, a clock, or a forge: the server gathers closed-set host
 * facts and acts on the result without starting workers itself.
 */

/** Base interval between consecutive checks while a condition remains unmet. */
export const COORDINATOR_DONE_WHEN_INITIAL_DELAY_MS = 30_000;

/** Maximum interval between checks under exponential backoff. */
export const COORDINATOR_DONE_WHEN_MAX_DELAY_MS = 15 * 60_000;

/**
 * Closed-set pull request facts read by the host for a done-when check.
 * Never carries forge-supplied titles, comments, or check logs, so checking
 * a condition does not mark the coordinator as having read outside content.
 */
export type CoordinatorDoneWhenPullRequestFact =
  | {
      readonly status: "observed";
      readonly state: "open" | "merged" | "closed";
      /** Required checks on the pull request head; omitted when only merge state was requested. */
      readonly requiredChecks?: "green" | "pending" | "failing" | "unavailable";
      /** Exact repository owner/name, PR number and current head SHA when observed. */
      readonly repositoryOwner?: string;
      readonly repositoryName?: string;
      readonly number?: number;
      readonly headSha?: string;
      /** Revision the observed check status belongs to; must match `headSha` to satisfy checks-green. */
      readonly checksHeadSha?: string;
    }
  | {
      readonly status: "unavailable";
      /** Set when the pull request's own worker is in a Project that cannot count now. */
      readonly place?: CoordinatorDoneWhenShutPlace;
    };

/** Why work of an own worker cannot count toward a condition from where it is. */
export type CoordinatorDoneWhenShutPlace = "closed" | "outside";

const GIT_REVISION_SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;

export type PullRequestCheckMatch =
  | {
      readonly status: "matched";
      readonly checks: "green" | "pending" | "failing";
      readonly met: boolean;
    }
  | {
      readonly status:
        | "repository-mismatch"
        | "pull-request-mismatch"
        | "stale-revision"
        | "unavailable";
      readonly met: false;
      readonly reason: string;
    };

/**
 * Matches a pull request check observation against the exact repository,
 * pull request number, and current head revision. A stale or mismatched
 * revision can never clear a blocker or satisfy a required-checks condition.
 */
export function matchPullRequestCheckEvidence(input: {
  readonly expected: {
    readonly repositoryOwner: string;
    readonly repositoryName: string;
    readonly number: number;
    readonly headSha?: string | undefined;
  };
  readonly observed: {
    readonly repositoryOwner?: string | undefined;
    readonly repositoryName?: string | undefined;
    readonly number?: number | undefined;
    readonly headSha?: string | undefined;
    readonly checksHeadSha?: string | undefined;
    readonly requiredChecks?: "green" | "pending" | "failing" | "unavailable" | undefined;
  };
}): PullRequestCheckMatch {
  const { expected, observed } = input;
  if (
    observed.repositoryOwner === undefined ||
    observed.repositoryOwner.trim() === "" ||
    observed.repositoryName === undefined ||
    observed.repositoryName.trim() === ""
  ) {
    return {
      status: "unavailable",
      met: false,
      reason: "Check evidence did not verify the repository and cannot clear this blocker.",
    };
  }
  if (
    observed.repositoryOwner.toLowerCase() !== expected.repositoryOwner.toLowerCase() ||
    observed.repositoryName.toLowerCase() !== expected.repositoryName.toLowerCase()
  ) {
    return {
      status: "repository-mismatch",
      met: false,
      reason: `Check evidence belongs to repository ${observed.repositoryOwner}/${observed.repositoryName}, not ${expected.repositoryOwner}/${expected.repositoryName}.`,
    };
  }
  if (observed.number === undefined) {
    return {
      status: "unavailable",
      met: false,
      reason:
        "Check evidence did not verify the pull request number and cannot clear this blocker.",
    };
  }
  if (observed.number !== expected.number) {
    return {
      status: "pull-request-mismatch",
      met: false,
      reason: `Check evidence is for pull request #${String(observed.number)}, not #${String(expected.number)}.`,
    };
  }
  if (
    expected.headSha !== undefined &&
    observed.headSha !== undefined &&
    expected.headSha.toLowerCase() !== observed.headSha.toLowerCase()
  ) {
    return {
      status: "stale-revision",
      met: false,
      reason: `Observed pull request head ${observed.headSha.slice(0, 7)} does not match expected head ${expected.headSha.slice(0, 7)}.`,
    };
  }
  const currentHead = expected.headSha ?? observed.headSha;
  if (currentHead === undefined || !GIT_REVISION_SHA.test(currentHead)) {
    return {
      status: "unavailable",
      met: false,
      reason: "Current remote pull request revision is unavailable and cannot clear this blocker.",
    };
  }
  if (observed.checksHeadSha === undefined) {
    return {
      status: "unavailable",
      met: false,
      reason:
        "Check result did not independently identify the checked revision and cannot clear this blocker.",
    };
  }
  if (!GIT_REVISION_SHA.test(observed.checksHeadSha)) {
    return {
      status: "stale-revision",
      met: false,
      reason: "Check result revision is invalid and cannot clear this blocker.",
    };
  }
  if (observed.checksHeadSha.toLowerCase() !== currentHead.toLowerCase()) {
    return {
      status: "stale-revision",
      met: false,
      reason: `Check result is for revision ${observed.checksHeadSha.slice(0, 7)}, not current revision ${currentHead.slice(0, 7)}.`,
    };
  }
  if (observed.requiredChecks === undefined || observed.requiredChecks === "unavailable") {
    return {
      status: "unavailable",
      met: false,
      reason: "Required checks could not be verified.",
    };
  }
  return {
    status: "matched",
    checks: observed.requiredChecks,
    met: observed.requiredChecks === "green",
  };
}

/**
 * Closed-set thread Done fact read by the host. `closed` is an own worker in a
 * Project shut to the coordinator, `outside` one in a Project a person took
 * out of its scope. Neither ever counts as done.
 */
export type CoordinatorDoneWhenThreadFact =
  | "done"
  | "not-done"
  | "archived"
  | "missing"
  | CoordinatorDoneWhenShutPlace;

export interface CoordinatorDoneWhenFacts {
  readonly pullRequests: ReadonlyMap<string, CoordinatorDoneWhenPullRequestFact>;
  readonly threads: ReadonlyMap<string, CoordinatorDoneWhenThreadFact>;
}

export type CoordinatorDoneWhenEvaluation =
  | { readonly status: "met" }
  | { readonly status: "unmet"; readonly unmet: ReadonlyArray<string> };

export type CoordinatorDoneWhenScheduleState =
  | { readonly status: "satisfied" }
  | {
      readonly status: "pending";
      readonly attempts: number;
      readonly nextCheckAt: number;
      readonly lastUnmetKey: string;
    };

/** Canonical map key for one pull request target. */
export function coordinatorDoneWhenPullRequestKey(
  repositoryOwner: string,
  repositoryName: string,
  number: number,
): string {
  return `${repositoryOwner.toLowerCase()}/${repositoryName.toLowerCase()}#${String(number)}`;
}

/** Canonical key for one done-when item, used for equality and deduplication. */
export function coordinatorDoneWhenItemKey(item: CoordinatorDoneWhenItem): string {
  return item.kind === "thread-done"
    ? `${item.kind}:${String(item.threadId)}`
    : `${item.kind}:${coordinatorDoneWhenPullRequestKey(item.repositoryOwner, item.repositoryName, item.number)}`;
}

/** Stable fingerprint of a coordinator's done-when condition. */
export function coordinatorDoneWhenKey(condition: CoordinatorDoneWhen): string {
  return condition.items.map(coordinatorDoneWhenItemKey).join("|");
}

/** Structural equality for two optional done-when conditions. */
export function coordinatorDoneWhenEqual(
  left: CoordinatorDoneWhen | undefined,
  right: CoordinatorDoneWhen | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  if (left.items.length !== right.items.length) return false;
  return left.items.every((item, index) => {
    const other = right.items[index];
    return (
      other !== undefined && coordinatorDoneWhenItemKey(item) === coordinatorDoneWhenItemKey(other)
    );
  });
}

const SHUT_PLACE: Record<CoordinatorDoneWhenShutPlace, string> = {
  closed: "that is closed to this coordinator",
  outside: "outside this coordinator's scope",
};

/**
 * Evaluates every item of a coordinator's done-when condition against host
 * facts and returns either `met` or only the items that remain unmet.
 */
export function evaluateCoordinatorDoneWhen(
  condition: CoordinatorDoneWhen,
  facts: CoordinatorDoneWhenFacts,
): CoordinatorDoneWhenEvaluation {
  const unmet: string[] = [];
  for (const item of condition.items) {
    if (item.kind === "thread-done") {
      const id = String(item.threadId);
      const state = facts.threads.get(id) ?? "missing";
      if (state === "done") continue;
      if (state === "not-done") unmet.push(`thread ${id} is not settled`);
      else if (state === "archived") unmet.push(`thread ${id} is archived (not settled)`);
      else if (state === "missing") unmet.push(`thread ${id} was not found`);
      else unmet.push(`thread ${id} is in a Project ${SHUT_PLACE[state]}`);
      continue;
    }
    const label = `${item.repositoryOwner}/${item.repositoryName}#${String(item.number)}`;
    const fact = facts.pullRequests.get(
      coordinatorDoneWhenPullRequestKey(item.repositoryOwner, item.repositoryName, item.number),
    );
    if (fact?.status === "unavailable" && fact.place !== undefined) {
      unmet.push(`pull request ${label} is from a Project ${SHUT_PLACE[fact.place]}`);
      continue;
    }
    if (item.kind === "pull-request-merged") {
      if (fact === undefined || fact.status === "unavailable") {
        unmet.push(`pull request ${label} could not be checked`);
      } else if (fact.state === "open") {
        unmet.push(`pull request ${label} is not merged (open)`);
      } else if (fact.state === "closed") {
        unmet.push(`pull request ${label} is closed without merging`);
      }
      continue;
    }
    if (fact === undefined || fact.status === "unavailable") {
      unmet.push(`pull request ${label} required checks could not be checked`);
      continue;
    }
    const matched = matchPullRequestCheckEvidence({
      expected: {
        repositoryOwner: item.repositoryOwner,
        repositoryName: item.repositoryName,
        number: item.number,
        ...(fact.headSha === undefined ? {} : { headSha: fact.headSha }),
      },
      observed: {
        ...(fact.repositoryOwner === undefined ? {} : { repositoryOwner: fact.repositoryOwner }),
        ...(fact.repositoryName === undefined ? {} : { repositoryName: fact.repositoryName }),
        ...(fact.number === undefined ? {} : { number: fact.number }),
        ...(fact.headSha === undefined ? {} : { headSha: fact.headSha }),
        ...(fact.checksHeadSha === undefined ? {} : { checksHeadSha: fact.checksHeadSha }),
        ...(fact.requiredChecks === undefined ? {} : { requiredChecks: fact.requiredChecks }),
      },
    });
    if (matched.status !== "matched") {
      if (matched.status === "stale-revision") {
        unmet.push(`pull request ${label} required checks are stale for the current revision`);
      } else if (
        matched.status === "repository-mismatch" ||
        matched.status === "pull-request-mismatch"
      ) {
        unmet.push(`pull request ${label} check evidence does not match this pull request`);
      } else {
        unmet.push(`pull request ${label} required checks could not be checked`);
      }
      continue;
    }
    if (matched.checks === "pending") {
      unmet.push(`pull request ${label} required checks are pending`);
    } else if (matched.checks === "failing") {
      unmet.push(`pull request ${label} required checks are failing`);
    }
  }
  return unmet.length === 0 ? { status: "met" } : { status: "unmet", unmet };
}

/**
 * Advances a coordinator's host-check schedule after one evaluation. Stops
 * checking once the condition holds; backs off exponentially up to the cap
 * while the same items stay unmet, and resets to the initial delay when the
 * unmet items change.
 */
export function nextCoordinatorDoneWhenCheck(input: {
  readonly now: number;
  readonly previous?: Extract<CoordinatorDoneWhenScheduleState, { readonly status: "pending" }>;
  readonly evaluation: CoordinatorDoneWhenEvaluation;
  readonly initialDelayMs?: number;
  readonly maxDelayMs?: number;
}): CoordinatorDoneWhenScheduleState {
  if (input.evaluation.status === "met") return { status: "satisfied" };
  const initialDelayMs = input.initialDelayMs ?? COORDINATOR_DONE_WHEN_INITIAL_DELAY_MS;
  const maxDelayMs = input.maxDelayMs ?? COORDINATOR_DONE_WHEN_MAX_DELAY_MS;
  const unmetKey = input.evaluation.unmet.join("\n");
  const unchanged = input.previous !== undefined && input.previous.lastUnmetKey === unmetKey;
  const attempts = unchanged ? input.previous.attempts + 1 : 1;
  const delay = Math.min(initialDelayMs * 2 ** (attempts - 1), maxDelayMs);
  return {
    status: "pending",
    attempts,
    nextCheckAt: input.now + delay,
    lastUnmetKey: unmetKey,
  };
}

/**
 * Host-written prompt for a done-when wake turn. Reports only the unmet items
 * from closed-set host facts; never starts workers itself.
 */
export function coordinatorDoneWhenWakePrompt(unmet: ReadonlyArray<string>): string {
  return [
    "Octant checked your done-when condition and these items are still unmet:",
    ...unmet.map((item) => `- ${item}`),
  ].join("\n");
}
