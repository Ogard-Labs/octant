import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { GithubClient } from "@octant/client-runtime/github-client";
import type { ThreadId } from "@octant/contracts";
import type { ProjectId, ProjectSummary } from "@octant/contracts/projects";
import type { HomeCardCustomization } from "@octant/contracts/shell";
import { matchProjectForLinearIssue } from "@octant/domain";
import { enabledModes } from "@octant/domain/mode-policy";
import { threadListId } from "../home/homeListRows";
import { useCallback, useMemo, useRef } from "react";
import type { NewTaskCreateFromSelection } from "../composer/useNewTaskPrompt";
import type { RepositoryIssueRow } from "@octant/client-runtime/github-issues-across-repositories";
import type {
  HomeGitlabPullRequests,
  IssuesReadSource,
  PullRequestsReadSource,
} from "../home/sections/reads/sources";
import { homeOutline, homeChoicesOf } from "../home/homeOutline";
import { HomePage } from "../home/HomePage";
import { sharePullRequestRead } from "../home/pullRequests";
import type { HomeLinearIssueRow } from "../home/useStartListRows";
import type { GitlabPullRequestReads } from "../checkout/gitlabPullRequestReads";
import { boardFactsByThread, threadProvider } from "../home/workingNow";
import { useHomeBoard } from "../home/useHomeBoard";
import type { ThreadProviderIdentity } from "../shell/navigationModel";
import { SurfaceLoading } from "../surface/SurfaceLoading";
import type { BoardEntry } from "../threadBoard/readThreadBoard";
import { useHomeReadSources, type HomeSources } from "./homeStart";

/**
 * What a row on Home hands to New thread: an issue goes over whole, for the
 * draft to attach and write in, and anything else goes as the words to start
 * from, with the Create from and Project they belong to.
 */
export type HomeThreadStart =
  | { readonly kind: "issue"; readonly issue: RepositoryIssueRow }
  | {
      readonly kind: "prompt";
      readonly prompt: string;
      readonly createFrom?: NewTaskCreateFromSelection;
      readonly projectId?: ProjectId;
    };

type CheckoutProject = Extract<ProjectSummary, { readonly type: typeof THREAD_ROUTE.checkout }>;

/** What Home's issue and checkout thread rows read from and open, beside the window's sources. */
export interface HomePageRows {
  /** Present while GitHub is on. */
  readonly githubClient?: GithubClient | undefined;
  /** Open Linear issues nobody is assigned, while Linear is on. */
  readonly loadOpenLinearIssues?:
    | (() => Promise<{ readonly rows: ReadonlyArray<HomeLinearIssueRow> }>)
    | undefined;
  /** Checkout Projects a Linear issue may belong to, by the team or project each is bound to. */
  readonly checkoutProjects?: ReadonlyArray<CheckoutProject> | undefined;
  readonly onOpenThread?:
    | ((target: { readonly threadId: ThreadId; readonly projectId: ProjectId }) => void)
    | undefined;
  readonly onOpenIssues?: (() => void) | undefined;
}

export interface HomePageContainerProps {
  readonly sources: HomeSources;
  /** Each worker's coordinator by title, as the window's thread list names it. */
  readonly coordinatorTitles: ReadonlyMap<string, string>;
  readonly rows: HomePageRows;
  /** GitLab merge requests, in a window on this computer. */
  readonly gitlab?: GitlabPullRequestReads | undefined;
  readonly onStartThread: (start: HomeThreadStart) => void;
}

/**
 * Home's page and its reads, built from what the window hands it. The page's
 * code loads with it rather than with the window, and the host's board is read
 * while Home is open: the window read it on every navigation change for a list
 * that only Home shows.
 */
