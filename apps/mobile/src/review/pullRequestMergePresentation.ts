import {
  ownerMergeUnlockCopy,
  type MobileTestSkips,
  type OwnerUnlockNotGiven,
} from "@octant/client-runtime";
import type {
  CodeProjectPullRequestDetailObserved,
  CodeProjectPullRequestDetailView,
  CodeProjectPullRequestMergeMethod,
  CodeProjectPullRequestMergeOutcome,
  CodeProjectPullRequestStackMergeOutcome,
  CodeProjectPullRequestSwitchOutcome,
} from "@octant/contracts";
import { displayLabelText } from "@octant/domain/display-masking-policy";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";

function skipLabel(value: string): string {
  return formatScreenshotSafeLabel(displayLabelText(value, { enabled: true }), 72);
}

/** Keep even a whole stack short. The notice is display copy only. */
export function testSkipNotice(
  ...groups: ReadonlyArray<(MobileTestSkips & { readonly layer?: string }) | undefined>
): string | undefined {
  const names: string[] = [];
  let count = 0;
  let partial = false;
  for (const group of groups) {
    if (!group?.skips.length) continue;
    count += group.skips.length;
    partial ||= group.truncated;
    for (const { title, path, line } of group.skips) {
      if (names.length === 3) break;
      const layer = group.layer ? group.layer + " " : "";
      names.push(`${layer}${skipLabel(title)} (${skipLabel(path)}:${line})`);
    }
  }
  if (count === 0) return undefined;
  const heading = partial
    ? "Possible new test skips in the partial diff"
    : "Possible new test skips";
  const more = count > names.length ? `\nAnd ${count - names.length} more` : "";
  return `${heading}\n${names.join("\n")}${more}`;
}

const METHOD_WORDS: Readonly<Record<CodeProjectPullRequestMergeMethod, string>> = {
  squash: "squash",
  merge: "a merge commit",
  rebase: "rebase",
};

/** GitLab may accept auto-merge while checks are running. A required rebase must stop for review. */
export function gitlabMergeAvailable(
  detail: CodeProjectPullRequestDetailObserved | undefined,
  mode: "merge" | "when-ready",
): boolean {
  const options = detail?.mergeOptions;
  if (
    !detail ||
    !options ||
    options.viewerMayMerge === false ||
    !detail.headSha ||
    detail.ambiguous ||
    detail.freshness !== "fresh" ||
    detail.pullRequestState !== "open"
  )
    return false;
  if (options.rebaseNeeded) {
    return (
      mode === "merge" &&
      detail.mergeability === "unknown" &&
      options.train === false &&
      detail.headRepository !== "" &&
      detail.headRepository === detail.baseRepository
    );
  }
  return mode === "when-ready" || detail.mergeability === "mergeable";
}

/** The words under the confirm buttons, naming the head the person is about to confirm. */
export function mergeConfirmationCopy(
  mode: "merge" | "when-ready",
  number: number,
  headSha: string,
  method: CodeProjectPullRequestMergeMethod = "squash",
  gitlab?: CodeProjectPullRequestDetailObserved["mergeOptions"],
): string {
  const head = headSha.slice(0, 7);
  const how = METHOD_WORDS[method];
  if (gitlab) {
    const when = mode === "merge" ? "now" : "when ready";
    const result = gitlab.rebaseNeeded
      ? "If GitLab still requires a rebase, Octant rebases the branch and stops for another review."
      : gitlab.train
        ? "GitLab adds it to the merge train."
        : mode === "merge"
          ? "Required checks must pass."
          : "GitLab may merge it immediately if it is ready.";
    return `Merge !${number} ${when}? You reviewed ${head}. GitLab will use ${how}. ${result}`;
  }
  return mode === "merge"
    ? `Merge #${number} now? This merges the head you just reviewed (${head}) with ${how}. Octant refuses if it changed or if the required checks have not all passed.`
    : `Merge #${number} when ready? GitHub merges the head you just reviewed (${head}) with ${how} once its required checks and reviews pass. A new push turns it off.`;
}

