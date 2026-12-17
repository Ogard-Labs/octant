import type {
  CodeProjectPullRequestDetailObserved,
  CodeProjectPullRequestForge,
  CodeProjectPullRequestDetailView,
  CodeProjectPullRequestStackMergeOutcome,
  CodeProjectPullRequestStackRebaseOutcome,
} from "@octant/contracts";
import { ownerMergeUnlockCopy, type OwnerUnlockNotGiven } from "@octant/client-runtime";
import { mergeOutcomeCopy } from "./ProjectPullRequestSupport";

/** How a layer is written: `!12` on GitLab, `#12` otherwise. */
function mark(number: number, forge: CodeProjectPullRequestForge | undefined): string {
  return `${forge === "gitlab" ? "!" : "#"}${String(number)}`;
}

/** "#1", "#1 and #2", "#1, #2 and #3". */
function numberWords(numbers: ReadonlyArray<number>, forge?: CodeProjectPullRequestForge): string {
  const words = numbers.map((number) => mark(number, forge));
  const last = words.pop();
  if (last === undefined) return "nothing";
  return words.length === 0 ? last : `${words.join(", ")} and ${last}`;
}

export interface ReviewedStackLayer {
  readonly number: number;
  readonly title: string;
  readonly headSha: string;
}

export type ReviewedStack =
  | {
      readonly status: "ready";
      readonly layers: ReadonlyArray<ReviewedStackLayer>;
      /** The branch the whole stack lands on. */
      readonly destination: string;
    }
  | { readonly status: "blocked"; readonly reason: string };

/**
 * What stops a layer. A rebase moves drafts and conflicting layers too: a
 * conflict with the base is what a rebase is for.
 */
function layerBlock(
  view: CodeProjectPullRequestDetailView,
  purpose: "merge" | "rebase",
  forge: CodeProjectPullRequestForge | undefined,
): string | undefined {
  const { detail } = view;
  if (detail.state !== "observed") return "could not be read";
  if (view.freshness.status !== "fresh" || detail.freshness !== "fresh" || detail.ambiguous) {
    return forge === "gitlab" ? "has no fresh GitLab read" : "has no fresh GitHub observation";
  }
  if (purpose === "rebase") {
    if (detail.pullRequestState !== "open" && detail.pullRequestState !== "draft")
      return "is no longer open";
    return detail.headSha === "" ? "could not be read" : undefined;
  }
  if (detail.pullRequestState === "draft") return "is a draft";
  if (detail.pullRequestState !== "open") return "is no longer open";
  if (detail.mergeability === "conflicting") return "has merge conflicts";
  if (detail.mergeability !== "mergeable") return "is not known to merge cleanly yet";
  if (detail.headSha === "") return "could not be read";
  return undefined;
}

/**
 * What a stack merge would send, from a reading of every layer made for the
 * confirmation. The cached list said they were one stack; the branches are
 * checked again here, because a layer may have landed or moved since.
 */