export function HomePageContainer({
  sources,
  coordinatorTitles,
  rows,
  gitlab,
  onStartThread,
}: HomePageContainerProps) {
  const {
    checkoutThreadNavigationRevision,
    counts,
    loadCodeBoard,
    loadWorkBoard,
    folderThreadNavigationRevision,
    ...boardSources
  } = sources;
  const board = useHomeBoard({
    loadCheckout: loadCodeBoard,
    loadFolder: loadWorkBoard,
    revision: `${String(checkoutThreadNavigationRevision)}:${String(folderThreadNavigationRevision)}`,
  });
  const workingNowModes = useMemo(
    () =>
      enabledModes({
        textThreadsEnabled: boardSources.settings?.textThreadsEnabled === true,
        folderThreadsEnabled: boardSources.settings?.folderThreadsEnabled === true,
      }),
    [boardSources.settings?.textThreadsEnabled, boardSources.settings?.folderThreadsEnabled],
  );
  const { actions, checkoutThreadClient, workingNowProviders, workingNowThreads } = boardSources;
  // Pull requests and Failing checks read the same snapshot; sharing the read
  // in flight makes that one host query.
  const loadHomePullRequests = useMemo(
    () => sharePullRequestRead((query) => checkoutThreadClient.queryProjectPullRequests(query)),
    [checkoutThreadClient],
  );
  const gitlabPullRequests = useMemo(() => homeGitlabPullRequests(gitlab), [gitlab]);
  // A window on this computer alone asks for the Projects last read a while ago.
  const onThisComputer = gitlab !== undefined;
  const refreshHomePullRequests = useMemo(
    (): PullRequestsReadSource["refresh"] =>
      onThisComputer
        ? (command) => checkoutThreadClient.refreshProjectPullRequests(command)
        : undefined,
    [checkoutThreadClient, onThisComputer],
  );
  const workingNowBoardFacts = useMemo(
    () =>
      boardFactsByThread(board.entries.flatMap(({ card }) => ("binding" in card ? [] : [card]))),
    [board.entries],
  );
  // The provider of every thread Home could name, by kind and thread id, for Needs
  // you: a waiting request carries a thread, not a provider.
  const needsYouThreadProviders = useMemo(() => {
    const byThread = new Map<string, ThreadProviderIdentity>();
    for (const { mode, thread } of workingNowThreads) {
      const provider = threadProvider(thread, workingNowProviders);
      if (provider !== undefined) byThread.set(threadListId(thread.threadId, mode), provider);
    }
    return byThread;
  }, [workingNowProviders, workingNowThreads]);
  const issues = useHomeIssues(rows, onStartThread);
  const { onOpenThread } = rows;
  const openBoardEntry = useCallback(
    ({ card }: BoardEntry) => {
      if ("binding" in card) {
        actions.closeWorkspaceReaders();
        actions.selectThread(THREAD_ROUTE.folder, String(card.threadId));
        return;
      }
      onOpenThread?.({ threadId: card.threadId, projectId: card.projectId });
    },
    [actions, onOpenThread],
  );
  const homeSources = useHomeReadSources({
    ...boardSources,
    board,
    onOpenBoardEntry: openBoardEntry,
    ...(issues === undefined ? {} : { issues }),
    loadHomePullRequests,
    refreshHomePullRequests,
    ...(gitlabPullRequests === undefined ? {} : { gitlabPullRequests }),
    needsYouCoordinatorTitles: coordinatorTitles,
    needsYouThreadProviders,
    workingNowBoardFacts,
    workingNowModes,
  });
  const customization = homeChoicesOf(boardSources);
  const { updateSettings } = actions;
  const changeCustomization = useCallback(
    (next: HomeCardCustomization) => void updateSettings({ homeCards: next }),
    [updateSettings],
  );
  // Before the window has its settings and workspace there is nothing to
  // read yet; the page's outline holds its shape until there is.
  if (homeSources === undefined) {
    return <SurfaceLoading variant="home" {...homeOutline(sources)} />;
  }
  return (
    <HomePage
      counts={counts}
      customization={customization}
      displayName={boardSources.settings?.userProfile.displayName}
      onCustomizationChange={changeCustomization}
      onNewThread={actions.startNewThread}
      sources={homeSources}
    />
  );
}

/**
 * GitLab's part of Home's pull requests. The logins come from Settings ›
 * GitLab's reading, read at most once while this page is mounted: Home's
 * refreshes and polls reuse it rather than asking glab again.
 */
function homeGitlabPullRequests(
  gitlab: GitlabPullRequestReads | undefined,
): HomeGitlabPullRequests | undefined {
  if (gitlab === undefined) return undefined;
  let logins: Promise<ReadonlyMap<string, string>> | undefined;
  return {
    forges: gitlab.forges,
    logins: () => {
      logins ??= gitlab.readConnection().then(
        (snapshot) =>
          new Map(
            snapshot.hosts.flatMap((host) =>
              host.state === "connected" ? [[String(host.host), String(host.login)] as const] : [],
            ),
          ),
        () => new Map<string, string>(),
      );
      return logins;
    },
  };
}

/**
 * Open issues' sources while GitHub or Linear is on. Picking an issue hands
 * it to New thread whole; a Linear issue goes as words with its Create from,
 * in the checkout Project bound to its team or project when one is.
 */
export function useHomeIssues(
  rows: HomePageRows,
  onStartThread: HomePageContainerProps["onStartThread"],
): IssuesReadSource | undefined {
  // Read through a ref, so a page given a new callback keeps its reads.
  const start = useRef(onStartThread);
  start.current = onStartThread;
  const { checkoutProjects, githubClient, loadOpenLinearIssues, onOpenIssues } = rows;
  return useMemo(() => {
    if (githubClient === undefined && loadOpenLinearIssues === undefined) return undefined;
    return {
      githubClient,
      loadOpenLinearIssues,
      onPickIssue: (issue) => start.current({ kind: "issue", issue }),
      onPickLinear: (row) => {
        const project = matchProjectForLinearIssue(
          checkoutProjects ?? [],
          row,
          row.isLegacyAccount === true && row.accountRef !== undefined
            ? { legacyAccountRef: row.accountRef }
            : {},
        );
        start.current({
          kind: "prompt",
          prompt: `Work on ${row.identifier}: ${row.title}`,
          createFrom: {
            kind: "linear",
            request: {
              id: row.id,
              ...(row.accountRef === undefined ? {} : { accountRef: row.accountRef }),
            },
            label: row.identifier,
          },
          ...(project === undefined ? {} : { projectId: project.id }),
        });
      },
      onOpenAll: onOpenIssues,
    };
  }, [checkoutProjects, githubClient, loadOpenLinearIssues, onOpenIssues]);
}