export function mergeOutcomeCopy(
  outcome: CodeProjectPullRequestMergeOutcome | OwnerUnlockNotGiven,
  forge?: "gitlab",
): string {
  const provider = forge ? "GitLab" : "GitHub";
  const noun = forge ? "merge request" : "pull request";
  if (outcome.status === "merged") return `Merged ${forge ? "!" : "#"}${outcome.number}.`;
  if (outcome.status === "queued") {
    return `GitLab added !${outcome.number} to its merge train. It lands when the train reaches it.`;
  }
  if (outcome.status === "owner-unlock-required" || outcome.status === "owner-unlock-not-given") {
    return ownerMergeUnlockCopy(outcome);
  }
  if (outcome.status === "unavailable") {
    return outcome.reason === "unauthenticated"
      ? `Merge unavailable: ${provider} sign-in is missing on the host.`
      : outcome.reason === "disconnected"
        ? `Merge unavailable: the host could not reach ${provider}.`
        : `Merge unavailable: the host cannot run the ${provider} command.`;
  }
  const reason: Record<typeof outcome.reason, string> = {
    "not-authorized": "this Project is not connected to that repository",
    "not-open": `the ${noun} is no longer open`,
    "not-mergeable": `${provider} says it is not mergeable`,
    stale: `the ${noun} changed since you reviewed it`,
    conflict: `${provider} reported a merge conflict`,
    failed: `${provider} rejected the merge`,
    "not-confirmed": "the merge was not confirmed",
    "checks-not-passing": "the required checks have not all passed",
    "checks-unknown": "the required checks could not be read",
  };
  return `Merge refused: ${reason[outcome.reason]}.`;
}

