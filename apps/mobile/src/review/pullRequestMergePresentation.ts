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
import { t, tShared } from "../language/translate";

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
    ? t("Possible new test skips in the partial diff")
    : t("Possible new test skips");
  const more = count > names.length ? t`\nAnd ${count - names.length} more` : "";
  return `${heading}\n${names.join("\n")}${more}`;
}

const METHOD_WORDS: Readonly<Record<CodeProjectPullRequestMergeMethod, string>> = {
  squash: "squash",
  merge: t("a merge commit"),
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
    const when = mode === "merge" ? "now" : t("when ready");
    const result = gitlab.rebaseNeeded
      ? t(
          "If GitLab still requires a rebase, Octant rebases the branch and stops for another review.",
        )
      : gitlab.train
        ? t("GitLab adds it to the merge train.")
        : mode === "merge"
          ? t("Required checks must pass.")
          : t("GitLab may merge it immediately if it is ready.");
    return t`Merge !${number} ${when}? You reviewed ${head}. GitLab will use ${how}. ${result}`;
  }
  return mode === "merge"
    ? t`Merge #${number} now? This merges the head you just reviewed (${head}) with ${how}. Octant refuses if it changed or if the required checks have not all passed.`
    : t`Merge #${number} when ready? GitHub merges the head you just reviewed (${head}) with ${how} once its required checks and reviews pass. A new push turns it off.`;
}

export function mergeOutcomeCopy(
  outcome: CodeProjectPullRequestMergeOutcome | OwnerUnlockNotGiven,
  forge?: "gitlab",
): string {
  const provider = forge ? "GitLab" : "GitHub";
  const noun = forge ? t("merge request") : t("pull request");
  if (outcome.status === "merged") return t`Merged ${forge ? "!" : "#"}${outcome.number}.`;
  if (outcome.status === "queued") {
    return t`GitLab added !${outcome.number} to its merge train. It lands when the train reaches it.`;
  }
  if (outcome.status === "owner-unlock-required" || outcome.status === "owner-unlock-not-given") {
    return tShared(ownerMergeUnlockCopy(outcome));
  }
  if (outcome.status === "unavailable") {
    return outcome.reason === "unauthenticated"
      ? t`Merge unavailable: ${provider} sign-in is missing on the host.`
      : outcome.reason === "disconnected"
        ? t`Merge unavailable: the host could not reach ${provider}.`
        : t`Merge unavailable: the host cannot run the ${provider} command.`;
  }
  const reason: Record<typeof outcome.reason, string> = {
    "not-authorized": t("this Project is not connected to that repository"),
    "not-open": t`the ${noun} is no longer open`,
    "not-mergeable": t`${provider} says it is not mergeable`,
    stale: t`the ${noun} changed since you reviewed it`,
    conflict: t`${provider} reported a merge conflict`,
    failed: t`${provider} rejected the merge`,
    "not-confirmed": t("the merge was not confirmed"),
    "checks-not-passing": t("the required checks have not all passed"),
    "checks-unknown": t("the required checks could not be read"),
  };
  return t`Merge refused: ${reason[outcome.reason]}.`;
}

export function mergeWhenReadyOutcomeCopy(
  outcome: CodeProjectPullRequestSwitchOutcome | OwnerUnlockNotGiven,
  forge?: "gitlab",
): string {
  const provider = forge ? "GitLab" : "GitHub";
  const noun = forge ? t("merge request") : t("pull request");
  if (outcome.status === "owner-unlock-required" || outcome.status === "owner-unlock-not-given") {
    return tShared(ownerMergeUnlockCopy(outcome));
  }
  if (outcome.status === "applied") {
    if (forge && outcome.view.mergeWhenReady.status === "merged")
      return t`Merged !${outcome.view.target.number}.`;
    return outcome.view.mergeWhenReady.status === "on"
      ? t`Merge when ready is on. ${provider} merges once the required checks and reviews pass.`
      : t("Merge when ready is off.");
  }
  if (outcome.status === "unsupported") {
    if (forge) return t("This GitLab project does not allow auto-merge.");
    return t(
      "This repository does not allow auto-merge. Turn it on in the repository's GitHub settings, or merge by hand.",
    );
  }
  if (outcome.status === "unavailable") {
    return outcome.reason === "unauthenticated"
      ? t`Merge when ready did not change: ${provider} sign-in is missing on the host.`
      : outcome.reason === "disconnected"
        ? t`Merge when ready did not change: the host could not reach ${provider}.`
        : t`Merge when ready did not change: the host cannot run the ${provider} command.`;
  }
  const reason: Record<typeof outcome.reason, string> = {
    "already-active": t`a switch is already active for this ${noun}`,
    "not-authorized": t(
      "it was not confirmed, or this Project is not connected to that repository",
    ),
    "not-open": t`the ${noun} is no longer open`,
    stale: t`the ${noun} changed since you reviewed it`,
    "thread-not-linked": t`the thread is not linked to this ${noun}`,
    "method-not-allowed": forge
      ? t("the project does not allow this method")
      : t("the repository does not allow squash merges"),
    failed: t`${provider} rejected the change`,
  };
  return t`Merge when ready did not change: ${reason[outcome.reason]}.`;
}

