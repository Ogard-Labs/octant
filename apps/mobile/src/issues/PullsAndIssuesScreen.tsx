import type { ComponentProps } from "react";
import { PullRequestsScreen } from "../pulls/PullRequestsScreen";
import type { MobileIssueRouteParams } from "./issuePresentation";
import { ReviewSides } from "./ReviewSides";
import { IssuesScreen } from "./IssuesScreen";
import { issuesPlace, useIssuesPlace } from "./issuesPlace";
import { ISSUES_COPY } from "./issuesCopy";

const LISTS = [
  { id: "pulls", label: ISSUES_COPY.pullRequests },
  { id: "issues", label: ISSUES_COPY.issues },
] as const;

/**
 * The Pull requests place: its pull requests, or the issues beside them. The
 * list's name opens the other one; a control of its own over the list pushed
 * every row 50 points down for a choice made now and then.
 */
export function PullsAndIssuesScreen(
  props: Omit<ComponentProps<typeof PullRequestsScreen>, "titleMenu"> & {
    readonly onOpenIssue: (issue: MobileIssueRouteParams) => void;
    readonly onSwitchList?: () => void;
    readonly selectedIssueKey?: string | undefined;
  },
) {
  const { onOpenIssue, selectedIssueKey, onSwitchList, ...pulls } = props;
  const { list } = useIssuesPlace();
  const titleMenu = {
    showAlternative: true,
    spoken: ISSUES_COPY.switchLabel,
    testID: "mobile-place-list",
    sections: [
      {
        id: "show",
        items: LISTS.map(({ id, label }) => ({
          id,
          label,
          checked: list === id,
          onPress: () => {
            if (list === id) return;
            onSwitchList?.();
            issuesPlace.show(id);
          },
        })),
      },
    ],
  };
  return (
    <ReviewSides
      list={list}
      issues={
        <IssuesScreen
          embeddedInSidebar={props.embeddedInSidebar}
          externalQuery={props.externalQuery}
          onExternalQueryChange={props.onExternalQueryChange}
          onOpen={onOpenIssue}
          selectedKey={selectedIssueKey}
          titleMenu={titleMenu}
        />
      }
      pulls={<PullRequestsScreen {...pulls} titleMenu={titleMenu} />}
    />
  );
}
