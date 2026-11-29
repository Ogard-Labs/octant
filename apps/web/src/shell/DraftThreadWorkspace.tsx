import { withTypedSend } from "@octant/client-runtime/typed-composer-text";
import { matchProjectForLinearIssue } from "@octant/domain";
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
  type CodeThreadId,
  type GithubAssignedWorkItem,
  type LinearIssueRow,
  type TerminalSessionImportRequest,
} from "@octant/contracts";
import type { RepositoryIssueRow } from "../github/readIssuesAcrossRepositories";
import type { OctantMode } from "@octant/contracts/modes";
import type { ContinueCards } from "../code/useContinueCards";
import {
  decodeProjectId,
  type CodeNewThreadWorkspace,
  type ProjectAvailability,
  type ProjectId,
  type ProjectSummary,
} from "@octant/contracts/projects";
import { localHostDisplayName } from "@octant/client-runtime";
import type { FolderBrowseClient } from "@octant/client-runtime/folder-browse-client";
import type {
  PermissionMode,
  PermissionPersistence,
  ProviderExecutionPolicy,
  ProviderInstanceId,
  ProviderModelId,
  ProviderModelOptionValues,
} from "@octant/contracts/providers";
import { LOCAL_HOST_ID, type HostId, type HostIdentity } from "@octant/contracts/host";
import type { HomeStartModel } from "./HomeStart";
import type { GithubClient } from "@octant/client-runtime/github-client";
import type { GithubCloneClient } from "@octant/client-runtime/github-clone-client";
import type {
  CodeCommand,
  CodeCommandResult,
  CodeDeliveryOutcomeKind,
} from "@octant/contracts/code";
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
  resolveCodeNewThreadWorkspace,
  type CreateHostViewScope,
  type PickerGroup,
} from "@octant/domain";
import {
  BookOpen,
  Bug,
  FlaskConical,
  FolderOpen,
  GitBranch,
  GitCompare,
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
} from "react";
import { joinDefaultFolderDisplayPath } from "../settings/defaultFolderDisplay";
import {
  CodeComposerAdapter,
  type CodeComposerSuggestion,
  type CodeComposerSubmitInput,
} from "../code/composer/CodeComposerAdapter";
import { useWorktreeRemoteFacts } from "../code/composer/useWorktreeRemoteFacts";
import { WorkComposerAdapter } from "../work/composer/WorkComposerAdapter";
import { ComposerModelPicker } from "../providers/ComposerModelPicker";
import {
  ComposerProjectSelector,
  type ComposerProjectGithubSource,
  type ComposerProjectEntry,
} from "../projects/ComposerProjectSelector";
import { CoordinatorBoundsDialog, ProjectCreateDialog } from "./deferredSurfaces";
import { DockModuleBoundary } from "./DockModuleBoundary";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { ComposerStartTray } from "../composer/ComposerStartTray";
import { ThreadComposer } from "../composer/ThreadComposer";
import {
  useNewTaskComposerStash,
  type ComposerStashTodoSource,
} from "../composer/useNewTaskComposerStash";
import { ComposerVoiceButton } from "../voice/ComposerVoiceButton";
import { appendTranscript } from "../voice/appendTranscript";
import { HostSelector } from "./HostSelector";
import { ChatStarterIdeas } from "../chat/ChatStarterIdeas";
import { HomeStartList } from "./HomeStart";
import { WelcomeHeading } from "../composer/WelcomeHeading";
import type { HomeListContributor, HomeListRead } from "../home/homeCards";
import {
  recentThreadRows,
  useAssignedWorkRows,
  useContinueRows,
  useOpenIssueRows,
} from "../home/useStartListRows";
import type { OctantHostBridge } from "./hostBridge";
import {
  serverCodeProjectFor,
  serverProjectEntries,
  useServerCodeProjects,
} from "../projects/serverProjectEntries";
import { WorkKindSwitch } from "./WorkKindSwitch";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { createTerminalSessionClient } from "@octant/client-runtime/terminal-session-client";
import { TERMINAL_SESSION_TOOL_NAMES } from "../terminalSessions/terminalSessionsReadAhead";
import { ComposerInput, type ComposerInputElement } from "../composer/ComposerInput";

// Cloning a repository from GitHub is a first-time step, not a start-screen
// staple; its onboarding stays out of the first bundle.
/** One row of the start screen's recent-work list. */
/** One lifecycle-openable thread shown on a mode's start surface. */
export interface DraftRecentThread {
  readonly id: string;
  readonly title: string;
  readonly detail?: string;
  readonly onOpen: () => void;
}

