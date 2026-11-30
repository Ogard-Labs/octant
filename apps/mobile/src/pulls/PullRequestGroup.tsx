import { View } from "react-native";
import { GroupHeading } from "../ui/GroupHeading";
import { PullRequestRow } from "./PullRequestRow";
import { pullRequestKey, type MobilePullRequest } from "./pullRequestPresentation";

/** Pull requests under the page's group heading, as thread groups are drawn. */
export function PullRequestGroup(props: {
  readonly label: string;
  readonly pullRequests: ReadonlyArray<MobilePullRequest>;
  /** Set when more than one computer is paired, so each row names its own. */
  readonly hostLabel: ((hostId: string) => string) | undefined;
  readonly hideRepository?: boolean;
  readonly selectedKey?: string | undefined;
  readonly inset?: boolean | undefined;
  readonly onOpen: (pullRequest: MobilePullRequest) => void;
  readonly onSwipeReview?: ((pullRequest: MobilePullRequest) => void) | undefined;
  readonly onSwipeChanges?: ((pullRequest: MobilePullRequest) => void) | undefined;
  readonly onSwipeThread?: ((pullRequest: MobilePullRequest) => void) | undefined;
  readonly onSwipeRefresh?: ((pullRequest: MobilePullRequest) => void) | undefined;
  readonly hasOpenableThread?: ((pullRequest: MobilePullRequest) => boolean) | undefined;
  readonly testID?: string;
}) {
  return (
    <View testID={props.testID}>
      <GroupHeading inset={props.inset} label={`${props.label} (${props.pullRequests.length})`} />
      {props.pullRequests.map((pullRequest, index) => {
        const key = pullRequestKey(pullRequest);
        const next = props.pullRequests[index + 1];
        const nextSelected =
          next !== undefined &&
          props.selectedKey !== undefined &&
          pullRequestKey(next) === props.selectedKey;
        return (
          <PullRequestRow
            hideRepository={props.hideRepository === true}
            hostLabel={props.hostLabel?.(pullRequest.hostId)}
            inset={props.inset}
            key={key}
            last={index === props.pullRequests.length - 1 || nextSelected}
            onOpen={props.onOpen}
            onSwipeChanges={props.onSwipeChanges}
            onSwipeRefresh={props.onSwipeRefresh}
            onSwipeReview={props.onSwipeReview}
            onSwipeThread={
              props.onSwipeThread !== undefined && props.hasOpenableThread?.(pullRequest) === true
                ? props.onSwipeThread
                : undefined
            }
            pullRequest={pullRequest}
            selected={props.selectedKey !== undefined && props.selectedKey === key}
          />
        );
      })}
    </View>
  );
}
