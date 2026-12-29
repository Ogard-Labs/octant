import type { CoordinatorProgressLine } from "@octant/contracts";
import type { ThreadNavigationItem, ThreadProviderIdentity } from "../shell/navigationModel";
import type { sidebarThreadGroupsForMode } from "../shell/shellModeRouting";

/**
 * The thread rows the shell derives once per navigation change for every
 * surface that lists, titles or marks threads: the sidebar, the dock's thread
 * overview and the pane headers. One model, so a row cannot say one thing in
 * the sidebar and another in the pane.
 */
export interface ShellNavigationModel {
  readonly hiddenProjectWorkers: ReadonlyMap<
    string,
    NonNullable<ThreadNavigationItem["hiddenWorkers"]>
  >;
  /**
   * Unlisted workers that currently need a decision (`activity === "attention"`),
   * across Code and Work, so Activity Needs you and hidden-owner views keep one
   * actionable route without opting into routine worker rows.
   */
  readonly hiddenAttentionWorkers?: ReadonlyArray<ThreadNavigationItem>;
  /** Host-derived progress line for each Project's permanent conversation, by Project id. */
  readonly projectCoordinatorProgress?: ReadonlyMap<string, CoordinatorProgressLine>;
  /** Projects whose own conversation holds something unread, for the Project's mark. */
  readonly unreadProjects: ReadonlySet<string>;
  readonly checkoutProjectThreads: ReadonlyArray<ThreadNavigationItem>;
  /** Every Code row, including bound Project conversations, for pane/rest lookups. */
  readonly checkoutPaneThreads?: ReadonlyArray<ThreadNavigationItem>;
  /** The Code rows the sidebar lists: workers hidden by Show workers are left out. */
  readonly checkoutSidebarThreads: ReadonlyArray<ThreadNavigationItem>;
  readonly liveThreadTitles: ReadonlyMap<string, string>;
  readonly markedFolderlessThreadNavigation: ReadonlyArray<ThreadNavigationItem>;
  readonly markedThreadGroups: ReturnType<typeof sidebarThreadGroupsForMode>;
  readonly providerByThreadId: ReadonlyMap<string, ThreadProviderIdentity>;
  readonly runningThreadIds: ReadonlySet<string>;
  /** Threads parked on the person, by what each asks: not running, needing an answer. */
  readonly needsPersonByThreadId: ReadonlyMap<
    string,
    NonNullable<ThreadNavigationItem["awaitingKind"]>
  >;
  readonly withProviderMark: (thread: ThreadNavigationItem) => ThreadNavigationItem;
  /**
   * The Work rows every list and count reads. A Project's own conversation
   * belongs to its Project, so it is not among them.
   */
  readonly folderProjectThreads: ReadonlyArray<ThreadNavigationItem>;
  /** Work rows the sidebar lists: workers hidden by Show workers are left out consistently with Code. */
  readonly folderSidebarThreads?: ReadonlyArray<ThreadNavigationItem>;
  /** Every Work row, with the Project conversations a pane may show or be asked about. */
  readonly folderPaneThreads: ReadonlyArray<ThreadNavigationItem>;
}
