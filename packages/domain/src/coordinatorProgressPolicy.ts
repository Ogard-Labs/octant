import {
  MAX_COORDINATOR_PROGRESS_LENGTH,
  decodeUtcTimestamp,
  type CoordinatorProgressKind,
  type CoordinatorProgressLine,
  type ThreadLiveStep,
} from "@octant/contracts";

/** Host-observed facts about a coordinator or one of its visible workers. */
export interface CoordinatorProgressThreadFacts {
  readonly threadId: string;
  /** Omitted or redacted when viewer privacy or access restricts thread titles. */
  readonly title?: string | undefined;
  readonly executing?: boolean | undefined;
  readonly awaitingKind?: "approval" | "user-input" | undefined;
  readonly liveStep?: ThreadLiveStep | undefined;
  readonly latestTurnFailed?: boolean | undefined;
  readonly limited?: boolean | undefined;
  readonly waitingSince?: string | undefined;
  readonly waitingForCoordinator?: boolean | undefined;
  readonly completedAt?: string | undefined;
  /**
   * Positively observed completion timestamp of the thread's latest successful
   * turn. Absent when no completed turn has been observed, so unfinished or
   * newly created workers are never reported as finished.
   */
  readonly lastTurnCompletedAt?: string | undefined;
  /** Observed turn/check/wait timestamp (never an unrelated metadata update). */
  readonly updatedAt?: string | undefined;
  readonly hasFailingChecks?: boolean | undefined;
  readonly hasPendingChecks?: boolean | undefined;
  readonly openPullRequestCount?: number | undefined;
}

export interface CoordinatorProgressInput {
  readonly coordinator: CoordinatorProgressThreadFacts;
  /** Visible workers owned by this coordinator for the current viewer. */
  readonly workers: ReadonlyArray<CoordinatorProgressThreadFacts>;
  /**
   * Defaults to `false` (fail-closed). Only when explicitly `true` may worker
   * titles and live tool arguments appear in `text` (while `genericText` still
   * carries the viewer-safe generic fallback).
   */
  readonly allowWorkerTitles?: boolean | undefined;
}

export interface CoordinatorProgressLiveState {
  readonly settled?: boolean | undefined;
  readonly hasPendingRequest?: boolean | undefined;
  readonly hasFailure?: boolean | undefined;
  /** Latest timestamp still valid after a rewind; newer summaries are retired. */
  readonly rewoundTo?: string | undefined;
}

const MAX_TITLE_SEGMENT = 48;

function parseTimeMs(timestamp: string | undefined): number {
  if (timestamp === undefined) return Number.NEGATIVE_INFINITY;
  const parsed = Date.parse(timestamp);
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
}

function newestTimestamp(
  candidates: ReadonlyArray<string | undefined>,
  fallback?: string,
): string | undefined {
  let best: string | undefined;
  let bestMs = Number.NEGATIVE_INFINITY;
  for (const candidate of candidates) {
    if (candidate === undefined) continue;
    const ms = parseTimeMs(candidate);
    if (ms > bestMs) {
      bestMs = ms;
      best = candidate;
    }
  }
  return best ?? fallback;
}

