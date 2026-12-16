import { OctantEmpty } from "../ui/base/OctantEmpty";
import type { GitlabPullRequestReads } from "../code/gitlabPullRequestReads";
import type { AutomationClient } from "@octant/client-runtime";
import type { IntegrationClient } from "@octant/client-runtime/integration-client";
import type { AgentRunClient } from "@octant/client-runtime/agent-run-client";
import type { AgentMessageClient } from "@octant/client-runtime/agent-message-client";
import type { GithubClient } from "@octant/client-runtime/github-client";
import type {
  CodeProjectPullRequestRow,
  ProjectId,
  ThreadBoardPullRequestIdentity,
} from "@octant/contracts";
import type { AutomationNotificationClient } from "@octant/client-runtime/automation-notification-client";
import type { ChatClient } from "@octant/client-runtime/chat-client";
import type { CodeClient } from "@octant/client-runtime/code-client";
import type { WorkThreadClient } from "@octant/client-runtime/work-thread-client";
import type { ArtifactLibraryEntry } from "@octant/contracts/artifact-library";
import type { OctantMode } from "@octant/contracts/modes";
import type { ImageGenerationClient } from "@octant/client-runtime/image-generation-client";
import type { ImageGenerationProfileView } from "@octant/contracts";
import { ImageLibraryView } from "../image/ImageLibraryView";
import { lazy, Suspense, type ReactNode } from "react";
import type { AgentsCenterProps } from "../agents/AgentsCenter";
import type { AgentsCenterThreadTarget } from "../agents/agentsCenterModel";
import type {
  AutomationEditorCatalog,
  AutomationThreadTarget,
} from "../automation/automationCenterModel";
import type { CodeProjectPullRequestsProps } from "../code/CodeProjectPullRequests";
import type { CodeThreadOpenTarget } from "../code/CodeThreadBoard";
import { resolveUnconfirmedStep } from "../code/resolveUnconfirmedStep";
import type { CodeBoardCoordinators, CodeBoardProjectRef } from "../code/codeBoardGrouping";
import type { GithubCatalogueReadResponse } from "@octant/contracts";
import type { AssignedLinearIssuesList } from "../inbox/loadAssignedLinearIssues";
import type { InboxAttentionItem } from "../inbox/inboxModel";
import type { InboxDecisionSource } from "../inbox/InboxView";
import type { ThreadAttentionSignal } from "../notifications/threadAttention";
import type { ThreadBoardProjectRef } from "../threadBoard/threadBoardGrouping";
import type { BoardPendingRequestSource } from "../threadBoard/useBoardPendingRequests";
import type { WorkThreadOpenTarget } from "../work/WorkThreadBoard";
import type { ReviewPageProps } from "../review/ReviewPage";
import type { TodosPageProps } from "../todos/TodosView";
import type { ArchivedThreadEntry, ArchiveProject, ArchiveViewProps } from "./ArchiveView";
import { SurfaceLoading } from "../surface/SurfaceLoading";
import { homeBoardOutline } from "../home/homeBoardOutline";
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
const AutomationCenter = lazy(() =>
  import("../automation/AutomationCenter").then((module) => ({
    default: module.AutomationCenter,
  })),
);
const AgentsCenter = lazy(() =>
  import("../agents/AgentsCenter").then((module) => ({ default: module.AgentsCenter })),
);
const CodeProjectPullRequests = lazy(() =>
  import("../code/CodeProjectPullRequests").then((module) => ({
    default: module.CodeProjectPullRequests,
  })),
);
import type { RepositoryIssueRow } from "../github/readIssuesAcrossRepositories";
import { ArrowLeft } from "../ui/icons";

