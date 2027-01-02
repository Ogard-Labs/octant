import { useFolderComposerImages } from "../folder/composer/useFolderComposerImages";
import { WorkImageAttachmentChips } from "../folder/composer/WorkImageAttachmentChips";
import { ComposerAttachButton } from "../composer/ComposerAttachButton";
import { hasStorageOriginal, storageDraftRefusal } from "../storage/storageDraft";
import { MAX_FOLDER_ATTACHMENT_BYTES, MAX_FOLDER_TURN_ATTACHMENTS } from "@octant/contracts";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useProjectDeveloperControls } from "../projects/projectDeveloperControls";
import { useArtifactCommandRequest } from "../composer/artifactCommands";
import {
  composerTextWasTyped,
  noteTypedComposerText,
  sendingTyped,
  withTypedSend,
} from "@octant/client-runtime/typed-composer-text";
import { decodeThreadWorkingDirectory, type ThreadWorkingFolderChoice } from "@octant/contracts";
import { ApprovedWorkingFolderControl } from "../environment/ApprovedWorkingFolderControl";
import { serverCheckoutThreadProviderGroups } from "../checkout/composer/serverCheckoutComposer";
import { useDraftModelOptions } from "../providers/useDraftModelOptions";
import type { AutoReview } from "../checkout/autoReview";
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
import { useExtensionDraftSelections } from "../folderless/useExtensionDraftSelections";
import { providerFamilyForThread } from "../providers/providerFamily";
import type { ExtensionSelection } from "@octant/contracts/extensions";
import {
  decodeGithubIssueContextRequest,
  type TerminalSessionImportRequest,
} from "@octant/contracts";
import type { RepositoryIssueRow } from "@octant/client-runtime/github-issues-across-repositories";
import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";
import {
  decodeProjectId,
  type NewThreadWorkspace,
  type ProjectAvailability,
  type ProjectId,
  type ProjectSummary,
} from "@octant/contracts/projects";
import { localHostDisplayName } from "@octant/client-runtime";
import type { FolderBrowseClient } from "@octant/client-runtime/folder-browse-client";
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
import type {
  CheckoutThreadCommand,
  CheckoutThreadCommandResult,
  CheckoutSettings,
} from "@octant/contracts/checkout-threads";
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
  resolveNewThreadWorkspace,
  type CreateHostViewScope,
  type ModelPickerSelection,
  type PickerGroup,
} from "@octant/domain";
import { defaultPermissionModeFor } from "@octant/domain/guardrail-policy";
import { X } from "../ui/icons";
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
} from "react";
import { joinDefaultFolderDisplayPath } from "../settings/defaultFolderDisplay";
import {
  CheckoutComposerAdapter,
  type CheckoutComposerSubmitInput,
} from "../checkout/composer/CheckoutComposerAdapter";
import { useWorktreeRemoteFacts } from "../checkout/composer/useWorktreeRemoteFacts";
import { FolderComposerAdapter } from "../folder/composer/FolderComposerAdapter";
import { pickerHasReadyInstance } from "../providers/pickerReadiness";
import { ComposerModelPicker } from "../providers/ComposerModelPicker";
import { useDraftAgentsChoice } from "../providers/agentsModelSettings";
import {
  ComposerProjectSelector,
  type ComposerProjectGithubSource,
  type ComposerProjectEntry,
} from "../projects/ComposerProjectSelector";
import { isScratchProject } from "../projects/scratchProject";
import { ProjectCreateDialog } from "./deferredSurfaces";
import {
  COORDINATOR_NOTE,
  COORDINATOR_PLACEHOLDER,
  coordinatorNote,
  CoordinatorOption,
  CoordinatorOptionDetails,
  type CoordinatorDraft,
} from "./CoordinatorOption";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { ToolsOffDraftComposer, useToolsOffDraft } from "../composer/ToolsOffDraft";
import { ThreadComposer } from "../composer/ThreadComposer";
import {
  useNewTaskComposerStash,
  type ComposerStashTodoSource,
} from "../composer/useNewTaskComposerStash";
import { ComposerVoiceButton } from "../voice/ComposerVoiceButton";
import { HostSelector } from "./HostSelector";
import { WelcomeHeading } from "../composer/WelcomeHeading";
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
import { NewThreadFoot } from "./NewThreadFoot";
import { DraftEnvironment } from "./DraftEnvironment";
import { useComposerSendKeys } from "../composer/composerSendKey";
import type { DraftStartStay } from "../composer/draftStartStay";
import { useDismissibleMessage } from "../composer/useDismissibleMessage";
import { useDraftStayStarts } from "../composer/useDraftStayStarts";

