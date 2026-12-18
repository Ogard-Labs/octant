import type { FolderBrowseClient } from "@octant/client-runtime/folder-browse-client";
import type { GithubRepositoryRow } from "@octant/contracts";
import type { CodeCheckoutId, CodeRelativePath, CodeThreadId } from "@octant/contracts/code";
import type { OctantMode } from "@octant/contracts/modes";
import type { FirstRunOnboardingStatus } from "@octant/contracts/shell";
import type { ProjectId } from "@octant/contracts/projects";
import { Suspense, useEffect, useRef } from "react";
import { lazyOr } from "../lib/lazyOr";
import type { FirstRunOnboardingProps } from "../onboarding/FirstRunOnboarding";
import type { ThreadSearchOverlayProps } from "./ThreadSearchOverlay";
import type { CodeSearchDialogProps } from "../code/CodeSearchDialog";

// First run is shown once per install; its wizard stays out of the first bundle.
const ThreadSearchOverlay = lazyOr<ThreadSearchOverlayProps>(
  async () => (await import("./ThreadSearchOverlay")).ThreadSearchOverlay,
  () => null,
);
const FirstRunOnboarding = lazyOr<FirstRunOnboardingProps>(
  async () => (await import("../onboarding/FirstRunOnboarding")).FirstRunOnboarding,
  () => null,
);
// Quick-open mounts only while a Code thread is in view, so a window that
// never shows one never loads it.
const CodeSearchDialog = lazyOr<CodeSearchDialogProps>(
  async () => (await import("../code/CodeSearchDialog")).CodeSearchDialog,
  () => null,
);
import { CommandPalette } from "../palette/CommandPalette";
import type {
  ProjectCreateDialogProps,
  ProjectCreateGithubSource,
} from "../projects/ProjectCreateDialog";
import { ProjectCreateDialog, WhatsNewAfterUpdate } from "./deferredSurfaces";
import type { WhatsNewController } from "../settings/useWhatsNewAfterUpdate";
import type { OctantHostBridge } from "./hostBridge";
import type { ThreadSearchListingStatus } from "./ThreadSearchOverlay";
import type {
  ThreadSearchContentHit,
  ThreadSearchHit,
  ThreadSearchProject,
  ThreadSearchScope,
  ThreadSearchThread,
} from "./threadSearchViewModel";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { GuidedTour } from "../tour/GuidedTour";

export interface ShellDialogHostCodeThreadView {
  readonly checkout: { readonly id: CodeCheckoutId };
  readonly thread: { readonly id: CodeThreadId; readonly executionPolicy?: string };
}

export interface ShellDialogHostProps {
  readonly createOpen: boolean;
  readonly createInitialSource?: "folder" | "github";
  readonly createInitialGithubMode?: "single" | "bulk";
  readonly createInitialGithubRepository?: GithubRepositoryRow;
  /** Opens Create Project on adding several folders at once. */
  readonly createInitialSeveralFolders?: boolean;
  readonly folderBrowseClient: FolderBrowseClient;
  readonly github?: ProjectCreateGithubSource;
  readonly hostId: string;
  readonly hostBridge?: OctantHostBridge;
  readonly mode: OctantMode;
  readonly onCloseCreate: () => void;
  readonly onCreateProject: (
    mode: OctantMode,
    name: string,
    receiptId?: string,
    initializeGit?: boolean,
  ) => Promise<ProjectId | undefined>;
  readonly onCreatedProject: (
    projectId: ProjectId,
    mode: OctantMode,
    name: string,
    options?: { readonly bulk?: boolean },
  ) => void;
  readonly onAddCodeFolders?: ProjectCreateDialogProps["onAddCodeFolders"];
  readonly searchOpen: boolean;
  readonly searchQuery: string;
  readonly searchThreads: ReadonlyArray<ThreadSearchThread>;
  readonly searchProjects: ReadonlyArray<ThreadSearchProject>;
  readonly searchListing: ThreadSearchListingStatus;
  readonly searchArchivedListing: ThreadSearchListingStatus;
  readonly searchContentHits?: ReadonlyArray<ThreadSearchContentHit>;
  readonly searchContentListing?: ThreadSearchListingStatus;
  readonly searchContentTruncated?: boolean;
  /** The modes Search reads, and how the overlay's filter changes them. */
  readonly searchScope?: ThreadSearchScope;
  readonly onSearchScopeChange?: (scope: ThreadSearchScope) => void;
  readonly onSearchQueryChange: (query: string) => void;
  readonly onCloseSearch: () => void;
  readonly onNewSearchThread?: () => void;
  readonly onNewSearchProject?: () => void;
  readonly onOpenSearchSettings?: () => void;
  readonly onOpenSearchHit: (hit: ThreadSearchHit) => void;
  readonly zenActive: boolean;
  readonly activeCodeThreadView?: ShellDialogHostCodeThreadView;
  readonly onOpenCodeSearchFile: (relativePath: CodeRelativePath) => void;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  readonly firstRun: FirstRunOnboardingProps;
  readonly whatsNew: WhatsNewController;
  /** The host's answer to first-run setup; the tour is offered after it is answered. */
  readonly firstRunStatus: FirstRunOnboardingStatus | undefined;
  /** Settings is open or a thread needs an answer; the tour keeps out of the way. */
  readonly tourBlocked: boolean;
  readonly tourOfferBlocked?: boolean;
  readonly announcement: string;
  readonly announcementSequence: number;
  readonly projectAnnouncement: string;
  readonly projectAnnouncementSequence: number;
}

