import type { CanvasStart } from "@octant/domain/canvas-quick-starts";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import type { AutomationCenterProps } from "../automation/AutomationCenter";
import type { GitlabPullRequestReads } from "../checkout/gitlabPullRequestReads";
import type { AutomationClient } from "@octant/client-runtime";
import type { IntegrationClient } from "@octant/client-runtime/integration-client";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import type { AgentMessageClient } from "@octant/client-runtime/agent-message-client";
import type {
  CodeProjectPullRequestRow,
  ProjectId,
  ThreadBoardPullRequestIdentity,
} from "@octant/contracts";
import type { AutomationNotificationClient } from "@octant/client-runtime/automation-notification-client";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ArtifactLibraryEntry } from "@octant/contracts/artifact-library";
import type { ArtifactLibrarySurfaceProps } from "../artifacts/ArtifactLibrarySurface";
import type { ImageGenerationClient } from "@octant/client-runtime/image-generation-client";
import type { ImageGenerationProfileView } from "@octant/contracts";
import { lazy, Suspense, type ReactNode } from "react";
import type { AgentsCenterProps } from "../agents/AgentsCenter";
import type { AgentsCenterThreadTarget } from "../agents/agentsCenterModel";
import type {
  AutomationEditorCatalog,
  AutomationThreadTarget,
} from "@octant/domain/automation-center-model";
import type { CodeProjectPullRequestsProps } from "../checkout/CodeProjectPullRequests";
import type { CheckoutThreadOpenTarget, CheckoutBoardProps } from "../checkout/CheckoutBoard";
import type { LinearIssueThreadStart } from "../linear/LinearIssueBrowser";
import { resolveUnconfirmedStep } from "../checkout/resolveUnconfirmedStep";
import type { CodeBoardCoordinators } from "../checkout/codeBoardCoordinators";
import type { GithubCatalogueReadResponse } from "@octant/contracts";
import type { AssignedLinearIssuesList } from "../inbox/loadAssignedLinearIssues";
import type { InboxAttentionItem } from "../inbox/inboxModel";
import type { DecisionAccess } from "../decisions/decisionAccess";
import type { InboxDecisionSource } from "../inbox/InboxView";
import type { ThreadAttentionSignal } from "../notifications/threadAttention";
import type { ThreadBoardProjectRef } from "../threadBoard/threadBoardGrouping";
import type { BoardPendingRequestSource } from "../threadBoard/useBoardPendingRequests";
import type { FolderBoardProps, FolderThreadOpenTarget } from "../folder/FolderBoard";
import type { ReviewPageProps } from "../review/ReviewPage";
import type { ThreadBoardSource } from "../threadBoard/readThreadBoard";
import type { SettleListed } from "../threadBoard/SettleThread";
import type { TodosPageProps } from "../todos/TodosPage";
import type { ArchivedThreadEntry } from "./archivedThreads";
import type { ArchiveProject, ArchiveViewProps } from "./ArchiveView";
import { SurfaceLoading } from "../surface/SurfaceLoading";
import type { ConnectSharedPageTarget } from "@octant/contracts/connect-shared-host";
import type { ConnectSharedCopyTarget } from "../connect/ConnectSharedSection";
import type { HubAdministrationBridge } from "./hostBridge";
import { homeOutline } from "../home/homeOutline";
import type { HomePageContainerProps } from "../app/HomePageContainer";

const HomePage = lazy(() =>
  import("../app/HomePageContainer").then((module) => ({ default: module.HomePageContainer })),
);