export interface DraftThreadWorkspaceProps {
  readonly mode: ThreadRoute;
  /** Whether the draft's pane has the focus; only then does it show Environment. Absent counts as focused. */
  readonly focused?: boolean;
  /** Records a checkout Project's remembered new-thread workspace; absent where it cannot be recorded. */
  readonly onChangeNewThreadWorkspace?: (
    projectId: ProjectId,
    workspace: NewThreadWorkspace,
  ) => Promise<boolean>;
  readonly projectId?: ProjectId;
  readonly projectName?: string;
  readonly projectRoot?: string;
  readonly branchName?: string;
  /** Opens the draft's branch choice on first draw — the branch-menu entry lands here. */
  readonly startFromOpen?: boolean;
  /**
   * Present while this checkout draft's thread is to become a coordinator. It
   * applies only while that Project stays selected.
   */
  readonly coordinator?: CoordinatorDraft;
  /** Makes the draft a coordinator's, in this checkout Project; absent where the window cannot. */
  readonly onCoordinate?: (projectId: ProjectId) => void;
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
   *  repository selection to appear in the checkout composer. */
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
  readonly onCreateCheckoutThread?: (
    input: CheckoutComposerSubmitInput,
    projectId?: ProjectId,
  ) => boolean | void | Promise<boolean | void>;
  /**
   * `onCreateCheckoutThread` honours a start that stays on the draft and one that
   * names its model, so the checkout composer may offer ⌘↩ and several models.
   */
  readonly codeStartsInBackground?: boolean;
  readonly codeExecute?: (
    command: CheckoutThreadCommand,
    signal?: AbortSignal,
  ) => Promise<CheckoutThreadCommandResult | undefined>;
  /**
   * The Code settings a new thread's access falls back on when its Project
   * names none; null while this window has not read them.
   */
  readonly checkoutSettings?: CheckoutSettings | null;
  readonly worktreeSettings?:
    | import("@octant/contracts/checkout-threads").CodeWorktreeSettings
    | undefined;
  /** Whether the selected provider has a reviewer of its own, so Auto applies. */
  readonly autoSupported?: boolean;
  /** Who would answer the new thread's prompts at Auto, or why nobody can. */
  readonly autoReview?: AutoReview;
  readonly onAttachFolder?: () => void;
  readonly onOpenCheckoutSettings?: () => void;
  /** Opens Providers & Models from the start composer while none is ready. */
  readonly onOpenSettings?: () => void;
  /**
   * Reports the Project the composer now targets. The draft is unmounted
   * while Settings covers the workspace, so the shell keeps this choice and
   * hands it back through `projectId` when the draft remounts.
   */
  readonly onSelectProject?: (projectId: ProjectId) => void;
  /** Takes the draft to a Project of the other kind, whose threads need a draft of their own. */
  readonly onMoveToProject?: (projectId: ProjectId) => void;
  readonly onCreateProject?: (
    mode: ThreadRoute,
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
   * rather than provisioning the shared default folder Project up front.
   */
  readonly workScratchFolders?: boolean;
  /** The host can create a private Code folder on send when Git is optional. */
  readonly codeScratchFolders?: boolean;
  /**
   * Whether Code may start a thread without a Project. Work always may; Code
   * has its own switch beside the Git requirement, because the default folder
   * is not a repository.
   */
  readonly checkoutDefaultFolderThreads?: boolean;
  readonly onEnsureDefaultProject?: (
    mode: FolderBoundRoute,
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

export function DraftThreadWorkspace(props: DraftThreadWorkspaceProps) {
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
  const coordinator =
    props.mode === THREAD_ROUTE.checkout &&
    props.coordinator !== undefined &&
    String(props.coordinator.projectId) === String(selectedProjectId)
      ? props.coordinator
      : undefined;
  // The thread about to start may choose its agents' model, as an open thread
  // does. A coordinator's draft keeps none: its agents follow model roles.
  const agentsChoice = useDraftAgentsChoice(
    coordinator === undefined &&
      (props.mode === THREAD_ROUTE.text ||
        props.mode === THREAD_ROUTE.folder ||
        props.mode === THREAD_ROUTE.checkout)
      ? props.mode
      : undefined,
  );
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
  // offered for a folder or checkout Project the local window can reach.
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
    (props.mode === THREAD_ROUTE.folder || props.mode === THREAD_ROUTE.checkout)
      ? { client: terminalSessionClient, projectId: selectedProjectId }
      : undefined;
  const selectedProjectSummary = props.projects?.find(
    (project) =>
      selectedProjectId !== undefined && String(project.id) === String(selectedProjectId),
  );
  const selectedProjectLinearTarget =
    selectedProjectSummary !== undefined && selectedProjectSummary.type !== THREAD_ROUTE.text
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
  // Where the Project's picker stood when its menu opened. It keeps that place
  // until the menu closes: adding a Project from GitHub chooses the Project
  // before its last step, and a picker that moved then took the menu with it.
  const [pickerHeld, setPickerHeld] = useState<"line" | "question">();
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
          (props.mode === THREAD_ROUTE.text ||
            props.mode === THREAD_ROUTE.checkout ||
            props.mode === THREAD_ROUTE.folder) &&
          project.type === props.mode &&
          project.lifecycle === "active" &&
          !isScratchProject(project) &&
          props.availabilityByProject?.get(project.id)?.status !== "unavailable",
      ),
    [props.availabilityByProject, props.mode, props.projects],
  );
  // A Project of the other kind needs a draft of its own kind, so it is listed
  // only where the window can move the draft there. A coordinator and a named
  // branch belong to their Code Project and stay with it.
  const movesToOtherKinds =
    props.onMoveToProject !== undefined &&
    props.startFromOpen !== true &&
    props.coordinator === undefined;
  const otherKindProjects = useMemo(
    () =>
      !movesToOtherKinds
        ? []
        : (props.projects ?? []).filter(
            (project) =>
              ((props.mode === THREAD_ROUTE.checkout && project.type === THREAD_ROUTE.folder) ||
                (props.mode === THREAD_ROUTE.folder && project.type === THREAD_ROUTE.checkout)) &&
              project.lifecycle === "active" &&
              !isScratchProject(project) &&
              props.availabilityByProject?.get(project.id)?.status !== "unavailable",
          ),
    [movesToOtherKinds, props.availabilityByProject, props.mode, props.projects],
  );
  const selectedProject = compatibleProjects.find(
    (project) => String(project.id) === String(selectedProjectId),
  );
  // A server Project is the server catalog's, not the Project catalog's. Code
  // and Work each offer their own.
  const serverProjects = useServerCodeProjects();
  const offeredServerProjects =
    props.mode === THREAD_ROUTE.checkout
      ? serverProjects.projects
      : props.mode === THREAD_ROUTE.folder
        ? serverProjects.folderProjects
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
    props.mode === THREAD_ROUTE.checkout &&
    props.codeScratchFolders === true &&
    props.checkoutDefaultFolderThreads !== false &&
    props.onCreateCheckoutThread !== undefined;
  const scratchFolderEntry: ComposerProjectEntry | undefined =
    codeScratchFolders || (props.mode === THREAD_ROUTE.folder && props.workScratchFolders === true)
      ? { kind: "scratch-folder" }
      : undefined;
  const defaultFolderEntry =
    scratchFolderEntry === undefined &&
    props.defaultFolder !== undefined &&
    props.onEnsureDefaultProject !== undefined
      ? ({
          kind: "default-folder" as const,
          rootPath: joinDefaultFolderDisplayPath(
            props.defaultFolder,
            props.mode === THREAD_ROUTE.folder ? "Work" : "Code",
          ),
          ...(props.mode === THREAD_ROUTE.checkout && props.checkoutDefaultFolderThreads !== true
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
    selectedProjectId !== undefined &&
    scratchFolderEntry === undefined &&
    (props.mode === THREAD_ROUTE.folder ||
      (props.mode === THREAD_ROUTE.checkout && props.checkoutDefaultFolderThreads === true));
  const projectEntries: ReadonlyArray<ComposerProjectEntry> = [
    ...serverProjectEntries(offeredServerProjects),
    ...[...compatibleProjects, ...otherKindProjects].map((project): ComposerProjectEntry => ({
      kind: "saved-project",
      projectId: project.id,
      displayName: project.name,
      rootPath: project.type === THREAD_ROUTE.text ? "" : project.binding.canonicalRoot,
    })),
    ...(props.mode === THREAD_ROUTE.text
      ? [{ kind: "unfiled" as const }]
      : [
          ...(scratchFolderEntry === undefined ? [] : [scratchFolderEntry]),
          ...(canClearProject
            ? [{ kind: "unfiled" as const }]
            : defaultFolderEntry === undefined
              ? []
              : [defaultFolderEntry]),
          { kind: "add-folder" as const },
        ]),
  ];
  const workingFolders =
    selectedProject !== undefined && selectedProject.type !== THREAD_ROUTE.text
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
        : selectedProject === undefined || selectedProject.type === THREAD_ROUTE.text
          ? props.projectRoot
          : selectedProject.binding.canonicalRoot;
  const connectedBaseRepository =
    selectedProject?.type === THREAD_ROUTE.checkout &&
    selectedProject.connectedRepository !== undefined
      ? `${selectedProject.connectedRepository.owner}/${selectedProject.connectedRepository.repository}`
      : undefined;

  // The selected checkout Project's remembered habit preselects the
  // composer's Workspace control. A Project with no stored habit resolves to
  // the current checkout, which creates no worktree the user did not ask for.
  const newThreadWorkspace = resolveNewThreadWorkspace(selectedProject);
  const developerControls = useProjectDeveloperControls(selectedProjectId);
  const { remoteFacts: worktreeRemoteFacts } = useWorktreeRemoteFacts({
    ...(props.codeExecute === undefined ? {} : { execute: props.codeExecute }),
    ...(selectedProjectId === undefined ? {} : { projectId: selectedProjectId }),
    enabled:
      props.mode === THREAD_ROUTE.checkout &&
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
      {...(props.mode === THREAD_ROUTE.checkout &&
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
  // ordinary checkout Project from the server-issued binding receipt and selects
  // it here, the same as a folder would.
  const githubHostName =
    props.hosts?.find((host) => host.hostId === (props.selectedHostId ?? LOCAL_HOST_ID))
      ?.displayName ?? localHostDisplayName();
  const onCreateProjectForGithub = props.onCreateProject;
  const githubProjectSource: ComposerProjectGithubSource | undefined =
    props.mode === THREAD_ROUTE.checkout &&
    props.githubClient !== undefined &&
    props.githubCloneClient !== undefined &&
    props.githubPluginEnabled !== false &&
    onCreateProjectForGithub !== undefined
      ? {
          client: props.githubClient,
          cloneClient: props.githubCloneClient,
          createProject: (name, receiptId) =>
            onCreateProjectForGithub(THREAD_ROUTE.checkout, name, receiptId),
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
        code={props.mode === THREAD_ROUTE.checkout}
        inline={inline}
      />
    );
  const codeGroups =
    props.mode === THREAD_ROUTE.checkout && selectedServerProject !== undefined
      ? serverCheckoutThreadProviderGroups(props.providerGroups)
      : props.providerGroups;
  const hasCodeModel =
    props.mode === THREAD_ROUTE.checkout &&
    codeGroups.some((group) =>
      group.sections.some((section) =>
        section.models.some((model) => model.unavailableReason === undefined),
      ),
    );
  // A chosen Project stands in the question, its picker in the name's place,
  // so the page says where the thread will start once. Until one is chosen the
  // picker leads the line under the box.
  const pickerPlace = pickerHeld ?? (selectedProjectName === undefined ? "line" : "question");
  const projectPicker = (
    <ComposerProjectSelector
      {...(props.creating === undefined ? {} : { disabled: props.creating })}
      entries={projectEntries}
      emphasize={hasCodeModel && selectedProjectId === undefined && !codeScratchFolders}
      onAddFolder={addFolder}
      onOpenChange={(open) => setPickerHeld(open ? pickerPlace : undefined)}
      {...(defaultFolderEntry?.disabled === true && props.onOpenCheckoutSettings !== undefined
        ? { onOpenCheckoutSettings: props.onOpenCheckoutSettings }
        : {})}
      onSelect={(entry) => {
        if (
          entry.kind === "saved-project" &&
          otherKindProjects.some((project) => project.id === entry.projectId)
        ) {
          props.onMoveToProject?.(entry.projectId);
        } else if (entry.kind === "saved-project" || entry.kind === "server-project") {
          selectProject(entry.projectId);
          setSelectedProjectLabel(entry.displayName);
        } else if (entry.kind === "unfiled" || entry.kind === "scratch-folder") {
          selectUnfiled();
        } else if (
          entry.kind === "default-folder" &&
          props.onEnsureDefaultProject !== undefined &&
          (props.mode === THREAD_ROUTE.folder || props.mode === THREAD_ROUTE.checkout)
        ) {
          void props.onEnsureDefaultProject(props.mode).then((ensured) => {
            if (ensured === undefined) return;
            selectProject(ensured.projectId);
            setSelectedProjectLabel(ensured.name);
          });
        }
      }}
      presentation={pickerPlace}
      {...(projectSelection === undefined ? {} : { selection: projectSelection })}
      {...(githubProjectSource === undefined ? {} : { github: githubProjectSource })}
    />
  );
  const projectQuestion = pickerPlace === "question" ? projectPicker : undefined;
  const folderControl = (
    <>
      {pickerPlace === "line" ? projectPicker : null}
      {props.mode === THREAD_ROUTE.checkout ? null : renderWorkingFolder(false)}
    </>
  );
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
            {...(props.mode === THREAD_ROUTE.checkout &&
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
    props.mode === THREAD_ROUTE.checkout &&
      selectedProjectId === undefined &&
      props.todoSource?.current === undefined &&
      createFromSelection === undefined &&
      props.onCreateCheckoutThread !== undefined,
    props.creating === true,
    props.selectedProviderInstanceId !== undefined && props.selectedModelId !== undefined
      ? { providerInstanceId: props.selectedProviderInstanceId, modelId: props.selectedModelId }
      : undefined,
  );
  if (props.mode === THREAD_ROUTE.checkout) {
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
    const { onCoordinate } = props;
    // A coordinator is a checkout Project's thread on this host, so the choice
    // stands only where the window can start one there.
    const coordinates =
      selectedProject?.type === THREAD_ROUTE.checkout &&
      props.onCreateCheckoutThread !== undefined &&
      (coordinator !== undefined || onCoordinate !== undefined)
        ? selectedProject
        : undefined;
    const startOptions =
      coordinates === undefined ? null : (
        <CoordinatorOption
          disabled={props.creating === true}
          on={coordinator !== undefined}
          onChange={() =>
            coordinator === undefined ? onCoordinate?.(coordinates.id) : coordinator.onCancel()
          }
        />
      );
    const startDetails =
      coordinates === undefined || coordinator === undefined ? null : (
        <CoordinatorOptionDetails
          coordinator={coordinator}
          disabled={props.creating === true}
          groups={props.providerGroups}
          project={coordinates}
          projects={props.projects ?? []}
        />
      );
    const projectAvailable = selectedProject !== undefined || selectedServerProject !== undefined;
    // The access of the Project this draft names, whichever Project the window
    // has open. Unknown until that Project and the settings have been read.
    const accessProject = props.projects?.find(({ id }) => id === selectedProjectId);
    const defaultPermissionMode =
      props.checkoutSettings === null ||
      (selectedProjectId !== undefined && accessProject === undefined && !projectAvailable)
        ? undefined
        : defaultPermissionModeFor({
            project: accessProject?.type === THREAD_ROUTE.checkout ? accessProject : undefined,
            settings: props.checkoutSettings ?? { defaultExecutionPolicy: "approval-gated" },
          });
    const nextStep = !hasCodeModel
      ? !pickerHasReadyInstance(codeGroups)
        ? "Set up a provider before sending. You can save a draft now."
        : toolsOff.control
          ? "Turn tools off in the plus menu to use a text-only model, or select a model that supports tools."
          : "No model is available. Review Providers & Models in Settings before sending."
      : selectedProjectId === undefined && !codeScratchFolders
        ? "Choose a Project before sending."
        : undefined;
    const composer = (
      <CheckoutComposerAdapter
        allowNoProject={codeScratchFolders}
        agentsChoice={agentsChoice}
        toolsOffControl={toolsOff.control}
        {...(toolsOff.warning !== undefined
          ? { setupHint: toolsOff.warning }
          : nextStep === undefined
            ? {}
            : { setupHint: nextStep })}
        {...(props.onCreateCheckoutThread !== undefined && props.codeStartsInBackground === true
          ? { startsInBackground: true }
          : {})}
        foot={<NewThreadFoot />}
        projectQuestion={projectQuestion}
        startDetails={startDetails}
        startOptions={startOptions}
        {...(coordinator === undefined
          ? {}
          : {
              headingNote: coordinatorNote(coordinator, props.projects ?? []),
              placeholder: COORDINATOR_PLACEHOLDER,
            })}
        {...(promptRequest === undefined ? {} : { promptRequest })}
        {...hostSelectorBinding}
        {...(coordinator === undefined &&
        selectedServerProject === undefined &&
        (selectedProject?.type === THREAD_ROUTE.checkout || selectedProjectId === undefined)
          ? {
              draftProject:
                selectedProject?.type === THREAD_ROUTE.checkout ? selectedProject : null,
            }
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
        newThreadWorkspace={newThreadWorkspace}
        {...(worktreeRemoteFacts === undefined ? {} : { worktreeRemoteFacts })}
        defaultPermissionMode={defaultPermissionMode}
        defaultPermissionPersistence={
          props.checkoutSettings?.defaultPermissionPersistence ?? "current-session"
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
        {...(props.onChangeNewThreadWorkspace === undefined ||
        selectedProjectId === undefined ||
        selectedProject?.type !== THREAD_ROUTE.checkout
          ? {}
          : {
              rememberedWorkspace: {
                value: newThreadWorkspace,
                onChange: (next: NewThreadWorkspace) => {
                  void props.onChangeNewThreadWorkspace?.(selectedProjectId, next);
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
            if (!codeScratchFolders || props.onCreateCheckoutThread === undefined) return false;
            return props.onCreateCheckoutThread({ ...submitted, scratch: true }, undefined);
          }
          if (props.onCreateCheckoutThread !== undefined) {
            return props.onCreateCheckoutThread(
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

  if (props.mode === THREAD_ROUTE.folder) {
    // A folder thread on a server runs on the Octant Harness with only
    // connectors reached over an address from this host, and no issue or
    // terminal session to start from.
    const onServer = selectedServerProject !== undefined;
    return (
      <>
        <FolderComposerAdapter
          {...(props.startsInBackground === true ? { startsInBackground: true } : {})}
          {...(props.workScratchFolders === true ? { allowNoProject: true } : {})}
          {...(promptRequest === undefined ? {} : { promptRequest })}
          foot={<NewThreadFoot />}
          projectQuestion={projectQuestion}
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
              ? serverCheckoutThreadProviderGroups(props.providerGroups, THREAD_ROUTE.folder)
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

  const [prompt, setPrompt] = useNewTaskPrompt();
  const typedScope = useNewTaskTypedScope();
  const artifactRequest = useArtifactCommandRequest(typedScope);
  const primaryModel: ModelPickerSelection | undefined =
    props.selectedProviderInstanceId === undefined || props.selectedModelId === undefined
      ? undefined
      : { providerInstanceId: props.selectedProviderInstanceId, modelId: props.selectedModelId };
  const startsInBackground = props.startsInBackground === true;
  const textareaRef = useRef<ComposerInputElement>(null);
  const draftProviderFamily = providerFamilyForThread(
    props.providerGroups,
    props.selectedProviderInstanceId,
  );
  const extensionDraft = useExtensionDraftSelections({
    ...(props.extensionClient === undefined ? {} : { client: props.extensionClient }),
    mode: THREAD_ROUTE.text,
    projectId: null,
    ...(draftProviderFamily === undefined ? {} : { providerFamily: draftProviderFamily }),
  });
  const providerMentions = composerProviderMentions(
    props.providerGroups,
    props.selectedProviderInstanceId,
  );
  // A folderless draft is a first-message composer like Work's and Code's, so it
  // offers the same host command list.
  const slash = useComposerSlashCommands({
    draft: prompt,
    onDraftChange: setPrompt,
    textarea: () => textareaRef.current,
    provider: composerProviderCommands(props.providerGroups, props.selectedProviderInstanceId),
    providerMentions,
    onResolveExtensionReference: extensionDraft.resolveReference,
  });
  const failure = useDismissibleMessage(props.errorMessage);
  const stayStarts = useDraftStayStarts({
    providerGroups: props.providerGroups,
    fallbackSelection: primaryModel,
    prompt,
    stashSource: { current: createFromSelection, change: setCreateFromSelection },
    hasNextDraft: () => extensionDraft.stagedReceipts.length > 0,
  });
  const atMenu = useComposerAtMenu({
    agentScope: { mode: THREAD_ROUTE.text, projectId: selectedProjectId },
    modelGroups: props.providerGroups,
    provider: providerMentions,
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
    !stayStarts.reserving &&
    trimmed.length > 0 &&
    !props.creating &&
    !atMenu.resolving &&
    !slash.resolving;
  const images = useFolderComposerImages();
  const storageTarget = {
    groups: props.providerGroups,
    model: props.selectedModelId,
    provider: props.selectedProviderInstanceId,
    projectId: selectedProjectId,
    remote: (props.fixedHostId ?? props.selectedHostId ?? props.hostId ?? "local") !== "local",
  };
  const stash = useNewTaskComposerStash({
    files: {
      current: images.staged.map((entry) => entry.file),
      change: images.replaceDraftFiles,
      attachmentLimit: MAX_FOLDER_TURN_ATTACHMENTS,
      attachmentByteLimit: MAX_FOLDER_ATTACHMENT_BYTES,
      readsImages: true,
    },
    mode: THREAD_ROUTE.text,
    link: { providerInstanceId: props.selectedProviderInstanceId, modelId: props.selectedModelId },
    host: props.fixedHostId ?? props.selectedHostId ?? props.hostId,
    projectId: selectedProjectId,
    prompt,
    textarea: textareaRef,
    setPrompt,
    busy: props.creating === true || atMenu.resolving || slash.resolving,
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

  const renewFailure = failure.renew;
  const submit = useCallback(
    (how: "open" | "stay" = "open") => {
      if (!canSubmit) return;
      // `/deck` and its kin become a plain request: a first message has no
      // thread to open an artifact from yet.
      const sent = artifactRequest(trimmed);
      const extensionSelections = extensionDraft.receipts.flatMap((receipt) =>
        receipt.selection === undefined ? [] : [receipt.selection],
      );
      const staged = images.filesForSend();
      const storageIssue = storageDraftRefusal(staged, storageTarget);
      if (storageIssue) {
        images.refuse(storageIssue);
        return;
      }
      if (images.whenScaled()) {
        images.refuse("Wait for the image to finish preparing.");
        return;
      }
      const stays = startsInBackground && !hasStorageOriginal(staged) && how === "stay";
      if (!stays) {
        renewFailure();
        const claimedCreate = withTypedSend(createThread, typedScope, sent);
        const afterCreate = (created: boolean | void | Promise<boolean | void>) => {
          if (extensionSelections.length === 0 && staged.length === 0) return;
          void Promise.resolve(created).then((accepted) => {
            if (accepted !== false) {
              extensionDraft.clear();
              images.consume(staged);
            }
          });
        };
        if (staged.length) {
          afterCreate(
            claimedCreate(
              sent,
              selectedProjectId,
              staged,
              undefined,
              issueContext,
              linearIssueContext,
              undefined,
              extensionSelections.length ? extensionSelections : undefined,
              undefined,
              undefined,
              Object.keys(modelOptionValues).length ? modelOptionValues : undefined,
            ),
          );
          return;
        }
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
          mode: THREAD_ROUTE.text,
          projectId: sentProjectId,
          images: staged,
          prompt: sentPrompt,
          typedByPerson,
          clear: () => {
            setPrompt("");
            images.clearAfterAccepted();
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
                staged.length ? staged : undefined,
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
          if (staged.length) images.restore(staged);
          if (sentReceipts.length > 0) extensionDraft.restore(sentReceipts);
          if (sentSource !== undefined) restoreSource(sentSource);
        },
      );
    },
    [
      artifactRequest,
      images,
      storageTarget,
      canSubmit,
      createFromSelection,
      createThread,
      extensionDraft,
      issueContext,
      linearIssueContext,
      modelOptionValues,
      primaryModel,
      renewFailure,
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
          <WelcomeHeading project={projectQuestion} projectName={selectedProjectName} />
        </div>
        <div className="composer-stack">
          <ThreadComposer
            stash={stash}
            notices={[
              ...(stayStarts.notice === undefined ? [] : [stayStarts.notice]),
              ...(failure.message === undefined
                ? []
                : [
                    {
                      key: "error",
                      tone: "danger" as const,
                      role: "alert" as const,
                      text: failure.message,
                      onDismiss: failure.dismiss,
                    },
                  ]),
            ]}
            startAccount={props.selectedProviderInstanceId}
            startContext={
              <>
                {folderControl}
                <HostSelector
                  presentation="environment"
                  {...hostSelectorBinding}
                  requiredCapability={props.mode}
                />
              </>
            }
            chips={
              <>
                <WorkImageAttachmentChips images={images} />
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
                placeholder={draftThreadModePresentation(props.mode).composerPlaceholder}
                ref={textareaRef}
                value={prompt}
              />
            }
            row={{
              attach: (
                <ComposerAttachButton
                  storage={storageTarget}
                  busy={props.creating}
                  onRefused={images.refuse}
                  onFileSelected={(file) => images.attach([file])}
                />
              ),
              ...(sourceSlot === null ? {} : { extras: sourceSlot }),
              model: (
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
              ),
              dictate: (
                <ComposerVoiceButton
                  disabled={props.creating}
                  onTranscript={setPrompt}
                  scope={typedScope}
                />
              ),
              actions: {
                kind: "send",
                send: { ariaLabel: "Create thread", disabled: !canSubmit, onSend: () => submit() },
              },
            }}
          />
        </div>

        <NewThreadFoot />
      </div>
      {environment}
    </section>
  );
}
