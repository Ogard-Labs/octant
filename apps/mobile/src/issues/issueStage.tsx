import { createContext, useContext, useMemo, type ReactNode } from "react";
import { issueRouteKey, type MobileIssueRouteParams } from "./issuePresentation";

/** The issue open on the wide workbench's stage, and the way to open another there. */
export interface IssueStage {
  readonly openIssue: MobileIssueRouteParams | undefined;
  readonly openKey: string | undefined;
  readonly open: (issue: MobileIssueRouteParams) => void;
}

const IssueStageContext = createContext<IssueStage>({
  openIssue: undefined,
  openKey: undefined,
  open: () => undefined,
});

export function IssueStageProvider(props: {
  readonly openIssue: MobileIssueRouteParams | undefined;
  readonly onOpen: (issue: MobileIssueRouteParams) => void;
  readonly children: ReactNode;
}) {
  const { openIssue, onOpen } = props;
  const stage = useMemo<IssueStage>(
    () => ({
      openIssue,
      openKey: openIssue === undefined ? undefined : issueRouteKey(openIssue),
      open: onOpen,
    }),
    [onOpen, openIssue],
  );
  return <IssueStageContext.Provider value={stage}>{props.children}</IssueStageContext.Provider>;
}

export function useIssueStage(): IssueStage {
  return useContext(IssueStageContext);
}