const ArchiveView = lazy(() =>
  import("./ArchiveView").then((module) => ({ default: module.ArchiveView })),
);
const ArtifactLibrarySurface = lazy(() =>
  import("../artifacts/ArtifactLibrarySurface").then((module) => ({
    default: module.ArtifactLibrarySurface,
  })),
);
const SharedArtifactPage = lazy(() =>
  import("../connect/SharedArtifactPage").then((module) => ({
    default: module.SharedArtifactPage,
  })),
);
const ImageLibraryView = lazy(() =>
  import("../image/ImageLibraryView").then((module) => ({ default: module.ImageLibraryView })),
);
const AutomationCenter = lazy(() =>
  import("../automation/AutomationCenter").then((module) => ({
    default: module.AutomationCenter,
  })),
);
const AgentsCenter = lazy(() =>
  import("../agents/AgentsCenter").then((module) => ({ default: module.AgentsCenter })),
);
const CodeProjectPullRequests = lazy(() =>
  import("../checkout/CodeProjectPullRequests").then((module) => ({
    default: module.CodeProjectPullRequests,
  })),
);
import { ArrowLeft } from "../ui/icons";

const InboxView = lazy(() =>
  import("../inbox/InboxView").then((module) => ({ default: module.InboxView })),
);
const TodosPage = lazy(() =>
  import("../todos/TodosPage").then((module) => ({ default: module.TodosPage })),
);
const ReviewPage = lazy(() =>
  import("../review/ReviewPage").then((module) => ({ default: module.ReviewPage })),
);
const LinearIssueBrowser = lazy(() =>
  import("../linear/LinearIssueBrowser").then((module) => ({
    default: module.LinearIssueBrowser,
  })),
);
const CheckoutBoard = lazy(() =>
  import("../checkout/CheckoutBoard").then((module) => ({ default: module.CheckoutBoard })),
);

