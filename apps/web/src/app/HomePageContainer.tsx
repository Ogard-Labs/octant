import type { GithubClient } from "@octant/client-runtime/github-client";
import type { CodeBoardCard, CodeThreadId } from "@octant/contracts";
import type { ProjectId, ProjectSummary } from "@octant/contracts/projects";
import type { HomeCardCustomization } from "@octant/contracts/shell";
import { matchProjectForLinearIssue } from "@octant/domain";
import { enabledModes } from "@octant/domain/mode-policy";
import { threadListId } from "../home/homeListRows";
import { useCallback, useMemo, useRef } from "react";
import { useContinueCards } from "../code/useContinueCards";
import type { NewTaskCreateFromSelection } from "../composer/useNewTaskPrompt";
import type { RepositoryIssueRow } from "../github/readIssuesAcrossRepositories";
import type { HomeGitlabPullRequests, IssuesReadSource } from "../home/board/reads/sources";
import { homeBoardOutline, homeChoicesOf } from "../home/homeBoardOutline";
import { HomePage } from "../home/HomePage";
import { sharePullRequestRead } from "../home/pullRequests";
import type { HomeLinearIssueRow } from "../home/useStartListRows";
import type { GitlabPullRequestReads } from "../code/gitlabPullRequestReads";
import { boardFactsByThread, threadProvider, type WorkingNowBoardFacts } from "../home/workingNow";
import type { ThreadProviderIdentity } from "../shell/navigationModel";
import { SurfaceLoading } from "../surface/SurfaceLoading";
import { useHomeBoardSources, type HomeSources } from "./homeStart";

/**
 * What a row on Home hands to New thread. Home holds no composer: an issue
 * goes over whole, for the draft to attach and write in, and anything else
 * goes as the words to start from, with the Create from and Project they
 * belong to.
 */
export type HomeThreadStart =
  | { readonly kind: "issue"; readonly issue: RepositoryIssueRow }
  | {
      readonly kind: "prompt";
      readonly prompt: string;
      readonly createFrom?: NewTaskCreateFromSelection;
      readonly projectId?: ProjectId;
    };

type CodeProject = Extract<ProjectSummary, { readonly type: "code" }>;

/** What Home's issue and Code thread rows read from and open, beside the window's sources. */
export interface HomePageRows {
  /** Present while GitHub is on. */
  readonly githubClient?: GithubClient | undefined;
  /** Open Linear issues nobody is assigned, while Linear is on. */
  readonly loadOpenLinearIssues?:
    | (() => Promise<{ readonly rows: ReadonlyArray<HomeLinearIssueRow> }>)
    | undefined;
  /** Code Projects a Linear issue may belong to, by the team or project each is bound to. */
  readonly codeProjects?: ReadonlyArray<CodeProject> | undefined;
  readonly onOpenThread?:
    | ((target: { readonly threadId: CodeThreadId; readonly projectId: ProjectId }) => void)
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
  readonly onClose: () => void;
}

const NO_BOARD_FACTS: ReadonlyMap<string, WorkingNowBoardFacts> = new Map();

/**
 * Home's page and its reads, built from what the window hands it. The
 * board's code loads with this page rather than with the window, and Code's
 * board is read while Home is open: the window read it on every Code
 * navigation change for a list that only Home shows.
 */
export function HomePageContainer({
  sources,
  coordinatorTitles,
  rows,
  gitlab,
  onStartThread,
  onClose,
}: HomePageContainerProps) {
  const { codeNavigationRevision, counts, loadCodeBoard, ...boardSources } = sources;
  const continueCards = useContinueCards(loadCodeBoard, codeNavigationRevision);
  const workingNowModes = useMemo(
    () =>
      enabledModes({
        chatEnabled: boardSources.settings?.chatEnabled === true,
        workEnabled: boardSources.settings?.workEnabled === true,
      }),
    [boardSources.settings?.chatEnabled, boardSources.settings?.workEnabled],
  );
  const { actions, codeClient, workingNowProviders, workingNowThreads } = boardSources;
  // Your pull requests, CI failures and the status line read the same
  // snapshot; sharing the read in flight makes that one host query.
  const loadHomePullRequests = useMemo(
    () => sharePullRequestRead((query) => codeClient.queryProjectPullRequests(query)),
    [codeClient],
  );
  const gitlabPullRequests = useMemo(() => homeGitlabPullRequests(gitlab), [gitlab]);
  const workingNowBoardFacts = useMemo(
    () =>
      continueCards.kind === "ready" ? boardFactsByThread(continueCards.running) : NO_BOARD_FACTS,
    [continueCards],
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
  const openContinueCard = useCallback(
    (card: CodeBoardCard) => onOpenThread?.({ threadId: card.threadId, projectId: card.projectId }),
    [onOpenThread],
  );
  const board = useHomeBoardSources({
    ...boardSources,
    continueCards,
    onOpenContinueCard: openContinueCard,
    ...(issues === undefined ? {} : { issues }),
    loadHomePullRequests,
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
  // read yet; the board's outline holds the page's shape until there is.
  if (board === undefined) return <SurfaceLoading variant="board" {...homeBoardOutline(sources)} />;
  return (
    <HomePage
      counts={counts}
      customization={customization}
      onClose={onClose}
      onCustomizationChange={changeCustomization}
      onNewThread={actions.startNewThread}
      pullRequestsPart={boardSources.githubPluginEffective}
      sources={board}
    />
  );
}

/**
 * GitLab's part of Home's pull-request tiles. The logins come from Settings ›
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
 * in the Code Project bound to its team or project when one is.
 */
export function useHomeIssues(
  rows: HomePageRows,
  onStartThread: HomePageContainerProps["onStartThread"],
): IssuesReadSource | undefined {
  // Read through a ref, so a page given a new callback keeps its reads.
  const start = useRef(onStartThread);
  start.current = onStartThread;
  const { codeProjects, githubClient, loadOpenLinearIssues, onOpenIssues } = rows;
  return useMemo(() => {
    if (githubClient === undefined && loadOpenLinearIssues === undefined) return undefined;
    return {
      githubClient,
      loadOpenLinearIssues,
      onPickIssue: (issue) => start.current({ kind: "issue", issue }),
      onPickLinear: (row) => {
        const project = matchProjectForLinearIssue(
          codeProjects ?? [],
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
  }, [codeProjects, githubClient, loadOpenLinearIssues, onOpenIssues]);
}
