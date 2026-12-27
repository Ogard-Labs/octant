import type { ComponentProps } from "react";
import { View } from "react-native";
import { space } from "../../design-system";
import { PullRequestsScreen } from "../pulls/PullRequestsScreen";
import { SegmentedControl } from "../ui/SegmentedControl";
import { SIDEBAR_ROW } from "../ui/sidebarRow";
import type { MobileIssueRouteParams } from "./issuePresentation";
import { IssuesScreen } from "./IssuesScreen";
import { issuesPlace, useIssuesPlace } from "./issuesPlace";
import { ISSUES_COPY } from "./issuesCopy";

const LISTS = [
  { id: "pulls", label: ISSUES_COPY.pullRequests },
  { id: "issues", label: ISSUES_COPY.issues },
] as const;

/** The Pull requests place: its pull requests, or the issues beside them. */
export function PullsAndIssuesScreen(
  props: Omit<ComponentProps<typeof PullRequestsScreen>, "switcher"> & {
    readonly onOpenIssue: (issue: MobileIssueRouteParams) => void;
    readonly selectedIssueKey?: string | undefined;
  },
) {
  const { onOpenIssue, selectedIssueKey, ...pulls } = props;
  const { list } = useIssuesPlace();
  const embedded = props.embeddedInSidebar === true;
  const switcher = (
    <View
      accessibilityLabel={ISSUES_COPY.switchLabel}
      style={{
        paddingHorizontal: embedded ? SIDEBAR_ROW.edge : space.md,
        paddingVertical: space.xs,
        // A wide phone-layout window keeps the two words within reach of each other.
        width: "100%",
        maxWidth: 520,
      }}
    >
      <SegmentedControl
        onSelect={issuesPlace.show}
        optionTestID={(id) => `mobile-place-list-${id}`}
        options={LISTS}
        selected={list}
        testID="mobile-place-list"
      />
    </View>
  );
  return list === "issues" ? (
    <IssuesScreen
      embeddedInSidebar={props.embeddedInSidebar}
      externalQuery={props.externalQuery}
      onExternalQueryChange={props.onExternalQueryChange}
      onOpen={onOpenIssue}
      selectedKey={selectedIssueKey}
      switcher={switcher}
    />
  ) : (
    <PullRequestsScreen {...pulls} switcher={switcher} />
  );
}
