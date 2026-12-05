import type { AutomationClient } from "@octant/client-runtime";
import type { GithubClient } from "@octant/client-runtime/github-client";
import type { CodeClient } from "@octant/client-runtime/code-client";
import {
  decodeUtcTimestamp,
  type AutomationSummary,
  type CodeBoardCard,
  type CodeProjectPullRequestView,
  type TurnDiagnosticsReport,
  type UsageDiagnosticsRequest,
} from "@octant/contracts";
import type { HomeActivityCustomization } from "@octant/contracts/code-home-activity";
import type { OctantMode } from "@octant/contracts/modes";
import { useEffect, useMemo, useState } from "react";
import type { ContinueCards } from "../../../code/useContinueCards";
import type { RepositoryIssueRow } from "../../../github/readIssuesAcrossRepositories";
import type { CiFailuresCardSource } from "../../CiFailuresCard";
import type { ActivityThreadTarget } from "../../CodeHomeActivity";
import type { ComputersCardSource } from "../../ComputersCard";
import type { HandoversCardSource } from "../../HandoversCard";
import type { NeedsYouCardSource } from "../../NeedsYouCard";
import type { PullRequestCardRow } from "../../pullRequests";
import type { RunningServicesCardSource } from "../../RunningServicesCard";
import {
  readOpenGithubIssues,
  readOpenLinear,
  type HomeLinearIssueRow,
} from "../../useStartListRows";
import type { WorkingNowCardSource } from "../../WorkingNowCard";
import type { WorkingNowThread } from "../../workingNow";

/**
 * Whether a read can be made in this window: known yes, known no with the
 * one sentence a tile says, or not known yet. Not known is loading, never
 * unavailable: a tile that said "GitHub is off." and then filled in told the
 * person something false for a moment.
 */
export type HomeReadAvailability =
  | { readonly status: "loading" }
  | { readonly status: "available" }
  | { readonly status: "unavailable"; readonly sentence: string };

export interface PullRequestsReadSource {
  readonly availability: HomeReadAvailability;
  readonly viewerLogin: string;
  /** The one cached read the Pull requests page already uses; Home calls it once per Refresh. */
  readonly load: CodeClient["queryProjectPullRequests"];
  readonly onOpenRow: (row: PullRequestCardRow) => void;
  /** Opens the Pull requests page, which lists every row a tile cannot fit. */
  readonly onOpenAll: () => void;
}

export interface RecentWorkReadSource {
  /**
   * Code's threads to pick back up, from its board; elsewhere the threads the
   * window already lists.
   */
  readonly continueCards?: ContinueCards;
  readonly threads: ReadonlyArray<WorkingNowThread>;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly onOpenCard: (card: CodeBoardCard) => void;
  readonly onOpenThread: (thread: WorkingNowThread) => void;
  /** Back to the workspace, where the sidebar lists every thread. */
  readonly onOpenList: () => void;
}

export interface IssuesReadSource {
  readonly githubClient?: GithubClient | undefined;
  readonly loadOpenLinearIssues?:
    | (() => Promise<{ readonly rows: ReadonlyArray<HomeLinearIssueRow> }>)
    | undefined;
  readonly onPickIssue: (row: RepositoryIssueRow) => void;
  readonly onPickLinear?: ((row: HomeLinearIssueRow) => void) | undefined;
  /** The issues page, absent where none lists these issues. */
  readonly onOpenAll?: (() => void) | undefined;
}

export interface AutomationsReadSource {
  readonly client: AutomationClient;
  readonly onOpen: (automationId: string) => void;
  /** The Automations page. */
  readonly onOpenAll: () => void;
}

export interface FailingChecksReadSource extends Omit<
  CiFailuresCardSource,
  "available" | "load" | "routines" | "viewerLogin"
> {
  readonly availability: HomeReadAvailability;
  readonly viewerLogin: string;
}

export interface TurnsReadSource {
  /** The host's turn diagnostics, which the Usage settings read; Home asks once per Refresh. */
  readonly load: (request: UsageDiagnosticsRequest) => Promise<TurnDiagnosticsReport>;
}

export interface ActivityReadSource {
  readonly read: NonNullable<CodeClient["readHomeActivity"]>;
  /**
   * The board's timeframe and which history the counts come from. A count
   * pinned to a timeframe of its own before the board is kept here and not
   * read: the board has one timeframe.
   */
  readonly choice: HomeActivityCustomization;
  readonly onOpenThread: (target: ActivityThreadTarget) => void;
  /** The shell's safe door for a link a record points at; absent leaves anchors. */
  readonly onOpenExternal?: ((url: string) => void) | undefined;
  /** Overrides the locale's week start; absent reads the client's own. */
  readonly weekStartsOn?: number;
}

/**
 * Everything Home's reads read from and act through, one entry per source.
 * A widget never fetches: it names a read, and the read takes what it needs
 * from here, so a new widget adds no request.
 */