const GitHubIssueBrowser = lazy(() =>
  import("../github/GitHubIssueBrowser").then((module) => ({
    default: module.GitHubIssueBrowser,
  })),
);
const InboxView = lazy(() =>
  import("../inbox/InboxView").then((module) => ({ default: module.InboxView })),
);
const TodosView = lazy(() =>
  import("../todos/TodosView").then((module) => ({ default: module.TodosView })),
);
const ReviewPage = lazy(() =>
  import("../review/ReviewPage").then((module) => ({ default: module.ReviewPage })),
);
const LinearIssueBrowser = lazy(() =>
  import("../linear/LinearIssueBrowser").then((module) => ({
    default: module.LinearIssueBrowser,
  })),
);
const CodeThreadBoard = lazy(() =>
  import("../code/CodeThreadBoard").then((module) => ({ default: module.CodeThreadBoard })),
);
const WorkThreadBoard = lazy(() =>
  import("../work/WorkThreadBoard").then((module) => ({ default: module.WorkThreadBoard })),
);

export interface WorkspaceRailLayersProps {
  readonly railPlaceholder?: { readonly title: string; readonly message: string };
  /** Home, present while its page is open. */
  readonly homePage?: HomePageContainerProps;
  readonly onDismissRailPlaceholder: () => void;
  readonly codeBoardOpen: boolean;
  /** Off when the Board plugin is switched off: neither board layer renders. */
  readonly threadBoardAvailable: boolean;
  readonly codePullRequestsOpen: boolean;
  readonly githubIssuesOpen: boolean;
  readonly githubClient: GithubClient;
  readonly linearIssuesOpen: boolean;
  readonly linearClient: IntegrationClient;
  readonly onCloseLinearIssues: () => void;
  readonly workBoardOpen: boolean;
  readonly activeMode: OctantMode;
  readonly codeClient: CodeClient;
  readonly workThreadClient: WorkThreadClient;
  readonly codeBoardProjects: ReadonlyArray<CodeBoardProjectRef>;
  readonly workBoardProjects: ReadonlyArray<ThreadBoardProjectRef>;
  readonly onCloseCodeBoard: () => void;
  readonly onCloseCodePullRequests: () => void;
  readonly onCloseGithubIssues: () => void;
  /** Leaves the Issues surface with the issue attached to a new Code thread. */
  readonly onStartThreadFromIssue?: (issue: RepositoryIssueRow) => void;
  readonly onCloseWorkBoard: () => void;
  readonly onOpenCodeBoardThread: (target: CodeThreadOpenTarget) => void;
  readonly onOpenWorkBoardThread: (target: WorkThreadOpenTarget) => void;
  readonly onSelectProjectPullRequest?: (row: CodeProjectPullRequestRow) => void;
  /** Reads a pull request beside the list; without it a row opens in the dock. */
  readonly renderProjectPullRequestDetail?: (row: CodeProjectPullRequestRow) => ReactNode;
  readonly githubViewerLogin?: string;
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
  readonly archiveChatClient?: ChatClient;
  readonly archiveCodeClient?: ArchiveViewProps["codeClient"];
  readonly archiveWorkClient?: ArchiveViewProps["workClient"];
  readonly archiveProjects?: ReadonlyArray<ArchiveProject>;
  readonly onCloseArchive?: () => void;
  readonly onOpenArchivedThread?: (entry: ArchivedThreadEntry) => void;
  readonly artifactLibraryOpen: boolean;
  readonly onCloseArtifactLibrary: () => void;
  readonly imageLibraryOpen: boolean;
  readonly onCloseImageLibrary: () => void;
  readonly imageGenerationClient?: ImageGenerationClient;
  readonly imageProfiles: ReadonlyArray<ImageGenerationProfileView>;
  readonly onOpenImageSettings?: () => void;
  readonly onCreateArtifact: () => void;
  readonly onNewDesign?: () => void;
  readonly onOpenArtifact: (entry: ArtifactLibraryEntry) => void;
  readonly serverUrl: string;
  readonly windowCapability?: string;
  readonly automationCenterVisible: boolean;
  readonly automationEditorCatalog?: AutomationEditorCatalog;
  readonly automationClient: AutomationClient;
  readonly environmentNames: ReadonlyMap<string, string>;
  readonly localHostId: string;
  readonly isNarrow: boolean;
  readonly notificationClient: AutomationNotificationClient;
  readonly onCloseAutomationCenter: () => void;
  readonly automationCenterFocusId?: string;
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
  readonly onCloseAgentsCenter: () => void;
  readonly onOpenAgentsThread: (
    target: AgentsCenterThreadTarget & { readonly title: string },
  ) => void;
  readonly onOpenAgentsCanvas?: AgentsCenterProps["onOpenCanvas"];
  /** The Inbox is mode-independent: what waits on the user spans every mode. */
  readonly inboxOpen: boolean;
  readonly onCloseInbox: () => void;
  readonly inboxAttentionItems: ReadonlyArray<InboxAttentionItem>;
  /** Decisions finished turns asked, answered in the Inbox; absent without a reader. */
  readonly inboxDecisions?: InboxDecisionSource;
  readonly onOpenInboxThread: (signal: ThreadAttentionSignal) => void;
  /** The Review page, where finished threads are triaged with single keys. */
  readonly reviewPage?: ReviewPageProps;
  /** The person's to-do list, present while its page is open. */
  readonly todosPage?: TodosPageProps;
  readonly loadAssignedGithubWork?: () => Promise<GithubCatalogueReadResponse>;
  readonly loadAssignedLinearIssues?: () => Promise<AssignedLinearIssuesList>;
  readonly onOpenLinearIssues?: () => void;
  readonly onStartThread?: () => void;
  /** The current Project's one GitHub remote, which the Issues page opens on. */
  readonly projectRepository?: { readonly owner: string; readonly name: string };
  /** The current Project's bound Linear team/project, which Linear browser opens on. */
  readonly projectLinearTarget?: import("@octant/contracts").ProjectLinearTarget;
  /** Connected Linear accounts on this host, for the Linear browser workspace picker. */
  readonly linearAccounts?: ReadonlyArray<
    import("@octant/contracts/integration").IntegrationAccountEntry
  >;
}

