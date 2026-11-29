import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { space, typography, useTheme } from "../../design-system";
import { PullRequestRow } from "./PullRequestRow";
import { pullRequestKey, type MobilePullRequest } from "./pullRequestPresentation";

/** Pull requests under a heading with a hairline to the edge, as thread groups are drawn. */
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
  const { colors } = useTheme();
  const inset = props.inset === true;
  const styles = useMemo(
    () =>
      StyleSheet.create({
        heading: {
          minHeight: inset ? 30 : 40,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          paddingHorizontal: inset ? 16 : space.md,
          marginTop: inset ? space.sm + 2 : space.sm,
        },
        label: {
          color: inset ? colors.textTertiary : colors.textSecondary,
          fontSize: inset ? 12 : typography.detail.fontSize,
          fontWeight: inset ? "500" : "400",
        },
        line: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.hairline },
      }),
    [colors, inset],
  );
  return (
    <View testID={props.testID}>
      <View accessibilityRole="header" accessible style={styles.heading}>
        <Text style={styles.label}>{`${props.label} (${props.pullRequests.length})`}</Text>
        {inset ? null : <View style={styles.line} />}
      </View>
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