export function ShellDialogHost(props: ShellDialogHostProps) {
  const checkedComputerSetup = useRef(false);
  const capabilities = props.firstRun.capabilities;
  useEffect(() => {
    if (checkedComputerSetup.current || capabilities?.computerUse === undefined) return;
    // Only the first authoritative settings snapshot can resume a launch.
    // Starting setup later must not pull the person back after they leave it.
    checkedComputerSetup.current = true;
    if (
      !props.firstRun.controller.pending &&
      capabilities.computerUse.setupPending &&
      capabilities.bridge?.testComputerUse !== undefined
    ) {
      capabilities.onOpenSettings?.({ section: "computer-use", setting: "computer-use-setup" });
    }
  }, [capabilities, props.firstRun.controller.pending]);
  return (
    <>
      <OctantDialogPresence>
        {props.createOpen ? (
          <Suspense fallback={null}>
            <ProjectCreateDialog
              folderBrowseClient={props.folderBrowseClient}
              {...(props.github === undefined ? {} : { github: props.github })}
              hostId={props.hostId}
              {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
              {...(props.createInitialSource === undefined
                ? {}
                : { initialSource: props.createInitialSource })}
              {...(props.createInitialGithubMode === undefined
                ? {}
                : { initialGithubMode: props.createInitialGithubMode })}
              {...(props.createInitialGithubRepository === undefined
                ? {}
                : { initialGithubRepository: props.createInitialGithubRepository })}
              {...(props.createInitialSeveralFolders === true
                ? { initialSeveralFolders: true }
                : {})}
              {...(props.onAddCodeFolders === undefined
                ? {}
                : { onAddCodeFolders: props.onAddCodeFolders })}
              mode={props.mode}
              onClose={props.onCloseCreate}
              {...(capabilities?.onOpenSettings === undefined
                ? {}
                : {
                    onOpenGithubSettings: () =>
                      capabilities.onOpenSettings?.({
                        section: "github",
                        setting: "github-connection",
                      }),
                  })}
              onCreate={props.onCreateProject}
              onCreated={props.onCreatedProject}
            />
          </Suspense>
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {props.searchOpen ? (
          <Suspense fallback={null}>
            <ThreadSearchOverlay
              initialQuery={props.searchQuery}
              mode={props.mode}
              threads={props.searchThreads}
              projects={props.searchProjects}
              unfiledLabel="No Project"
              listing={props.searchListing}
              onQueryChange={props.onSearchQueryChange}
              archivedListing={props.searchArchivedListing}
              {...(props.searchContentHits === undefined
                ? {}
                : { contentHits: props.searchContentHits })}
              {...(props.searchContentListing === undefined
                ? {}
                : { contentListing: props.searchContentListing })}
              {...(props.searchContentTruncated === undefined
                ? {}
                : { contentTruncated: props.searchContentTruncated })}
              {...(props.searchScope === undefined ? {} : { scope: props.searchScope })}
              {...(props.onSearchScopeChange === undefined
                ? {}
                : { onScopeChange: props.onSearchScopeChange })}
              onClose={props.onCloseSearch}
              {...(props.onNewSearchThread === undefined
                ? {}
                : { onNewThread: props.onNewSearchThread })}
              {...(props.onNewSearchProject === undefined
                ? {}
                : { onNewProject: props.onNewSearchProject })}
              {...(props.onOpenSearchSettings === undefined
                ? {}
                : { onOpenSettings: props.onOpenSearchSettings })}
              onOpenThread={props.onOpenSearchHit}
            />
          </Suspense>
        ) : null}
      </OctantDialogPresence>
      {/* One palette for the window, Zen's desk included: a command that acts
          on the workspace leaves Zen first (commandsInZen), so the palette is
          the same way to anything from either surface (maintainer request,
          2026-12-01). */}
      <CommandPalette />
      {/* One quick-open for the window, scoped to the Code thread currently
          in view. Mounting it per tab would make one chord open a dialog for
          every split pane at once. */}
      {props.zenActive || props.activeCodeThreadView === undefined ? null : (
        <Suspense fallback={null}>
          <CodeSearchDialog
            readOnly={
              props.activeCodeThreadView.thread.executionPolicy === undefined ||
              props.activeCodeThreadView.thread.executionPolicy === "plan"
            }
            checkoutId={props.activeCodeThreadView.checkout.id}
            onOpenFile={props.onOpenCodeSearchFile}
            {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
            {...(props.windowCapability === undefined
              ? {}
              : { windowCapability: props.windowCapability })}
            threadId={props.activeCodeThreadView.thread.id}
          />
        </Suspense>
      )}
      {/* First run renders nothing once it has been answered, but a mounted
          lazy element still fetches its chunk. Asking whether it is still
          pending keeps the whole wizard out of every launch after the first.
          It is not asked about visibility: the wizard hides itself while
          Project create or Settings covers it, and has to stay mounted through
          that to come back on the step it was left on. */}
      <OctantDialogPresence>
        {props.firstRun.controller.pending ? (
          <Suspense fallback={null}>
            <FirstRunOnboarding {...props.firstRun} />
          </Suspense>
        ) : null}
      </OctantDialogPresence>
      {/* Mounted only while an announcement is due or the notes are open, so
          the dialogs' chunk stays out of every launch that shows neither. */}
      <OctantDialogPresence>
        {props.whatsNew.announcements !== undefined || props.whatsNew.notesOpen ? (
          <Suspense fallback={null}>
            <WhatsNewAfterUpdate controller={props.whatsNew} />
          </Suspense>
        ) : null}
      </OctantDialogPresence>
      <GuidedTour
        blocked={
          props.tourBlocked ||
          props.createOpen ||
          props.searchOpen ||
          props.zenActive ||
          props.firstRun.controller.pending ||
          props.whatsNew.announcements !== undefined ||
          props.whatsNew.notesOpen
        }
        firstRunStatus={props.firstRunStatus}
        {...(props.tourOfferBlocked === undefined ? {} : { offerBlocked: props.tourOfferBlocked })}
      />
      <p
        aria-atomic="true"
        aria-live="polite"
        className="sr-only"
        data-announcement-sequence={props.announcementSequence}
      >
        {/* A fresh node per announcement makes a repeated message speak again.
            A visible counter did the same job but was read aloud as "Event 5." */}
        <span key={props.announcementSequence}>{props.announcement}</span>
      </p>
      <p
        aria-atomic="true"
        aria-live="polite"
        className="sr-only"
        data-project-announcement-sequence={props.projectAnnouncementSequence}
      >
        {props.projectAnnouncement}
      </p>
    </>
  );
}
