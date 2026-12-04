import type { GithubClient } from "@octant/client-runtime/github-client";
import type { CodeThreadId, GithubAssignedWorkItem } from "@octant/contracts";
import type { OctantMode } from "@octant/contracts/modes";
import type { ProjectId, ProjectSummary } from "@octant/contracts/projects";
import { matchProjectForLinearIssue } from "@octant/domain";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ContinueCards } from "../code/useContinueCards";
import type { NewTaskCreateFromSelection } from "../composer/useNewTaskPrompt";
import type { RepositoryIssueRow } from "../github/readIssuesAcrossRepositories";
import { useMinuteTick } from "../polling/useMinuteTick";
import { IconButton } from "../shell/IconButton";
import type { HomeStartModel } from "../shell/HomeStart";
import { Surface, SurfaceHeader } from "../surface/SurfaceHeader";
import { RefreshCw } from "../ui/icons";
import { ActivityTimeframeField, CodeHomeActivity } from "./CodeHomeActivity";
import { HomeCustomize } from "./HomeCustomize";
import { HomeDashboard } from "./HomeDashboard";
import { homeDateLabel } from "./HomeLoading";
import { arrangeHomeCards, type HomeCardDefinition, type HomeListContributor } from "./homeCards";
import { homeListCacheStorage, readHomeListSavedAt } from "./homeListCache";
import {
  useAssignedWorkRows,
  useContinueRows,
  useOpenIssueRows,
  type HomeLinearIssueRow,
} from "./useStartListRows";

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

/** The sources only Code's Home lists from, beside the cards of the registry. */
export interface HomePageRows {
  readonly githubClient?: GithubClient | undefined;
  readonly loadAssignedLinearIssues?:
    | (() => Promise<{ readonly rows: ReadonlyArray<HomeLinearIssueRow> }>)
    | undefined;
  /** Open Linear issues nobody is assigned. */
  readonly loadOpenLinearIssues?:
    | (() => Promise<{ readonly rows: ReadonlyArray<HomeLinearIssueRow> }>)
    | undefined;
  readonly continueCards?: ContinueCards | undefined;
  readonly projectNames?: ReadonlyMap<string, string> | undefined;
  /** Code Projects a Linear issue may belong to, by the team or project each is bound to. */
  readonly codeProjects?: ReadonlyArray<CodeProject> | undefined;
  readonly onOpenThread?:
    | ((target: { readonly threadId: CodeThreadId; readonly projectId: ProjectId }) => void)
    | undefined;
  readonly onOpenInbox?: (() => void) | undefined;
  readonly onOpenIssues?: (() => void) | undefined;
}

export interface HomePageProps {
  readonly mode: OctantMode;
  readonly model: HomeStartModel;
  readonly rows: HomePageRows;
  /** The host and mode the list is read for: the key its last answer is kept under. */
  readonly cacheScope: string;
  /** Injectable for tests; defaults to the browser's local storage. */
  readonly cacheStorage?: Pick<Storage, "getItem" | "setItem"> | undefined;
  readonly onStartThread: (start: HomeThreadStart) => void;
  /**
   * Back to the workspace Home covers, where New thread's unsent text still
   * is; focus goes back there too.
   */
  readonly onClose: () => void;
}

const NO_CARDS: ReadonlyArray<HomeCardDefinition> = [];

/**
 * Home: what waits on the person and what is working, on a page of its own. It
 * starts nothing itself; a row that starts work hands it to New thread, and
 * Back returns to the workspace under it.
 */
