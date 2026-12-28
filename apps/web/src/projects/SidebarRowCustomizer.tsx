import {
  SidebarRowLayoutDialog,
  type SidebarRowLayoutDialogProps,
  type SidebarRowPreviewThread,
} from "../settings/SidebarRowLayoutDialog";
import { threadRowActivity, type ChatThreadNavigationItem } from "../shell/navigationModel";
import { useHostNetworkName } from "../platform";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import { projectThreadRowKey } from "./projectThreadGrouping";
import { threadRowAgeFact } from "./ProjectThreadList";
import { liveStepWords } from "./liveStepWords";
import { serverCodeProjectFor, useServerCodeProjects } from "./serverProjectEntries";
import { morePullRequestsThanTheFirst, threadRowCounts } from "./threadRowPullRequests";
import { threadRowState, threadRowTime } from "./threadRowState";

type SidebarRowCustomizerProps = Omit<SidebarRowLayoutDialogProps, "previewThreads"> & {
  readonly threads: ReadonlyArray<ChatThreadNavigationItem>;
  readonly now: number;
  readonly activeThreadId: string | undefined;
  readonly projectNameForThread: (thread: ChatThreadNavigationItem) => string;
};

export function SidebarRowCustomizer({
  threads,
  now,
  activeThreadId,
  projectNameForThread,
  ...dialog
}: SidebarRowCustomizerProps) {
  const previewThreads = useSidebarRowPreviewThreads(
    threads,
    now,
    activeThreadId,
    projectNameForThread,
  );
  return <SidebarRowLayoutDialog {...dialog} previewThreads={previewThreads} />;
}

/**
 * The first six threads the sidebar lists, as the row editor's preview draws
 * them. The dialog and Settings › Sidebar › Thread rows both read them from
 * here, so Your threads shows the same rows in both. A thread at rest takes one
 * line of its own whatever is chosen here, so the preview leaves it out.
 */
export function useSidebarRowPreviewThreads(
  threads: ReadonlyArray<ChatThreadNavigationItem>,
  now: number,
  activeThreadId: string | undefined,
  projectNameForThread: (thread: ChatThreadNavigationItem) => string,
): ReadonlyArray<SidebarRowPreviewThread> {
  const serverProjects = useServerCodeProjects();
  const clockFormat = useTimestampFormat();
  const localName = useHostNetworkName();
  const listed = threads.filter((thread) => thread.shelf === undefined);
  return listed.slice(0, 6).map((thread): SidebarRowPreviewThread => {
    const id = projectThreadRowKey(thread);
    const projectId = thread.projectId === undefined ? undefined : String(thread.projectId);
    const projectName = projectNameForThread(thread);
    const remoteHost =
      serverCodeProjectFor(serverProjects.projects, projectId)?.serverName ??
      serverCodeProjectFor(serverProjects.workProjects, projectId)?.serverName;
    const counts = threadRowCounts(thread);
    const pullRequest = thread.pullRequests?.items[0];
    const morePullRequests = morePullRequestsThanTheFirst(thread.pullRequests);
    const age = threadRowAgeFact(thread, true, now, clockFormat);
    const rowState = threadRowState({
      activity: threadRowActivity(thread),
      unread: thread.unread === true,
      woke: thread.woke === true,
      checkWait: thread.checkWait,
      followUp: thread.followUp === true,
      startedAt: thread.turnStartedAt,
      waitingSince: thread.waitingSince,
      awaitingKind: thread.awaitingKind,
      limited: thread.limited,
      failed: thread.latestTurnFailed === true,
      shelf: thread.shelf,
      updatedAt: thread.updatedAt,
      now,
    });
    const time = threadRowTime(rowState.state, age, true);
    const working = rowState.state?.status === "working";
    return {
      id,
      title: thread.title,
      ...(activeThreadId === id ? { active: true } : {}),
      ...(projectId === undefined ? {} : { projectId }),
      projectName,
      environment:
        remoteHost === undefined
          ? { label: localName ?? "This computer", kind: "local" }
          : { label: remoteHost, kind: "remote" },
      ...(thread.checkoutChip === undefined ? {} : { checkout: thread.checkoutChip }),
      ...(pullRequest === undefined ? {} : { pullRequest }),
      ...(morePullRequests === undefined ? {} : { morePullRequests }),
      ...(counts.stack === undefined ? {} : { stack: counts.stack }),
      ...(counts.issueKey === undefined ? {} : { issueKey: counts.issueKey }),
      ...(counts.issueCount === undefined ? {} : { issueCount: counts.issueCount }),
      ...(thread.runningTerminalCount === undefined
        ? {}
        : { runningTerminalCount: thread.runningTerminalCount }),
      ...(thread.runningSubagentCount === undefined
        ? {}
        : { runningSubagentCount: thread.runningSubagentCount }),
      ...(thread.provider === undefined ? {} : { provider: thread.provider }),
      ...(time === undefined ? {} : { age: time }),
      ...(rowState.state === undefined ? {} : { state: rowState.state }),
      ...(working
        ? {
            activity: thread.liveStep === undefined ? "Thinking" : liveStepWords(thread.liveStep),
            ...(remoteHost === undefined ? {} : { host: remoteHost }),
          }
        : {}),
    };
  });
}
