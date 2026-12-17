import { ownerMergeUnlockCopy, type OwnerUnlockNotGiven } from "@octant/client-runtime";
import type {
  CodeProjectPullRequestDetailObserved,
  CodeProjectPullRequestDetailView,
  CodeProjectPullRequestMergeMethod,
  CodeProjectPullRequestMergeOutcome,
  CodeProjectPullRequestStackMergeOutcome,
  CodeProjectPullRequestSwitchOutcome,
} from "@octant/contracts";

const METHOD_WORDS: Readonly<Record<CodeProjectPullRequestMergeMethod, string>> = {
  squash: "squash",
  merge: "a merge commit",
  rebase: "rebase",
};

/** The words under the confirm buttons, naming the head the person is about to confirm. */
export function mergeConfirmationCopy(
  mode: "merge" | "when-ready",
  number: number,
  headSha: string,
  method: CodeProjectPullRequestMergeMethod = "squash",
): string {
  const head = headSha.slice(0, 7);
  const how = METHOD_WORDS[method];
  return mode === "merge"
    ? `Merge #${number} now? This merges the head you just reviewed (${head}) with ${how}. Octant refuses if it changed or if the required checks have not all passed.`
    : `Merge #${number} when ready? GitHub merges the head you just reviewed (${head}) with ${how} once its required checks and reviews pass. A new push turns it off.`;
}

export function mergeOutcomeCopy(
  outcome: CodeProjectPullRequestMergeOutcome | OwnerUnlockNotGiven,
): string {
  if (outcome.status === "merged") return `Merged #${outcome.number}.`;
  if (outcome.status === "queued") {
    return `GitLab added !${outcome.number} to its merge train. It lands when the train reaches it.`;
  }
  if (outcome.status === "owner-unlock-required" || outcome.status === "owner-unlock-not-given") {
    return ownerMergeUnlockCopy(outcome);
  }
  if (outcome.status === "unavailable") {
    return outcome.reason === "unauthenticated"
      ? "Merge unavailable: GitHub sign-in is missing on the host."
      : outcome.reason === "disconnected"
        ? "Merge unavailable: the host could not reach GitHub."
        : "Merge unavailable: the host cannot run the GitHub command.";
  }
  const reason: Record<typeof outcome.reason, string> = {
    "not-authorized": "this Project is not connected to that repository",
    "not-open": "the pull request is no longer open",
    "not-mergeable": "GitHub says it is not mergeable",
    stale: "the pull request changed since you reviewed it",
    conflict: "GitHub reported a merge conflict",
    failed: "GitHub rejected the merge",
    "not-confirmed": "the merge was not confirmed",
    "checks-not-passing": "the required checks have not all passed",
    "checks-unknown": "the required checks could not be read",
  };
  return `Merge refused: ${reason[outcome.reason]}.`;
}

export function mergeWhenReadyOutcomeCopy(
  outcome: CodeProjectPullRequestSwitchOutcome | OwnerUnlockNotGiven,
): string {
  if (outcome.status === "owner-unlock-required" || outcome.status === "owner-unlock-not-given") {
    return ownerMergeUnlockCopy(outcome);
  }
  if (outcome.status === "applied") {
    return outcome.view.mergeWhenReady.status === "on"
      ? "Merge when ready is on. GitHub merges once the required checks and reviews pass."
      : "Merge when ready is off.";
  }
  if (outcome.status === "unsupported") {
    return "This repository does not allow auto-merge. Turn it on in the repository's GitHub settings, or merge by hand.";
  }
  if (outcome.status === "unavailable") {
    return outcome.reason === "unauthenticated"
      ? "Merge when ready did not change: GitHub sign-in is missing on the host."
      : outcome.reason === "disconnected"
        ? "Merge when ready did not change: the host could not reach GitHub."
        : "Merge when ready did not change: the host cannot run the GitHub command.";
  }
  const reason: Record<typeof outcome.reason, string> = {
    "already-active": "a switch is already active for this pull request",
    "not-authorized": "it was not confirmed, or this Project is not connected to that repository",
    "not-open": "the pull request is no longer open",
    stale: "the pull request changed since you reviewed it",
    "thread-not-linked": "the thread is not linked to this pull request",
    "method-not-allowed": "the repository does not allow squash merges",
    failed: "GitHub rejected the change",
  };
  return `Merge when ready did not change: ${reason[outcome.reason]}.`;
}

export interface ReviewedMobileStackLayer {
  readonly number: number;
  readonly title: string;
  readonly headSha: string;
}

export type ReviewedMobileStack =
  | {
      readonly status: "ready";
      readonly layers: ReadonlyArray<ReviewedMobileStackLayer>;
      readonly destination: string;
    }
  | { readonly status: "blocked"; readonly reason: string };