function cleanSingleLine(value: string, maxLength: number): string {
  const collapsed = value.replace(/\s+/gu, " ").trim();
  if (collapsed.length <= maxLength) return collapsed;
  return `${collapsed.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

function workerLabel(
  worker: CoordinatorProgressThreadFacts,
  allowTitles: boolean,
): string | undefined {
  if (!allowTitles || worker.title === undefined) return undefined;
  const cleaned = cleanSingleLine(worker.title, MAX_TITLE_SEGMENT);
  return cleaned.length > 0 ? cleaned : undefined;
}

function newestFirst(
  workers: ReadonlyArray<CoordinatorProgressThreadFacts>,
): ReadonlyArray<CoordinatorProgressThreadFacts> {
  return [...workers].sort((left, right) => {
    const diff = parseTimeMs(right.updatedAt) - parseTimeMs(left.updatedAt);
    if (diff !== 0) return diff;
    return left.threadId.localeCompare(right.threadId);
  });
}

function toolStepPhrase(step: ThreadLiveStep, allowDetails: boolean): string | undefined {
  if (step.kind !== "tool") return undefined;
  const tool = cleanSingleLine(step.tool, 40);
  if (!allowDetails || step.argument === undefined) return tool;
  const arg = cleanSingleLine(step.argument, 60);
  return `${tool} ${arg}`;
}

function buildLine(
  text: string,
  kind: CoordinatorProgressKind,
  updatedAt: string | undefined,
  genericText?: string | undefined,
): CoordinatorProgressLine | undefined {
  if (updatedAt === undefined) return undefined;
  const trimmed = cleanSingleLine(text, MAX_COORDINATOR_PROGRESS_LENGTH);
  if (trimmed.length === 0) return undefined;
  const trimmedGeneric =
    genericText === undefined
      ? undefined
      : cleanSingleLine(genericText, MAX_COORDINATOR_PROGRESS_LENGTH);
  try {
    return {
      text: trimmed,
      ...(trimmedGeneric !== undefined && trimmedGeneric.length > 0 && trimmedGeneric !== trimmed
        ? { genericText: trimmedGeneric }
        : {}),
      kind,
      updatedAt: decodeUtcTimestamp(updatedAt),
    };
  } catch {
    return undefined;
  }
}

/**
 * Selects the viewer-safe text from a host-derived progress line: when worker
 * titles or live tool details are not permitted (hidden workers, restricted
 * viewer, or display/broadcast masking), returns `genericText` when present.
 */
export function resolveCoordinatorProgressText(
  progress: CoordinatorProgressLine | undefined,
  options: { readonly allowWorkerTitles: boolean },
): string | undefined {
  if (progress === undefined) return undefined;
  return options.allowWorkerTitles ? progress.text : (progress.genericText ?? progress.text);
}

function deriveProgressWithVisibility(
  input: CoordinatorProgressInput,
  allowTitles: boolean,
): CoordinatorProgressLine | undefined {
  const { coordinator, workers } = input;
  if (coordinator.completedAt !== undefined) return undefined;
  const activeWorkers = workers.filter((worker) => worker.completedAt === undefined);
  const coordUpdatedAt = coordinator.updatedAt;

  // 1. Coordinator itself waiting on the person.
  if (coordinator.awaitingKind !== undefined) {
    const text =
      coordinator.awaitingKind === "approval"
        ? "Waiting for your approval"
        : "Waiting for your answer";
    return buildLine(text, "blocked", coordUpdatedAt);
  }

  // 2. One or more active workers waiting on the person.
  const awaitingWorkers = newestFirst(
    activeWorkers.filter((worker) => worker.awaitingKind !== undefined),
  );
  if (awaitingWorkers.length > 0) {
    const first = awaitingWorkers[0];
    const updatedAt = newestTimestamp(
      awaitingWorkers.map((worker) => worker.updatedAt),
      coordUpdatedAt,
    );
    if (awaitingWorkers.length === 1 && first !== undefined) {
      const label = workerLabel(first, allowTitles);
      const ask =
        first.awaitingKind === "approval" ? "waiting for your approval" : "waiting for your answer";
      const text = label === undefined ? `1 worker is ${ask}` : `${label} is ${ask}`;
      return buildLine(text, "blocked", updatedAt);
    }
    return buildLine(
      `${String(awaitingWorkers.length)} workers waiting for your input`,
      "blocked",
      updatedAt,
    );
  }

  // 3. Coordinator turn failed.
  if (coordinator.latestTurnFailed === true) {
    return buildLine("Coordinator turn failed", "failed", coordUpdatedAt);
  }

  // 4. One or more active workers failed.
  const failedWorkers = newestFirst(
    activeWorkers.filter((worker) => worker.latestTurnFailed === true),
  );
  if (failedWorkers.length > 0) {
    const first = failedWorkers[0];
    const updatedAt = newestTimestamp(
      failedWorkers.map((worker) => worker.updatedAt),
      coordUpdatedAt,
    );
    if (failedWorkers.length === 1 && first !== undefined) {
      const label = workerLabel(first, allowTitles);
      const text = label === undefined ? "1 worker failed" : `${label} failed`;
      return buildLine(text, "failed", updatedAt);
    }
    return buildLine(`${String(failedWorkers.length)} workers failed`, "failed", updatedAt);
  }

  // 5. Active workers with failing checks.
  const failingCheckWorkers = newestFirst(
    activeWorkers.filter((worker) => worker.hasFailingChecks === true),
  );
  if (failingCheckWorkers.length > 0) {
    const first = failingCheckWorkers[0];
    const updatedAt = newestTimestamp(
      failingCheckWorkers.map((worker) => worker.updatedAt),
      coordUpdatedAt,
    );
    if (failingCheckWorkers.length === 1 && first !== undefined) {
      const label = workerLabel(first, allowTitles);
      const text =
        label === undefined ? "1 worker has failing checks" : `${label} has failing checks`;
      return buildLine(text, "blocked", updatedAt);
    }
    return buildLine(
      `${String(failingCheckWorkers.length)} workers have failing checks`,
      "blocked",
      updatedAt,
    );
  }

  // 6. Active workers waiting on pending checks or the coordinator.
  const pendingCheckWorkers = newestFirst(
    activeWorkers.filter((worker) => worker.hasPendingChecks === true),
  );
  if (pendingCheckWorkers.length > 0) {
    const first = pendingCheckWorkers[0];
    const updatedAt = newestTimestamp(
      pendingCheckWorkers.map((worker) => worker.updatedAt),
      coordUpdatedAt,
    );
    if (pendingCheckWorkers.length === 1 && first !== undefined) {
      const label = workerLabel(first, allowTitles);
      const text =
        label === undefined ? "1 worker is waiting on checks" : `${label} is waiting on checks`;
      return buildLine(text, "waiting", updatedAt);
    }
    return buildLine(
      `${String(pendingCheckWorkers.length)} workers waiting on checks`,
      "waiting",
      updatedAt,
    );
  }

  const waitingOnCoordinator = newestFirst(
    activeWorkers.filter((worker) => worker.waitingForCoordinator === true),
  );
  if (waitingOnCoordinator.length > 0) {
    const first = waitingOnCoordinator[0];
    const updatedAt = newestTimestamp(
      waitingOnCoordinator.map((worker) => worker.updatedAt ?? worker.waitingSince),
      coordUpdatedAt,
    );
    if (waitingOnCoordinator.length === 1 && first !== undefined) {
      const label = workerLabel(first, allowTitles);
      const text =
        label === undefined
          ? "1 worker waiting on coordinator"
          : `${label} is waiting on coordinator`;
      return buildLine(text, "waiting", updatedAt);
    }
    return buildLine(
      `${String(waitingOnCoordinator.length)} workers waiting on coordinator`,
      "waiting",
      updatedAt,
    );
  }

  // 7. Coordinator actively running.
  const workingWorkers = newestFirst(activeWorkers.filter((worker) => worker.executing === true));
  if (coordinator.executing === true) {
    if (workingWorkers.length > 0) {
      const first = workingWorkers[0];
      const updatedAt = newestTimestamp(
        [coordUpdatedAt, ...workingWorkers.map((worker) => worker.updatedAt)],
        coordUpdatedAt,
      );
      if (workingWorkers.length === 1 && first !== undefined) {
        const label = workerLabel(first, allowTitles);
        const text = label === undefined ? "Coordinating 1 worker" : `Coordinating ${label}`;
        return buildLine(text, "working", updatedAt);
      }
      return buildLine(
        `Coordinating ${String(workingWorkers.length)} workers`,
        "working",
        updatedAt,
      );
    }
    const step =
      coordinator.liveStep === undefined
        ? undefined
        : toolStepPhrase(coordinator.liveStep, allowTitles);
    return buildLine(step ?? "Coordinating next step", "working", coordUpdatedAt);
  }

  // 8. Active workers running while coordinator rests.
  if (workingWorkers.length > 0) {
    const first = workingWorkers[0];
    const updatedAt = newestTimestamp(
      workingWorkers.map((worker) => worker.updatedAt),
      coordUpdatedAt,
    );
    if (workingWorkers.length === 1 && first !== undefined) {
      const label = workerLabel(first, allowTitles);
      const step =
        first.liveStep === undefined ? undefined : toolStepPhrase(first.liveStep, allowTitles);
      const text =
        label === undefined
          ? "1 worker running"
          : step === undefined
            ? `${label} is running`
            : `${label}: ${step}`;
      return buildLine(text, "working", updatedAt);
    }
    return buildLine(`${String(workingWorkers.length)} workers running`, "working", updatedAt);
  }

  // 9. Active workers waiting externally (check watch, etc.).
  const waitingWorkers = newestFirst(
    activeWorkers.filter((worker) => worker.waitingSince !== undefined),
  );
  if (waitingWorkers.length > 0) {
    const first = waitingWorkers[0];
    const updatedAt = newestTimestamp(
      waitingWorkers.map((worker) => worker.waitingSince ?? worker.updatedAt),
      coordUpdatedAt,
    );
    if (waitingWorkers.length === 1 && first !== undefined) {
      const label = workerLabel(first, allowTitles);
      const text = label === undefined ? "1 worker waiting" : `${label} is waiting`;
      return buildLine(text, "waiting", updatedAt);
    }
    return buildLine(`${String(waitingWorkers.length)} workers waiting`, "waiting", updatedAt);
  }

  // 10. Coordinator waiting between turns or paused at usage limit.
  if (coordinator.waitingSince !== undefined) {
    return buildLine(
      "Waiting for next update",
      "waiting",
      newestTimestamp([coordinator.waitingSince, coordUpdatedAt], coordUpdatedAt),
    );
  }
  if (coordinator.limited === true || activeWorkers.some((worker) => worker.limited === true)) {
    const updatedAt = newestTimestamp(
      [coordUpdatedAt, ...activeWorkers.map((worker) => worker.updatedAt)],
      coordUpdatedAt,
    );
    return buildLine("Paused at usage limit", "waiting", updatedAt);
  }

  // 11. What changed: open pull requests or finished active workers.
  const prWorkers = newestFirst(
    activeWorkers.filter((worker) => (worker.openPullRequestCount ?? 0) > 0),
  );
  if (prWorkers.length > 0) {
    const first = prWorkers[0];
    const updatedAt = newestTimestamp(
      prWorkers.map((worker) => worker.updatedAt),
      coordUpdatedAt,
    );
    if (prWorkers.length === 1 && first !== undefined) {
      const label = workerLabel(first, allowTitles);
      const text =
        label === undefined
          ? "1 worker has an open pull request"
          : `${label} has an open pull request`;
      return buildLine(text, "changed", updatedAt);
    }
    return buildLine(
      `${String(prWorkers.length)} workers have open pull requests`,
      "changed",
      updatedAt,
    );
  }

  const finishedWorkers = activeWorkers
    .filter((worker) => worker.lastTurnCompletedAt !== undefined)
    .sort((left, right) => {
      const diff = parseTimeMs(right.lastTurnCompletedAt) - parseTimeMs(left.lastTurnCompletedAt);
      if (diff !== 0) return diff;
      return left.threadId.localeCompare(right.threadId);
    });
  if (finishedWorkers.length > 0) {
    const first = finishedWorkers[0];
    const updatedAt = newestTimestamp(
      finishedWorkers.map((worker) => worker.lastTurnCompletedAt),
      undefined,
    );
    if (finishedWorkers.length === 1 && first !== undefined) {
      const label = workerLabel(first, allowTitles);
      const text = label === undefined ? "1 worker finished" : `${label} finished`;
      return buildLine(text, "changed", updatedAt);
    }
    return buildLine(`${String(finishedWorkers.length)} workers finished`, "changed", updatedAt);
  }

  return undefined;
}

/**
 * Derives a concise, timestamped progress line for a coordinator strictly from
 * existing host and turn facts. Never invokes a model, never settles work, and
 * never clears a pending request. Defaults to hiding worker titles and tool
 * arguments unless `allowWorkerTitles: true` is explicitly passed, and always
 * preserves a viewer-safe `genericText` fallback when titles or tool details
 * are included. Returns undefined when live state alone is clearer (for
 * example, a settled coordinator or one with no positively observed facts).
 */
export function deriveCoordinatorProgress(
  input: CoordinatorProgressInput,
): CoordinatorProgressLine | undefined {
  const allowTitles = input.allowWorkerTitles === true;
  if (!allowTitles) {
    return deriveProgressWithVisibility(input, false);
  }
  const detailed = deriveProgressWithVisibility(input, true);
  if (detailed === undefined) return undefined;
  const generic = deriveProgressWithVisibility(input, false);
  if (generic !== undefined && generic.text !== detailed.text) {
    return buildLine(detailed.text, detailed.kind, detailed.updatedAt, generic.text);
  }
  return detailed;
}

function contradictsLiveState(
  line: CoordinatorProgressLine,
  liveState: CoordinatorProgressLiveState,
): boolean {
  if (liveState.settled === true) return true;
  if (liveState.hasPendingRequest === true && line.kind !== "blocked") return true;
  if (liveState.hasFailure === true && line.kind !== "failed" && line.kind !== "blocked") {
    return true;
  }
  if (
    liveState.rewoundTo !== undefined &&
    parseTimeMs(line.updatedAt) > parseTimeMs(liveState.rewoundTo)
  ) {
    return true;
  }
  return false;
}

/**
 * Reconciles a previous coordinator progress line against a newly arriving
 * candidate and current live host state.
 * - Retires any summary contradicted by a newer failure, pending request,
 *   settle, or rewind.
 * - Rejects an older update arriving late when the current summary is still
 *   consistent with live host state.
 */
export function reconcileCoordinatorProgress(
  current: CoordinatorProgressLine | undefined,
  candidate: CoordinatorProgressLine | undefined,
  liveState: CoordinatorProgressLiveState,
): CoordinatorProgressLine | undefined {
  const validCurrent =
    current !== undefined && !contradictsLiveState(current, liveState) ? current : undefined;
  const validCandidate =
    candidate !== undefined && !contradictsLiveState(candidate, liveState) ? candidate : undefined;
  if (validCurrent === undefined) return validCandidate;
  if (validCandidate === undefined) return validCurrent;
  // Reject late older updates when the current line is still valid.
  if (parseTimeMs(validCandidate.updatedAt) < parseTimeMs(validCurrent.updatedAt)) {
    return validCurrent;
  }
  return validCandidate;
}