export function reviewStack(
  views: ReadonlyArray<CodeProjectPullRequestDetailView>,
  purpose: "merge" | "rebase" = "merge",
  forge?: CodeProjectPullRequestForge,
): ReviewedStack {
  const observed: CodeProjectPullRequestDetailObserved[] = [];
  for (const view of views) {
    const block = layerBlock(view, purpose, forge);
    if (block !== undefined || view.detail.state !== "observed") {
      return {
        status: "blocked",
        reason: `${mark(view.query.number, forge)} ${block ?? "could not be read"}.`,
      };
    }
    const below = observed[observed.length - 1];
    if (below !== undefined && view.detail.baseBranch !== below.headBranch) {
      return {
        status: "blocked",
        reason: `${mark(view.query.number, forge)} is no longer based on ${mark(below.number, forge)}.`,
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

/** What landed, and why it stopped where it did. */
export function stackMergeOutcomeCopy(
  outcome: CodeProjectPullRequestStackMergeOutcome | OwnerUnlockNotGiven,
  forge?: CodeProjectPullRequestForge,
): string {
  switch (outcome.status) {
    case "merged":
      return `Merged ${numberWords(outcome.merged, forge)}. Refreshing the review state.`;
    case "refused":
      return `Nothing merged: ${STACK_REFUSAL[outcome.reason]}.`;
    case "stopped": {
      const at = mark(outcome.stoppedAt, forge);
      const landed =
        outcome.merged.length === 0 ? "" : `Merged ${numberWords(outcome.merged, forge)}. `;
      // Its base is part of what happened: it was changed for this merge and stays.
      const base =
        outcome.retargetedTo === undefined ? "" : ` ${at} is now based on ${outcome.retargetedTo}.`;
      if (outcome.outcome.status === "not-landed") {
        return forge === "gitlab"
          ? `${landed}GitLab accepted ${at} but has not landed it yet, as with a merge train. Merge the rest of the stack once it has.${base}`
          : `${landed}GitHub accepted ${at} but has not landed it yet, as with a merge queue. Merge the rest of the stack once it has.${base}`;
      }
      const stopped = mergeOutcomeCopy(
        outcome.outcome,
        forge === "gitlab" ? { number: outcome.stoppedAt } : undefined,
      );
      return `${landed === "" ? "Nothing merged. " : landed}Stopped at ${at}. ${stopped}${base}`;
    }
    case "owner-unlock-required":
    case "owner-unlock-not-given":
      return ownerMergeUnlockCopy(outcome);
  }
}

const STACK_REBASE_REFUSAL: Readonly<
  Record<
    Extract<CodeProjectPullRequestStackRebaseOutcome, { readonly status: "refused" }>["reason"],
    string
  >
> = {
  "not-authorized": "only you, at this computer or a device paired as you, can rebase a stack",
  "not-confirmed": "the rebase was not confirmed",
  empty: "the stack is empty",
  duplicate: "a layer is listed twice",
  "not-a-chain":
    "its layers do not build on each other, a layer below the top lives in a fork, or a layer is the default branch",
  unreadable: "a layer is no longer open or could not be read",
  "base-changed": "the stack is based on another branch than the one you confirmed",
  stale: "a layer changed since you confirmed it",
  "head-not-pushable": "a layer's branch lives in a repository you cannot push to",
  "push-permission-unreadable":
    "GitHub could not say whether you can push a layer's branch. Try again",
};

/** What a stack rebase moved, or why it moved nothing. */
export function stackRebaseOutcomeCopy(outcome: CodeProjectPullRequestStackRebaseOutcome): string {
  switch (outcome.status) {
    case "rebased": {
      const moved = outcome.layers.filter((layer) => layer.oldHead !== layer.newHead);
      const diverged =
        outcome.divergedBranches.length === 0
          ? ""
          : ` A thread checkout on ${outcome.divergedBranches.join(", ")} still has the old commits; reset it to the pushed head or rebase it onto that head.`;
      return `Rebased and pushed ${numberWords(moved.map((layer) => layer.number))}.${diverged}`;
    }
    case "up-to-date":
      return "The stack is already based on its branch. Nothing was pushed.";
    case "refused":
      return `Nothing was pushed: ${STACK_REBASE_REFUSAL[outcome.reason]}.`;
    case "conflict": {
      const paths = outcome.paths.length === 0 ? "" : ` in ${outcome.paths.join(", ")}`;
      return `Nothing was pushed: #${String(outcome.number)} conflicts${paths}. Resolve it in a thread, then rebase again.`;
    }
    case "push-refused": {
      const unconfirmed = outcome.unconfirmed ?? [];
      const divergedBranches = outcome.divergedBranches ?? [];
      const unknown =
        unconfirmed.length === 0
          ? ""
          : ` Whether ${numberWords(unconfirmed)} moved could not be read; check ${unconfirmed.length === 1 ? "it" : "them"} on GitHub before rebasing again.`;
      const diverged =
        divergedBranches.length === 0
          ? ""
          : ` A thread checkout on ${divergedBranches.join(", ")} still has the old commits; reset it to the pushed head or rebase it onto that head.`;
      const lead =
        outcome.moved.length > 0
          ? `Pushed ${numberWords(outcome.moved)}, then the push stopped: the remote refused the rest, or a branch moved meanwhile. Check each layer before rebasing again.`
          : unconfirmed.length > 0
            ? "The push did not finish."
            : "Nothing was pushed: the remote refused the push, or a branch moved meanwhile.";
      return `${lead}${unknown}${diverged}`;
    }
    case "timed-out":
      return "Nothing was pushed: Git took too long to fetch or rebase the stack, so it was stopped. Try again.";
    case "unavailable":
      return "Nothing was pushed: the stack could not be rebased on this computer now.";
    case "busy":
      return "Another stack rebase is running in this repository. Try again when it ends.";
  }
}
