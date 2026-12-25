/**
 * `octant_pull_request`'s review, comment, update and merge on a GitLab Project.
 *
 * They go to the Project's own GitLab authority, never to `gh`, so they work
 * on a host without it. The tool decided whether to ask exactly as it does on
 * GitHub; the authority reads the thread's posture and the Project's choice
 * again. GitLab's own words (`!12`, usernames, no labels) are told to the
 * agent here, in GitLab results only, so the description every agent reads
 * stays the same.
 */
import type { CodeThreadId, EventActor, ProjectId, WindowId } from "@octant/contracts";
import {
  gitlabRefusalOf,
  type GitlabAgentMerge,
  type GitlabAgentMergeOutcome,
  type GitlabAgentOutcome,
  type GitlabAgentRefusal,
  type GitlabAgentWrite,
  type GitlabMergeRequestActions,
} from "./gitlabMergeRequestActions";
import type {
  CodePullRequestExtendedPort,
  PullRequestExtendedOutcome,
} from "./pullRequestExtendedPort";

/** What the extended port needs to act on a GitLab Project's merge requests. */
export interface PullRequestExtendedGitlab {
  /** Whether the Project's merge requests live on GitLab, including self-managed instances. */
  readonly forge: (projectId: ProjectId) => Promise<"gitlab" | undefined>;
  readonly actions: Pick<GitlabMergeRequestActions, "agentLocate" | "agentWrite" | "agentMerge">;
}

type Input<Name extends "review" | "respondThread" | "updateExtended" | "mergeExtended"> =
  Parameters<CodePullRequestExtendedPort[Name]>[0];

const QUICK_ACTION =
  "A line that starts with / would run a GitLab quick action. Octant does not send it: indent the line or put it in a code block. Nothing reached GitLab.";
const SERVER_PROJECT =
  "GitLab merge requests in a Project on a server are not available in Octant yet. Nothing reached GitLab.";

function fail(error: string, message: string): PullRequestExtendedOutcome {
  return { result: { error, message }, isError: true };
}

function ok(number: number, result: Readonly<Record<string, unknown>>): PullRequestExtendedOutcome {
  return {
    result: { ...result, number, forge: "gitlab", reference: `!${number}` },
    isError: false,
  };
}

/**
 * What the agent is told when GitLab's authority did not do the write. The
 * reasons a GitLab refusal shares with GitHub keep GitHub's error codes, so an
 * agent that handles one handles both.
 */
function refusal(
  outcome: GitlabAgentRefusal,
  action: "review" | "comment" | "thread-resolve" | "update",
  number: number | undefined,
): PullRequestExtendedOutcome {
  const named = number === undefined ? "the merge request" : `!${number}`;
  if (outcome.status === "unobserved") {
    return fail(
      "pull-request-unavailable",
      "GitLab took the merge request, but Octant could not find it again. List the open merge requests before trying again.",
    );
  }
  if (outcome.status === "unavailable") {
    return fail(
      "pull-request-unavailable",
      outcome.reason === "unauthenticated"
        ? "GitLab is signed out on this computer. Sign in with glab, then try again."
        : `GitLab could not be reached, or did not answer. Read ${named} again before trying again.`,
    );
  }
  switch (outcome.reason) {
    case "plan":
      return fail("plan-mode-read-only", "Plan access changes nothing on GitLab.");
    case "comments-not-allowed":
      return fail(
        "pull-request-approval-required",
        "This Project's choice does not cover this post any longer, so it needs the person's approval. Nothing reached GitLab.",
      );
    case "not-authorized":
      return fail(
        "pull-request-repository-unavailable",
        "This Project has no GitLab project Octant could resolve. Nothing reached GitLab.",
      );
    case "server-project":
      return fail("pull-request-unavailable", SERVER_PROJECT);
    case "quick-action":
      return fail("invalid-pull-request-input", QUICK_ACTION);
    case "head-required":
      return fail(
        "invalid-pull-request-input",
        "Approving a merge request requires expectedHeadSha matching its current head.",
      );
    case "number-required":
      return fail(
        "pull-request-not-found",
        "This thread's branch has no single open merge request. Name the merge request's number.",
      );
    case "stale":
      return fail(
        "pull-request-stale",
        `The head of ${named} moved, or changed while this posted. Read it again before trying again.`,
      );
    case "reviewer-not-found":
      return fail(
        "pull-request-update-reviewer-not-found",
        "GitLab knows no user by that name. GitLab reviewers are named by username.",
      );
    case "invalid":
      return fail(
        `pull-request-${action}-invalid`,
        `GitLab refused that input. Check the text, each comment's file and line, and the discussion id. A pending draft of yours on ${named} also stops a review.`,
      );
    case "failed":
      return fail(
        `pull-request-${action}-failed`,
        `GitLab refused it, or did not record all of it; your role on the project may not allow it. Read ${named} again to see what was posted.`,
      );
    default:
      return fail(`pull-request-${action}-${outcome.reason}`, `GitLab refused it for ${named}.`);
  }
}