export interface WorkspaceRailLayersProps {
  readonly railPlaceholder?: { readonly title: string; readonly message: string };
  /** Home, present while its page is open. */
  readonly homePage?: HomePageContainerProps;
  readonly onDismissRailPlaceholder: () => void;
  readonly threadBoardOpen: boolean;
  /** Off when the Board plugin is switched off: the board closes. */
  readonly threadBoardAvailable: boolean;
  readonly codePullRequestsOpen: boolean;
  readonly linearIssuesOpen: boolean;
  readonly linearClient: IntegrationClient;
  readonly onStartLinearThread?: (issue: LinearIssueThreadStart) => void;
  readonly checkoutThreadClient: CheckoutThreadClient;
  /** Omitted if this host has disabled its existing folder threads. */
  readonly folderBoard?: Pick<FolderBoardProps, "loadBoard" | "unreadThreadIds">;
  readonly boardConflicts?: CheckoutBoardProps["conflicts"];
  readonly boardProjects: ReadonlyArray<ThreadBoardProjectRef>;
  readonly onOpenCodeBoardThread: (target: CheckoutThreadOpenTarget) => void;
  readonly onOpenFolderBoardThread: (target: FolderThreadOpenTarget) => void;
  readonly onSelectProjectPullRequest?: (row: CodeProjectPullRequestRow) => void;
  readonly onStartPullRequestThread?: (row: CodeProjectPullRequestRow) => void;
  readonly onOpenProjects?: () => void;
  readonly onAddCodeProject?: () => void;
  /** Reads a pull request beside the list; without it a row opens in the dock. */
  readonly renderProjectPullRequestDetail?: CodeProjectPullRequestsProps["renderDetail"];
  readonly githubViewerLogin?: string;
  readonly githubProjectLogins?: ReadonlyMap<string, string>;
  /** Present on a window on this computer: the Pull requests page shows GitLab too. */
  readonly gitlabPullRequests?: GitlabPullRequestReads;
  readonly pullRequestBackgroundRefresh?: {
    readonly enabledFor: (projectId: ProjectId) => boolean;
    readonly setEnabled: (projectId: ProjectId, enabled: boolean) => Promise<boolean>;
  };
  readonly agentMerge?: {
    readonly enabledFor: (projectId: ProjectId) => boolean;
    readonly setEnabled: (projectId: ProjectId, enabled: boolean) => Promise<boolean>;
  };
  readonly agentForgeChoices?: CodeProjectPullRequestsProps["agentForgeChoices"];
  readonly onSelectBoardPullRequest?: (identity: ThreadBoardPullRequestIdentity) => void;
  /** Settle for the finished threads the Board and the Inbox list. */
  readonly settleListed?: SettleListed;
  readonly selectedProjectPullRequestKey?: string;
  readonly unreadThreadIds?: ReadonlySet<string>;
  /** Coordinators to leave off the Code board, and each worker's coordinator. */
  readonly codeBoardCoordinators?: CodeBoardCoordinators;
  readonly providerLabels?: ReadonlyMap<string, string>;
  /** Driver kinds by provider instance id; the boards draw the provider mark from them. */
  readonly providerKinds?: ReadonlyMap<string, string>;
  /** Lets a waiting Board card answer its thread's question; absent without a reader. */
  readonly boardPendingRequests?: BoardPendingRequestSource;
  readonly archiveOpen?: boolean;
  readonly archiveFolderlessThreadClient?: ArchiveViewProps["folderlessThreadClient"];
  readonly archiveCheckoutThreadClient?: ArchiveViewProps["checkoutThreadClient"];
  readonly archiveFolderThreadClient?: ArchiveViewProps["folderArchiveClient"];
  readonly archiveProjects?: ReadonlyArray<ArchiveProject>;
  readonly archiveRevision?: string;
  readonly archivedProjects?: ReadonlyArray<ArchiveProject>;
  readonly onRestoreArchivedProject?: ArchiveViewProps["onRestoreProject"];
  readonly onOpenArchivedThread?: (entry: ArchivedThreadEntry) => void;
  readonly onRestoreArchivedThread?: ArchiveViewProps["onRestoreThread"];
  readonly artifactLibraryOpen: boolean;
  readonly canvasRevisionsById?: ArtifactLibrarySurfaceProps["canvasRevisionsById"];
  readonly imageLibraryOpen: boolean;
  readonly onCloseImageLibrary: () => void;
  readonly imageGenerationClient?: ImageGenerationClient;
  readonly imageProfiles: ReadonlyArray<ImageGenerationProfileView>;
  readonly onOpenImageSettings?: () => void;
  readonly onCreateArtifact: () => void;
  /** Opens a blank or templated artifact beside a new thread. */
  readonly onStartArtifact?: (start: CanvasStart) => void;
  /** Opens the Image generator from the Artifacts header; absent without an image client. */
  readonly onOpenImageLibrary?: () => void;
  readonly onOpenArtifact: (entry: ArtifactLibraryEntry) => void;
  /** Local desktop hub bridge for Connect shared artifacts; absent on remote clients. */
  readonly connectHub?: HubAdministrationBridge | undefined;
  /** Currently opened shared artifact or 30-day kept work page. */
  readonly openedSharedTarget?: ConnectSharedPageTarget | undefined;
  readonly onOpenShared?: ((target: ConnectSharedPageTarget) => void) | undefined;
  readonly onCloseShared?: (() => void) | undefined;
  readonly onOpenCopiedShared?: ((copied: ConnectSharedCopyTarget) => void) | undefined;
  readonly onOpenConnectSettings?: (() => void) | undefined;
  readonly serverUrl: string;
  readonly windowCapability?: string;
  readonly automationCenterVisible: boolean;
  readonly automationEditorCatalog?: AutomationEditorCatalog;
  readonly automationClient: AutomationClient;
  readonly environmentNames: ReadonlyMap<string, string>;
  readonly localHostId: string;
  readonly isNarrow: boolean;
  readonly notificationClient: AutomationNotificationClient;
  readonly automationCenterFocusId?: string;
  readonly automationWorkflows?: AutomationCenterProps["workflows"];
  readonly onOpenAutomationThread: (
    target: AutomationThreadTarget & { readonly title: string },
  ) => void;
  readonly agentsCenterVisible: boolean;
  readonly agentRunClient: AgentRunClient;
  /** The host's agent-messaging facts client, when the surface has one. */
  readonly agentMessageClient?: AgentMessageClient;
  readonly projectNames: ReadonlyMap<string, string>;
  /** The work on every computer this window reaches, for the Agents page. */
  readonly activeWork?: NonNullable<AgentsCenterProps["activeWork"]>;
  readonly onOpenAgentsThread: (
    target: AgentsCenterThreadTarget & { readonly title: string },
  ) => void;
  readonly onOpenAgentsCanvas?: AgentsCenterProps["onOpenCanvas"];
  /** The Inbox is mode-independent: what waits on the user spans every mode. */
  readonly inboxOpen: boolean;
  readonly decisionAccess?: DecisionAccess;
  readonly inboxAttentionItems: ReadonlyArray<InboxAttentionItem>;
  /** Decisions finished turns asked, answered in the Inbox; absent without a reader. */
  readonly inboxDecisions?: InboxDecisionSource;
  readonly onOpenInboxThread: (signal: ThreadAttentionSignal) => void;
  /** The Review page, where finished threads are triaged with single keys. */
  readonly reviewPage?: ReviewPageProps;
  /** The person's to-dos, notes and prompts, present while their page is open. */
  readonly todosPage?: TodosPageProps;
  readonly loadAssignedGithubWork?: () => Promise<GithubCatalogueReadResponse>;
  readonly loadAssignedLinearIssues?: () => Promise<AssignedLinearIssuesList>;
  readonly onOpenLinearIssues?: () => void;
  readonly onStartThread?: () => void;
  /** The current Project's bound Linear team/project, which Linear browser opens on. */
  readonly projectLinearTarget?: import("@octant/contracts").ProjectLinearTarget;
  /** Connected Linear accounts on this host, for the Linear browser workspace picker. */
  readonly linearAccounts?: ReadonlyArray<
    import("@octant/contracts/integration").IntegrationAccountEntry
  >;
}