export interface HomeBoardSources {
  readonly mode: OctantMode;
  /** The clock ages read, advanced once a minute by the shell. */
  readonly now: number;
  /** Absent where this window cannot ask its host what waits on the person. */
  readonly needsYou: NeedsYouCardSource | undefined;
  readonly workingNow: WorkingNowCardSource;
  readonly pullRequests: PullRequestsReadSource;
  readonly recentWork: RecentWorkReadSource;
  /** Absent while neither GitHub nor Linear is on. */
  readonly issues: IssuesReadSource | undefined;
  readonly services: RunningServicesCardSource;
  readonly computers: ComputersCardSource & { readonly onOpenAll: () => void };
  /** Absent where this window has no automations client. */
  readonly automations: AutomationsReadSource | undefined;
  readonly handovers: HandoversCardSource;
  readonly failingChecks: FailingChecksReadSource;
  /** Absent where this window has no usage client. */
  readonly turns: TurnsReadSource | undefined;
  /** Absent where the host cannot read activity. */
  readonly activity: ActivityReadSource | undefined;
  /** Settings › Usage, which owns plan usage and the turns' history. */
  readonly onOpenUsage: () => void;
}

export interface OpenIssues {
  readonly github: ReadonlyArray<RepositoryIssueRow>;
  readonly linear: ReadonlyArray<HomeLinearIssueRow>;
}

/** Today's turns, and the local midnight they were read from. */
export interface TodayTurns {
  readonly from: number;
  readonly report: TurnDiagnosticsReport;
}

/**
 * The fetches the board makes at most once per Refresh: the pull-request
 * snapshot (Your pull requests, CI failures and the status line), the
 * automations list (Automations and CI failures), the open issues (Open
 * issues and New issues) and today's turns. A fetch no placed read needs is
 * never called.
 */
export interface HomeSharedReads {
  /** Counts Refreshes: each one makes every read look again. */
  readonly generation: number;
  readonly pullRequests: (() => Promise<CodeProjectPullRequestView>) | undefined;
  readonly automations: (() => Promise<ReadonlyArray<AutomationSummary>>) | undefined;
  readonly issues: (() => Promise<OpenIssues>) | undefined;
  readonly turns: (() => Promise<TodayTurns>) | undefined;
}

function once<T>(load: () => Promise<T>): () => Promise<T> {
  let answer: Promise<T> | undefined;
  return () => {
    answer ??= load();
    return answer;
  };
}

export function useHomeSharedReads(sources: HomeBoardSources, generation: number): HomeSharedReads {
  const pullRequestsReadable = sources.pullRequests.availability.status === "available";
  const { load } = sources.pullRequests;
  const automationClient = sources.automations?.client;
  const githubClient = sources.issues?.githubClient;
  const loadOpenLinearIssues = sources.issues?.loadOpenLinearIssues;
  const issuesReadable = sources.issues !== undefined;
  const loadTurns = sources.turns?.load;
  return useMemo(
    () => ({
      generation,
      pullRequests: pullRequestsReadable ? once(() => load({ version: 1 })) : undefined,
      automations:
        automationClient === undefined
          ? undefined
          : once(async () => (await automationClient.list({ limit: 100 })).items),
      issues: issuesReadable
        ? once(async () => {
            const [github, linear] = await Promise.all([
              readOpenGithubIssues(githubClient),
              readOpenLinear(loadOpenLinearIssues),
            ]);
            return { github, linear };
          })
        : undefined,
      turns:
        loadTurns === undefined
          ? undefined
          : once(async () => {
              const midnight = new Date();
              midnight.setHours(0, 0, 0, 0);
              const report = await loadTurns({
                filter: { from: decodeUtcTimestamp(midnight.toISOString()) },
                bucket: "hour",
                timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
              });
              return { from: midnight.getTime(), report };
            }),
    }),
    [
      automationClient,
      generation,
      githubClient,
      issuesReadable,
      load,
      loadOpenLinearIssues,
      loadTurns,
      pullRequestsReadable,
    ],
  );
}

export type Loaded<T> =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly value: T }
  | { readonly status: "failed" };

/**
 * One shared fetch's answer. A Refresh hands a new fetch; until it answers the
 * last answer stays drawn, so a Refresh never brings a placeholder back.
 */
export function useLoaded<T>(load: (() => Promise<T>) | undefined): Loaded<T> {
  const [loaded, setLoaded] = useState<Loaded<T>>({ status: "loading" });
  useEffect(() => {
    if (load === undefined) return;
    let active = true;
    load().then(
      (value) => {
        if (active) setLoaded({ status: "ready", value });
      },
      () => {
        if (active) setLoaded({ status: "failed" });
      },
    );
    return () => {
      active = false;
    };
  }, [load]);
  return loaded;
}