/** The merge request the agent named, or the open one of the thread's branch. */
async function chosenNumber(
  gitlab: PullRequestExtendedGitlab,
  input: {
    readonly windowId: WindowId;
    readonly threadId: CodeThreadId;
    readonly number?: number;
  },
  action: "review" | "comment" | "thread-resolve" | "update",
  signal: AbortSignal,
): Promise<{ readonly number: number } | { readonly refused: PullRequestExtendedOutcome }> {
  if (input.number !== undefined) return { number: input.number };
  const located = await gitlab.actions.agentLocate(input.windowId, input.threadId, signal);
  return located.status === "found"
    ? { number: located.number }
    : { refused: refusal(located, action, undefined) };
}

/** A repository-relative path GitLab can place a line comment in. */
function placeablePath(path: string): boolean {
  return !path.startsWith("/") && !path.includes("\\") && !path.split("/").includes("..");
}

export async function gitlabReview(
  gitlab: PullRequestExtendedGitlab,
  input: Input<"review">,
  signal: AbortSignal,
): Promise<PullRequestExtendedOutcome> {
  for (const entry of input.comments ?? []) {
    if (entry.startLine !== undefined && entry.startLine > entry.line) {
      return fail(
        "invalid-pull-request-input",
        `Review comment startLine (${entry.startLine}) cannot be greater than line (${entry.line}).`,
      );
    }
    if (!placeablePath(entry.path)) {
      return fail(
        "invalid-pull-request-input",
        "A review comment's path is relative to the repository root, without .. or a leading /.",
      );
    }
  }
  const chosen = await chosenNumber(gitlab, input, "review", signal);
  if ("refused" in chosen) return chosen.refused;
  const verdict = input.verdict;
  if (verdict === "unapprove") {
    const outcome = await gitlab.actions.agentWrite(
      input.windowId,
      input.threadId,
      { kind: "unapprove", number: chosen.number },
      signal,
    );
    if (outcome.status !== "done") return refusal(narrow(outcome), "review", chosen.number);
    return ok(chosen.number, { status: "unapproved" });
  }
  const comments = input.comments?.map((entry) => ({
    path: entry.path,
    line: entry.line,
    ...(entry.startLine === undefined ? {} : { startLine: entry.startLine }),
    side: entry.side === "old" ? ("LEFT" as const) : ("RIGHT" as const),
    body: entry.body,
  }));
  const outcome = await gitlab.actions.agentWrite(
    input.windowId,
    input.threadId,
    {
      kind: "review",
      number: chosen.number,
      event: verdict,
      ...(input.expectedHeadSha === undefined ? {} : { expectedHeadSha: input.expectedHeadSha }),
      ...(input.body === undefined ? {} : { body: input.body }),
      ...(comments === undefined || comments.length === 0 ? {} : { comments }),
    },
    signal,
  );
  if (outcome.status !== "done") return refusal(narrow(outcome), "review", chosen.number);
  return ok(chosen.number, {
    status: "reviewed",
    verdict: input.verdict,
    ...(input.expectedHeadSha === undefined ? {} : { headSha: input.expectedHeadSha }),
    ...(comments === undefined ? {} : { lineComments: comments.length }),
  });
}