export function WorkspaceRailLayers(props: WorkspaceRailLayersProps) {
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
              title, date and tiles stand where the page puts them. */}
          <Suspense
            fallback={
              <SurfaceLoading variant="board" {...homeBoardOutline(props.homePage.sources)} />
            }
          >
            <HomePage key={props.homePage.sources.activeMode} {...props.homePage} />
          </Suspense>
        </div>
      )}
      {props.inboxOpen ? (
        <div className="inbox-layer">
          <LazyRailSurface label="Inbox">
            <InboxView
              attentionItems={props.inboxAttentionItems}
              {...(props.inboxDecisions === undefined ? {} : { decisions: props.inboxDecisions })}
              onClose={props.onCloseInbox}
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
          <LazyRailSurface label="To-dos">
            <TodosView {...props.todosPage} />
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
      {props.githubIssuesOpen && props.activeMode === "code" ? (
        <div className="code-board-layer">
          <LazyRailSurface label="GitHub issues">
            <GitHubIssueBrowser
              client={props.githubClient}
              onClose={props.onCloseGithubIssues}
              {...(props.projectRepository === undefined
                ? {}
                : { projectRepository: props.projectRepository })}
              {...(props.onStartThreadFromIssue === undefined
                ? {}
                : { onStartThread: props.onStartThreadFromIssue })}
            />
          </LazyRailSurface>
        </div>
      ) : null}
      {props.linearIssuesOpen && props.activeMode === "code" ? (
        <div className="code-board-layer">
          <LazyRailSurface label="Linear">
            <LinearIssueBrowser
              getIssue={(input, accountRef) => props.linearClient.getIssue(input, accountRef)}
              isNarrow={props.isNarrow}
              listIssueFilters={(accountRef) => props.linearClient.listIssueFilters(accountRef)}
              listIssues={(input, accountRef) => props.linearClient.listIssues(input, accountRef)}
              onClose={props.onCloseLinearIssues}
              {...(props.linearAccounts === undefined ? {} : { accounts: props.linearAccounts })}
              {...(props.projectLinearTarget === undefined
                ? {}
                : { defaultLinearTarget: props.projectLinearTarget })}
            />
          </LazyRailSurface>
        </div>
      ) : null}
      {props.codePullRequestsOpen && props.activeMode === "code" ? (
        <div className="code-board-layer">
          <LazyRailSurface label="Pull requests">
            <CodeProjectPullRequests
              babysitClient={props.codeClient}
              isNarrow={props.isNarrow}
              load={(query) => props.codeClient.queryProjectPullRequests(query)}
              onClose={props.onCloseCodePullRequests}
              refresh={(command) => props.codeClient.refreshProjectPullRequests(command)}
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
              {...(props.gitlabPullRequests === undefined
                ? {}
                : {
                    forges: props.gitlabPullRequests.forges,
                    readGitlabConnection: props.gitlabPullRequests.readConnection,
                  })}
              {...(props.selectedProjectPullRequestKey === undefined
                ? {}
                : { selectedRowKey: props.selectedProjectPullRequestKey })}
            />
          </LazyRailSurface>
        </div>
      ) : null}
      {props.threadBoardAvailable && props.codeBoardOpen && props.activeMode === "code" ? (
        <div className="code-board-layer">
          <LazyRailSurface label="Thread board">
            <CodeThreadBoard
              isNarrow={props.isNarrow}
              loadBoard={(query) => props.codeClient.queryBoard(query)}
              resolveUnconfirmedStep={(card, workId, outcome) =>
                resolveUnconfirmedStep(props.codeClient, card, workId, outcome)
              }
              projects={props.codeBoardProjects}
              onClose={props.onCloseCodeBoard}
              onOpenThread={props.onOpenCodeBoardThread}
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
      {props.threadBoardAvailable && props.workBoardOpen && props.activeMode === "work" ? (
        <div className="code-board-layer">
          <LazyRailSurface label="Thread board">
            <WorkThreadBoard
              isNarrow={props.isNarrow}
              loadBoard={(query) => props.workThreadClient.queryBoard(query)}
              projects={props.workBoardProjects}
              onClose={props.onCloseWorkBoard}
              onOpenThread={props.onOpenWorkBoardThread}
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
            />
          </LazyRailSurface>
        </div>
      ) : null}
      {props.archiveOpen === true &&
      props.archiveProjects !== undefined &&
      props.onCloseArchive !== undefined &&
      props.onOpenArchivedThread !== undefined ? (
        <div className="archive-layer">
          <LazyRailSurface label="Archive">
            <ArchiveView
              {...(props.archiveChatClient === undefined
                ? {}
                : { chatClient: props.archiveChatClient })}
              {...(props.archiveCodeClient === undefined
                ? {}
                : { codeClient: props.archiveCodeClient })}
              {...(props.archiveWorkClient === undefined
                ? {}
                : { workClient: props.archiveWorkClient })}
              onClose={props.onCloseArchive}
              onOpenThread={props.onOpenArchivedThread}
              projects={props.archiveProjects}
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
      {props.artifactLibraryOpen ? (
        <div className="artifact-library-layer">
          <LazyRailSurface label="Artifacts">
            <ArtifactLibrarySurface
              onClose={props.onCloseArtifactLibrary}
              onCreate={props.onCreateArtifact}
              {...(props.onNewDesign === undefined ? {} : { onNewDesign: props.onNewDesign })}
              onOpen={props.onOpenArtifact}
              serverUrl={props.serverUrl}
              {...(props.windowCapability === undefined
                ? {}
                : { windowCapability: props.windowCapability })}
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
              onClose={props.onCloseAutomationCenter}
              {...(props.automationCenterFocusId === undefined
                ? {}
                : { focusAutomationId: props.automationCenterFocusId })}
              onOpenThread={props.onOpenAutomationThread}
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
              onClose={props.onCloseAgentsCenter}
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
