import type { AutomationTarget } from "../automations/automationsPresentation";
import type { ContinuationMessage, ContinuationLine } from "@octant/contracts/continue-on-desktop";
import type { DecisionReview } from "../inbox/computerActivity";
import type { MobileInboxRow, MobilePullRequestSwitchTarget } from "@octant/client-runtime";
import type { CodeProjectPullRequestRow } from "@octant/contracts";
import type { SettingsPage } from "../hosts/HostsScreen";
import type { MobileIssueRouteParams } from "../issues/issuePresentation";

/** A message opens at its turn. A visual in that turn can be targeted separately. */
export type OpenThread = (
  row: MobileInboxRow,
  focusTurnId?: string,
  focusVisualId?: string,
) => void;

/** What a Home count lists. */
export type CountedThreads = "attention" | "working" | "review";

export type PullRequestDetailTab = "overview" | "changes" | "conversation" | "guide";

/**
 * Route params for the phone's one pull request page, opened either from the
 * PRs tab (with its full list row and sibling rows for stack detection) or from
 * a thread's linked pull request (by repository target).
 */
export interface MobilePullRequestRouteParams {
  readonly hostId: string;
  readonly target: MobilePullRequestSwitchTarget;
  readonly forgeHost?: string | undefined;
  readonly row?: CodeProjectPullRequestRow | undefined;
  readonly hostStale?: boolean | undefined;
  readonly initialTab?: PullRequestDetailTab | undefined;
  readonly siblingRows?: ReadonlyArray<CodeProjectPullRequestRow> | undefined;
}

export interface AutomationsRouteParams {
  /** The automation open beside the list, where there is room for both. */
  readonly open?: AutomationTarget | undefined;
}

export interface MobileDiffFocus {
  readonly line?: ContinuationLine | undefined;
  readonly checkoutId: string;
  readonly path: string;
  readonly requestId: string;
}

/** A design a window on the computer sent; the thread opens its Canvas once. */
export interface MobileDesignFocus {
  readonly canvasId: string;
  readonly blockId: string;
  readonly requestId: string;
}

export interface OverviewSelection {
  readonly viewId?: string | undefined;
  readonly computer?: string | undefined;
  readonly status?: import("../inbox/computerActivity").ActivityState | undefined;
}
export type MobileStackParams = {
  // Each place's first screen. Their names differ from the places that hold them.
  readonly threadsRoot: { readonly focusSearch: number } | undefined;
  readonly settingsRoot: {
    readonly notice?: string | undefined;
    readonly linkOpened?: number | undefined;
  };
  readonly inboxRoot: undefined;
  readonly prsRoot: undefined;
  readonly activityRoot: OverviewSelection | undefined;
  readonly todosRoot: undefined;
  readonly artifactsRoot: undefined;
  readonly automationsRoot: AutomationsRouteParams | undefined;
  readonly activity: OverviewSelection | undefined;
  readonly archived: undefined;
  readonly counted: { readonly view: CountedThreads };
  readonly pullRequest: MobilePullRequestRouteParams;
  readonly issue: MobileIssueRouteParams;
  readonly thread: {
    readonly review?: DecisionReview | undefined;
    readonly row: MobileInboxRow;
    readonly focusNonce?: number | undefined;
    readonly focusTurnId?: string | undefined;
    readonly focusVisualId?: string | undefined;
    readonly focusMessage?: ContinuationMessage | undefined;
    readonly focusDiff?: MobileDiffFocus | undefined;
    readonly focusDesign?: MobileDesignFocus | undefined;
  };
  readonly settings: {
    readonly notice?: string | undefined;
    readonly linkOpened?: number | undefined;
    /** One page of Settings (a computer's, or a topic's); absent is its first page. */
    readonly page?: SettingsPage | undefined;
  };
  readonly settingsTopic: MobileStackParams["settings"];
  readonly pair: { readonly entryMode: "add" | "scan" };
  /** The New thread page; its draft lives above the pages, so the route carries nothing. */
  readonly newThread: undefined;
  readonly todos: undefined;
  readonly overview: OverviewSelection | undefined;
  readonly artifacts: undefined;
  readonly automations: AutomationsRouteParams | undefined;
  readonly automation: AutomationTarget;
  /** Without an automation, the form for a new one. */
  readonly automationEditor: {
    readonly hostId?: string | undefined;
    readonly automationId?: string | undefined;
  };
  readonly usage: undefined;
  readonly cloneRepos: { readonly hostId?: string | undefined };
};
