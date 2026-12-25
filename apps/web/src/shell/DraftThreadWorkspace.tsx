import { useProjectDeveloperControls } from "../projects/projectDeveloperControls";
import { ProjectMark } from "../projects/ProjectMark";
import { useArtifactCommandRequest } from "../composer/artifactCommands";
import {
  composerTextWasTyped,
  noteTypedComposerText,
  sendingTyped,
  withTypedSend,
} from "@octant/client-runtime/typed-composer-text";
import {
  decodeThreadWorkingDirectory,
  type CoordinatorBounds,
  type CoordinatorWorkerLevel,
  type ThreadWorkingFolderChoice,
} from "@octant/contracts";
import { ApprovedWorkingFolderControl } from "../environment/ApprovedWorkingFolderControl";
import {
  COORDINATOR_BOUND_FIELDS,
  COORDINATOR_WORKER_LEVELS,
} from "../projects/coordinatorChoices";
import { serverCodeThreadProviderGroups } from "../code/composer/serverCodeComposer";
import { useDraftModelOptions } from "../providers/useDraftModelOptions";
import { modelDisplayName } from "../providers/providerModelLabel";
import type { AutoReview } from "../code/autoReview";
import {
  NewTaskDraftsContext,
  NewTaskDraftScopeContext,
  useNewTaskPrompt,
  useNewTaskTypedScope,
  type NewTaskCreateFromSelection,
} from "../composer/useNewTaskPrompt";
import {
  ComposerSlashTypeahead,
  useComposerSlashCommands,
  composerProviderCommands,
} from "../composer/useComposerSlashCommands";
import {
  ComposerAtTypeahead,
  composerProviderMentions,
  useComposerAtMenu,
} from "../composer/useComposerAtMenu";
import { useExtensionDraftSelections } from "../chat/useExtensionDraftSelections";
import { providerFamilyForThread } from "../providers/providerFamily";
import type { ExtensionSelection } from "@octant/contracts/extensions";
import {
  decodeGithubIssueContextRequest,
  type TerminalSessionImportRequest,
} from "@octant/contracts";
import type { RepositoryIssueRow } from "../github/readIssuesAcrossRepositories";
import type { OctantMode } from "@octant/contracts/modes";
import {
  decodeProjectId,
  type CodeNewThreadWorkspace,
  type ProjectAvailability,
  type ProjectId,
  type ProjectSummary,
} from "@octant/contracts/projects";
import { localHostDisplayName } from "@octant/client-runtime";
import type { FolderBrowseClient } from "@octant/client-runtime/folder-browse-client";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import type {
  PermissionPersistence,
  ProviderExecutionPolicy,
  ProviderInstanceId,
  ProviderModelId,
  ProviderModelOptionValues,
} from "@octant/contracts/providers";
import { LOCAL_HOST_ID, type HostId, type HostIdentity } from "@octant/contracts/host";
import type { GithubClient } from "@octant/client-runtime/github-client";
import type { GithubCloneClient } from "@octant/client-runtime/github-clone-client";
import type { CodeCommand, CodeCommandResult, CodeSettings } from "@octant/contracts/code";
import type {
  GithubIssueContextRequest,
  LinearIssueContextRequest,
  MentionableThreadId,
} from "@octant/contracts";
import type { IntegrationClient } from "@octant/client-runtime/integration-client";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import { useGithubIssuesCreateAvailable } from "../github/githubIssuesReadAhead";
import { CreateFromControl } from "../composer/CreateFromControl";
import { useLinearIssuesCreateAvailable } from "../linear/linearIssuesReadAhead";
import {
  draftThreadModePresentation,
  effectiveWorkerRoleSlot,
  resolveCodeNewThreadWorkspace,
  WORKER_ROLE_NAMES,
  WORKER_ROLE_ORDER,
  workerRolesConfigured,
  type CreateHostViewScope,
  type ModelPickerSelection,
  type PickerGroup,
  type WorkerRoles,
} from "@octant/domain";
import { defaultPermissionModeFor } from "@octant/domain/guardrail-policy";
import {
  BookOpen,
  Bug,
  FileSearch,
  FlaskConical,
  GitBranch,
  Network,
  ShieldCheck,
  X,
} from "../ui/icons";
import {
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { joinDefaultFolderDisplayPath } from "../settings/defaultFolderDisplay";
import {
  CodeComposerAdapter,
  type CodeComposerSuggestion,
  type CodeComposerSubmitInput,
} from "../code/composer/CodeComposerAdapter";
import { useWorktreeRemoteFacts } from "../code/composer/useWorktreeRemoteFacts";
import { WorkComposerAdapter } from "../work/composer/WorkComposerAdapter";
import { pickerHasReadyInstance } from "../providers/pickerReadiness";
import { ComposerModelPicker } from "../providers/ComposerModelPicker";
import { useDraftAgentsChoice } from "../providers/agentsModelSettings";
import {
  ComposerProjectSelector,
  type ComposerProjectGithubSource,
  type ComposerProjectEntry,
} from "../projects/ComposerProjectSelector";
import { isScratchProject } from "../projects/scratchProject";
import { CoordinatorBoundsDialog, ProjectCreateDialog } from "./deferredSurfaces";
import { DockModuleBoundary } from "./DockModuleBoundary";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { ToolsOffDraftComposer, useToolsOffDraft } from "../composer/ToolsOffDraft";
import { ComposerStartTray } from "../composer/ComposerStartTray";
import { StartPlanUsageStrip } from "../usage/ComposerPlanUsage";
import { ThreadComposer } from "../composer/ThreadComposer";
import {
  useNewTaskComposerStash,
  type ComposerStashTodoSource,
} from "../composer/useNewTaskComposerStash";
import { ComposerVoiceButton } from "../voice/ComposerVoiceButton";
import { appendTranscript } from "../voice/appendTranscript";
import { HostSelector } from "./HostSelector";
import { ChatStarterIdeas } from "../chat/ChatStarterIdeas";
import { WelcomeHeading } from "../composer/WelcomeHeading";
import { ComposerOnHomeContext } from "../home/homeComposerSlot";
import type { OctantHostBridge } from "./hostBridge";
import {
  serverCodeProjectFor,
  serverProjectEntries,
  useServerCodeProjects,
} from "../projects/serverProjectEntries";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { createTerminalSessionClient } from "@octant/client-runtime/terminal-session-client";
import { TERMINAL_SESSION_TOOL_NAMES } from "../terminalSessions/terminalSessionsReadAhead";
import { ComposerInput, type ComposerInputElement } from "../composer/ComposerInput";
import { NewThreadFoot, type NewThreadFootProps } from "./NewThreadFoot";
import { DraftEnvironment } from "./DraftEnvironment";
import { useComposerSendKeys } from "../composer/composerSendKey";
import type { DraftStartStay } from "../composer/draftStartStay";
import { useDraftStayStarts } from "../composer/useDraftStayStarts";

export interface DraftThreadWorkspaceProps {
  readonly mode: OctantMode;
  /** Whether the draft's pane has the focus; only then does it show Environment. Absent counts as focused. */
  readonly focused?: boolean;
  /** Records a Code Project's remembered new-thread workspace; absent where it cannot be recorded. */
  readonly onChangeCodeNewThreadWorkspace?: (
    projectId: ProjectId,
    workspace: CodeNewThreadWorkspace,
  ) => Promise<boolean>;
  readonly projectId?: ProjectId;
  readonly projectName?: string;
  readonly projectRoot?: string;
  readonly branchName?: string;
  /** Opens the draft's branch choice on first draw — the branch-menu entry lands here. */
  readonly startFromOpen?: boolean;
  /**
   * Present while this Code draft was opened with New coordinator. It applies
   * only while that Project stays selected.
   */
  readonly coordinator?: CoordinatorDraft;
  readonly approvalLabel?: string;
  readonly hosts?: ReadonlyArray<HostIdentity>;
  readonly selectedHostId?: HostId;
  readonly fixedHostId?: HostId;
  readonly lastSelectedHealthyHostId?: HostId;
  readonly viewScope?: CreateHostViewScope;
  readonly onSelectHost?: (hostId: HostId) => void;
  readonly projects?: ReadonlyArray<ProjectSummary>;
  readonly availabilityByProject?: ReadonlyMap<ProjectId, ProjectAvailability>;
  readonly onSelectUnfiled?: () => void;
  readonly folderBrowseClient?: FolderBrowseClient;
  readonly hostBridge?: OctantHostBridge;
  readonly hostId?: string;
  /** GitHub onboarding clients. Both are required for the GitHub
   *  repository selection to appear in the Code composer. */
  readonly githubClient?: GithubClient;
  readonly githubCloneClient?: GithubCloneClient;
  /** False when the GitHub first-party plugin is not effective. */
  readonly githubPluginEnabled?: boolean;
  readonly linearClient?: IntegrationClient;
  /** False when the Linear first-party plugin is not effective. */
  readonly linearPluginEnabled?: boolean;
  readonly providerGroups: ReadonlyArray<PickerGroup>;
  readonly selectedProviderInstanceId?: ProviderInstanceId;
  readonly selectedModelId?: ProviderModelId;
  readonly onSelectProvider: (selection: {
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
  }) => void;
  readonly onCreateThread: (
    prompt: string,
    draftProjectId?: ProjectId,
    images?: ReadonlyArray<File>,
    threadMentionIds?: ReadonlyArray<MentionableThreadId>,
    issueContext?: GithubIssueContextRequest,
    linearIssueContext?: LinearIssueContextRequest,
    computerUseSelection?: ExtensionSelection,
    extensionSelections?: ReadonlyArray<ExtensionSelection>,
    /** The access posture the composer submitted with, not a project default. */
    executionPolicy?: ProviderExecutionPolicy,
    permissionPersistence?: PermissionPersistence,
    modelOptionValues?: ProviderModelOptionValues,
    terminalSession?: TerminalSessionImportRequest,
    workingFolder?: ThreadWorkingFolderChoice,
    stay?: DraftStartStay,
    draftGeneration?: number,
  ) => boolean | void | Promise<boolean | void>;
  /**
   * `onCreateThread` honours a start that stays on the draft, so the Chat and
   * Work start composers may offer ⌘↩ (start and stay).
   */
  readonly startsInBackground?: boolean;
  readonly onCreateCodeThread?: (
    input: CodeComposerSubmitInput,
    projectId?: ProjectId,
  ) => boolean | void | Promise<boolean | void>;
  /**
   * `onCreateCodeThread` honours a start that stays on the draft and one that
   * names its model, so the Code composer may offer ⌘↩ and several models.
   */
  readonly codeStartsInBackground?: boolean;
  readonly codeExecute?: (
    command: CodeCommand,
    signal?: AbortSignal,
  ) => Promise<CodeCommandResult | undefined>;
  /**
   * The Code settings a new thread's access falls back on when its Project
   * names none; null while this window has not read them.
   */
  readonly codeSettings?: CodeSettings | null;
  readonly worktreeSettings?: import("@octant/contracts/code").CodeWorktreeSettings | undefined;
  /** Whether the selected provider has a reviewer of its own, so Auto applies. */
  readonly autoSupported?: boolean;
  /** Who would answer the new thread's prompts at Auto, or why nobody can. */
  readonly autoReview?: AutoReview;
  readonly onAttachFolder?: () => void;
  readonly onOpenCodeSettings?: () => void;
  /** Opens Providers & Models from the start composer while none is ready. */
  readonly onOpenSettings?: () => void;
  /**
   * Reports the Project the composer now targets. The draft is unmounted
   * while Settings covers the workspace, so the shell keeps this choice and
   * hands it back through `projectId` when the draft remounts.
   */
  readonly onSelectProject?: (projectId: ProjectId) => void;
  readonly onCreateProject?: (
    mode: OctantMode,
    name: string,
    receiptId?: string,
    initializeGit?: boolean,
  ) => Promise<ProjectId | undefined>;
  /**
   * The default folder in effect and the way to get the Project the host keeps
   * under it when the host does not offer a private scratch folder.
   */
  readonly defaultFolder?: string;
  /**
   * Whether Work starts a No Project thread in its own scratch folder on send
   * rather than provisioning the shared default Work Project up front.
   */
  readonly workScratchFolders?: boolean;
  /** The host can create a private Code folder on send when Git is optional. */
  readonly codeScratchFolders?: boolean;
  /**
   * Whether Code may start a thread without a Project. Work always may; Code
   * has its own switch beside the Git requirement, because the default folder
   * is not a repository.
   */
  readonly codeDefaultFolderThreads?: boolean;
  readonly onEnsureDefaultProject?: (
    mode: "work" | "code",
  ) => Promise<{ readonly projectId: ProjectId; readonly name: string } | undefined>;
  readonly onCancel: () => void;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  readonly extensionClient?: ExtensionClient;
  readonly creating?: boolean;
  readonly errorMessage?: string;
  readonly pendingMessage?: string;
  readonly onCancelFirstTurn?: () => void;
  /**
   * The line at the column's foot: how many threads need the person, how many
   * are working, and the way to Home. New thread lists no threads itself; Home
   * does, one step away.
   */
  readonly foot?: NewThreadFootProps;
  /**
   * Text handed over from elsewhere, such as a Canvas plan task, to start the
   * composer with. Nothing is created until the person sends it.
   */
  readonly pendingPrompt?: string;
  readonly onPendingPromptConsumed?: () => void;
  /**
   * The to-do this draft was started from. Its thread is linked to the to-do
   * once it exists; removing the label leaves an ordinary draft.
   */
  readonly todoSource?: ComposerStashTodoSource;
  readonly codeHome?: {
    /**
     * An issue the Issues page or Home handed over: it fills the prompt and the
     * create-from context once, then the owner clears it.
     */
    readonly pendingIssue?: RepositoryIssueRow;
    readonly onPendingIssueConsumed?: () => void;
    /**
     * A Create from Home handed over with the words to start from (a Linear
     * issue): taken once, like the issue, then the owner clears it.
     */
    readonly pendingCreateFrom?: NewTaskCreateFromSelection;
    readonly onPendingCreateFromConsumed?: () => void;
  };
}

/**
 * Ready-made first prompts for a Code thread. Four, because they stand on one
 * row of chips under the composer, each led by its mark as Chat's are. Each is a complete instruction the
 * agent can act on in any repository, so choosing one is a real start rather
 * than a label to finish; the chip's description is the instruction itself,
 * so nobody has to choose one to find out what it asks.
 */
const CODE_SUGGESTIONS: ReadonlyArray<CodeComposerSuggestion> = [
  {
    id: "fix-failing-test",
    label: "Fix a failing test",
    icon: Bug,
    prompt:
      "Run the test suite, find the failing test, and fix the root cause without weakening the test.",
  },
  {
    id: "add-tests",
    label: "Add missing tests",
    icon: FlaskConical,
    prompt:
      "Find the least-tested module that matters most and add focused tests for its observable behavior.",
  },
  {
    id: "explain-codebase",
    label: "Explain this codebase",
    icon: BookOpen,
    prompt:
      "Explain how this repository is organised: entry points, main modules, how data flows, and how to run it.",
  },
  {
    id: "review-changes",
    label: "Review my changes",
    icon: FileSearch,
    prompt:
      "Review the uncommitted changes on this branch for bugs, missing tests, and unclear code, and list what to fix.",
  },
];

export function DraftThreadWorkspace(props: DraftThreadWorkspaceProps) {
  // The thread about to start may choose its agents' model, as an open thread
  // does. A coordinator's draft keeps none: its agents follow model roles.
  const agentsChoice = useDraftAgentsChoice(
    props.coordinator === undefined &&
      (props.mode === "chat" || props.mode === "work" || props.mode === "code")
      ? props.mode
      : undefined,
  );
  // A rejected path must survive the picker moving between Where and its own
  // chip. Otherwise hiding developer controls could submit the last valid path.
  const [folderChoice, setFolderChoice] = useState<{
    readonly projectId: string;
    readonly choice: ThreadWorkingFolderChoice;
    readonly rejected?: string;
  }>();
  const [localProjectId, setLocalProjectId] = useState<ProjectId | undefined>(props.projectId);
  // The shell owns a persisted selection when supplied; refused transitions
  // must keep its former Project without replacing the composer's draft.
  const selectedProjectId = props.onSelectProject === undefined ? localProjectId : props.projectId;
  const selectProject = (projectId: ProjectId) => {
    if (props.onSelectProject === undefined) setLocalProjectId(projectId);
    else props.onSelectProject(projectId);
  };
  const selectUnfiled = () => {
    if (props.onSelectUnfiled === undefined) {
      setLocalProjectId(undefined);
      setSelectedProjectLabel(undefined);
    } else {
      props.onSelectUnfiled();
    }
  };
  useEffect(() => setLocalProjectId(props.projectId), [props.projectId]);
  const drafts = useContext(NewTaskDraftsContext);
  const draftScope = useContext(NewTaskDraftScopeContext);
  const [createFromSelection, setCreateFromSelectionState] = useState<
    NewTaskCreateFromSelection | undefined
  >(() => (draftScope === undefined ? undefined : drafts?.readCreateFrom(draftScope)));
  useLayoutEffect(() => {
    setCreateFromSelectionState(
      draftScope === undefined ? undefined : drafts?.readCreateFrom(draftScope),
    );
  }, [drafts, draftScope]);
  const setCreateFromSelection = (selection: NewTaskCreateFromSelection | undefined) => {
    setCreateFromSelectionState(selection);
    if (draftScope !== undefined) drafts?.writeCreateFrom(draftScope, selection);
  };
  const [promptRequest, setPromptRequest] = useState<{
    readonly text: string;
    readonly revision: number;
  }>();
  const [createFromOpen, setCreateFromOpen] = useState(false);
  const [createFromTab, setCreateFromTab] = useState<"github" | "linear" | "terminal">("github");
  const fillPromptRequest = (text: string) =>
    setPromptRequest((current) => ({ text, revision: (current?.revision ?? 0) + 1 }));
  const adoptIssue = (row: RepositoryIssueRow) => {
    const reference = `${row.owner}/${row.name}#${String(row.number)}`;
    let request: GithubIssueContextRequest | undefined;
    try {
      request = decodeGithubIssueContextRequest({
        owner: row.owner,
        name: row.name,
        number: row.number,
      });
    } catch {
      request = undefined;
    }
    setCreateFromSelection(
      request === undefined ? undefined : { kind: "github", request, label: reference },
    );
    fillPromptRequest(`Work on ${reference}: ${row.title}`);
  };
  const pendingPrompt = props.pendingPrompt;
  const onPendingPromptConsumed = props.onPendingPromptConsumed;
  useEffect(() => {
    if (pendingPrompt === undefined) return;
    setPromptRequest((current) => ({
      text: pendingPrompt,
      revision: (current?.revision ?? 0) + 1,
    }));
    onPendingPromptConsumed?.();
  }, [pendingPrompt]);
  const pendingIssue = props.codeHome?.pendingIssue;
  const onPendingIssueConsumed = props.codeHome?.onPendingIssueConsumed;
  useEffect(() => {
    if (pendingIssue === undefined) return;
    adoptIssue(pendingIssue);
    onPendingIssueConsumed?.();
  }, [pendingIssue]);
  const pendingCreateFrom = props.codeHome?.pendingCreateFrom;
  const onPendingCreateFromConsumed = props.codeHome?.onPendingCreateFromConsumed;
  useEffect(() => {
    if (pendingCreateFrom === undefined) return;
    setCreateFromSelection(pendingCreateFrom);
    onPendingCreateFromConsumed?.();
  }, [pendingCreateFrom]);
  const issuesCreateAvailable = useGithubIssuesCreateAvailable(
    props.githubClient,
    props.githubPluginEnabled !== false,
  );
  const linearCreateAvailable = useLinearIssuesCreateAvailable(
    props.linearClient,
    props.linearPluginEnabled === true,
  );
  useEffect(() => {
    if (!issuesCreateAvailable && linearCreateAvailable) setCreateFromTab("linear");
    if (issuesCreateAvailable && !linearCreateAvailable) setCreateFromTab("github");
  }, [issuesCreateAvailable, linearCreateAvailable]);
  // Terminal sessions live in a Project's folder on this Mac, so they are
  // offered for a Work or Code Project the local window can reach.
  const terminalSessionClient = useMemo(() => {
    if (props.serverUrl === undefined || props.windowCapability === undefined) return undefined;
    try {
      return createTerminalSessionClient({
        baseUrl: props.serverUrl,
        fetch: globalThis.fetch,
        windowCapability: props.windowCapability,
      });
    } catch {
      return undefined;
    }
  }, [props.serverUrl, props.windowCapability]);
  const terminalSessions =
    terminalSessionClient !== undefined &&
    selectedProjectId !== undefined &&
    (props.mode === "work" || props.mode === "code")
      ? { client: terminalSessionClient, projectId: selectedProjectId }
      : undefined;
  const selectedProjectSummary = props.projects?.find(
    (project) =>
      selectedProjectId !== undefined && String(project.id) === String(selectedProjectId),
  );
  const selectedProjectLinearTarget =
    selectedProjectSummary !== undefined && selectedProjectSummary.type !== "chat"
      ? selectedProjectSummary.linearTarget
      : undefined;
  const createFromControl =
    (issuesCreateAvailable && props.githubClient !== undefined) ||
    (linearCreateAvailable && props.linearClient !== undefined) ||
    terminalSessions !== undefined ? (
      <CreateFromControl
        {...(terminalSessions === undefined ? {} : { terminalSessions })}
        {...(selectedProjectLinearTarget === undefined
          ? {}
          : { defaultLinearTarget: selectedProjectLinearTarget })}
        onSelectTerminal={(session) => {
          setCreateFromSelection({
            kind: "terminal",
            request: {
              provider: session.provider,
              sessionId: session.sessionId,
              continuation: "text-handoff",
            },
            label: `${TERMINAL_SESSION_TOOL_NAMES[session.provider]}: ${session.title}`,
          });
          fillPromptRequest("Continue where this session left off.");
          setCreateFromOpen(false);
        }}
        {...(props.githubClient === undefined || !issuesCreateAvailable
          ? {}
          : { githubClient: props.githubClient })}
        {...(props.linearClient === undefined || !linearCreateAvailable
          ? {}
          : { linearClient: props.linearClient })}
        creating={props.creating === true}
        onClear={() => setCreateFromSelection(undefined)}
        onSelectGithub={(selected, title) => {
          const reference = `${selected.owner}/${selected.name}#${String(selected.number)}`;
          setCreateFromSelection({ kind: "github", request: selected, label: reference });
          fillPromptRequest(`Work on ${reference}: ${title}`);
          setCreateFromOpen(false);
        }}
        onSelectLinear={(selected, title) => {
          setCreateFromSelection({
            kind: "linear",
            request: { id: selected.id },
            label: selected.identifier,
          });
          fillPromptRequest(`Work on ${selected.identifier}: ${title}`);
          setCreateFromOpen(false);
        }}
        open={createFromOpen}
        onToggle={() => setCreateFromOpen((open) => !open)}
        tab={createFromTab}
        onTabChange={setCreateFromTab}
        {...(createFromSelection === undefined
          ? {}
          : {
              selectedLabel: createFromSelection.label,
              ...(createFromSelection.kind === "github"
                ? { selectedGithub: createFromSelection.request }
                : createFromSelection.kind === "linear"
                  ? { selectedLinear: createFromSelection.request }
                  : { selectedTerminal: createFromSelection.request }),
            })}
      />
    ) : null;
  const todoSource = props.todoSource;
  const todoSourceLabel =
    todoSource?.current === undefined ? null : (
      <span className="draft-todo-source">
        <span className="oct-row-detail">From to-do</span>
        <span className="draft-todo-source__title">{todoSource.current.title}</span>
        <OctantIconButton
          className="draft-todo-source__remove"
          label="Do not link this thread to the to-do"
          onClick={() => todoSource.change(undefined)}
          type="button"
        >
          <X aria-hidden="true" size={12} />
        </OctantIconButton>
      </span>
    );
  const sourceSlot =
    todoSourceLabel === null ? (
      createFromControl
    ) : (
      <>
        {todoSourceLabel}
        {createFromControl}
      </>
    );
  const issueContext =
    createFromSelection?.kind === "github" ? createFromSelection.request : undefined;
  const linearIssueContext =
    createFromSelection?.kind === "linear" ? createFromSelection.request : undefined;
  const terminalSession =
    createFromSelection?.kind === "terminal" ? createFromSelection.request : undefined;
  // Every create path below names its arguments up to the ones it uses; a
  // terminal session rides after all of them, so it is added here once.
  const createThread: DraftThreadWorkspaceProps["onCreateThread"] = (...args) => {
    if (workingFolder !== undefined && !workingFolderValid) return false;
    // A start that stays on the draft brings the Create from source captured
    // when it was submitted, because the draft's own was already cleared.
    if (args[13] !== undefined || args[14] !== undefined) {
      return props.onCreateThread(
        args[0],
        args[1],
        args[2],
        args[3],
        args[4],
        args[5],
        args[6],
        args[7],
        args[8],
        args[9],
        args[10],
        args[11],
        args[12] ?? workingFolder,
        args[13],
        ...(args[14] === undefined ? ([] as const) : ([args[14]] as const)),
      );
    }
    if (workingFolder === undefined && terminalSession === undefined)
      return props.onCreateThread(...args);
    return props.onCreateThread(
      args[0],
      args[1],
      args[2],
      args[3],
      args[4],
      args[5],
      args[6],
      args[7],
      args[8],
      args[9],
      args[10],
      terminalSession ?? args[11],
      ...(workingFolder === undefined ? ([] as const) : ([workingFolder] as const)),
    );
  };
  const [selectedProjectLabel, setSelectedProjectLabel] = useState(
    props.projectId === undefined ? undefined : props.projectName,
  );
  const [addFolderOpen, setAddFolderOpen] = useState(false);
  const projectFixedHostId =
    props.fixedHostId ??
    (props.projectId !== undefined
      ? ((props.selectedHostId ??
          (props.hostId === undefined ? LOCAL_HOST_ID : (props.hostId as HostId))) as HostId)
      : undefined);
  const hostSelectorBinding = {
    ...(props.hosts === undefined ? {} : { hosts: props.hosts }),
    ...(props.selectedHostId === undefined ? {} : { selectedHostId: props.selectedHostId }),
    ...(projectFixedHostId === undefined ? {} : { fixedHostId: projectFixedHostId }),
    ...(props.lastSelectedHealthyHostId === undefined
      ? {}
      : { lastSelectedHealthyHostId: props.lastSelectedHealthyHostId }),
    ...(props.viewScope === undefined ? {} : { viewScope: props.viewScope }),
    ...(props.onSelectHost === undefined ? {} : { onSelectHost: props.onSelectHost }),
  } as const;
  const compatibleProjects = useMemo(
    () =>
      (props.projects ?? []).filter(
        (project) =>
          (props.mode === "chat" || props.mode === "code" || props.mode === "work") &&
          project.type === props.mode &&
          project.lifecycle === "active" &&
          !isScratchProject(project) &&
          props.availabilityByProject?.get(project.id)?.status !== "unavailable",
      ),
    [props.availabilityByProject, props.mode, props.projects],
  );
  const selectedProject = compatibleProjects.find(
    (project) => String(project.id) === String(selectedProjectId),
  );
  // A server Project is the server catalog's, not the Project catalog's. Code
  // and Work each offer their own.
  const serverProjects = useServerCodeProjects();
  const offeredServerProjects =
    props.mode === "code"
      ? serverProjects.projects
      : props.mode === "work"
        ? serverProjects.workProjects
        : [];
  const selectedServerProject =
    selectedProject === undefined
      ? serverCodeProjectFor(offeredServerProjects, selectedProjectId)
      : undefined;
  const projectSelection =
    selectedProjectId === undefined
      ? undefined
      : {
          projectId: selectedProjectId,
          displayName:
            selectedProject?.name ??
            selectedServerProject?.name ??
            selectedProjectLabel ??
            "Selected Project",
        };
  const codeScratchFolders =
    props.mode === "code" &&
    props.codeScratchFolders === true &&
    props.codeDefaultFolderThreads !== false &&
    props.coordinator === undefined &&
    props.onCreateCodeThread !== undefined;
  const scratchFolderEntry: ComposerProjectEntry | undefined =
    codeScratchFolders || (props.mode === "work" && props.workScratchFolders === true)
      ? { kind: "scratch-folder" }
      : undefined;
  const defaultFolderEntry =
    props.coordinator === undefined &&
    scratchFolderEntry === undefined &&
    props.defaultFolder !== undefined &&
    props.onEnsureDefaultProject !== undefined
      ? ({
          kind: "default-folder" as const,
          rootPath: joinDefaultFolderDisplayPath(
            props.defaultFolder,
            props.mode === "work" ? "Work" : "Code",
          ),
          ...(props.mode === "code" && props.codeDefaultFolderThreads !== true
            ? {
                disabled: true,
                disabledReason: "A Git repository is required. Change this in Settings › Threads.",
              }
            : {}),
        } satisfies ComposerProjectEntry)
      : undefined;
  // A selected Project can be cleared without provisioning a folder. Choosing
  // the default folder on a blank draft still provisions it on the host.
  const canClearProject =
    props.coordinator === undefined &&
    selectedProjectId !== undefined &&
    scratchFolderEntry === undefined &&
    (props.mode === "work" || (props.mode === "code" && props.codeDefaultFolderThreads === true));
  const projectEntries: ReadonlyArray<ComposerProjectEntry> = [
    ...serverProjectEntries(offeredServerProjects),
    ...compatibleProjects.map(
      (project): ComposerProjectEntry => ({
        kind: "saved-project",
        projectId: project.id,
        displayName: project.name,
        rootPath: project.type === "chat" ? "" : project.binding.canonicalRoot,
      }),
    ),
    ...(props.mode === "chat"
      ? [{ kind: "unfiled" as const }]
      : [
          ...(scratchFolderEntry === undefined ? [] : [scratchFolderEntry]),
          ...(canClearProject
            ? [{ kind: "unfiled" as const, clearSelection: true }]
            : defaultFolderEntry === undefined
              ? []
              : [defaultFolderEntry]),
          { kind: "add-folder" as const },
        ]),
  ];
  const workingFolders =
    selectedProject !== undefined && selectedProject.type !== "chat"
      ? (selectedProject.workingFolders ?? [])
      : [];
  const selectedFolder =
    folderChoice?.projectId === String(selectedProjectId) ? folderChoice : undefined;
  const workingFolderValid = selectedFolder?.rejected === undefined;
  const workingFolder =
    selectedFolder?.choice ??
    (workingFolders[0] === undefined
      ? undefined
      : {
          workingFolderId: workingFolders[0].id,
          workingDirectory: decodeThreadWorkingDirectory("."),
        });
  const selectedProjectName =
    selectedProjectId === undefined
      ? undefined
      : (selectedProject?.name ?? selectedServerProject?.name ?? selectedProjectLabel);
  const selectedProjectRoot =
    selectedProjectId === undefined
      ? undefined
      : selectedServerProject !== undefined
        ? selectedServerProject.location
        : selectedProject === undefined || selectedProject.type === "chat"
          ? props.projectRoot
          : selectedProject.binding.canonicalRoot;
  const connectedBaseRepository =
    selectedProject?.type === "code" && selectedProject.connectedRepository !== undefined
      ? `${selectedProject.connectedRepository.owner}/${selectedProject.connectedRepository.repository}`
      : undefined;

  // The selected Code Project's remembered habit preselects the
  // composer's Workspace control. A Project with no stored habit resolves to
  // the current checkout, which creates no worktree the user did not ask for.
  const newThreadWorkspace = resolveCodeNewThreadWorkspace(selectedProject);
  const developerControls = useProjectDeveloperControls(selectedProjectId);
  const { remoteFacts: worktreeRemoteFacts } = useWorktreeRemoteFacts({
    ...(props.codeExecute === undefined ? {} : { execute: props.codeExecute }),
    ...(selectedProjectId === undefined ? {} : { projectId: selectedProjectId }),
    enabled:
      props.mode === "code" &&
      selectedProjectId !== undefined &&
      selectedServerProject === undefined &&
      props.codeExecute !== undefined,
  });

  // Where the thread will start, for the draft's Environment. It is read from
  // the draft alone, so showing it starts nothing on the host.
  const draftHostId = String(
    projectFixedHostId ?? props.selectedHostId ?? props.hostId ?? LOCAL_HOST_ID,
  );
  const environment = (
    <DraftEnvironment
      computer={
        selectedServerProject === undefined
          ? {
              name:
                props.hosts?.find((host) => String(host.hostId) === draftHostId)?.displayName ??
                (draftHostId === String(LOCAL_HOST_ID) ? "This computer" : draftHostId),
              thisComputer: draftHostId === String(LOCAL_HOST_ID),
            }
          : {
              name: selectedServerProject.serverName ?? selectedServerProject.location,
              thisComputer: false,
            }
      }
      focused={props.focused !== false}
      {...(selectedProjectName === undefined
        ? {}
        : {
            project: {
              name: selectedProjectName,
              folder: selectedServerProject?.folder ?? selectedProjectRoot,
            },
          })}
      {...(props.mode === "code" &&
      selectedProjectId !== undefined &&
      worktreeRemoteFacts?.plainFolder !== true &&
      (developerControls ||
        selectedServerProject !== undefined ||
        props.branchName !== undefined ||
        props.startFromOpen === true ||
        newThreadWorkspace === "managed-worktree")
        ? {
            codeStart: {
              // As the composer's Where decides it: a server thread starts in
              // its folder, and a draft opened for a branch starts a worktree.
              workspace:
                selectedServerProject !== undefined
                  ? "current-checkout"
                  : props.branchName !== undefined || props.startFromOpen === true
                    ? "managed-worktree"
                    : newThreadWorkspace,
              branch: props.branchName,
            },
          }
        : {})}
    />
  );

  // A GitHub repository becomes a Project through the Project menu's "New
  // Project from GitHub repository": a successful onboarding creates one
  // ordinary Code Project from the server-issued binding receipt and selects
  // it here, the same as a folder would.
  const githubHostName =
    props.hosts?.find((host) => host.hostId === (props.selectedHostId ?? LOCAL_HOST_ID))
      ?.displayName ?? localHostDisplayName();
  const onCreateProjectForGithub = props.onCreateProject;
  const githubProjectSource: ComposerProjectGithubSource | undefined =
    props.mode === "code" &&
    props.githubClient !== undefined &&
    props.githubCloneClient !== undefined &&
    props.githubPluginEnabled !== false &&
    onCreateProjectForGithub !== undefined
      ? {
          client: props.githubClient,
          cloneClient: props.githubCloneClient,
          createProject: (name, receiptId) => onCreateProjectForGithub("code", name, receiptId),
          hostName: githubHostName,
          onProjectCreated: (projectId, name) => {
            selectProject(decodeProjectId(projectId));
            setSelectedProjectLabel(name);
          },
        }
      : undefined;

  function addFolder() {
    if (props.onCreateProject !== undefined) setAddFolderOpen(true);
    else props.onAttachFolder?.();
  }

  const footNode = props.foot === undefined ? null : <NewThreadFoot {...props.foot} />;

  const renderWorkingFolder = (inline: boolean) =>
    workingFolder === undefined ? null : (
      <ApprovedWorkingFolderControl
        key={String(selectedProjectId)}
        folders={workingFolders}
        value={workingFolder}
        rejected={selectedFolder?.rejected}
        onReject={(rejected) =>
          setFolderChoice({ projectId: String(selectedProjectId), choice: workingFolder, rejected })
        }
        onChange={(choice) => setFolderChoice({ projectId: String(selectedProjectId), choice })}
        code={props.mode === "code"}
        inline={inline}
      />
    );
  const codeGroups =
    props.mode === "code" && selectedServerProject !== undefined
      ? serverCodeThreadProviderGroups(props.providerGroups)
      : props.providerGroups;
  const hasCodeModel =
    props.mode === "code" &&
    codeGroups.some((group) =>
      group.sections.some((section) =>
        section.models.some((model) => model.unavailableReason === undefined),
      ),
    );
  const folderControl =
    props.mode === "chat" || props.mode === "code" || props.mode === "work" ? (
      <>
        <ComposerProjectSelector
          {...(props.creating === undefined ? {} : { disabled: props.creating })}
          entries={projectEntries}
          emphasize={hasCodeModel && selectedProjectId === undefined && !codeScratchFolders}
          onAddFolder={addFolder}
          {...(defaultFolderEntry?.disabled === true && props.onOpenCodeSettings !== undefined
            ? { onOpenCodeSettings: props.onOpenCodeSettings }
            : {})}
          onSelect={(entry) => {
            if (entry.kind === "saved-project" || entry.kind === "server-project") {
              selectProject(entry.projectId);
              setSelectedProjectLabel(entry.displayName);
            } else if (entry.kind === "unfiled" || entry.kind === "scratch-folder") {
              selectUnfiled();
            } else if (
              entry.kind === "default-folder" &&
              props.onEnsureDefaultProject !== undefined &&
              (props.mode === "work" || props.mode === "code")
            ) {
              void props.onEnsureDefaultProject(props.mode).then((ensured) => {
                if (ensured === undefined) return;
                selectProject(ensured.projectId);
                setSelectedProjectLabel(ensured.name);
              });
            }
          }}
          {...(projectSelection === undefined ? {} : { selection: projectSelection })}
          {...(githubProjectSource === undefined ? {} : { github: githubProjectSource })}
        />
        {props.mode === "code" ? null : renderWorkingFolder(false)}
      </>
    ) : null;
  const addFolderDialog = (
    <OctantDialogPresence>
      {addFolderOpen && props.onCreateProject !== undefined ? (
        <Suspense fallback={null}>
          <ProjectCreateDialog
            {...(props.folderBrowseClient === undefined
              ? {}
              : { folderBrowseClient: props.folderBrowseClient })}
            {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
            {...(props.hostId === undefined ? {} : { hostId: props.hostId })}
            {...(props.mode === "code" &&
            props.githubClient !== undefined &&
            props.githubCloneClient !== undefined &&
            props.githubPluginEnabled !== false
              ? {
                  github: {
                    client: props.githubClient,
                    cloneClient: props.githubCloneClient,
                    hostName: githubHostName,
                  },
                }
              : {})}
            mode={props.mode}
            onClose={() => setAddFolderOpen(false)}
            onCreate={props.onCreateProject}
            onCreated={(projectId, _mode, name) => {
              selectProject(projectId);
              setSelectedProjectLabel(name);
            }}
          />
        </Suspense>
      ) : null}
    </OctantDialogPresence>
  );

  const toolsOff = useToolsOffDraft(
    props.mode === "code" &&
      selectedProjectId === undefined &&
      props.coordinator === undefined &&
      props.todoSource === undefined &&
      createFromSelection === undefined &&
      props.onCreateCodeThread !== undefined,
    props.creating === true,
    props.selectedProviderInstanceId !== undefined && props.selectedModelId !== undefined
      ? { providerInstanceId: props.selectedProviderInstanceId, modelId: props.selectedModelId }
      : undefined,
  );
  if (props.mode === "code") {
    if (toolsOff.restricted) {
      return (
        <ToolsOffDraftComposer
          controls={toolsOff}
          creating={props.creating === true}
          error={props.errorMessage}
          onCancel={props.onCancel}
          onOpenSettings={props.onOpenSettings}
        />
      );
    }
    const coordinatorSettings =
      props.coordinator === undefined ||
      props.coordinator.onChoicesChange === undefined ||
      String(props.coordinator.projectId) !== String(selectedProjectId) ? undefined : (
        <CoordinatorDraftSettings
          choices={props.coordinator.choices ?? {}}
          onChoicesChange={props.coordinator.onChoicesChange}
        >
          {props.coordinator.modelRouting === undefined ||
          selectedProject?.type !== "code" ? null : (
            <CoordinatorDraftRouting
              key={selectedProject.id}
              {...props.coordinator.modelRouting}
              groups={props.providerGroups}
              project={selectedProject}
            />
          )}
        </CoordinatorDraftSettings>
      );
    const projectAvailable = selectedProject !== undefined || selectedServerProject !== undefined;
    // The access of the Project this draft names, whichever Project the window
    // has open. Unknown until that Project and the settings have been read.
    const accessProject = props.projects?.find(({ id }) => id === selectedProjectId);
    const defaultPermissionMode =
      props.codeSettings === null ||
      (selectedProjectId !== undefined && accessProject === undefined && !projectAvailable)
        ? undefined
        : defaultPermissionModeFor({
            project: accessProject?.type === "code" ? accessProject : undefined,
            settings: props.codeSettings ?? { defaultExecutionPolicy: "approval-gated" },
          });
    const nextStep = !hasCodeModel
      ? !pickerHasReadyInstance(codeGroups)
        ? "Set up a provider before sending. You can save a draft now."
        : toolsOff.toggle
          ? "Choose Tools off to use a text-only model, or select a model that supports tools."
          : "No model is available. Review Providers & Models in Settings before sending."
      : selectedProjectId === undefined && !codeScratchFolders
        ? "Choose a Project before sending."
        : undefined;
    const composer = (
      <CodeComposerAdapter
        allowNoProject={codeScratchFolders}
        agentsChoice={agentsChoice}
        toolsOffControl={toolsOff.toggle}
        {...(toolsOff.warning !== undefined
          ? { setupHint: toolsOff.warning }
          : nextStep === undefined
            ? {}
            : { setupHint: nextStep })}
        {...(projectAvailable && hasCodeModel ? { suggestions: CODE_SUGGESTIONS } : {})}
        {...(props.onCreateCodeThread !== undefined && props.codeStartsInBackground === true
          ? { startsInBackground: true }
          : {})}
        {...(footNode === null ? {} : { foot: footNode })}
        {...(coordinatorSettings === undefined ? {} : { afterComposer: coordinatorSettings })}
        {...(promptRequest === undefined ? {} : { promptRequest })}
        {...hostSelectorBinding}
        {...(props.coordinator === undefined &&
        selectedServerProject === undefined &&
        (selectedProject?.type === "code" || selectedProjectId === undefined)
          ? { draftProject: selectedProject?.type === "code" ? selectedProject : null }
          : {})}
        {...(selectedProjectId === undefined ? {} : { projectId: selectedProjectId })}
        projectAvailable={projectAvailable}
        {...(selectedServerProject === undefined
          ? {}
          : { server: { location: selectedServerProject.location } })}
        {...(selectedProjectName === undefined ? {} : { projectName: selectedProjectName })}
        {...(selectedProjectRoot === undefined ? {} : { projectRoot: selectedProjectRoot })}
        {...(connectedBaseRepository === undefined
          ? {}
          : { baseRepository: connectedBaseRepository })}
        {...(props.branchName === undefined ? {} : { branchName: props.branchName })}
        {...(props.startFromOpen === true ? { startFromOpen: true } : {})}
        {...(props.coordinator === undefined ||
        String(props.coordinator.projectId) !== String(selectedProjectId)
          ? {}
          : { heading: <CoordinatorDraftHeading coordinator={props.coordinator} /> })}
        newThreadWorkspace={newThreadWorkspace}
        {...(worktreeRemoteFacts === undefined ? {} : { worktreeRemoteFacts })}
        defaultPermissionMode={defaultPermissionMode}
        defaultPermissionPersistence={
          props.codeSettings?.defaultPermissionPersistence ?? "current-session"
        }
        {...(props.worktreeSettings === undefined
          ? {}
          : { worktreeSettings: props.worktreeSettings })}
        {...(props.autoSupported === true ? { autoSupported: true } : {})}
        {...(props.autoReview === undefined ? {} : { autoReview: props.autoReview })}
        folderControl={folderControl}
        {...(workingFolder === undefined
          ? {}
          : {
              renderWorkingFolder,
              subfolderName: String(workingFolder.workingDirectory),
              subfolderValid: workingFolderValid,
            })}
        {...(props.onChangeCodeNewThreadWorkspace === undefined ||
        selectedProjectId === undefined ||
        selectedProject?.type !== "code"
          ? {}
          : {
              rememberedWorkspace: {
                value: newThreadWorkspace,
                onChange: (next: CodeNewThreadWorkspace) => {
                  void props.onChangeCodeNewThreadWorkspace?.(selectedProjectId, next);
                },
              },
            })}
        {...(sourceSlot === null ||
        (selectedProjectId === undefined && createFromSelection === undefined)
          ? { createFromControl: todoSourceLabel }
          : { createFromControl: sourceSlot })}
        stashSource={{ current: createFromSelection, change: setCreateFromSelection }}
        {...(todoSource === undefined ? {} : { stashTodo: todoSource })}
        {...(props.codeExecute === undefined ? {} : { execute: props.codeExecute })}
        providerGroups={props.providerGroups}
        {...(props.selectedProviderInstanceId === undefined
          ? {}
          : { selectedProviderInstanceId: props.selectedProviderInstanceId })}
        {...(props.selectedModelId === undefined ? {} : { selectedModelId: props.selectedModelId })}
        onSelectProvider={props.onSelectProvider}
        {...(props.onOpenSettings === undefined ? {} : { onOpenSettings: props.onOpenSettings })}
        {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
        {...(props.windowCapability === undefined
          ? {}
          : { windowCapability: props.windowCapability })}
        {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
        {...(props.extensionClient === undefined ? {} : { extensionClient: props.extensionClient })}
        onCreateThread={(input) => {
          if (workingFolder !== undefined && !workingFolderValid) return false;
          // A start that stays on the draft brings the source it was submitted
          // with: the draft's own was cleared for the next task meanwhile.
          const submitted =
            input.stay !== undefined
              ? input
              : {
                  ...input,
                  ...(issueContext === undefined ? {} : { issueContext }),
                  ...(linearIssueContext === undefined ? {} : { linearIssueContext }),
                  ...(terminalSession === undefined ? {} : { terminalSession }),
                };
          if (selectedProjectId === undefined) {
            if (!codeScratchFolders || props.onCreateCodeThread === undefined) return false;
            return props.onCreateCodeThread({ ...submitted, scratch: true }, undefined);
          }
          if (props.onCreateCodeThread !== undefined) {
            return props.onCreateCodeThread(
              { ...submitted, ...(workingFolder === undefined ? {} : { workingFolder }) },
              selectedProjectId,
            );
          }
          // Keep the access posture submitted with the draft on the fallback path.
          return createThread(
            submitted.prompt,
            selectedProjectId,
            submitted.images,
            submitted.threadMentionIds,
            submitted.issueContext,
            submitted.linearIssueContext,
            submitted.computerUseSelection,
            submitted.extensionSelections,
            submitted.executionPolicy,
            submitted.permissionPersistence,
          );
        }}
        onCancel={props.onCancel}
        {...(props.onCancelFirstTurn === undefined
          ? {}
          : { onCancelFirstTurn: props.onCancelFirstTurn })}
        {...(props.creating === undefined ? {} : { creating: props.creating })}
        {...(props.errorMessage === undefined ? {} : { errorMessage: props.errorMessage })}
        {...(props.pendingMessage === undefined ? {} : { pendingMessage: props.pendingMessage })}
      />
    );
    return (
      <>
        {composer}
        {addFolderDialog}
        {environment}
      </>
    );
  }

  if (props.mode === "work") {
    // A Work thread on a server runs on the Octant Harness with only
    // connectors reached over an address from this host, and no issue or
    // terminal session to start from.
    const onServer = selectedServerProject !== undefined;
    return (
      <>
        <WorkComposerAdapter
          {...(props.startsInBackground === true ? { startsInBackground: true } : {})}
          {...(props.workScratchFolders === true ? { allowNoProject: true } : {})}
          {...(promptRequest === undefined ? {} : { promptRequest })}
          {...(footNode === null ? {} : { foot: footNode })}
          {...hostSelectorBinding}
          {...(selectedProjectId === undefined ? {} : { projectId: selectedProjectId })}
          {...(selectedProjectName === undefined ? {} : { projectName: selectedProjectName })}
          {...(selectedProjectRoot === undefined ? {} : { projectRoot: selectedProjectRoot })}
          folderControl={folderControl}
          {...(onServer
            ? todoSourceLabel === null
              ? {}
              : { createFromControl: todoSourceLabel }
            : {
                ...(sourceSlot === null ? {} : { createFromControl: sourceSlot }),
                stashSource: { current: createFromSelection, change: setCreateFromSelection },
              })}
          {...(todoSource === undefined || onServer ? {} : { stashTodo: todoSource })}
          providerGroups={
            onServer
              ? serverCodeThreadProviderGroups(props.providerGroups, "work")
              : props.providerGroups
          }
          {...(props.selectedProviderInstanceId === undefined
            ? {}
            : { selectedProviderInstanceId: props.selectedProviderInstanceId })}
          {...(props.selectedModelId === undefined
            ? {}
            : { selectedModelId: props.selectedModelId })}
          onSelectProvider={props.onSelectProvider}
          // A thread on another computer follows that computer's settings.
          agentsChoice={onServer ? undefined : agentsChoice}
          {...(props.onOpenSettings === undefined ? {} : { onOpenSettings: props.onOpenSettings })}
          {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
          {...(props.windowCapability === undefined
            ? {}
            : { windowCapability: props.windowCapability })}
          {...(props.extensionClient === undefined
            ? {}
            : { extensionClient: props.extensionClient })}
          onCreateThread={(
            prompt,
            images,
            threadMentionIds,
            computerUseSelection,
            extensionSelections,
            modelOptionValues,
            stay,
            draftGeneration,
          ) => {
            if (stay !== undefined || draftGeneration !== undefined) {
              const source = stay === undefined ? createFromSelection : stay.source;
              return createThread(
                prompt,
                selectedProjectId,
                images,
                threadMentionIds,
                source?.kind === "github" ? source.request : undefined,
                source?.kind === "linear" ? source.request : undefined,
                computerUseSelection,
                extensionSelections,
                undefined,
                undefined,
                modelOptionValues,
                source?.kind === "terminal" ? source.request : undefined,
                workingFolder,
                stay,
                ...(draftGeneration === undefined ? ([] as const) : ([draftGeneration] as const)),
              );
            }
            return modelOptionValues !== undefined
              ? createThread(
                  prompt,
                  selectedProjectId,
                  images,
                  threadMentionIds,
                  issueContext,
                  linearIssueContext,
                  computerUseSelection,
                  extensionSelections,
                  undefined,
                  undefined,
                  modelOptionValues,
                )
              : computerUseSelection !== undefined
                ? createThread(
                    prompt,
                    selectedProjectId,
                    images,
                    threadMentionIds,
                    issueContext,
                    linearIssueContext,
                    computerUseSelection,
                    extensionSelections,
                  )
                : extensionSelections !== undefined && extensionSelections.length > 0
                  ? createThread(
                      prompt,
                      selectedProjectId,
                      images,
                      threadMentionIds,
                      issueContext,
                      linearIssueContext,
                      undefined,
                      extensionSelections,
                    )
                  : issueContext === undefined && linearIssueContext === undefined
                    ? createThread(prompt, selectedProjectId, images, threadMentionIds)
                    : createThread(
                        prompt,
                        selectedProjectId,
                        images,
                        threadMentionIds,
                        issueContext,
                        linearIssueContext,
                      );
          }}
          onCancel={props.onCancel}
          {...(props.onCancelFirstTurn === undefined
            ? {}
            : { onCancelFirstTurn: props.onCancelFirstTurn })}
          {...(props.creating === undefined ? {} : { creating: props.creating })}
          {...(props.errorMessage === undefined ? {} : { errorMessage: props.errorMessage })}
          {...(props.pendingMessage === undefined ? {} : { pendingMessage: props.pendingMessage })}
        />
        {addFolderDialog}
        {environment}
      </>
    );
  }

  const { modelKey, modelOptionValues, setModelChoice } = useDraftModelOptions(
    props.providerGroups ?? [],
    props.selectedProviderInstanceId,
    props.selectedModelId,
  );

  const presentation = draftThreadModePresentation(props.mode);
  const [prompt, setPrompt] = useNewTaskPrompt();
  const typedScope = useNewTaskTypedScope();
  const artifactRequest = useArtifactCommandRequest(typedScope);
  const primaryModel: ModelPickerSelection | undefined =
    props.selectedProviderInstanceId === undefined || props.selectedModelId === undefined
      ? undefined
      : { providerInstanceId: props.selectedProviderInstanceId, modelId: props.selectedModelId };
  const startsInBackground = props.startsInBackground === true;
  const textareaRef = useRef<ComposerInputElement>(null);
  // A Chat draft is a first-message composer like Work's and Code's, so it
  // offers the same host command list.
  const slash = useComposerSlashCommands({
    draft: prompt,
    onDraftChange: setPrompt,
    textarea: () => textareaRef.current,
    provider: composerProviderCommands(props.providerGroups, props.selectedProviderInstanceId),
  });
  const draftProviderFamily = providerFamilyForThread(
    props.providerGroups,
    props.selectedProviderInstanceId,
  );
  const extensionDraft = useExtensionDraftSelections({
    ...(props.extensionClient === undefined ? {} : { client: props.extensionClient }),
    mode: "chat",
    projectId: null,
    ...(draftProviderFamily === undefined ? {} : { providerFamily: draftProviderFamily }),
  });
  const stayStarts = useDraftStayStarts({
    providerGroups: props.providerGroups,
    fallbackSelection: primaryModel,
    prompt,
    stashSource: { current: createFromSelection, change: setCreateFromSelection },
    hasNextDraft: () => extensionDraft.stagedReceipts.length > 0,
  });
  const atMenu = useComposerAtMenu({
    agentScope: { mode: "chat", projectId: selectedProjectId },
    modelGroups: props.providerGroups,
    provider: composerProviderMentions(props.providerGroups, props.selectedProviderInstanceId),
    draft: prompt,
    onDraftChange: setPrompt,
    textarea: () => textareaRef.current,
    onResolveExtensionReference: extensionDraft.resolveReference,
  });
  useEffect(() => {
    if (props.pendingMessage === undefined) return;
    setPrompt(props.pendingMessage);
  }, [props.pendingMessage]);
  const appliedPromptRevision = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (promptRequest === undefined || appliedPromptRevision.current === promptRequest.revision) {
      return;
    }
    appliedPromptRevision.current = promptRequest.revision;
    setPrompt(promptRequest.text);
    textareaRef.current?.focus();
  }, [promptRequest]);
  const trimmed = prompt.trim();
  const sendKeys = useComposerSendKeys();
  const canSubmit =
    !stayStarts.reserving && trimmed.length > 0 && !props.creating && !atMenu.resolving;
  const stash = useNewTaskComposerStash({
    mode: "chat",
    link: { providerInstanceId: props.selectedProviderInstanceId, modelId: props.selectedModelId },
    host: props.fixedHostId ?? props.selectedHostId ?? props.hostId,
    projectId: selectedProjectId,
    prompt,
    textarea: textareaRef,
    setPrompt,
    busy: props.creating === true || atMenu.resolving,
    extensions: {
      current: extensionDraft.stagedReceipts,
      change: extensionDraft.restore,
      scopeKey: extensionDraft.scopeKey,
    },
    source:
      sourceSlot === null
        ? undefined
        : { current: createFromSelection, change: setCreateFromSelection },
    todo: todoSource,
  });

  const submit = useCallback(
    (how: "open" | "stay" = "open") => {
      if (!canSubmit) return;
      // `/deck` and its kin become a plain request: a first message has no
      // thread to open an artifact from yet.
      const sent = artifactRequest(trimmed);
      const extensionSelections = extensionDraft.receipts.flatMap((receipt) =>
        receipt.selection === undefined ? [] : [receipt.selection],
      );
      const stays = startsInBackground && how === "stay";
      if (!stays) {
        const claimedCreate = withTypedSend(createThread, typedScope, sent);
        const afterCreate = (created: boolean | void | Promise<boolean | void>) => {
          if (extensionSelections.length === 0) return;
          void Promise.resolve(created).then((accepted) => {
            if (accepted !== false) extensionDraft.clear();
          });
        };
        if (Object.keys(modelOptionValues).length > 0) {
          afterCreate(
            claimedCreate(
              sent,
              undefined,
              undefined,
              undefined,
              issueContext,
              linearIssueContext,
              undefined,
              extensionSelections.length === 0 ? undefined : extensionSelections,
              undefined,
              undefined,
              modelOptionValues,
            ),
          );
          return;
        }
        if (extensionSelections.length > 0) {
          afterCreate(
            claimedCreate(
              sent,
              undefined,
              undefined,
              undefined,
              issueContext,
              linearIssueContext,
              undefined,
              extensionSelections,
            ),
          );
          return;
        }
        if (issueContext === undefined && linearIssueContext === undefined) {
          void claimedCreate(sent);
          return;
        }
        void claimedCreate(sent, undefined, undefined, undefined, issueContext, linearIssueContext);
        return;
      }
      const sentPrompt = sent;
      const typedByPerson = composerTextWasTyped(typedScope, sentPrompt);
      const sentReceipts = extensionDraft.stagedReceipts;
      const sentSource = createFromSelection;
      const sentProjectId = selectedProjectId;
      const sentModelOptions =
        Object.keys(modelOptionValues).length > 0 ? modelOptionValues : undefined;
      const sentSelection = primaryModel;
      stayStarts.enqueue(
        {
          mode: "chat",
          projectId: sentProjectId,
          prompt: sentPrompt,
          typedByPerson,
          clear: () => {
            setPrompt("");
            extensionDraft.clear();
            if (sentSource !== undefined) setCreateFromSelection(undefined);
          },
        },
        async (capture) => {
          const outcome = await capture((stay) =>
            sendingTyped(typedByPerson, sentPrompt, () =>
              createThread(
                sentPrompt,
                sentProjectId,
                undefined,
                undefined,
                sentSource?.kind === "github" ? sentSource.request : undefined,
                sentSource?.kind === "linear" ? sentSource.request : undefined,
                undefined,
                extensionSelections.length === 0 ? undefined : extensionSelections,
                undefined,
                undefined,
                sentModelOptions,
                undefined,
                undefined,
                stay,
              ),
            ),
          );
          return [{ selection: sentSelection, outcome }];
        },
        ({ mounted, nextDraftStarted, restoreSource }) => {
          if (!mounted || nextDraftStarted) return;
          if (typedByPerson) noteTypedComposerText(typedScope, sentPrompt);
          setPrompt((current) => (current === "" ? sentPrompt : current));
          if (sentReceipts.length > 0) extensionDraft.restore(sentReceipts);
          if (sentSource !== undefined) restoreSource(sentSource);
        },
      );
    },
    [
      artifactRequest,
      canSubmit,
      createFromSelection,
      createThread,
      extensionDraft,
      issueContext,
      linearIssueContext,
      modelOptionValues,
      primaryModel,
      selectedProjectId,
      setCreateFromSelection,
      setPrompt,
      startsInBackground,
      stayStarts,
      trimmed,
      typedScope,
    ],
  );

  function handleKeyDown(event: KeyboardEvent<ComposerInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (atMenu.handleKeyDown(event)) return;
    if (slash.handleKeyDown(event)) return;
    const intent = sendKeys.intentOf(event, prompt);
    if (intent !== undefined) {
      event.preventDefault();
      // The other send (⌘↩, or ⌘⇧↩ while ⌘↩ sends) starts the thread and
      // leaves a fresh draft here.
      submit(startsInBackground && intent === "send-other" ? "stay" : "open");
    }
    if (event.key === "Escape") {
      event.preventDefault();
      props.onCancel();
    }
  }

  return (
    <section aria-label="New thread" className="draft-thread">
      <div className="welcome">
        <div className="welcome__heading">
          <WelcomeHeading />
        </div>
        <div className="composer-stack">
          <ThreadComposer
            stash={stash}
            notices={[
              ...(stayStarts.notice === undefined ? [] : [stayStarts.notice]),
              ...(props.errorMessage === undefined
                ? []
                : [
                    {
                      key: "error",
                      tone: "danger" as const,
                      role: "alert" as const,
                      text: props.errorMessage,
                    },
                  ]),
            ]}
            startContext={
              <ComposerStartTray
                environment={
                  <DraftContextStrip
                    mode={props.mode}
                    {...hostSelectorBinding}
                    {...(props.approvalLabel === undefined
                      ? {}
                      : { approvalLabel: props.approvalLabel })}
                    {...(props.branchName === undefined ? {} : { branchName: props.branchName })}
                    {...(props.mode === "chat" || props.projectName === undefined
                      ? {}
                      : { projectName: props.projectName })}
                    {...(props.projectId === undefined ? {} : { projectId: props.projectId })}
                    {...(props.projectRoot === undefined ? {} : { projectRoot: props.projectRoot })}
                  />
                }
                {...(sourceSlot === null ? {} : { createFrom: sourceSlot })}
              />
            }
            chips={
              <>
                {extensionDraft.receipts.length > 0 ? (
                  <ul aria-label="Selected extensions" className="composer-chips">
                    {extensionDraft.receipts.map((receipt) => (
                      <li className="chip" key={receipt.reference}>
                        <span>{receipt.label}</span>
                        {receipt.status.kind === "blocked" ? (
                          <span>{`Blocked: ${receipt.status.reason}`}</span>
                        ) : null}
                        <OctantButton
                          aria-label={`Remove ${receipt.label} extension`}
                          className="chip-x window-no-drag"
                          onClick={() => extensionDraft.remove(receipt.reference)}
                          type="button"
                          variant="bare"
                        >
                          <X aria-hidden="true" size={12} />
                        </OctantButton>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </>
            }
            typeahead={
              atMenu.open ? (
                <ComposerAtTypeahead controller={atMenu} />
              ) : slash.open ? (
                <ComposerSlashTypeahead controller={slash} />
              ) : null
            }
            input={
              <ComposerInput
                typedScope={typedScope}
                renderAgentChip={atMenu.renderAgentChip}
                aria-label="First message"
                aria-autocomplete="list"
                aria-expanded={atMenu.open || slash.open}
                aria-controls={atMenu.open ? atMenu.listId : slash.open ? slash.listId : undefined}
                aria-activedescendant={
                  atMenu.active !== undefined
                    ? `${atMenu.listId}-${atMenu.active.id}`
                    : slash.active === undefined
                      ? undefined
                      : `${slash.listId}-${slash.active.id}`
                }
                autoFocus
                className="composer-input"
                disabled={props.creating}
                onChange={(event) => {
                  setPrompt(event.target.value);
                  slash.sync(event.target.value, event.currentTarget.selectionStart);
                  atMenu.sync(event.target.value, event.currentTarget.selectionStart);
                }}
                onClick={(event) => {
                  slash.sync(event.currentTarget.value, event.currentTarget.selectionStart);
                  atMenu.sync(event.currentTarget.value, event.currentTarget.selectionStart);
                }}
                onSelect={(event) => {
                  slash.sync(event.currentTarget.value, event.currentTarget.selectionStart);
                  atMenu.sync(event.currentTarget.value, event.currentTarget.selectionStart);
                }}
                onKeyDown={handleKeyDown}
                placeholder={presentation.composerPlaceholder}
                ref={textareaRef}
                value={prompt}
              />
            }
            row={{
              leading: <>{folderControl}</>,
              trailing: (
                <>
                  <ComposerModelPicker
                    ariaLabel="Provider and model"
                    disabled={props.creating === true}
                    menuSide="bottom"
                    groups={props.providerGroups}
                    modelOptionValues={modelOptionValues}
                    onModelOptionChange={(id, value) => {
                      const rest = Object.fromEntries(
                        Object.entries(modelOptionValues).filter(([key]) => key !== id),
                      );
                      setModelChoice({
                        key: modelKey,
                        values: value === undefined ? rest : { ...rest, [id]: value },
                      });
                    }}
                    onSelect={props.onSelectProvider}
                    agentsChoice={agentsChoice}
                    {...(props.onOpenSettings === undefined
                      ? {}
                      : { onOpenSettings: props.onOpenSettings })}
                    {...(props.selectedModelId === undefined
                      ? {}
                      : { selectedModelId: props.selectedModelId })}
                    {...(props.selectedProviderInstanceId === undefined
                      ? {}
                      : { selectedProviderInstanceId: props.selectedProviderInstanceId })}
                  />
                </>
              ),
              dictate: (
                <ComposerVoiceButton
                  disabled={props.creating}
                  onTranscript={(transcript) =>
                    setPrompt((current) => appendTranscript(typedScope, current, transcript))
                  }
                />
              ),
              actions: {
                kind: "send",
                send: { ariaLabel: "Create thread", disabled: !canSubmit, onSend: () => submit() },
              },
            }}
          />
        </div>

        <ChatStarterIdeas
          disabled={props.creating === true}
          onChoose={(idea) => {
            setPrompt(idea);
            textareaRef.current?.focus();
          }}
        />
        <StartPlanUsageStrip
          providerInstanceId={
            props.selectedProviderInstanceId === undefined
              ? undefined
              : String(props.selectedProviderInstanceId)
          }
        />
        {footNode}
      </div>
      {environment}
    </section>
  );
}

/**
 * The start screen's question for a draft opened with New coordinator. The
 * thread it starts becomes a coordinator before its first message
 * (docs/design/coordinator-threads.md), and the way back to an ordinary
 * thread stays one click away. Its settings sit under the composer
 * ({@link CoordinatorDraftSettings}): above it, a select and three number
 * fields came before the box the person types the work into.
 */
function CoordinatorDraftHeading(props: { readonly coordinator: CoordinatorDraft }) {
  // Home's title already asks what to build, so there a coordinator is one line
  // over the box.
  if (useContext(ComposerOnHomeContext)) {
    return (
      <p className="oct-row-detail welcome__status">
        New coordinator: one thread plans the work and hands it to workers.{" "}
        <OctantButton onClick={props.coordinator.onCancel} type="button" variant="link">
          Start an ordinary thread instead
        </OctantButton>
      </p>
    );
  }
  return (
    <>
      <Network aria-hidden="true" className="welcome__mark" size={20} />
      <h1 className="oct-title oct-title--hero welcome__question">New coordinator</h1>
      <p className="oct-row-detail welcome__status">
        One thread plans the work and hands it to workers.
      </p>
      <p className="oct-row-detail welcome__status">
        <OctantButton onClick={props.coordinator.onCancel} type="button" variant="link">
          Start an ordinary thread instead
        </OctantButton>
      </p>
    </>
  );
}

/**
 * The New coordinator draft's settings under the composer, with
 * the defaults filled in, and Change… to edit them in the same dialog a
 * running coordinator's limits use, plus the workers' level.
 */
function CoordinatorDraftSettings(props: {
  readonly children: ReactNode;
  readonly choices: CoordinatorDraftChoices;
  readonly onChoicesChange: (choices: CoordinatorDraftChoices) => void;
}) {
  const [open, setOpen] = useState(false);
  const { choices } = props;
  const level =
    COORDINATOR_WORKER_LEVELS.find((entry) => entry.level === choices.workerLevel) ??
    COORDINATOR_WORKER_LEVELS[0];
  const parts = [
    ...(level === undefined ? [] : [level.summary]),
    ...COORDINATOR_BOUND_FIELDS.map((field) =>
      field.summary(choices.bounds?.[field.bound] ?? field.default),
    ),
  ];
  return (
    <div aria-label="Coordinator settings" role="group">
      <div className="coordinator-draft-settings">
        <span className="oct-row-detail">{parts.join(" · ")}</span>
        <OctantButton onClick={() => setOpen(true)} size="sm" type="button" variant="link">
          Change…
        </OctantButton>
      </div>
      {props.children}
      {open ? (
        <DockModuleBoundary onClose={() => setOpen(false)}>
          <Suspense fallback={null}>
            <CoordinatorBoundsDialog
              bounds={choices.bounds}
              onClose={() => setOpen(false)}
              onSave={(bounds, workerLevel) => {
                props.onChoicesChange({
                  ...(workerLevel?.level === undefined ? {} : { workerLevel: workerLevel.level }),
                  ...(Object.keys(bounds).length === 0 ? {} : { bounds }),
                });
                setOpen(false);
              }}
              title="New coordinator"
              workerLevel={{ level: choices.workerLevel }}
            />
          </Suspense>
        </DockModuleBoundary>
      ) : null}
    </div>
  );
}

interface CoordinatorModelRouting {
  readonly client: Pick<NativeHarnessClient, "routing" | "projectRoutingState">;
  readonly settingsOpen: boolean;
  readonly onOpenSettings: () => void;
  readonly onOpenProject: (project: ProjectSummary) => void;
}

function CoordinatorDraftRouting(
  props: CoordinatorModelRouting & {
    readonly groups: ReadonlyArray<PickerGroup>;
    readonly project: ProjectSummary;
  },
) {
  const { client, settingsOpen, project } = props;
  const [roles, setRoles] = useState<WorkerRoles | null>();
  useEffect(() => {
    // A Settings sheet leaves the draft mounted. Read again when it closes.
    if (settingsOpen) return;
    const controller = new AbortController();
    const { signal } = controller;
    setRoles(undefined);
    void Promise.all([client.routing(signal), client.projectRoutingState(project.id, signal)])
      .then(([host, state]) => {
        if (!signal.aborted)
          setRoles({ host: host.configuration, project: state.override?.configuration });
      })
      .catch(() => {
        if (!signal.aborted) setRoles(null);
      });
    return () => controller.abort();
  }, [client, project.id, settingsOpen]);

  // The host checks availability and chooses a model only when a worker starts.
  const builder =
    roles && workerRolesConfigured(roles)
      ? effectiveWorkerRoleSlot(roles, "default")?.candidates[0]
      : undefined;
  const overrides = WORKER_ROLE_ORDER.filter((role) =>
    roles?.project?.slots.some((slot) => String(slot.id) === role),
  ).map((role) => WORKER_ROLE_NAMES[role]);
  const source =
    overrides.length === 0 ? "Settings" : `Project overrides Settings for ${overrides.join(", ")}`;
  const summary =
    roles === undefined
      ? "Loading worker model routing…"
      : roles === null
        ? "Worker model routing is unavailable."
        : builder === undefined
          ? "Workers use the coordinator’s model by default."
          : `Worker models vary by role · Builder prefers ${modelDisplayName(props.groups, builder)} · ${source}`;
  return (
    <div className="coordinator-draft-settings">
      <span aria-live="polite" className="oct-row-detail">
        {summary}
      </span>
      <OctantButton onClick={props.onOpenSettings} size="sm" type="button" variant="link">
        Edit model routing
      </OctantButton>
      {builder !== undefined && overrides.length > 0 ? (
        <OctantButton
          onClick={() => props.onOpenProject(project)}
          size="sm"
          type="button"
          variant="link"
        >
          Project overview → Models
        </OctantButton>
      ) : null}
    </div>
  );
}

/**
 * What a person may set while creating a coordinator: the level fixed for
 * its workers, which the host accepts only while the thread is made a
 * coordinator, and its wake, round and start bounds.
 */
export interface CoordinatorDraftChoices {
  readonly workerLevel?: CoordinatorWorkerLevel;
  readonly bounds?: CoordinatorBounds;
}

/** A draft opened with New coordinator: its Project and the way back to an ordinary thread. */
export interface CoordinatorDraft {
  readonly projectId: ProjectId;
  readonly onCancel: () => void;
  readonly choices?: CoordinatorDraftChoices;
  readonly modelRouting?: CoordinatorModelRouting;
  readonly onChoicesChange?: (choices: CoordinatorDraftChoices) => void;
}

/** Compact context strip showing Project, environment, provider/model, and permission state. */
function DraftContextStrip(props: {
  readonly approvalLabel?: string;
  readonly branchName?: string;
  readonly mode: OctantMode;
  readonly hosts?: ReadonlyArray<HostIdentity>;
  readonly selectedHostId?: HostId;
  readonly fixedHostId?: HostId;
  readonly lastSelectedHealthyHostId?: HostId;
  readonly viewScope?: CreateHostViewScope;
  readonly onSelectHost?: (hostId: HostId) => void;
  readonly projectId?: ProjectId;
  readonly projectName?: string;
  readonly projectRoot?: string;
}) {
  return (
    <div className="draft-thread__context-strip" aria-label="Thread context">
      <HostSelector
        presentation="environment"
        {...(props.hosts === undefined ? {} : { hosts: props.hosts })}
        {...(props.selectedHostId === undefined ? {} : { selectedHostId: props.selectedHostId })}
        {...(props.fixedHostId === undefined ? {} : { fixedHostId: props.fixedHostId })}
        {...(props.lastSelectedHealthyHostId === undefined
          ? {}
          : { lastSelectedHealthyHostId: props.lastSelectedHealthyHostId })}
        {...(props.viewScope === undefined ? {} : { viewScope: props.viewScope })}
        {...(props.onSelectHost === undefined ? {} : { onSelectHost: props.onSelectHost })}
        requiredCapability={props.mode}
      />
      {props.mode !== "chat" && props.projectName !== undefined ? (
        <span className="draft-thread__context-item" title={props.projectRoot}>
          <ProjectMark
            name={props.projectName}
            {...(props.projectId === undefined ? {} : { projectId: String(props.projectId) })}
          />
          <span>{props.projectName}</span>
        </span>
      ) : null}
      {props.mode === "code" && props.branchName !== undefined ? (
        <span className="draft-thread__context-item">
          <GitBranch aria-hidden="true" size={16} />
          <span>{props.branchName}</span>
        </span>
      ) : null}
      {props.approvalLabel !== undefined ? (
        <span className="draft-thread__context-item">
          <ShieldCheck aria-hidden="true" size={16} />
          <span>{props.approvalLabel}</span>
        </span>
      ) : null}
    </div>
  );
}