export interface DraftThreadWorkspaceProps {
  readonly mode: OctantMode;
  /** Records a Code Project's remembered new-thread workspace; absent where it cannot be recorded. */
  readonly onChangeCodeNewThreadWorkspace?: (
    projectId: ProjectId,
    workspace: CodeNewThreadWorkspace,
  ) => Promise<boolean>;
  /**
   * What this mode already has open, shown under the composer. A start screen
   * with nothing below the prompt left most of the pane empty and gave the
   * user no way back into recent work without crossing to the sidebar.
   */
  readonly recentThreads?: ReadonlyArray<DraftRecentThread>;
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
    deliveryOutcome?: CodeDeliveryOutcomeKind,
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
  ) => boolean | void | Promise<boolean | void>;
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
  readonly defaultPermissionMode?: PermissionMode;
  readonly defaultPermissionPersistence?: PermissionPersistence;
  readonly worktreeSettings?: import("@octant/contracts/code").CodeWorktreeSettings | undefined;
  readonly onPermissionModeChange?: (mode: PermissionMode) => void;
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
   * under it. Both present is what puts the "No Project" row in the menu.
   */
  readonly defaultFolder?: string;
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
   * What a start screen offers under the composer besides its own sections:
   * the card area.
   */
  readonly homeStart?: HomeStartModel;
  /**
   * What the Code start screen shows under the composer: the threads to
   * continue, the Linear loader for Up next, names for cards, and the openers
   * the sections hand off to. Absent on hosts that have none of it.
   */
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
    readonly loadAssignedLinearIssues?: () => Promise<{
      readonly rows: ReadonlyArray<LinearIssueRow>;
    }>;
    /** Open Linear issues nobody is assigned; they join Open issues in the list. */
    readonly loadOpenLinearIssues?: () => Promise<{
      readonly rows: ReadonlyArray<LinearIssueRow>;
    }>;
    /** The threads to continue, read above the draft so a new task does not restart the read. */
    readonly continueCards?: ContinueCards;
    readonly projectNames?: ReadonlyMap<string, string>;
    readonly providerLabels?: ReadonlyMap<string, string>;
    readonly onOpenThread?: (target: {
      readonly threadId: CodeThreadId;
      readonly projectId: ProjectId;
    }) => void;
    readonly onOpenInbox?: () => void;
    readonly onOpenIssues?: () => void;
    /**
     * An issue the Issues surface handed over: it fills the prompt and the
     * create-from context once, then the owner clears it.
     */
    readonly pendingIssue?: RepositoryIssueRow;
    readonly onPendingIssueConsumed?: () => void;
  };
}

/**
 * Ready-made first prompts for a Code thread. Four, because they stand on one
 * line of cards under the composer. Each is a complete instruction
 * the agent can act on in any repository, so choosing one is a real start
 * rather than a label to finish; the card's second line says what the agent
 * will do, so nobody has to choose one to find out.
 */
const CODE_SUGGESTIONS: ReadonlyArray<CodeComposerSuggestion> = [
  {
    id: "fix-failing-test",
    label: "Fix a failing test",
    detail: "Run the tests and fix what breaks.",
    icon: Bug,
    prompt:
      "Run the test suite, find the failing test, and fix the root cause without weakening the test.",
  },
  {
    id: "add-tests",
    label: "Add missing tests",
    detail: "Cover the code that matters most.",
    icon: FlaskConical,
    prompt:
      "Find the least-tested module that matters most and add focused tests for its observable behavior.",
  },
  {
    id: "explain-codebase",
    label: "Explain this codebase",
    detail: "How it is laid out and how to run it.",
    icon: BookOpen,
    prompt:
      "Explain how this repository is organised: entry points, main modules, how data flows, and how to run it.",
  },
  {
    id: "review-changes",
    label: "Review my changes",
    detail: "Bugs and gaps in what you changed.",
    icon: GitCompare,
    prompt:
      "Review the uncommitted changes on this branch for bugs, missing tests, and unclear code, and list what to fix.",
  },
];

