import { decodeProjectId } from "@octant/contracts/projects";
import type {
  CodeBoardQuery,
  CodeBoardView,
  ThreadBoardPullRequestIdentity,
} from "@octant/contracts";
import { useMemo } from "react";
import { useThreadTaskList } from "../transcript/threadTaskLists";
import type { DockUtilityLauncherReference } from "./DockUtilityLauncher";
import type { ChatThreadNavigationItem } from "./navigationModel";
import type { RightUtilityDockSurfaceId } from "./rightUtilityDockModel";
import { useThreadBoardCard } from "./useThreadBoardCard";

/** What the window already holds about the panel's thread, for the lists of its tools. */
export interface DockLiveThread {
  readonly threadId: string;
  /** The thread's row in the sidebar's list; absent while the list has not named it. */
  readonly row?: ChatThreadNavigationItem | undefined;
  /** The board read that counts a Code thread's changed files; absent for the other modes. */
  readonly loadBoard?: ((query: CodeBoardQuery) => Promise<CodeBoardView>) | undefined;
  /** Moves when the host reports a change to the Code threads. */
  readonly changeRevision: number;
  readonly onOpenPullRequest: (identity: ThreadBoardPullRequestIdentity, title: string) => void;
}

/** What is going on in a tool now, in the words its row ends with. A quiet tool has none. */
export type DockToolStates = Readonly<Partial<Record<RightUtilityDockSurfaceId, string>>>;

/**
 * The live words beside the tools in the side panel's launcher and + menu, and
 * the pull requests the thread itself is linked to. Everything comes from what
 * the window holds; only the changed files are read, from the board, and only
 * while the launcher shows them (`counting`).
 */
export function useDockToolStates(
  thread: DockLiveThread | undefined,
  counting: boolean,
): {
  readonly states: DockToolStates;
  readonly pullRequests: ReadonlyArray<DockUtilityLauncherReference>;
} {
  const row = thread?.row;
  const tasks = useThreadTaskList(thread?.threadId ?? "");
  const loadBoard = thread?.loadBoard;
  const project = loadBoard === undefined ? undefined : row?.projectId;
  const card = useThreadBoardCard({
    loadBoard,
    projectId: useMemo(
      () => (project === undefined ? undefined : decodeProjectId(project)),
      [project],
    ),
    threadId: thread?.threadId ?? "",
    enabled: counting,
    changeRevision: thread?.changeRevision ?? 0,
  });
  const changed = card?.changedFiles;
  const files =
    counting && changed?.kind === "observed" && changed.freshness !== "stale"
      ? changed.changedPathCount
      : 0;
  const open = tasks?.tasks.filter((task) => task.state !== "completed").length ?? 0;
  const terminals = row?.runningTerminalCount ?? 0;
  const agents = row?.runningSubagentCount ?? 0;
  const onOpen = thread?.onOpenPullRequest;
  return {
    states: {
      ...(files === 0 ? {} : { review: files === 1 ? "1 file" : `${String(files)} files` }),
      ...(open === 0 ? {} : { tasks: `${String(open)} open` }),
      ...(terminals === 0
        ? {}
        : { terminal: terminals === 1 ? "running" : `${String(terminals)} running` }),
      ...(agents === 0 ? {} : { agents: `${String(agents)} working` }),
    },
    pullRequests:
      onOpen === undefined
        ? []
        : (row?.pullRequests?.items ?? []).map((item) => ({
            id: `${item.identity.repositoryOwner}/${item.identity.repositoryName}#${String(item.identity.number)}`,
            number: item.identity.number,
            title: item.title,
            state: item.state,
            onOpen: () => onOpen(item.identity, item.title),
          })),
  };
}
