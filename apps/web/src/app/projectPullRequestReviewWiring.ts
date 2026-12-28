import type {
  CheckoutThreadClient,
  OwnerUnlockNotGiven,
  PullRequestReviewClient,
} from "@octant/client-runtime";
import type {
  CodeProjectPullRequestMergeMethod,
  CodeProjectPullRequestMergeOutcome,
  CodePullRequestLineNotesSource,
  ThreadId,
  ThreadBoardPullRequestIdentity,
} from "@octant/contracts";
import { decodeCodeOperationId } from "@octant/contracts/code-operations";
import type { CodeLineNotesSendResult } from "../checkout/CodeLineNotes";
import type { ProjectPullRequestReviewPaneProps } from "../checkout/ProjectPullRequestReviewPane";

export function pullRequestDescriptionDraft(
  checkoutThreadClient: CheckoutThreadClient,
): NonNullable<ProjectPullRequestReviewPaneProps["onRedraftDescription"]> {
  return (scope) =>
    checkoutThreadClient.executeOperation({
      kind: "draft-git-text",
      operationId: decodeCodeOperationId(globalThis.crypto.randomUUID()),
      purpose: "pull-request",
      ...scope,
    });
}

/**
 * The host's optional pull-request review methods, bound so a review view
 * keeps each as a prop only where the host offers it. Shared by the Review
 * dock and a pull request opened in a thread, so both offer the same switches,
 * actions and line notes.
 */
export function projectPullRequestReviewActions(input: {
  readonly checkoutThreadClient: CheckoutThreadClient;
  readonly onSendLineNotes: (
    threadId: ThreadId,
    message: string,
    source: CodePullRequestLineNotesSource,
  ) => Promise<CodeLineNotesSendResult>;
  readonly pullRequestReviewClient: PullRequestReviewClient | undefined;
}) {
  const { checkoutThreadClient } = input;
  return {
    ...(checkoutThreadClient.queryProjectPullRequestSwitches === undefined
      ? {}
      : {
          loadSwitches:
            checkoutThreadClient.queryProjectPullRequestSwitches.bind(checkoutThreadClient),
        }),
    ...(checkoutThreadClient.readProjectPullRequestActionContext === undefined ||
    checkoutThreadClient.actOnProjectPullRequest === undefined
      ? {}
      : {
          loadActionContext:
            checkoutThreadClient.readProjectPullRequestActionContext.bind(checkoutThreadClient),
          act: checkoutThreadClient.actOnProjectPullRequest.bind(checkoutThreadClient),
          draftDescription: pullRequestDescriptionDraft(checkoutThreadClient),
        }),
    ...(checkoutThreadClient.setProjectPullRequestMergeWhenReady === undefined
      ? {}
      : {
          setMergeWhenReady:
            checkoutThreadClient.setProjectPullRequestMergeWhenReady.bind(checkoutThreadClient),
        }),
    ...(checkoutThreadClient.setProjectPullRequestAutoFix === undefined
      ? {}
      : {
          setAutoFix: checkoutThreadClient.setProjectPullRequestAutoFix.bind(checkoutThreadClient),
        }),
    loadPullRequests: checkoutThreadClient.queryProjectPullRequests.bind(checkoutThreadClient),
    ...(checkoutThreadClient.mergeProjectPullRequestStack === undefined
      ? {}
      : {
          mergeStack: checkoutThreadClient.mergeProjectPullRequestStack.bind(checkoutThreadClient),
        }),
    ...(checkoutThreadClient.rebaseProjectPullRequestStack === undefined
      ? {}
      : {
          rebaseStack:
            checkoutThreadClient.rebaseProjectPullRequestStack.bind(checkoutThreadClient),
        }),
    onSendLineNotes: input.onSendLineNotes,
    ...(input.pullRequestReviewClient === undefined
      ? {}
      : { pullRequestReviewClient: input.pullRequestReviewClient }),
  };
}

/**
 * Merge for one pull request, bound to its identity. The Review dock merges
 * the pull request it has selected; a pull request open in a thread must merge
 * that one, whatever the dock shows.
 */
export function mergeProjectPullRequestFor(
  checkoutThreadClient: CheckoutThreadClient,
  identity: ThreadBoardPullRequestIdentity,
): (
  method: CodeProjectPullRequestMergeMethod,
  headSha: string,
) => Promise<CodeProjectPullRequestMergeOutcome | OwnerUnlockNotGiven> {
  return (method, headSha) => {
    const merge = checkoutThreadClient.mergeProjectPullRequest;
    if (merge === undefined || headSha === "") {
      return Promise.resolve({ status: "unavailable", reason: "unavailable" });
    }
    // The confirming merge click is the person's confirmation of this head and of
    // the required checks; the host verifies both before it merges.
    return merge.call(checkoutThreadClient, { ...identity, method, headSha, confirmed: true });
  };
}