export function DraftThreadWorkspace(props: DraftThreadWorkspaceProps) {
  const [workingFolderValid, setWorkingFolderValid] = useState(true);
  const [folderChoice, setFolderChoice] = useState<{
    readonly projectId: string;
    readonly choice: ThreadWorkingFolderChoice;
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
    if (!workingFolderValid) return false;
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
      args[11],
      terminalSession ?? args[12],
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
  const defaultFolderEntry =
    props.defaultFolder !== undefined && props.onEnsureDefaultProject !== undefined
      ? ({
          kind: "default-folder" as const,
          rootPath: joinDefaultFolderDisplayPath(
            props.defaultFolder,
            props.mode === "work" ? "Work" : "Code",
          ),
          ...(props.mode === "code" && props.codeDefaultFolderThreads !== true
            ? {
                disabled: true,
                disabledReason: "Code needs a Git repository. Change this in Code settings.",
              }
            : {}),
        } satisfies ComposerProjectEntry)
      : undefined;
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
          ...(defaultFolderEntry === undefined ? [] : [defaultFolderEntry]),
          { kind: "add-folder" as const },
        ]),
  ];
  const workingFolders =
    selectedProject !== undefined && selectedProject.type !== "chat"
      ? (selectedProject.workingFolders ?? [])
      : [];
  const workingFolder =
    folderChoice?.projectId === String(selectedProjectId)
      ? folderChoice.choice
      : workingFolders[0] === undefined
        ? undefined
        : {
            workingFolderId: workingFolders[0].id,
            workingDirectory: decodeThreadWorkingDirectory("."),
          };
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

  // D3: fetch server-authoritative remote facts for the selected Code Project
  // so the composer can decide whether "Start from origin" is available.
  const { remoteFacts: worktreeRemoteFacts } = useWorktreeRemoteFacts({
    ...(props.codeExecute === undefined ? {} : { execute: props.codeExecute }),
    ...(selectedProjectId === undefined ? {} : { projectId: selectedProjectId }),
    enabled:
      props.mode === "code" &&
      selectedProjectId !== undefined &&
      selectedServerProject === undefined &&
      props.codeExecute !== undefined,
  });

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

  const githubHomeClient =
    props.mode === "code" && props.githubClient !== undefined && props.githubPluginEnabled !== false
      ? props.githubClient
      : undefined;
  const linearHome =
    props.mode === "code" && props.linearPluginEnabled === true
      ? props.codeHome?.loadAssignedLinearIssues
      : undefined;
  const linearFresh =
    props.mode === "code" && props.linearPluginEnabled === true
      ? props.codeHome?.loadOpenLinearIssues
      : undefined;
  const pickGithubWork = (item: GithubAssignedWorkItem) => {
    const reference = `${item.owner}/${item.name}#${String(item.number)}`;
    // Only an issue can be attached to the new thread, so picking a
    // pull request has to take the previous issue back off: leaving it
    // sent a "Review pull request …" draft away carrying an unrelated
    // issue as its context.
    setCreateFromSelection(
      item.category === "issue"
        ? {
            kind: "github",
            request: { owner: item.owner, name: item.name, number: item.number },
            label: reference,
          }
        : undefined,
    );
    fillPromptRequest(
      item.category === "issue"
        ? `Work on ${reference}: ${item.title}`
        : `Review pull request ${reference}: ${item.title}`,
    );
  };
  const pickLinearWork = (
    row: LinearIssueRow & {
      readonly accountRef?: string;
      readonly workspaceLabel?: string;
      readonly isLegacyAccount?: boolean;
    },
  ) => {
    const matchedProject = matchProjectForLinearIssue(
      compatibleProjects.filter(
        (project): project is Extract<ProjectSummary, { readonly type: "code" }> =>
          project.type === "code",
      ),
      row,
      row.isLegacyAccount === true && row.accountRef !== undefined
        ? { legacyAccountRef: row.accountRef }
        : {},
    );
    if (
      matchedProject !== undefined &&
      String(matchedProject.id) !== String(selectedProjectId ?? "")
    ) {
      selectProject(matchedProject.id);
    }
    setCreateFromSelection({
      kind: "linear",
      request: {
        id: row.id,
        ...(row.accountRef === undefined ? {} : { accountRef: row.accountRef }),
      },
      label: row.identifier,
    });
    fillPromptRequest(`Work on ${row.identifier}: ${row.title}`);
  };
  // What only this screen knows joins the start list: Code's assigned work and
  // threads to continue, or Chat's and Work's latest threads.
  const homeListExtras: ReadonlyArray<HomeListContributor> =
    props.mode === "code"
      ? [
          ...(githubHomeClient === undefined && linearHome === undefined
            ? []
            : [
                {
                  id: "assigned-work",
                  useRows: () =>
                    useAssignedWorkRows({
                      githubClient: githubHomeClient,
                      loadAssignedLinearIssues: linearHome,
                      onPickGithub: pickGithubWork,
                      onPickLinear: pickLinearWork,
                      onOpenInbox: props.codeHome?.onOpenInbox,
                    }),
                },
              ]),
          ...(githubHomeClient === undefined && linearFresh === undefined
            ? []
            : [
                {
                  id: "open-issues",
                  useRows: () =>
                    useOpenIssueRows({
                      githubClient: githubHomeClient,
                      loadOpenLinearIssues: linearFresh,
                      onPickIssue: adoptIssue,
                      onPickLinear: pickLinearWork,
                      onOpenIssues: props.codeHome?.onOpenIssues,
                    }),
                },
              ]),
          props.codeHome?.continueCards === undefined
            ? {
                id: "continue",
                useRows: (): HomeListRead => ({
                  status: "ready",
                  rows: recentThreadRows(props.recentThreads ?? []),
                }),
              }
            : {
                id: "continue",
                useRows: () =>
                  useContinueRows({
                    continueCards: props.codeHome?.continueCards,
                    projectNames: props.codeHome?.projectNames,
                    onOpenThread: props.codeHome?.onOpenThread,
                  }),
              },
        ]
      : [
          {
            id: "continue",
            useRows: (): HomeListRead => ({
              status: "ready",
              rows: recentThreadRows(props.recentThreads ?? []),
            }),
          },
        ];
  const homeStartNode = (
    <HomeStartList
      cacheScope={[
        props.mode,
        props.serverUrl ?? "",
        String(props.selectedHostId ?? props.hostId ?? LOCAL_HOST_ID),
        String(selectedProjectId ?? ""),
      ].join("|")}
      extraRows={homeListExtras}
      homeStart={props.homeStart}
    />
  );

  const workingFolderChip =
    workingFolder === undefined ? null : (
      <ApprovedWorkingFolderControl
        key={String(selectedProjectId)}
        onValidityChange={setWorkingFolderValid}
        folders={workingFolders}
        value={workingFolder}
        onChange={(choice) => setFolderChoice({ projectId: String(selectedProjectId), choice })}
        code={props.mode === "code"}
      />
    );
  // Code draws the folder as the "Subfolder" row of its Where panel, not as a
  // chip of its own, and keeps it mounted so a typed path survives closing.
  const subfolderRow =
    workingFolder === undefined ? null : (
      <ApprovedWorkingFolderControl
        key={String(selectedProjectId)}
        onValidityChange={setWorkingFolderValid}
        folders={workingFolders}
        value={workingFolder}
        onChange={(choice) => setFolderChoice({ projectId: String(selectedProjectId), choice })}
        code
        inline
      />
    );
  const folderControl =
    props.mode === "chat" || props.mode === "code" || props.mode === "work" ? (
      <>
        <ComposerProjectSelector
          {...(props.creating === undefined ? {} : { disabled: props.creating })}
          entries={projectEntries}
          onAddFolder={addFolder}
          onSelect={(entry) => {
            if (entry.kind === "saved-project" || entry.kind === "server-project") {
              selectProject(entry.projectId);
              setSelectedProjectLabel(entry.displayName);
            } else if (entry.kind === "unfiled") {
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
        {props.mode === "code" ? null : workingFolderChip}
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

  if (props.mode === "code") {
    const coordinatorSettings =
      props.coordinator === undefined ||
      props.coordinator.onChoicesChange === undefined ||
      String(props.coordinator.projectId) !== String(selectedProjectId) ? undefined : (
        <CoordinatorDraftSettings
          choices={props.coordinator.choices ?? {}}
          onChoicesChange={props.coordinator.onChoicesChange}
        />
      );
    const composer = (
      <CodeComposerAdapter
        suggestions={CODE_SUGGESTIONS}
        {...(props.onCreateCodeThread !== undefined && props.codeStartsInBackground === true
          ? { startsInBackground: true }
          : {})}
        homeStart={homeStartNode}
        {...(coordinatorSettings === undefined ? {} : { afterComposer: coordinatorSettings })}
        {...(promptRequest === undefined ? {} : { promptRequest })}
        {...hostSelectorBinding}
        {...(selectedProjectId === undefined ? {} : { projectId: selectedProjectId })}
        projectAvailable={selectedProject !== undefined || selectedServerProject !== undefined}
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
        defaultPermissionMode={props.defaultPermissionMode ?? "ask-first"}
        defaultPermissionPersistence={props.defaultPermissionPersistence ?? "current-session"}
        {...(props.worktreeSettings === undefined
          ? {}
          : { worktreeSettings: props.worktreeSettings })}
        {...(props.onPermissionModeChange === undefined
          ? {}
          : { onPermissionModeChange: props.onPermissionModeChange })}
        {...(props.autoSupported === true ? { autoSupported: true } : {})}
        {...(props.autoReview === undefined ? {} : { autoReview: props.autoReview })}
        projectSetup={
          selectedProjectId === undefined && compatibleProjects.length === 0 ? (
            <div aria-label="Set up a Code project" className="code-home__project-setup">
              <p>Add a folder to choose where this thread will work.</p>
              {props.onCreateProject === undefined && props.onAttachFolder === undefined ? null : (
                <OctantButton
                  onClick={addFolder}
                  disabled={props.creating}
                  size="sm"
                  variant="secondary"
                >
                  <FolderOpen aria-hidden="true" size={16} />
                  Add a folder
                </OctantButton>
              )}
              {defaultFolderEntry?.disabled === true ? (
                <>
                  <p>
                    Code needs a Git repository, so it cannot start in the default folder. You can
                    change this in Code settings.
                  </p>
                  {props.onOpenCodeSettings === undefined ? null : (
                    <OctantButton
                      onClick={props.onOpenCodeSettings}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Open Code settings
                    </OctantButton>
                  )}
                </>
              ) : null}
            </div>
          ) : undefined
        }
        folderControl={folderControl}
        {...(subfolderRow === null
          ? {}
          : {
              subfolderControl: subfolderRow,
              subfolderName: String(workingFolder?.workingDirectory ?? "."),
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
        {...(sourceSlot === null
          ? {}
          : {
              createFromControl: sourceSlot,
              stashSource: { current: createFromSelection, change: setCreateFromSelection },
            })}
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
          if (!workingFolderValid) return false;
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
          if (props.onCreateCodeThread !== undefined && selectedProjectId !== undefined) {
            return props.onCreateCodeThread(
              { ...submitted, ...(workingFolder === undefined ? {} : { workingFolder }) },
              selectedProjectId,
            );
          }
          // Carry the outcome the user confirmed in the composer, and the
          // access posture they submitted with, so the fallback path never
          // re-derives a suggestion or falls back to a Project default.
          return createThread(
            submitted.prompt,
            selectedProjectId,
            submitted.deliveryTarget.outcomeKind,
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
      </>
    );
  }

  if (props.mode === "work") {
    // A Work thread on a server runs on the Octant Harness with nothing of
    // this host: no extension, and no issue or terminal session to start from.
    const onServer = selectedServerProject !== undefined;
    return (
      <>
        <WorkComposerAdapter
          {...(promptRequest === undefined ? {} : { promptRequest })}
          homeStart={homeStartNode}
          {...hostSelectorBinding}
          {...(selectedProjectId === undefined ? {} : { projectId: selectedProjectId })}
          {...(selectedProjectName === undefined ? {} : { projectName: selectedProjectName })}
          {...(selectedProjectRoot === undefined ? {} : { projectRoot: selectedProjectRoot })}
          folderControl={folderControl}
          {...(onServer
            ? todoSourceLabel === null
              ? {}
              : { createFromControl: todoSourceLabel }
            : sourceSlot === null
              ? {}
              : {
                  createFromControl: sourceSlot,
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
          {...(props.onOpenSettings === undefined ? {} : { onOpenSettings: props.onOpenSettings })}
          {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
          {...(props.windowCapability === undefined
            ? {}
            : { windowCapability: props.windowCapability })}
          {...(props.extensionClient === undefined || onServer
            ? {}
            : { extensionClient: props.extensionClient })}
          onCreateThread={(
            prompt,
            images,
            threadMentionIds,
            computerUseSelection,
            extensionSelections,
            modelOptionValues,
          ) =>
            modelOptionValues !== undefined
              ? createThread(
                  prompt,
                  selectedProjectId,
                  undefined,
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
                    undefined,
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
                      undefined,
                      images,
                      threadMentionIds,
                      issueContext,
                      linearIssueContext,
                      undefined,
                      extensionSelections,
                    )
                  : issueContext === undefined && linearIssueContext === undefined
                    ? createThread(prompt, selectedProjectId, undefined, images, threadMentionIds)
                    : createThread(
                        prompt,
                        selectedProjectId,
                        undefined,
                        images,
                        threadMentionIds,
                        issueContext,
                        linearIssueContext,
                      )
          }
          onCancel={props.onCancel}
          {...(props.onCancelFirstTurn === undefined
            ? {}
            : { onCancelFirstTurn: props.onCancelFirstTurn })}
          {...(props.creating === undefined ? {} : { creating: props.creating })}
          {...(props.errorMessage === undefined ? {} : { errorMessage: props.errorMessage })}
          {...(props.pendingMessage === undefined ? {} : { pendingMessage: props.pendingMessage })}
        />
        {addFolderDialog}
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
  const atMenu = useComposerAtMenu({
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
  const canSubmit = trimmed.length > 0 && !props.creating && !atMenu.resolving;
  const stash = useNewTaskComposerStash({
    mode: "chat",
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

  const submit = useCallback(() => {
    if (!canSubmit) return;
    const claimedCreate = withTypedSend(createThread, typedScope, trimmed);
    const extensionSelections = extensionDraft.receipts.flatMap((receipt) =>
      receipt.selection === undefined ? [] : [receipt.selection],
    );
    const afterCreate = (created: boolean | void | Promise<boolean | void>) => {
      if (extensionSelections.length === 0) return;
      void Promise.resolve(created).then((accepted) => {
        if (accepted !== false) extensionDraft.clear();
      });
    };
    if (Object.keys(modelOptionValues).length > 0) {
      afterCreate(
        claimedCreate(
          trimmed,
          undefined,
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
          trimmed,
          undefined,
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
      void claimedCreate(trimmed);
      return;
    }
    void claimedCreate(
      trimmed,
      undefined,
      undefined,
      undefined,
      undefined,
      issueContext,
      linearIssueContext,
    );
  }, [
    canSubmit,
    extensionDraft,
    issueContext,
    linearIssueContext,
    modelOptionValues,
    props,
    trimmed,
  ]);

  function handleKeyDown(event: KeyboardEvent<ComposerInputElement>) {
    if (atMenu.handleKeyDown(event)) return;
    if (slash.handleKeyDown(event)) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
    if (event.key === "Escape") {
      event.preventDefault();
      props.onCancel();
    }
  }

  return (
    <section aria-label={`New ${presentation.eyebrow} thread`} className="draft-thread">
      <div className="welcome">
        <div className="welcome__heading">
          <WelcomeHeading
            {...(selectedProjectName === undefined
              ? {}
              : { projectChosen: true, projectName: selectedProjectName })}
          />
        </div>
        <div className="composer-stack">
          <ThreadComposer
            stash={stash}
            notices={
              props.errorMessage === undefined
                ? []
                : [{ key: "error", tone: "danger", role: "alert", text: props.errorMessage }]
            }
            planUsage={{
              providerInstanceId:
                props.selectedProviderInstanceId === undefined
                  ? undefined
                  : String(props.selectedProviderInstanceId),
            }}
            startContext={
              <ComposerStartTray
                {...(props.mode === "chat" ? { kind: <WorkKindSwitch /> } : {})}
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
                          ×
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
                renderModelChip={atMenu.renderModelChip}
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
                send: { ariaLabel: "Create thread", disabled: !canSubmit, onSend: submit },
              },
            }}
          />
        </div>

        {props.mode === "chat" && (props.recentThreads?.length ?? 0) === 0 ? (
          <ChatStarterIdeas
            disabled={props.creating === true}
            onChoose={(idea) => {
              setPrompt(idea);
              textareaRef.current?.focus();
            }}
          />
        ) : null}
        {homeStartNode}
      </div>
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
 * The New coordinator draft's settings as one line under the composer, with
 * the defaults filled in, and Change… to edit them in the same dialog a
 * running coordinator's limits use, plus the workers' level.
 */
function CoordinatorDraftSettings(props: {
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
    <div aria-label="Coordinator settings" className="coordinator-draft-settings" role="group">
      <span className="oct-row-detail">{parts.join(" · ")}</span>
      <OctantButton onClick={() => setOpen(true)} size="sm" type="button" variant="link">
        Change…
      </OctantButton>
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
          <FolderOpen aria-hidden="true" size={12} />
          <span>{props.projectName}</span>
        </span>
      ) : null}
      {props.mode === "code" && props.branchName !== undefined ? (
        <span className="draft-thread__context-item">
          <GitBranch aria-hidden="true" size={12} />
          <span>{props.branchName}</span>
        </span>
      ) : null}
      {props.approvalLabel !== undefined ? (
        <span className="draft-thread__context-item">
          <ShieldCheck aria-hidden="true" size={12} />
          <span>{props.approvalLabel}</span>
        </span>
      ) : null}
    </div>
  );
}
