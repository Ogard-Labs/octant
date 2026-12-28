import type { CheckoutThreadClient, PullRequestReviewClient } from "@octant/client-runtime";
import {
  DockProjectPullRequestReviewTool,
  type DockProjectPullRequestReviewToolProps,
} from "../shell/DockProjectPullRequestReviewTool";
import {
  mergeProjectPullRequestFor,
  projectPullRequestReviewActions,
} from "./projectPullRequestReviewWiring";

export interface HostPullRequestReviewProps extends Pick<
  DockProjectPullRequestReviewToolProps,
  | "layout"
  | "onMerge"
  | "onOpenReviewThread"
  | "onOpenLinkedThread"
  | "onUnlinkFromThread"
  | "query"
  | "repositoryHost"
> {
  readonly checkoutThreadClient: CheckoutThreadClient;
  readonly onSendLineNotes: NonNullable<DockProjectPullRequestReviewToolProps["onSendLineNotes"]>;
  readonly pullRequestReviewClient: PullRequestReviewClient | undefined;
}

/**
 * The pull request review over the host's own routes, for the Review dock and
 * for a pull request open as a tab of a thread. The routes are bound here, in
 * the part that loads with the review, rather than by the containers that the
 * window starts with. Without `onMerge`, Merge is bound to this pull request.
 */
export function HostPullRequestReview(props: HostPullRequestReviewProps) {
  const {
    checkoutThreadClient,
    onMerge,
    onSendLineNotes,
    pullRequestReviewClient,
    query,
    ...view
  } = props;
  return (
    <DockProjectPullRequestReviewTool
      {...view}
      {...projectPullRequestReviewActions({
        checkoutThreadClient,
        onSendLineNotes,
        pullRequestReviewClient,
      })}
      load={(next) => checkoutThreadClient.queryProjectPullRequestDetail(next)}
      onMerge={onMerge ?? mergeProjectPullRequestFor(checkoutThreadClient, query)}
      query={query}
      refresh={(command) => checkoutThreadClient.refreshProjectPullRequestDetail(command)}
    />
  );
}