export function mergeWhenReadyOutcomeCopy(
  outcome: CodeProjectPullRequestSwitchOutcome | OwnerUnlockNotGiven,
  forge?: "gitlab",
): string {
  const provider = forge ? "GitLab" : "GitHub";
  const noun = forge ? "merge request" : "pull request";
  if (outcome.status === "owner-unlock-required" || outcome.status === "owner-unlock-not-given") {
    return ownerMergeUnlockCopy(outcome);
  }
  if (outcome.status === "applied") {
    if (forge && outcome.view.mergeWhenReady.status === "merged")
      return `Merged !${outcome.view.target.number}.`;
    return outcome.view.mergeWhenReady.status === "on"
      ? `Merge when ready is on. ${provider} merges once the required checks and reviews pass.`
      : "Merge when ready is off.";
  }
  if (outcome.status === "unsupported") {
    if (forge) return "This GitLab project does not allow auto-merge.";
    return "This repository does not allow auto-merge. Turn it on in the repository's GitHub settings, or merge by hand.";
  }
  if (outcome.status === "unavailable") {
    return outcome.reason === "unauthenticated"
      ? `Merge when ready did not change: ${provider} sign-in is missing on the host.`
      : outcome.reason === "disconnected"
        ? `Merge when ready did not change: the host could not reach ${provider}.`
        : `Merge when ready did not change: the host cannot run the ${provider} command.`;
  }
  const reason: Record<typeof outcome.reason, string> = {
    "already-active": `a switch is already active for this ${noun}`,
    "not-authorized": "it was not confirmed, or this Project is not connected to that repository",
    "not-open": `the ${noun} is no longer open`,
    stale: `the ${noun} changed since you reviewed it`,
    "thread-not-linked": `the thread is not linked to this ${noun}`,
    "method-not-allowed": forge
      ? "the project does not allow this method"
      : "the repository does not allow squash merges",
    failed: `${provider} rejected the change`,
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

function stackLayerBlock(
  view: CodeProjectPullRequestDetailView,
  method: CodeProjectPullRequestMergeMethod,
): string | undefined {
  const { detail } = view;
  if (detail.state !== "observed") return "could not be read";
  if (view.freshness.status !== "fresh" || detail.freshness !== "fresh" || detail.ambiguous) {
    return "has no fresh observation";
  }
  if (
    view.query.forge &&
    (!detail.mergeOptions?.methods.includes(method) ||
      detail.mergeOptions.viewerMayMerge === false ||
      detail.mergeOptions.autoMerge ||
      detail.mergeOptions.rebaseNeeded)
  )
    return "cannot merge with the chosen method";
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
  method: CodeProjectPullRequestMergeMethod,
): ReviewedMobileStack {
  const observed: CodeProjectPullRequestDetailObserved[] = [];
  const first = views[0]?.query;
  const sign = first?.forge ? "!" : "#";
  for (const view of views) {
    const query = view.query;
    if (
      first &&
      (query.forge !== first.forge ||
        query.projectId !== first.projectId ||
        query.repositoryOwner !== first.repositoryOwner ||
        query.repositoryName !== first.repositoryName)
    )
      return { status: "blocked", reason: "The stack spans different repositories." };
    const block = stackLayerBlock(view, method);
    if (block !== undefined || view.detail.state !== "observed") {
      return {
        status: "blocked",
        reason: `${sign}${String(view.query.number)} ${block ?? "could not be read"}.`,
      };
    }
    const below = observed[observed.length - 1];
    if (
      query.forge === "gitlab" &&
      below &&
      view.detail.url.split("/-/merge_requests/")[0] !== below.url.split("/-/merge_requests/")[0]
    ) {
      return { status: "blocked", reason: "The stack spans different GitLab repositories." };
    }
    if (below !== undefined && view.detail.baseBranch !== below.headBranch) {
      return {
        status: "blocked",
        reason: `${sign}${String(view.query.number)} is no longer based on ${sign}${String(below.number)}.`,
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

function numberWords(numbers: ReadonlyArray<number>, sign: string): string {
  const words = numbers.map((number) => `${sign}${String(number)}`);
  const last = words.pop();
  if (last === undefined) return "nothing";
  return words.length === 0 ? last : `${words.join(", ")} and ${last}`;
}

export function stackMergeConfirmationCopy(
  stack: Extract<ReviewedMobileStack, { readonly status: "ready" }>,
  method: CodeProjectPullRequestMergeMethod,
  forge?: "gitlab",
): string {
  const heads = stack.layers
    .map((layer) => `${forge ? "!" : "#"}${layer.number} (${layer.headSha.slice(0, 7)})`)
    .join(", ");
  const rewrite =
    method === "merge"
      ? ""
      : " This method rewrites commits, so an upper layer changing the same lines can conflict once the lower lands.";
  return `Merge ${stack.layers.length} ${forge ? "merge requests" : "pull requests"} into ${stack.destination} (${heads}) with ${METHOD_WORDS[method]}? Octant merges bottom first and stops at the first layer that changed or cannot merge.${rewrite}`;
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
  forge?: "gitlab",
): string {
  const sign = forge ? "!" : "#";
  switch (outcome.status) {
    case "merged":
      return `Merged ${numberWords(outcome.merged, sign)}.`;
    case "refused":
      return `Nothing merged: ${STACK_REFUSAL[outcome.reason]}.`;
    case "stopped": {
      const at = `${sign}${String(outcome.stoppedAt)}`;
      const landed =
        outcome.merged.length === 0 ? "" : `Merged ${numberWords(outcome.merged, sign)}. `;
      const base =
        outcome.retargetedTo === undefined ? "" : ` ${at} is now based on ${outcome.retargetedTo}.`;
      if (outcome.outcome.status === "not-landed") {
        return `${landed}${forge ? "GitLab" : "GitHub"} accepted ${at} but has not landed it yet. Merge the rest of the stack once it has.${base}`;
      }
      return `${landed === "" ? "Nothing merged. " : landed}Stopped at ${at}. ${mergeOutcomeCopy(outcome.outcome, forge)}${base}`;
    }
    case "owner-unlock-required":
    case "owner-unlock-not-given":
      return ownerMergeUnlockCopy(outcome);
  }
}