function stackLayerBlock(view: CodeProjectPullRequestDetailView): string | undefined {
  const { detail } = view;
  if (detail.state !== "observed") return "could not be read";
  if (view.freshness.status !== "fresh" || detail.freshness !== "fresh" || detail.ambiguous) {
    return "has no fresh GitHub observation";
  }
  if (detail.pullRequestState === "draft") return "is a draft";
  if (detail.pullRequestState !== "open") return "is no longer open";
  if (detail.mergeability === "conflicting") return "has merge conflicts";
  if (detail.mergeability !== "mergeable") return "is not known to merge cleanly yet";
  if (detail.headSha === "") return "could not be read";
  return undefined;
}

/** Validates freshly read stack layers bottom-first before showing stack merge confirmation. */
export function reviewMobileStack(
  views: ReadonlyArray<CodeProjectPullRequestDetailView>,
): ReviewedMobileStack {
  const observed: CodeProjectPullRequestDetailObserved[] = [];
  for (const view of views) {
    const block = stackLayerBlock(view);
    if (block !== undefined || view.detail.state !== "observed") {
      return {
        status: "blocked",
        reason: `#${String(view.query.number)} ${block ?? "could not be read"}.`,
      };
    }
    const below = observed[observed.length - 1];
    if (below !== undefined && view.detail.baseBranch !== below.headBranch) {
      return {
        status: "blocked",
        reason: `#${String(view.query.number)} is no longer based on #${String(below.number)}.`,
      };
    }
    observed.push(view.detail);
  }
  const bottom = observed[0];
  if (bottom === undefined) return { status: "blocked", reason: "The stack could not be read." };
  return {
    status: "ready",
    destination: bottom.baseBranch,
    layers: observed.map(({ number, title, headSha }) => ({ number, title, headSha })),
  };
}

function numberWords(numbers: ReadonlyArray<number>): string {
  const words = numbers.map((number) => `#${String(number)}`);
  const last = words.pop();
  if (last === undefined) return "nothing";
  return words.length === 0 ? last : `${words.join(", ")} and ${last}`;
}

export function stackMergeConfirmationCopy(
  stack: Extract<ReviewedMobileStack, { readonly status: "ready" }>,
  method: CodeProjectPullRequestMergeMethod,
): string {
  const heads = stack.layers
    .map((layer) => `#${layer.number} (${layer.headSha.slice(0, 7)})`)
    .join(", ");
  const rewrite =
    method === "merge"
      ? ""
      : " This method rewrites commits, so an upper layer changing the same lines can conflict once the lower lands.";
  return `Merge ${stack.layers.length} pull requests into ${stack.destination} (${heads}) with ${METHOD_WORDS[method]}? Octant merges bottom first and stops at the first layer that changed or cannot merge.${rewrite}`;
}

const STACK_REFUSAL: Readonly<
  Record<
    Extract<CodeProjectPullRequestStackMergeOutcome, { readonly status: "refused" }>["reason"],
    string
  >
> = {
  "not-authorized": "this Project is not authorized for that repository",
  "not-confirmed": "the merge was not confirmed",
  empty: "the stack is empty",
  "too-long": "the stack has too many layers",
  duplicate: "a layer is listed twice",
  "not-a-chain": "its layers no longer build on each other",
  unreadable: "a layer is no longer open or could not be read",
  "base-changed": "the stack lands on another branch than the one you confirmed",
  stale: "a layer changed since you confirmed it",
};

export function stackMergeOutcomeCopy(
  outcome: CodeProjectPullRequestStackMergeOutcome | OwnerUnlockNotGiven,
): string {
  switch (outcome.status) {
    case "merged":
      return `Merged ${numberWords(outcome.merged)}.`;
    case "refused":
      return `Nothing merged: ${STACK_REFUSAL[outcome.reason]}.`;
    case "stopped": {
      const at = `#${String(outcome.stoppedAt)}`;
      const landed = outcome.merged.length === 0 ? "" : `Merged ${numberWords(outcome.merged)}. `;
      const base =
        outcome.retargetedTo === undefined ? "" : ` ${at} is now based on ${outcome.retargetedTo}.`;
      if (outcome.outcome.status === "not-landed") {
        return `${landed}GitHub accepted ${at} but has not landed it yet. Merge the rest of the stack once it has.${base}`;
      }
      return `${landed === "" ? "Nothing merged. " : landed}Stopped at ${at}. ${mergeOutcomeCopy(outcome.outcome)}${base}`;
    }
    case "owner-unlock-required":
    case "owner-unlock-not-given":
      return ownerMergeUnlockCopy(outcome);
  }
}