export async function gitlabRespond(
  gitlab: PullRequestExtendedGitlab,
  input: Input<"respondThread">,
  signal: AbortSignal,
): Promise<PullRequestExtendedOutcome> {
  const claim = input.claim;
  // Only the tool says why a post may go ahead; a call that does not say is
  // not one the person's choice or their answer covers.
  if (claim === undefined) {
    return fail(
      "pull-request-approval-required",
      "A comment on GitLab needs the person's approval or the Project's choice. Nothing reached GitLab.",
    );
  }
  const hasBody = input.body !== undefined && input.body.trim().length > 0;
  if (input.reviewThreadId === undefined && !hasBody) {
    return fail("invalid-pull-request-input", "body is required when reviewThreadId is omitted.");
  }
  const action = input.resolved === undefined ? "comment" : "thread-resolve";
  const chosen = await chosenNumber(gitlab, input, action, signal);
  if ("refused" in chosen) return chosen.refused;
  const number = chosen.number;
  const send = (write: GitlabAgentWrite) =>
    gitlab.actions.agentWrite(input.windowId, input.threadId, write, signal);
  if (input.reviewThreadId === undefined) {
    const posted = await send({ kind: "comment", number, body: input.body ?? "", claim });
    if (posted.status !== "done") return refusal(narrow(posted), "comment", number);
    return ok(number, { status: "commented" });
  }
  const threadId = input.reviewThreadId;
  if (hasBody) {
    const reply = await send({ kind: "reply", number, threadId, body: input.body ?? "", claim });
    if (reply.status !== "done") return refusal(narrow(reply), "comment", number);
  }
  if (input.resolved !== undefined) {
    const resolved = await send({
      kind: "resolve",
      number,
      threadId,
      resolved: input.resolved,
      claim,
    });
    if (resolved.status !== "done") return refusal(narrow(resolved), "thread-resolve", number);
  }
  return ok(number, {
    status: input.resolved === undefined ? "replied" : input.resolved ? "resolved" : "reopened",
    reviewThreadId: threadId,
    ...(hasBody ? { replied: true } : {}),
    ...(input.resolved === undefined ? {} : { resolved: input.resolved }),
  });
}

export async function gitlabUpdate(
  gitlab: PullRequestExtendedGitlab,
  input: Input<"updateExtended">,
  signal: AbortSignal,
  endOwnWatch: (number: number) => Promise<void>,
): Promise<PullRequestExtendedOutcome> {
  // Refused before anything is sent, so a label request never leaves half an
  // update behind.
  if ((input.addLabels?.length ?? 0) > 0 || (input.removeLabels?.length ?? 0) > 0) {
    return fail(
      "pull-request-labels-unavailable",
      "Labels on GitLab merge requests are not available in Octant yet. Nothing was changed.",
    );
  }
  const chosen = await chosenNumber(gitlab, input, "update", signal);
  if ("refused" in chosen) return chosen.refused;
  const number = chosen.number;
  const send = (write: GitlabAgentWrite) =>
    gitlab.actions.agentWrite(input.windowId, input.threadId, write, signal);
  const updated: string[] = [];
  const steps: ReadonlyArray<readonly [GitlabAgentWrite | undefined, ReadonlyArray<string>]> = [
    [
      input.state === undefined ? undefined : { kind: "state", number, state: input.state },
      input.state === undefined ? [] : [`state:${input.state}`],
    ],
    [
      input.title === undefined && input.body === undefined
        ? undefined
        : {
            kind: "edit",
            number,
            ...(input.title === undefined ? {} : { title: input.title }),
            ...(input.body === undefined ? {} : { body: input.body }),
          },
      [
        ...(input.title === undefined ? [] : ["title"]),
        ...(input.body === undefined ? [] : ["body"]),
      ],
    ],
    [
      input.draft === undefined ? undefined : { kind: "draft", number, draft: input.draft },
      ["draft"],
    ],
    [
      (input.requestReviewers?.length ?? 0) > 0 || (input.removeReviewers?.length ?? 0) > 0
        ? {
            kind: "reviewers",
            number,
            add: input.requestReviewers ?? [],
            remove: input.removeReviewers ?? [],
          }
        : undefined,
      ["reviewers"],
    ],
  ];
  for (const [write, names] of steps) {
    if (write === undefined) continue;
    const outcome = await send(write);
    if (outcome.status !== "done") return refusal(narrow(outcome), "update", number);
    if (write.kind === "state" && write.state === "closed") await endOwnWatch(number);
    updated.push(...names);
  }
  return ok(number, {
    status: "updated",
    updated,
    ...(input.draft === undefined ? {} : { draft: input.draft }),
  });
}