export function WorkspaceRailLayers(props: WorkspaceRailLayersProps) {
  const boards: ThreadBoardSource = {
    loadCheckout: (query) => props.checkoutThreadClient.queryBoard(query),
    loadFolder: props.folderBoard?.loadBoard,
    coordinators: props.codeBoardCoordinators,
  };
  return (
    <>
      {props.railPlaceholder === undefined ? null : (
        <div className="rail-placeholder" role="status">
          <OctantEmpty
            action={{
              label: "Back to workspace",
              onClick: props.onDismissRailPlaceholder,
              glyph: ArrowLeft,
            }}
            eyebrow="Sidebar"
            message={props.railPlaceholder.message}
            state="neutral"
            title={props.railPlaceholder.title}
          />
        </div>
      )}
      {props.homePage === undefined ? null : (
        <div className="inbox-layer">
          {/* Home's own outline while its page loads, not a generic one: the
              title, the composer and what waits stand where the page puts them. */}
          <Suspense
            fallback={<SurfaceLoading variant="home" {...homeOutline(props.homePage.sources)} />}
          >
            <HomePage {...props.homePage} />
          </Suspense>
        </div>
      )}
      {props.inboxOpen ? (
        <div className="inbox-layer">
          <LazyRailSurface label="Inbox">
            <InboxView
              attentionItems={props.inboxAttentionItems}
              {...(props.decisionAccess === undefined
                ? {}
                : { decisionAccess: props.decisionAccess })}
              {...(props.inboxDecisions === undefined ? {} : { decisions: props.inboxDecisions })}
              finished={boards}
              settleListed={props.settleListed}
              onOpenThread={props.onOpenInboxThread}
              {...(props.loadAssignedGithubWork === undefined
                ? {}
                : { loadAssignedGithubWork: props.loadAssignedGithubWork })}
              {...(props.loadAssignedLinearIssues === undefined
                ? {}
                : { loadAssignedLinearIssues: props.loadAssignedLinearIssues })}
              {...(props.onOpenLinearIssues === undefined
                ? {}
                : { onOpenLinearIssues: props.onOpenLinearIssues })}
              {...(props.onStartThread === undefined ? {} : { onStartThread: props.onStartThread })}
            />
          </LazyRailSurface>
        </div>
      ) : null}
      {props.todosPage === undefined ? null : (
        <div className="inbox-layer">
          <LazyRailSurface label="Notebook">
            <TodosPage {...props.todosPage} boards={boards} />
          </LazyRailSurface>
        </div>
      )}
      {props.reviewPage === undefined ? null : (
        <div className="review-layer">
          <LazyRailSurface label="Review">
            <ReviewPage {...props.reviewPage} />
          </LazyRailSurface>
        </div>
      )}
      {props.linearIssuesOpen ? (
        <div className="code-board-layer">
          <LazyRailSurface label="Linear">
            <LinearIssueBrowser
              getIssue={(input, accountRef) => props.linearClient.getIssue(input, accountRef)}
              listIssueFilters={(accountRef) => props.linearClient.listIssueFilters(accountRef)}
              listIssues={(input, accountRef) => props.linearClient.listIssues(input, accountRef)}
              {...(props.onStartLinearThread === undefined
                ? {}
                : { onStartThread: props.onStartLinearThread })}
              {...(props.linearAccounts === undefined ? {} : { accounts: props.linearAccounts })}
              {...(props.projectLinearTarget === undefined
                ? {}
                : { defaultLinearTarget: props.projectLinearTarget })}
            />
          </LazyRailSurface>
        </div>
      ) : null}
      {props.codePullRequestsOpen ? (
        <div className="code-board-layer">
          <LazyRailSurface label="Pull requests">
            <CodeProjectPullRequests
              babysitClient={props.checkoutThreadClient}
              isNarrow={props.isNarrow}
              load={(query) => props.checkoutThreadClient.queryProjectPullRequests(query)}
              refresh={(command) => props.checkoutThreadClient.refreshProjectPullRequests(command)}
              {...(props.onOpenProjects === undefined
                ? {}
                : { onOpenProjects: props.onOpenProjects })}
              {...(props.onAddCodeProject === undefined
                ? {}
                : { onAddProject: props.onAddCodeProject })}
              {...(props.onStartPullRequestThread === undefined
                ? {}
                : { onStartThread: props.onStartPullRequestThread })}
              {...(props.pullRequestBackgroundRefresh === undefined
                ? {}
                : { backgroundRefresh: props.pullRequestBackgroundRefresh })}
              {...(props.agentMerge === undefined ? {} : { agentMerge: props.agentMerge })}
              {...(props.agentForgeChoices === undefined
                ? {}
                : { agentForgeChoices: props.agentForgeChoices })}
              {...(props.renderProjectPullRequestDetail === undefined
                ? props.onSelectProjectPullRequest === undefined
                  ? {}
                  : { onSelectRow: props.onSelectProjectPullRequest }
                : { renderDetail: props.renderProjectPullRequestDetail })}
              {...(props.githubViewerLogin === undefined
                ? {}
                : { viewerLogin: props.githubViewerLogin })}
              {...(props.githubProjectLogins && { projectLogins: props.githubProjectLogins })}
              {...(props.gitlabPullRequests === undefined
                ? {}
                : {
                    forges: props.gitlabPullRequests.forges,
                    readGitlabConnection: props.gitlabPullRequests.readConnection,
                    readsWhenOpened: true,
                  })}
              {...(props.selectedProjectPullRequestKey === undefined
                ? {}
                : { selectedRowKey: props.selectedProjectPullRequestKey })}
            />
          </LazyRailSurface>
        </div>
      ) : null}
      {props.threadBoardAvailable && props.threadBoardOpen ? (
        <div className="code-board-layer">
          <LazyRailSurface label="Thread board">
            <CheckoutBoard
              key={props.folderBoard === undefined ? "checkout" : "combined"}
              isNarrow={props.isNarrow}
              loadBoard={(query) => props.checkoutThreadClient.queryBoard(query)}
              previewBranches={props.checkoutThreadClient.previewBranches}
              conflicts={props.boardConflicts}
              resolveUnconfirmedStep={(card, workId, outcome) =>
                resolveUnconfirmedStep(props.checkoutThreadClient, card, workId, outcome)
              }
              {...(props.folderBoard === undefined
                ? {}
                : {
                    folder: { ...props.folderBoard, onOpenThread: props.onOpenFolderBoardThread },
                  })}
              projects={props.boardProjects}
              onStartThread={props.onStartThread}
              onOpenThread={props.onOpenCodeBoardThread}
              settleListed={props.settleListed}
              {...(props.onSelectBoardPullRequest === undefined
                ? {}
                : { onSelectPullRequest: props.onSelectBoardPullRequest })}
              {...(props.unreadThreadIds === undefined
                ? {}
                : { unreadThreadIds: props.unreadThreadIds })}
              {...(props.providerLabels === undefined
                ? {}
                : { providerLabels: props.providerLabels })}
              {...(props.providerKinds === undefined ? {} : { providerKinds: props.providerKinds })}
              {...(props.boardPendingRequests === undefined
                ? {}
                : { pendingRequests: props.boardPendingRequests })}
              {...(props.codeBoardCoordinators === undefined
                ? {}
                : { coordinators: props.codeBoardCoordinators })}
            />
          </LazyRailSurface>
        </div>
      ) : null}
      {props.archiveOpen === true &&
      props.archiveProjects !== undefined &&
      props.onOpenArchivedThread !== undefined ? (
        <div className="archive-layer">
          <LazyRailSurface label="Archive">
            <ArchiveView
              {...(props.archiveFolderlessThreadClient === undefined
                ? {}
                : { folderlessThreadClient: props.archiveFolderlessThreadClient })}
              {...(props.archiveCheckoutThreadClient === undefined
                ? {}
                : { checkoutThreadClient: props.archiveCheckoutThreadClient })}
              {...(props.archiveFolderThreadClient === undefined
                ? {}
                : { folderArchiveClient: props.archiveFolderThreadClient })}
              onOpenThread={props.onOpenArchivedThread}
              {...(props.onRestoreArchivedThread === undefined
                ? {}
                : { onRestoreThread: props.onRestoreArchivedThread })}
              projects={props.archiveProjects}
              {...(props.archiveRevision === undefined ? {} : { revision: props.archiveRevision })}
              {...(props.archivedProjects === undefined
                ? {}
                : { archivedProjects: props.archivedProjects })}
              {...(props.onRestoreArchivedProject === undefined
                ? {}
                : { onRestoreProject: props.onRestoreArchivedProject })}
            />
          </LazyRailSurface>
        </div>
      ) : null}
      {props.imageLibraryOpen && props.imageGenerationClient !== undefined ? (
        <div className="artifact-library-layer">
          <LazyRailSurface label="Image generator">
            <ImageLibraryView
              client={props.imageGenerationClient}
              onClose={props.onCloseImageLibrary}
              {...(props.onOpenImageSettings === undefined
                ? {}
                : { onOpenSettings: props.onOpenImageSettings })}
              profiles={props.imageProfiles}
            />
          </LazyRailSurface>
        </div>
      ) : null}
      {props.artifactLibraryOpen && props.openedSharedTarget === undefined ? (
        <div className="artifact-library-layer">
          <LazyRailSurface label="Artifacts">
            <ArtifactLibrarySurface
              canvasRevisionsById={props.canvasRevisionsById}
              {...(props.connectHub === undefined ? {} : { connectHub: props.connectHub })}
              {...(props.onOpenShared === undefined ? {} : { onOpenShared: props.onOpenShared })}
              {...(props.onOpenCopiedShared === undefined
                ? {}
                : { onOpenCopied: props.onOpenCopiedShared })}
              {...(props.onOpenConnectSettings === undefined
                ? {}
                : { onOpenConnectSettings: props.onOpenConnectSettings })}
              onCreate={props.onCreateArtifact}
              {...(props.onStartArtifact === undefined ? {} : { onStart: props.onStartArtifact })}
              {...(props.onOpenImageLibrary === undefined ||
              props.imageGenerationClient === undefined
                ? {}
                : { onOpenImageStudio: props.onOpenImageLibrary })}
              onOpen={props.onOpenArtifact}
              serverUrl={props.serverUrl}
              {...(props.windowCapability === undefined
                ? {}
                : { windowCapability: props.windowCapability })}
            />
          </LazyRailSurface>
        </div>
      ) : null}
      {props.artifactLibraryOpen &&
      props.openedSharedTarget !== undefined &&
      props.connectHub !== undefined ? (
        <div className="artifact-library-layer">
          <LazyRailSurface label="Shared artifact">
            <SharedArtifactPage
              hub={props.connectHub}
              onClose={() => props.onCloseShared?.()}
              {...(props.onOpenCopiedShared === undefined
                ? {}
                : { onOpenCopied: props.onOpenCopiedShared })}
              serverUrl={props.serverUrl}
              target={props.openedSharedTarget}
            />
          </LazyRailSurface>
        </div>
      ) : null}
      {props.automationCenterVisible && props.automationEditorCatalog !== undefined ? (
        <div className="automation-center-layer">
          <LazyRailSurface label="Automations">
            <AutomationCenter
              catalog={props.automationEditorCatalog}
              client={props.automationClient}
              // What each connected host is called, so a routine's row and
              // the environment filter never disagree about a name. The
              // host this window runs on is always "Local", whatever the
              // machine is called and whatever it runs.
              environmentNames={props.environmentNames}
              localHostId={props.localHostId}
              narrow={props.isNarrow}
              notificationClient={props.notificationClient}
              {...(props.automationCenterFocusId === undefined
                ? {}
                : { focusAutomationId: props.automationCenterFocusId })}
              onOpenThread={props.onOpenAutomationThread}
              {...(props.windowCapability === undefined
                ? {}
                : {
                    playbooks: {
                      serverUrl: props.serverUrl,
                      windowCapability: props.windowCapability,
                    },
                  })}
              {...(props.automationWorkflows === undefined
                ? {}
                : { workflows: props.automationWorkflows })}
            />
          </LazyRailSurface>
        </div>
      ) : null}
      {props.agentsCenterVisible ? (
        <div className="agents-center-layer">
          <LazyRailSurface label="Agents">
            <AgentsCenter
              client={props.agentRunClient}
              {...(props.activeWork === undefined ? {} : { activeWork: props.activeWork })}
              {...(props.agentMessageClient === undefined
                ? {}
                : { messagingClient: props.agentMessageClient })}
              narrow={props.isNarrow}
              onOpenThread={props.onOpenAgentsThread}
              {...(props.onStartThread === undefined ? {} : { onStartThread: props.onStartThread })}
              {...(props.onOpenAgentsCanvas === undefined
                ? {}
                : { onOpenCanvas: props.onOpenAgentsCanvas })}
              projectNames={props.projectNames}
              {...(props.providerLabels === undefined
                ? {}
                : { providerLabels: props.providerLabels })}
            />
          </LazyRailSurface>
        </div>
      ) : null}
    </>
  );
}

function LazyRailSurface(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <Suspense fallback={<SurfaceLoading label={`Opening ${props.label}`} />}>
      {props.children}
    </Suspense>
  );
}