export interface ReviewedMobileStackLayer {
  readonly headBranch: string;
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
  if (detail.state !== "observed") return t("could not be read");
  if (view.freshness.status !== "fresh" || detail.freshness !== "fresh" || detail.ambiguous) {
    return t("has no fresh observation");
  }
  if (
    view.query.forge &&
    (!detail.mergeOptions?.methods.includes(method) ||
      detail.mergeOptions.viewerMayMerge === false ||
      detail.mergeOptions.autoMerge ||
      detail.mergeOptions.rebaseNeeded)
  )
    return t("cannot merge with the chosen method");
  if (detail.pullRequestState === "draft") return t("is a draft");
  if (detail.pullRequestState !== "open") return t("is no longer open");
  if (detail.mergeability === "conflicting") return t("has merge conflicts");
  if (detail.mergeability !== "mergeable") return t("is not known to merge cleanly yet");
  if (detail.headSha === "") return t("could not be read");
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
      return { status: "blocked", reason: t("The stack spans different repositories.") };
    const block = stackLayerBlock(view, method);
    if (block !== undefined || view.detail.state !== "observed") {
      return {
        status: "blocked",
        reason: `${sign}${String(view.query.number)} ${block ?? t("could not be read")}.`,
      };
    }
    const below = observed[observed.length - 1];
    if (
      query.forge === "gitlab" &&
      below &&
      view.detail.url.split("/-/merge_requests/")[0] !== below.url.split("/-/merge_requests/")[0]
    ) {
      return { status: "blocked", reason: t("The stack spans different GitLab repositories.") };
    }
    if (below !== undefined && view.detail.baseBranch !== below.headBranch) {
      return {
        status: "blocked",
        reason: t`${sign}${String(view.query.number)} is no longer based on ${sign}${String(below.number)}.`,
      };
    }
    observed.push(view.detail);
  }
  const bottom = observed[0];
  if (bottom === undefined) return { status: "blocked", reason: t("The stack could not be read.") };
  return {
    status: "ready",
    destination: bottom.baseBranch,
    layers: observed.map(({ number, title, headSha, headBranch }) => ({
      number,
      title,
      headSha,
      headBranch,
    })),
  };
}

function numberWords(numbers: ReadonlyArray<number>, sign: string): string {
  const words = numbers.map((number) => `${sign}${String(number)}`);
  const last = words.pop();
  if (last === undefined) return t("nothing");
  return words.length === 0 ? last : t`${words.join(", ")} and ${last}`;
}

export function stackMergeConfirmationCopy(
  stack: Extract<ReviewedMobileStack, { readonly status: "ready" }>,
  method: CodeProjectPullRequestMergeMethod,
  forge?: "gitlab",
): string {
  const heads = stack.layers
    .map(
      (layer) =>
        `${forge ? "!" : "#"}${layer.number} ${layer.headBranch} (${layer.headSha.slice(0, 7)})`,
    )
    .join(", ");
  const rewrite =
    method === "merge"
      ? ""
      : t(
          " This method rewrites commits, so an upper layer changing the same lines can conflict once the lower lands.",
        );
  return forge
    ? t`Merge ${stack.layers.length} merge requests into ${stack.destination} (${heads}) with ${METHOD_WORDS[method]}? Octant merges bottom first and stops at the first layer that changed or cannot merge.${rewrite}`
    : t`Merge ${stack.layers.length} pull requests into ${stack.destination} (${heads}) with ${METHOD_WORDS[method]}? Octant merges bottom first and stops at the first layer that changed or cannot merge.${rewrite}`;
}

const STACK_REFUSAL: Readonly<
  Record<
    Extract<CodeProjectPullRequestStackMergeOutcome, { readonly status: "refused" }>["reason"],
    string
  >
> = {
  "not-authorized": t("this Project is not authorized for that repository"),
  "not-confirmed": t("the merge was not confirmed"),
  empty: t("the stack is empty"),
  "too-long": t("the stack has too many layers"),
  duplicate: t("a layer is listed twice"),
  "not-a-chain": t("its layers no longer build on each other"),
  unreadable: t("a layer is no longer open or could not be read"),
  "base-changed": t("the stack lands on another branch than the one you confirmed"),
  stale: t("a layer changed since you confirmed it"),
};

export function stackMergeOutcomeCopy(
  outcome: CodeProjectPullRequestStackMergeOutcome | OwnerUnlockNotGiven,
  forge?: "gitlab",
): string {
  const sign = forge ? "!" : "#";
  switch (outcome.status) {
    case "merged":
      return t`Merged ${numberWords(outcome.merged, sign)}.`;
    case "refused":
      return t`Nothing merged: ${STACK_REFUSAL[outcome.reason]}.`;
    case "stopped": {
      const at = `${sign}${String(outcome.stoppedAt)}`;
      const landed =
        outcome.merged.length === 0 ? "" : t`Merged ${numberWords(outcome.merged, sign)}. `;
      const base =
        outcome.retargetedTo === undefined
          ? ""
          : t` ${at} is now based on ${outcome.retargetedTo}.`;
      if (outcome.outcome.status === "not-landed") {
        return forge
          ? t`${landed}GitLab accepted ${at} but has not landed it yet. Merge the rest of the stack once it has.${base}`
          : t`${landed}GitHub accepted ${at} but has not landed it yet. Merge the rest of the stack once it has.${base}`;
      }
      return t`${landed === "" ? t("Nothing merged. ") : landed}Stopped at ${at}. ${mergeOutcomeCopy(outcome.outcome, forge)}${base}`;
    }
    case "owner-unlock-required":
    case "owner-unlock-not-given":
      return tShared(ownerMergeUnlockCopy(outcome));
  }
}