/** A create answer never comes back from these writes; `done` was handled by the caller. */
function narrow(outcome: GitlabAgentOutcome): GitlabAgentRefusal {
  return gitlabRefusalOf(outcome) ?? { status: "unavailable", reason: "unavailable" };
}

/**
 * An agent's merge, auto-merge or stack merge. The tool asked the person
 * unless a stored choice stood in, and says which; GitLab's authority reads
 * Plan and that choice again. The GitLab rules an agent meets here (the
 * project's methods, a merge train, Octant's rebase) are told in these
 * answers only.
 */
export async function gitlabMerge(
  gitlab: PullRequestExtendedGitlab,
  input: Input<"mergeExtended">,
  signal: AbortSignal,
  actor: EventActor,
  endOwnWatch: (number: number) => Promise<void>,
): Promise<PullRequestExtendedOutcome> {
  const claim = input.claim;
  if (claim === undefined) {
    return fail(
      "pull-request-approval-required",
      "A merge on GitLab needs the person's approval or a stored choice that allows it. Nothing reached GitLab.",
    );
  }
  if (input.method === "fast-forward") {
    return fail("invalid-pull-request-input", GITLAB_FAST_FORWARD);
  }
  const named = input.number === undefined ? {} : { number: input.number };
  const request = { ...named, method: input.method, headSha: input.headSha, claim };
  const merge: GitlabAgentMerge =
    input.stack === true
      ? { kind: "stack-up-to", ...request }
      : { kind: input.auto === true ? "auto-merge" : "merge", ...request };
  const outcome = await gitlab.actions.agentMerge(
    input.windowId,
    input.threadId,
    merge,
    signal,
    actor,
  );
  if (merge.kind === "merge" && outcome.status === "merged" && "number" in outcome)
    await endOwnWatch(outcome.number);
  return mergeAnswer(
    outcome,
    merge.kind === "stack-up-to",
    input.number,
    input.method,
    input.headSha,
  );
}

/** Told before anything is asked: GitLab's own fast-forward is a project setting. */
export const GITLAB_FAST_FORWARD =
  "GitLab has no fast-forward method of its own: a project set to fast-forward merges with rebase. Use merge, squash or rebase, as the project allows. Nothing reached GitLab.";

function mergeAnswer(
  outcome: GitlabAgentMergeOutcome,
  stack: boolean,
  number: number | undefined,
  method: string,
  headSha: string,
): PullRequestExtendedOutcome {
  const named = number === undefined ? "the merge request" : `!${number}`;
  switch (outcome.status) {
    case "merged":
      if ("merged" in outcome) {
        return {
          result: { status: "merged", method, layers: outcome.merged, forge: "gitlab" },
          isError: false,
        };
      }
      return ok(outcome.number, { status: "merged", method, mergedAt: outcome.mergedAt });
    case "queued":
      return ok(outcome.number, {
        status: "queued",
        message: `GitLab added !${outcome.number} to its merge train; it lands when the train does.`,
      });
    case "auto-merge-enabled":
      return ok(outcome.number, {
        status: "auto-merge-enabled",
        method,
        headSha,
        ...(outcome.queued
          ? {
              queued: true,
              message: `GitLab added !${outcome.number} to its merge train; it lands when the train does.`,
            }
          : {}),
      });
    case "stopped":
      return ok(outcome.stoppedAt, {
        status: "stopped",
        method,
        merged: outcome.merged,
        outcome: outcome.outcome,
        message: stackStopped(outcome),
      });
    case "unavailable":
      return fail(
        "pull-request-unavailable",
        outcome.reason === "unauthenticated"
          ? "GitLab is signed out on this computer. Sign in with glab, then try again."
          : `GitLab could not be reached, or did not answer. Read ${named} again before trying again.`,
      );
    case "refused":
      return mergeRefusal(outcome, stack, number, named);
    default:
      return fail(
        "pull-request-unavailable",
        `GitLab could not be reached, or did not answer. Read ${named} again before trying again.`,
      );
  }
}