export function HomePage(props: HomePageProps) {
  const { model, mode } = props;
  const cards = model.cards ?? NO_CARDS;
  const [refreshCount, setRefreshCount] = useState(0);
  // The list's last full answer: when it was stored, until it answers again here.
  const [updatedAt, setUpdatedAt] = useState(() =>
    readHomeListSavedAt(props.cacheStorage ?? homeListCacheStorage(), props.cacheScope),
  );
  useMinuteTick();
  const now = Date.now();
  const detail =
    updatedAt === undefined
      ? homeDateLabel(now)
      : `${homeDateLabel(now)} · Updated ${updatedAgo(updatedAt, now)}`;
  const extraRows = useHomePageRows(mode, props.rows, props.onStartThread);
  const placements = useMemo(
    () => arrangeHomeCards(cards, model.cardCustomization),
    [cards, model.cardCustomization],
  );
  const codeActivity = mode === "code" ? model.codeActivity : undefined;
  // Opened from New thread's foot or by the chord in its composer, focus sat
  // in the workspace this page hides and fell to the body: Tab started again
  // at the window's top and a screen reader heard nothing of the page. The
  // title takes it then; focus anywhere still shown (the rail's Home) stays.
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const focused = document.activeElement;
    if (focused === null || focused === document.body || focused.closest("[hidden]") !== null) {
      titleRef.current?.focus({ preventScroll: true });
    }
  }, []);
  return (
    <Surface
      ariaLabel="Home"
      header={
        <SurfaceHeader
          actions={
            <>
              {codeActivity === undefined ? null : (
                <ActivityTimeframeField
                  customization={model.cardCustomization}
                  onCustomizationChange={model.onCardCustomizationChange}
                />
              )}
              <IconButton
                icon={RefreshCw}
                label="Refresh Home"
                onClick={() => setRefreshCount((count) => count + 1)}
                type="button"
              />
              {placements.length === 0 ? null : (
                <HomeCustomize
                  customization={model.cardCustomization}
                  definitions={cards}
                  onChange={model.onCardCustomizationChange}
                  placements={placements}
                />
              )}
            </>
          }
          detail={detail}
          onBack={props.onClose}
          title="Home"
          titleRef={titleRef}
        />
      }
      measure="wide"
    >
      <HomeDashboard
        {...(codeActivity === undefined
          ? {}
          : {
              activity: (
                <CodeHomeActivity
                  customization={model.cardCustomization}
                  onCustomizationChange={model.onCardCustomizationChange}
                  onOpenThread={codeActivity.openThread}
                  {...(codeActivity.openExternal === undefined
                    ? {}
                    : { onOpenExternal: codeActivity.openExternal })}
                  read={codeActivity.read}
                  refreshCount={refreshCount}
                  timeframeInPageHeader
                />
              ),
            })}
        cacheScope={props.cacheScope}
        cacheStorage={props.cacheStorage}
        cards={cards}
        customization={model.cardCustomization}
        customize="outside"
        extraRows={extraRows}
        onCustomizationChange={model.onCardCustomizationChange}
        onListSettled={setUpdatedAt}
        refreshCount={refreshCount}
      />
    </Surface>
  );
}

/** "just now", "3 minutes ago", "2 hours ago", "4 days ago". */
function updatedAgo(at: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${String(minutes)} ${minutes === 1 ? "minute" : "minutes"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.floor(hours / 24);
  return `${String(days)} ${days === 1 ? "day" : "days"} ago`;
}

const NO_ROWS: ReadonlyArray<HomeListContributor> = [];

/**
 * The rows Code's Home adds to the list that are not cards of the registry:
 * what is assigned to the person, open issues nobody has picked up, and the
 * threads to continue. Work and Chat add none.
 */
function useHomePageRows(
  mode: OctantMode,
  rows: HomePageRows,
  onStartThread: HomePageProps["onStartThread"],
): ReadonlyArray<HomeListContributor> {
  // Read through a ref, so a page given a new callback keeps its contributors.
  const start = useRef(onStartThread);
  start.current = onStartThread;
  const { codeProjects } = rows;
  const pickGithubWork = useCallback((item: GithubAssignedWorkItem) => {
    const reference = `${item.owner}/${item.name}#${String(item.number)}`;
    // Only an issue can be attached to a new thread; a pull request goes over
    // as words alone, so no earlier issue rides along with its review.
    if (item.category === "issue") {
      start.current({
        kind: "issue",
        issue: {
          owner: item.owner,
          name: item.name,
          number: item.number,
          title: item.title,
          state: "open",
          author: item.author,
          updatedAt: item.updatedAt,
          url: item.url,
        },
      });
      return;
    }
    start.current({ kind: "prompt", prompt: `Review pull request ${reference}: ${item.title}` });
  }, []);
  const pickLinear = useCallback(
    (row: HomeLinearIssueRow) => {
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
    [codeProjects],
  );
  const pickIssue = useCallback((issue: RepositoryIssueRow) => {
    start.current({ kind: "issue", issue });
  }, []);
  const {
    githubClient,
    loadAssignedLinearIssues,
    loadOpenLinearIssues,
    continueCards,
    projectNames,
    onOpenThread,
    onOpenInbox,
    onOpenIssues,
  } = rows;
  return useMemo(() => {
    if (mode !== "code") return NO_ROWS;
    const github = githubClient !== undefined;
    return [
      ...(github || loadAssignedLinearIssues !== undefined
        ? [
            {
              id: "assigned-work",
              useRows: () =>
                useAssignedWorkRows({
                  githubClient,
                  loadAssignedLinearIssues,
                  onPickGithub: pickGithubWork,
                  onPickLinear: pickLinear,
                  onOpenInbox,
                }),
            },
          ]
        : []),
      ...(github || loadOpenLinearIssues !== undefined
        ? [
            {
              id: "open-issues",
              useRows: () =>
                useOpenIssueRows({
                  githubClient,
                  loadOpenLinearIssues,
                  onPickIssue: pickIssue,
                  onPickLinear: pickLinear,
                  onOpenIssues,
                }),
            },
          ]
        : []),
      ...(continueCards === undefined
        ? []
        : [
            {
              id: "continue",
              useRows: () => useContinueRows({ continueCards, projectNames, onOpenThread }),
            },
          ]),
    ];
  }, [
    mode,
    githubClient,
    loadAssignedLinearIssues,
    loadOpenLinearIssues,
    continueCards,
    projectNames,
    onOpenThread,
    onOpenInbox,
    onOpenIssues,
    pickGithubWork,
    pickLinear,
    pickIssue,
  ]);
}
