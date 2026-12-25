import type { ChatThreadNavigationItem, ThreadProviderIdentity } from "../shell/navigationModel";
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
    NonNullable<ChatThreadNavigationItem["hiddenWorkers"]>
  >;
  /** Projects whose own conversation holds something unread, for the Project's mark. */
  readonly unreadProjects: ReadonlySet<string>;
  readonly codeProjectThreads: ReadonlyArray<ChatThreadNavigationItem>;
  /** The Code rows the sidebar lists: workers hidden by Show workers are left out. */
  readonly codeSidebarThreads: ReadonlyArray<ChatThreadNavigationItem>;
  readonly liveThreadTitles: ReadonlyMap<string, string>;
  readonly markedChatNavigation: ReadonlyArray<ChatThreadNavigationItem>;
  readonly markedThreadGroups: ReturnType<typeof sidebarThreadGroupsForMode>;
  readonly providerByThreadId: ReadonlyMap<string, ThreadProviderIdentity>;
  readonly runningThreadIds: ReadonlySet<string>;
  /** Threads parked on the person, by what each asks: not running, needing an answer. */
  readonly needsPersonByThreadId: ReadonlyMap<
    string,
    NonNullable<ChatThreadNavigationItem["awaitingKind"]>
  >;
  readonly withProviderMark: (thread: ChatThreadNavigationItem) => ChatThreadNavigationItem;
  /**
   * The Work rows every list and count reads. A Project's own conversation
   * belongs to its Project, so it is not among them.
   */
  readonly workProjectThreads: ReadonlyArray<ChatThreadNavigationItem>;
  /** Every Work row, with the Project conversations a pane may show or be asked about. */
  readonly workPaneThreads: ReadonlyArray<ChatThreadNavigationItem>;
}