function stackStopped(
  outcome: Extract<GitlabAgentMergeOutcome, { readonly status: "stopped" }>,
): string {
  const at = `!${outcome.stoppedAt}`;
  if (outcome.outcome.status === "not-landed") {
    return `GitLab accepted ${at} but has not landed it yet, as with a merge train. Merge the rest of the stack once it has.`;
  }
  if (outcome.outcome.status === "refused" && outcome.outcome.reason === "stale") {
    return `The head of ${at} moved, or Octant rebased it. Read the stack again, then merge it again.`;
  }
  return `The stack stopped at ${at}; nothing above it was merged.`;
}

function mergeRefusal(
  outcome: Extract<GitlabAgentMergeOutcome, { readonly status: "refused" }>,
  stack: boolean,
  number: number | undefined,
  named: string,
): PullRequestExtendedOutcome {
  const reference = number === undefined ? {} : { forge: "gitlab", reference: `!${number}` };
  switch (outcome.reason) {
    case "plan":
      return fail("plan-mode-read-only", "Plan access changes nothing on GitLab.");
    case "server-project":
      return fail("pull-request-unavailable", SERVER_PROJECT);
    case "not-authorized":
      return fail(
        "pull-request-repository-unavailable",
        "This Project has no GitLab project Octant could resolve. Nothing reached GitLab.",
      );
    case "number-required":
      return fail(
        "pull-request-not-found",
        "This thread's branch has no single open merge request. Name the merge request's number.",
      );
    case "merge-not-allowed":
      return fail(
        "pull-request-merge-not-allowed",
        "No stored choice allows this merge any longer, so it needs the person's approval. Nothing reached GitLab.",
      );
    case "stale":
      if (
        "rebased" in outcome &&
        outcome.rebased === true &&
        outcome.currentHeadSha !== undefined
      ) {
        return {
          result: {
            error: "pull-request-merge-stale",
            message: `Octant rebased ${named}. Merge again with head ${outcome.currentHeadSha}.`,
            currentHeadSha: outcome.currentHeadSha,
            ...reference,
          },
          isError: true,
        };
      }
      return fail(
        stack ? "pull-request-stack-merge-stale" : "pull-request-merge-stale",
        `The head of ${named}, or a layer below it, moved, or its target branch changed. Read it again before merging.`,
      );
    case "not-mergeable":
      return fail(
        "pull-request-merge-not-mergeable",
        `GitLab will not merge ${named} that way now: the project may not allow that method, or it is a draft, has conflicts or needs a rebase Octant may not run. Read it again.`,
      );
    case "checks-not-passing":
    case "checks-unknown":
      return fail(
        `pull-request-merge-${outcome.reason}`,
        `The required jobs of the pipeline for ${named}'s current head have not all passed. Merge once they have, or turn on auto-merge.`,
      );
    case "not-open":
      return fail("pull-request-merge-not-open", `${named} is not open.`);
    default:
      return stack
        ? fail(
            `pull-request-stack-merge-${outcome.reason}`,
            "Octant could not read the stack as one chain of open merge requests, so nothing was merged. Read the merge requests again.",
          )
        : fail(
            `pull-request-merge-${outcome.reason}`,
            `GitLab did not merge ${named}; your role on the project may not allow it. Read it again to see where it stands.`,
          );
  }
}
