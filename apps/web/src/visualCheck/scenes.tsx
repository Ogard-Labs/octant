import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { ToolsOffStartContext, toolsOffGroups } from "../composer/toolsOffStart";
import {
  ComposerArtifactHostContext,
  type ComposerArtifactHost,
} from "../composer/artifactCommands";
import {
  createNewTaskDrafts,
  NewTaskDraftsContext,
  NewTaskDraftScopeContext,
  newThreadDraftScope,
} from "../composer/useNewTaskPrompt";
import { githubPullRequestUrl } from "../threadBoard/githubPullRequestUrl";
import { firstSelectableProviderSelection } from "../providers/firstSelectableProviderSelection";
import { ACCESS_LEVEL_RENDERERS } from "./accessLevelScenes";
import { ComputerUseOnLinuxScene } from "./computerUseScene";
import { ConnectionsMapScene } from "./connectionsMapScene";
import { CoordinatorPlacesScene, PLACE_PROJECTS } from "./coordinatorPlacesScene";
import { COORDINATOR_PROPOSAL_RENDERERS } from "./coordinatorProposalScenes";
import { THREAD_DIRECTION_RENDERERS } from "./threadDirectionScenes";
import { COORDINATOR_RENDERERS, VISUAL_PLAYBOOK_CLIENT } from "./coordinatorScenes";
import { MESSAGE_SENDER_RENDERERS } from "./messageSenderScenes";
import { SceneDictation } from "./sceneDictation";
import { THREAD_MESSAGE_RENDERERS } from "./threadMessageScenes";
import { HARNESS_RENDERERS } from "./harnessScenes";
import { REVIEW_FLOWS_RENDERERS } from "./reviewFlowsScenes";
import { REVIEW_RENDERERS } from "./reviewScenes";
import { WORKFLOW_PAGE_RENDERERS } from "./workflowPageScenes";
import { WORKFLOW_QUESTION_RENDERERS } from "./workflowQuestionScenes";
import { EMPTY_PAGE_RENDERERS } from "./emptyPageScenes";
import { FINISHED_THREAD_RENDERERS } from "./finishedThreadScenes";
import { FIRST_RUN_RENDERERS } from "./firstRunScenes";
import { DAY_PAGE_RENDERERS } from "./dayPageScenes";
import { AGENT_TOOL_RENDERERS } from "./agentToolScenes";
import { BROWSER_PANEL_RENDERERS } from "./browserPanelScenes";
import { THREAD_TOOL_RENDERERS } from "./threadToolScenes";
import { ZEN_RENDERERS } from "./zenScenes";
import { HOST_SETTINGS_RENDERERS } from "./hostSettingsScenes";
import { SavedNotesContext } from "../todos/savedNotes";
import { SAVED_NOTES } from "./savedNotesFixture";
import { MENU_RENDERERS } from "./menuScenes";
import { OFFICE_EDIT_RENDERERS } from "./officeEditScenes";
import { WORKFLOW_RUN_RENDERERS } from "./workflowRunScenes";
import { WORKFLOW_SHEET_RENDERERS } from "./workflowSheetScenes";
import { CANVAS_CHART_RENDERERS } from "./canvasChartScenes";
import { CANVAS_DECK_RENDERERS } from "./canvasDeckScenes";
import { CANVAS_LOOK_RENDERERS } from "./canvasLookScenes";
import { CANVAS_MAKING_RENDERERS } from "./canvasMakingScenes";
import { CANVAS_WHITEBOARD_RENDERERS } from "./canvasWhiteboardScenes";
import { CLOUD_DOCUMENT_RENDERERS } from "./cloudDocumentScenes";
import { DESIGN_STUDIO_RENDERERS } from "./designStudioScenes";
import { askRenderers } from "./askScenes";
import { composerRenderers } from "./composerScenes";
import { OctantConnectQuestionScene, OctantConnectScene } from "./octantConnectScene";
import { PhoneNotificationScene } from "./phoneNotificationScene";
import type { ComposerNoticeItem } from "../composer/ComposerNotice";
import { Monitor } from "../ui/icons";
import {
  browserFallbackNotice,
  ThreadNoticeProvider,
  useThreadNotices,
} from "../shell/threadNotices";
import { DEFAULT_THEME_SETTINGS, type ThemeSettings } from "@octant/contracts/theme";
import type { AutomationEventSourceChoice } from "@octant/contracts";
import { LOCAL_HOST_ID, type HostId, type HostIdentity } from "@octant/contracts/host";
import { decodePaneId, decodeWorkspaceLayoutNode } from "@octant/contracts/shell";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChildResultCards } from "../agents/ChildResultCards";
import { EnvironmentSubagents } from "../environment/EnvironmentSubagents";
import { TurnSubagentRows, ThreadSubagentsContext } from "../agents/threadSubagents";
import { AgentsCenter } from "../agents/AgentsCenter";
import { ArtifactDockList } from "../dockModules/ArtifactsModule";
import { AutomationCenter } from "../automation/AutomationCenter";
import { AutomationEventSourceStatus } from "../automation/AutomationEventSourceStatus";
import { RoutineEventFields } from "../automation/RoutineEventFields";
import { RoutineFileArrivalFields } from "../automation/RoutineFileArrivalFields";
import {
  initialRoutineScheduleState,
  type RoutineScheduleFormState,
} from "@octant/domain/routine-schedule-form";
import { CodeWhereControl } from "../checkout/composer/CodeWhereControl";
import { PermissionModePicker } from "../checkout/PermissionModePicker";
import {
  PullRequestActionsContext,
  type PullRequestActions,
} from "../checkout/PullRequestActionsMenu";
import { ComposerAttachButton } from "../composer/ComposerAttachButton";
import { ComposerMark } from "../composer/ComposerMark";
import type { ComposerSuggestionOffer } from "../composer/useComposerSuggestionInput";
import { ServerThreadPlace } from "../checkout/ServerThreadPlace";
import {
  ThreadComposer,
  type ComposerPendingHandoff,
  type ThreadComposerRow,
} from "../composer/ThreadComposer";
import { CheckoutEnvironment } from "../environment/CheckoutEnvironment";
import { LibraryView } from "../extensions/LibraryView";
import { buildLibrary } from "../extensions/libraryModel";
import { ComposerProjectSelector } from "../projects/ComposerProjectSelector";
import type { CoordinatorDraftChoices } from "../shell/CoordinatorOption";
import { DraftThreadWorkspace } from "../shell/DraftThreadWorkspace";
import { setEnvironmentCardHost } from "../shell/environmentCardHost";
import { NewThreadProjectList } from "../shell/NewThreadProjectList";
import { SettingsView } from "../shell/SettingsView";
import { SplitWorkspace } from "../shell/SplitWorkspace";
import { useWorkspaceSurfaceDrag } from "../shell/useWorkspaceTabDrag";
import { RailAccount } from "../shell/SidebarProfile";
import { OctantButton } from "../ui/base/OctantButton";
import { ShellFrame } from "../shell/ShellFrame";
import { ShellSidebar } from "../shell/ShellSidebar";
import type { SidebarThreadSearchModel } from "../shell/SidebarThreadSearch";
import { SidebarRail } from "../shell/SidebarRail";
import { WindowControls } from "../shell/WindowControls";
import {
  LinkedPullRequestsDialog,
  type PullRequestLinking,
} from "../environment/LinkedPullRequestsDialog";
import { ProjectSidebarSection } from "../projects/ProjectSidebarSection";
import { ProjectsDirectory } from "../projects/ProjectsDirectory";
import type { ThemeController } from "../theme/useThemeController";
import { PlanUsageProvider } from "../usage/PlanUsageContext";
import { PAGE_RENDERERS } from "./pageScenes";
import {
  CONNECT_CONTINUE,
  CONNECT_DELETE,
  MEASURED_SCENES,
  SCENE_LIST,
  SETTINGS_PAGE_SCENE,
  SETTINGS_PAGES,
  type SceneMeta,
} from "./sceneList";
import {
  agentRunClient,
  ARTIFACT_LISTING,
  automationCatalog,
  automationClient,
  heldFileRoutine,
  loadWebhookRoutineDeliveries,
  webhookRoutine,
  WEBHOOK_ROUTINE_SOURCE,
  CODE_PROJECT,
  CODE_SOURCES,
  CODE_TAB,
  CODE_LINKED_ISSUES,
  CHECKOUT_THREAD_PULL_REQUESTS,
  CODE_TOUCHED_ISSUES,
  CODE_TRACKER_PORTS,
  FIELD_NOTES,
  codeProjectClient,
  localUsageHistoryFixture,
  unpricedUsageHistoryFixture,
  modelPickerCatalog,
  modelPickerGroups,
  NOTES,
  OCTANT_SITE,
  PICKER_USAGE_ACCOUNTS,
  pickerUsageClient,
  planUsageClient,
  RAIL_ACCOUNTS,
  RAIL_USAGE_ACCOUNTS,
  railUsageClient,
  SIDEBAR_THREADS,
  STOREFRONT,
  codeSourceClient,
  pullRequestReviewClient,
  threadRoutinesClient,
  threadUsageClient,
  SUBAGENT_RESULT_DELIVERY,
  SUBAGENT_RESULT_ENTRY,
  SUBAGENT_ROW_ENTRIES,
  SUBAGENT_TRAY_ENTRIES,
  SUBAGENT_TURN_STARTED_AT,
  subagentsRead,
  USAGE_LEDGER,
  USAGE_LIMIT_ACCOUNTS,
  usageLimitsClient,
  VISUAL_NOW,
} from "./fixtures";
import { FolderProjectScene } from "./folderProjectScene";
import { DIRECTORY_PROJECTS } from "./projectPageFixtures";
import { ComposerInput } from "../composer/ComposerInput";
import type { OctantCommand } from "../palette/commandModel";
import { OctantCommandProvider } from "../palette/CommandRegistry";
import { AgentsModelSettingsContext } from "../providers/agentsModelSettings";
import { ComposerModelPicker } from "../providers/ComposerModelPicker";
import { requestThreadControl } from "../composer/threadControlNavigation";
import { approvalReason } from "../transcript/approvalReason";
import { PendingRequests } from "../transcript/PendingRequests";
import { ProviderApprovalPrompt } from "../transcript/ProviderApprovalPrompt";
import { TrackerReferenceProvider } from "../tracker/TrackerReferenceContext";
import type { TurnActivity } from "../transcript/turnActivity";
import { TurnActivityRows } from "../transcript/TurnActivityRows";
import { groundRenderers } from "./groundScenes";
import { turnHealthClient } from "./turnHealthFixture";
import { TurnDiagnosticsWorkspace } from "../usage/TurnDiagnosticsWorkspace";
import { SHELL_WINDOW_CONTROLS } from "./shellFixtures";
import { shellRenderers } from "./shellScenes";
import { splitRenderers } from "./splitScenes";
import { BusyHome, drawn, EmptyHome, QuietHome, SURFACE_RENDERERS } from "./surfaceScenes";
import { QuestionnaireCard } from "../transcript/QuestionnaireCard";

export interface VisualScene extends SceneMeta {
  /** Takes the theme the scene is drawn under, for a frame that opens a theme root of its own. */
  readonly render: (theme: ThemeSettings) => ReactNode;
  /**
   * The theme the scene is drawn under, made from the plain one every other
   * scene takes (no glass washes and no ground).
   */
  readonly theme?: (plain: ThemeSettings) => ThemeSettings;
  /**
   * The scene is the desktop app, opaque or with its Glass confirmed by the
   * host. Glass is drawn over a stand-in desktop where the native material
   * would show the person's own.
   */
  readonly desktop?: "opaque" | "glass";
  /**
   * Draws with a fixed sequence of random numbers, so a field that picks its
   * glyphs at random picks the same ones every run.
   */
  readonly seededRandom?: boolean;
  /** Resolves once what the scene draws after its first render (a picture, a canvas) is drawn. */
  readonly settled?: () => Promise<void>;
}

type SceneRenderer = Omit<VisualScene, Exclude<keyof SceneMeta, "id">>;

const noop = (): void => undefined;

/** The sidebar's search with nothing typed, as the window always hands it one. */
const IDLE_SEARCH: SidebarThreadSearchModel = {
  query: "",
  onQueryChange: noop,
  contentStatus: "idle",
  onOpen: noop,
  onShowAll: noop,
};

const PROJECT_ENTRIES = [
  {
    kind: "saved-project" as const,
    projectId: CODE_PROJECT.id,
    displayName: "Octant",
    rootPath: "/Users/example/Dev/Repos/octant",
  },
  {
    kind: "saved-project" as const,
    projectId: STOREFRONT.id,
    displayName: "Storefront",
    rootPath: "/Users/example/Dev/Repos/storefront",
  },
  {
    kind: "saved-project" as const,
    projectId: FIELD_NOTES.id,
    displayName: "Field notes",
    rootPath: "/Users/example/Documents/field-notes",
  },
  { kind: "default-folder" as const, rootPath: "/Users/example/Octant/Work" },
  { kind: "add-folder" as const },
];

const PROJECT_SELECTION = {
  projectId: CODE_PROJECT.id,
  displayName: "Octant",
};

function themeController(settings: ThemeSettings = DEFAULT_THEME_SETTINGS): ThemeController {
  return {
    status: "ready",
    settings,
    draft: settings,
    latest: () => settings,
    version: 1,
    error: undefined,
    hasDraftChanges: false,
    updateDraft: noop,
    applyPatch: async () => true,
    apply: async () => true,
    cancel: noop,
    reset: noop,
    importJson: () => ({ status: "refused" }),
    exportJson: () => undefined,
    exportTokens: () => undefined,
  };
}

function Pane(props: { readonly children: ReactNode; readonly padded?: boolean }) {
  return (
    <div
      className={
        props.padded === true
          ? "visual-check__pane visual-check__pane--padded"
          : "visual-check__pane"
      }
    >
      {props.children}
    </div>
  );
}

/** The Webhook source a spoke contributes, as the routine editor lists it. */
const WEBHOOK_SOURCE: AutomationEventSourceChoice = {
  integrationId: "octant.webhooks",
  sourceId: "endpoint",
  label: "Webhook",
  fields: [
    {
      id: "endpoint",
      label: "Endpoint",
      required: true,
      options: [{ value: "Cb1xQ3vT9kLmN2pR4sUw8y", label: "Repository events" }],
    },
    ...Array.from({ length: 32 }, (_, index) => ({
      id: `when-${index + 1}`,
      label: `Condition ${index + 1}`,
      required: false,
    })),
    {
      id: "fold-seconds",
      label: "Wait and start one run for all that come within (seconds, up to seven days)",
      required: false,
      placeholder: "60",
    },
    {
      id: "fold-by",
      label: "Group deliveries by this field",
      required: false,
      placeholder: "body.pull_request.number",
    },
    {
      id: "max-age-minutes",
      label: "Skip deliveries older than (minutes, up to seven days)",
      required: false,
      placeholder: "60",
    },
    {
      id: "replay-key",
      label: "Skip repeats for seven days, by this value",
      required: false,
      placeholder: "{{body.id}}",
    },
  ],
};

/** A webhook automation's event form, working; `asked` is a Save that stopped at its conditions. */
function WebhookConditionsScene(props: {
  readonly form: Partial<RoutineScheduleFormState>;
  readonly asked?: boolean;
}) {
  const [trigger, setTrigger] = useState(() =>
    initialRoutineScheduleState(undefined, {
      kind: "integration-event",
      integrationId: WEBHOOK_SOURCE.integrationId,
      sourceId: WEBHOOK_SOURCE.sourceId,
      sourceLabel: WEBHOOK_SOURCE.label,
      pollMinutes: "5",
      automaticStartLimit: "8",
      ...props.form,
    }),
  );
  const [saveAttempts, setSaveAttempts] = useState(0);
  useEffect(() => {
    if (props.asked === true) setSaveAttempts(1);
  }, [props.asked]);
  return (
    <Pane>
      <form className="automation-editor" aria-label="Webhook routine" noValidate>
        <div className="automation-editor__fields">
          <RoutineEventFields
            onChange={setTrigger}
            saveAttempts={saveAttempts}
            sources={[WEBHOOK_SOURCE]}
            trigger={trigger}
          />
        </div>
      </form>
    </Pane>
  );
}

function Stage(props: { readonly children: ReactNode }) {
  return <div className="visual-check__stage">{props.children}</div>;
}

/** The commands the `/` scene lists: two groups, so each shows its label. */
const SLASH_COMMANDS: ReadonlyArray<OctantCommand> = [
  { id: "thread:new", title: "New thread", group: "Actions", action: { kind: "run", run: noop } },
  {
    id: "workspace:new-todo",
    title: "New to-do",
    group: "Actions",
    action: { kind: "run", run: noop },
  },
  {
    id: "thread:search",
    title: "Search threads",
    group: "Actions",
    detail: "Find a thread by its title or messages",
    action: { kind: "run", run: noop },
  },
  { id: "destination:inbox", title: "Inbox", group: "Go to", action: { kind: "run", run: noop } },
  {
    id: "settings:open",
    title: "Settings",
    group: "Go to",
    detail: "General",
    action: { kind: "run", run: noop },
  },
];

/** The computers a new thread may start on, so the page names the one it will. */
const NEW_THREAD_HOSTS: ReadonlyArray<HostIdentity> = [
  {
    hostId: LOCAL_HOST_ID,
    displayName: "Studio",
    health: "healthy",
    capabilities: [THREAD_ROUTE.checkout],
  },
  {
    hostId: "00000000-0000-4000-8000-000000000631" as HostId,
    displayName: "Mac mini",
    health: "healthy",
    capabilities: [THREAD_ROUTE.checkout],
  },
];

/**
 * New thread as the window draws it, from its own component: the question with
 * the Project's name in it, the box, and under the box the computer, the
 * worktree and the branch, then Coordinator and the access level. With
 * `prompt`, that text waits in the box, as a row on Home hands it over. With
 * `coordinator`, its thread will hand work to others.
 */
function NewThreadScene(props: {
  readonly prompt?: string;
  readonly errorMessage?: string;
  readonly coordinator?: boolean;
}) {
  const groups = modelPickerGroups();
  const chosen = groups[0];
  const model = chosen?.sections[0]?.models[0]?.model.id;
  const [choices, setChoices] = useState<CoordinatorDraftChoices>({});
  return (
    <PlanUsageProvider client={planUsageClient()} instances={RAIL_ACCOUNTS}>
      <DraftThreadWorkspace
        branchName="feature/settings-setup-guides"
        hosts={NEW_THREAD_HOSTS}
        mode={THREAD_ROUTE.checkout}
        onCancel={noop}
        onCoordinate={noop}
        onCreateCheckoutThread={noop}
        onCreateThread={noop}
        onSelectHost={noop}
        onSelectProvider={noop}
        projectId={CODE_PROJECT.id}
        projectName="Octant"
        projects={props.coordinator === true ? PLACE_PROJECTS : [CODE_PROJECT]}
        providerGroups={groups}
        {...(chosen === undefined ? {} : { selectedProviderInstanceId: chosen.instance.id })}
        {...(model === undefined ? {} : { selectedModelId: model })}
        {...(props.prompt === undefined ? {} : { pendingPrompt: props.prompt })}
        {...(props.errorMessage === undefined ? {} : { errorMessage: props.errorMessage })}
        {...(props.coordinator === true
          ? {
              coordinator: {
                projectId: CODE_PROJECT.id,
                choices,
                onCancel: noop,
                onChoicesChange: setChoices,
              },
            }
          : {})}
      />
    </PlanUsageProvider>
  );
}

function FolderlessDraftScene(props: { readonly toolsOff?: boolean }) {
  const groups = modelPickerGroups();
  const [drafts] = useState(() => {
    const store = createNewTaskDrafts();
    if (props.toolsOff === true) {
      const selection = firstSelectableProviderSelection(toolsOffGroups(groups));
      store.writeToolsOff(
        newThreadDraftScope(THREAD_ROUTE.checkout),
        selection ? { selection } : {},
      );
    }
    return store;
  });
  return (
    <NewTaskDraftsContext.Provider value={drafts}>
      <NewTaskDraftScopeContext.Provider value={newThreadDraftScope(THREAD_ROUTE.checkout)}>
        <ToolsOffStartContext.Provider
          value={{ groups: toolsOffGroups(groups), onCreate: async () => false }}
        >
          <DraftThreadWorkspace
            codeScratchFolders
            mode={THREAD_ROUTE.checkout}
            projects={[CODE_PROJECT]}
            providerGroups={groups}
            onCancel={noop}
            onSelectProvider={noop}
            onCreateThread={noop}
            onCreateCheckoutThread={noop}
          />
        </ToolsOffStartContext.Provider>
      </NewTaskDraftScopeContext.Provider>
    </NewTaskDraftsContext.Provider>
  );
}

/**
 * New thread's list of Projects over the draft it opens from: the search
 * field, the current Project first and marked, each with its computer and
 * folder and its number, then No Project.
 */
function NewThreadProjectsScene() {
  return (
    <>
      <NewThreadScene />
      <NewThreadProjectList
        currentProjectId={CODE_PROJECT.id}
        offersNoProject
        onClose={noop}
        onPick={noop}
        projects={[
          {
            id: CODE_PROJECT.id,
            name: "Octant",
            location: "Local",
            folder: "/Users/example/Dev/Repos/octant",
          },
          {
            id: OCTANT_SITE.id,
            name: "octant-site",
            location: "Local",
            folder: "/Users/example/Dev/Repos/octant-site",
          },
          {
            id: NOTES.id,
            name: "Notes",
            location: "Local",
            folder: "/Users/example/Documents/Notes",
          },
        ]}
      />
    </>
  );
}

const DRAFT_PANE_ID = decodePaneId("00000000-0000-4000-8000-000000000621");
const DRAFT_LAYOUT = decodeWorkspaceLayoutNode({
  kind: "pane",
  nodeId: "00000000-0000-4000-8000-000000000622",
  paneId: String(DRAFT_PANE_ID),
  surface: {
    kind: "draft-thread",
    id: "00000000-0000-4000-8000-000000000623",
    mode: THREAD_ROUTE.checkout,
    title: "New thread",
    projectId: String(CODE_PROJECT.id),
  },
});

/**
 * A draft with its one tool: Environment's button at the end of the draft
 * pane's header, pressed by the scene, and its card saying where the thread
 * will start. A draft's pane holds no place for the card, so it floats where
 * the shell puts it, over the stage's top-right corner under the top row.
 */
function NewThreadEnvironmentScene() {
  const drag = useWorkspaceSurfaceDrag({ onDrop: noop });
  return (
    <div className="visual-check__pane visual-check__draft">
      <main className="workspace">
        <SplitWorkspace
          activePaneId={DRAFT_PANE_ID}
          contextLabel={CODE_PROJECT.name}
          drag={drag}
          layout={DRAFT_LAYOUT}
          mode={THREAD_ROUTE.checkout}
          onActivatePane={noop}
          onClearFocus={noop}
          onClosePane={noop}
          onCommitResize={noop}
          onFocus={noop}
          onPreviewResize={noop}
          onSplitPane={noop}
          renderSurface={() => <NewThreadScene />}
          showSinglePaneHeader={false}
          totalWorkspacePaneCount={1}
        />
      </main>
      <div className="visual-check__environment" ref={setEnvironmentCardHost} />
    </div>
  );
}

/** One finished turn's steps, settled: the read, the edit and the command it ran. */
const THREAD_TURN_ACTIVITY: TurnActivity = {
  reasoning: "",
  rows: [
    {
      kind: "tool",
      id: "call-read",
      toolName: "Read",
      state: "completed",
      summary: "apps/web/src/composer/ThreadComposer.tsx",
    },
    {
      kind: "tool",
      id: "call-edit",
      toolName: "Edit",
      state: "completed",
      summary: "apps/web/src/composer/ThreadComposer.tsx",
    },
    {
      kind: "tool",
      id: "call-test",
      toolName: "Bash",
      state: "running",
      summary: "bun test apps/web/src/composer",
    },
  ],
};

const THREAD_FINISHED_ACTIVITY: TurnActivity = {
  ...THREAD_TURN_ACTIVITY,
  rows: THREAD_TURN_ACTIVITY.rows.map((row) =>
    row.kind === "tool" ? { ...row, state: "completed" } : row,
  ),
};

/**
 * A thread as it reads over a ground: a message, a reply with the turn's steps,
 * the approval it waits on, and the composer, all in the thread's one column.
 * The transcript is drawn from its shared classes and parts, with no host
 * behind it, so the picture shows the plate behind the column and the ground
 * beside it rather than a live conversation.
 */
/**
 * A thread; with `modelPicker`, its composer strip also carries the model
 * picker, with `asks`, those cards stand in the stack above its composer
 * in place of the one approval, and with `prompt`, the composer holds it.
 */
/** A thread that holds one notice of its own, read the way the app's composer reads it. */
const NOTICE_THREAD_ID = "00000000-0000-4000-8000-000000000621";
const THREAD_NOTICE_SLOT = {
  held: new Map([
    [
      NOTICE_THREAD_ID,
      [
        {
          id: 1,
          ...browserFallbackNotice(noop),
        },
      ],
    ],
  ]),
  say: () => undefined,
  dismiss: () => undefined,
};

/**
 * Three things one composer has to say: the refusal is the one shown, and the
 * answers that grant access stand only in the popover.
 */
const COMPOSER_MESSAGES: ReadonlyArray<ComposerNoticeItem> = [
  {
    key: "attachment",
    tone: "danger",
    title: "Couldn't attach forecast.mov",
    text: "The model reads images and PDF files. Convert it, or choose a model that takes video.",
    onDismiss: noop,
  },
  {
    key: "sandbox",
    tone: "warning",
    title: "Blocked by sandbox",
    text: "The last command tried to write to ~/Library/Caches, outside this thread's folder.",
    more: (
      <>
        <OctantButton onClick={noop} size="sm" type="button" variant="secondary">
          Keep blocked
        </OctantButton>
        <OctantButton onClick={noop} size="sm" type="button" variant="secondary">
          Allow for this session
        </OctantButton>
      </>
    ),
    moreLabel: "Review",
  },
  {
    key: "account",
    tone: "neutral",
    text: "The next message goes to your second account.",
    onDismiss: noop,
  },
];

function ThreadNoticeScene() {
  const notices = useThreadNotices(NOTICE_THREAD_ID);
  return <ThreadScene notices={notices} />;
}

function ThreadScene(props: {
  readonly modelPicker?: boolean;
  /** A picker in place of the default one, for the picker's own scenes. */
  readonly picker?: ReactNode;
  readonly asks?: ReactNode;
  readonly prompt?: string;
  /** The reply's suggested next message, in the empty prompt. */
  readonly suggestion?: ComposerSuggestionOffer;
  /** The boundary the next message will cross. */
  readonly handoff?: ComposerPendingHandoff;
  /** What the composer holds above its prompt: an attachment strip. */
  readonly chips?: ReactNode;
  /** What the sent message carried under its words. */
  readonly sent?: ReactNode;
  /** What this thread said about itself, above its composer. */
  readonly notices?: ReadonlyArray<ComposerNoticeItem>;
  /** The server the thread runs on, leading its composer's row. */
  readonly place?: ReactNode;
  /** What the strip holds in place of the scene's own controls. */
  readonly strip?: Partial<ThreadComposerRow>;
  /** Many earlier turns, so the transcript is several windows long. */
  readonly long?: boolean;
  /** A few words each way, with nothing in it as wide as the column. */
  readonly brief?: boolean;
  /** The turn is over, so none of its calls runs. */
  readonly finished?: boolean;
}) {
  const brief = props.brief === true;
  return (
    <section aria-label="Thread conversation" className="checkout-workspace">
      <div className="checkout-workspace__conversation transcript-scroll">
        <div className="checkout-workspace__transcript thread-column">
          {props.long === true
            ? Array.from({ length: 24 }, (_, turn) => (
                <article className="checkout-workspace__message turn-agent" key={turn}>
                  <p>
                    Step {turn + 1}: read the composer, the draft store and the send path, ran the
                    focused tests, and noted what each one covers before changing anything.
                  </p>
                </article>
              ))
            : null}
          <article aria-label="Your message" className="checkout-workspace__message turn-user">
            <div className="bubble">
              <p>
                {brief
                  ? "Hello"
                  : "The composer loses focus after I send. Find the cause and fix it."}
              </p>
              {props.sent}
            </div>
          </article>
          <article className="checkout-workspace__message turn-agent">
            {brief ? null : (
              <TurnActivityRows
                activity={props.finished === true ? THREAD_FINISHED_ACTIVITY : THREAD_TURN_ACTIVITY}
                heldOn={props.asks === null ? undefined : "approval"}
                running={props.finished !== true}
              />
            )}
            <p>
              {brief
                ? "Hi. What are we making?"
                : "The editor was keyed by the draft revision, so every send remounted it and focus fell back to the page. It is now keyed by the thread, and focus returns to the editor once the send resolves."}
            </p>
          </article>
        </div>
      </div>
      <PendingRequests>
        {brief ? null : props.asks === undefined ? (
          <ProviderApprovalPrompt
            command="bun test apps/web/src/composer"
            kind="command"
            onAnswer={noop}
            onRememberForProject={noop}
            reason={approvalReason("ask-first")}
            summary="Run the composer tests?"
          />
        ) : (
          props.asks
        )}
      </PendingRequests>
      <ThreadComposer
        className="thread-composer checkout-workspace__composer thread-column"
        {...(props.chips === undefined ? {} : { chips: props.chips })}
        {...(props.handoff === undefined ? {} : { pendingHandoff: props.handoff })}
        presentation="follow-up"
        {...(props.place === undefined ? {} : { context: props.place })}
        input={
          <ComposerInput
            aria-label="Follow-up message"
            className="composer-input"
            onChange={noop}
            placeholder="Reply…"
            suggestion={props.suggestion}
            data-suggested={props.suggestion === undefined ? undefined : "true"}
            value={props.prompt ?? ""}
          />
        }
        notices={props.notices ?? []}
        row={{
          actions: { kind: "send", send: { ariaLabel: "Send", disabled: true } },
          access: <PermissionModePicker autoSupported onChange={noop} value="ask-first" />,
          ...(props.picker !== undefined
            ? { model: props.picker }
            : props.modelPicker === true
              ? { model: <ThreadModelPicker /> }
              : {}),
          ...props.strip,
        }}
      />
    </section>
  );
}

function ThreadModelPicker() {
  const groups = modelPickerGroups();
  const chosen = groups[0];
  return (
    <ComposerModelPicker
      groups={groups}
      onSelect={noop}
      selectedModelId={chosen?.sections[0]?.models[0]?.model.id}
      selectedProviderInstanceId={chosen?.instance.id}
    />
  );
}

/**
 * A prompt that uses every Markdown kind the composer draws as it is typed:
 * a heading, a list, a task, a quote, bold, italic, strike-through, inline
 * code and a fenced block in a language the editor colours.
 */
const MARKDOWN_PROMPT = [
  "## Fix the focus loss",
  "Keep the editor keyed by **thread**, not by *revision*; ~~remount~~ is gone.",
  "- Check `ThreadComposer`",
  "1. Send, then type",
  "- [x] Repro on a fresh thread",
  "> Focus returns once the send resolves.",
  "```ts",
  "const key = threadId;",
  "```",
].join("\n");

const CATALOG_PICKER_THREAD = "visual-model-picker";

/**
 * Opens the catalog picker the way a request from outside the composer does,
 * so the picture is of the frame as it opens, before any pointer moves.
 */
async function openCatalogPicker(): Promise<void> {
  requestThreadControl(CATALOG_PICKER_THREAD, "provider");
  const deadline = performance.now() + 10_000;
  while (document.querySelector(".composer-model-picker__menu") === null) {
    if (performance.now() > deadline) throw new Error("The model picker never opened.");
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

/**
 * The picker on a thread's composer whose account lists `count` models with
 * reasoning levels, the last one chosen at High. A short catalog fits its
 * rows, and seven open in the full frame with the chosen one in view.
 */
function CatalogModelPicker(props: { readonly count: number }) {
  const groups = modelPickerCatalog(props.count);
  const chosen = groups[0];
  const models = chosen?.sections.flatMap((section) => section.models) ?? [];
  return (
    <ComposerModelPicker
      groups={groups}
      threadId={CATALOG_PICKER_THREAD}
      modelOptionValues={{ effort: "high" }}
      onModelOptionChange={noop}
      onSelect={noop}
      selectedModelId={models.at(-1)?.model.id}
      selectedProviderInstanceId={chosen?.instance.id}
    />
  );
}

/**
 * The picker on a thread a person started while Settings lets a thread choose
 * its agents' model: the Agents row stands under the model's own settings and
 * names the one model this thread's agents run on, with its reasoning level.
 * The check opens the row's menu.
 */
function AgentsModelPicker() {
  const groups = modelPickerCatalog(3);
  const chosen = groups[0];
  const models = chosen?.sections.flatMap((section) => section.models) ?? [];
  const picked = models[0];
  return (
    <AgentsModelSettingsContext
      value={{ perThread: true, settings: "thread-model", rolesSetUp: true, builderSetUp: true }}
    >
      <ComposerModelPicker
        agentsChoice={{
          choice:
            chosen === undefined || picked === undefined
              ? undefined
              : {
                  kind: "model",
                  providerInstanceId: chosen.instance.id,
                  modelId: picked.model.id,
                  reasoning: "high",
                },
          onChange: noop,
        }}
        groups={groups}
        threadId={CATALOG_PICKER_THREAD}
        modelOptionValues={{ effort: "medium" }}
        onModelOptionChange={noop}
        onSelect={noop}
        selectedModelId={models.at(-1)?.model.id}
        selectedProviderInstanceId={chosen?.instance.id}
      />
    </AgentsModelSettingsContext>
  );
}

/**
 * The picker on a thread's composer over three Claude accounts' plan readings
 * and Codex, which reports none, so the names running out say what is left.
 * The account with room is chosen, and its window stands under its models.
 */
function UsageModelPicker() {
  const groups = modelPickerCatalog(7, PICKER_USAGE_ACCOUNTS);
  const roomy = PICKER_USAGE_ACCOUNTS[0];
  const chosen = groups.find(
    (group) => roomy !== undefined && String(group.instance.id) === String(roomy.id),
  );
  return (
    <PlanUsageProvider client={pickerUsageClient()} instances={PICKER_USAGE_ACCOUNTS}>
      <ComposerModelPicker
        groups={groups}
        threadId={CATALOG_PICKER_THREAD}
        modelOptionValues={{ effort: "high" }}
        onModelOptionChange={noop}
        onSelect={noop}
        selectedModelId={chosen?.sections[0]?.models[0]?.model.id}
        selectedProviderInstanceId={chosen?.instance.id}
      />
    </PlanUsageProvider>
  );
}

/** The Environment section beside that thread, from the side panel's fixtures. */
function ThreadEnvironmentScene() {
  return (
    <CheckoutEnvironment
      active
      automationClient={threadRoutinesClient()}
      environmentOpen
      onExecute={async () => undefined}
      onOpenRoutine={noop}
      onOpenUsageDashboard={noop}
      project={CODE_PROJECT}
      projectClient={codeProjectClient()}
      tab={CODE_TAB}
      threadMove={{ hostName: "Studio", isThisComputer: true }}
      usageDashboardClient={threadUsageClient()}
    >
      {null}
    </CheckoutEnvironment>
  );
}

const PROFILE = { ...defaultShellSettings().userProfile, displayName: "Ada Lovelace" };

/** The rail a hidden sidebar leaves, with the places the app gives it. */
function RailScene() {
  return (
    <PlanUsageProvider client={planUsageClient()} instances={RAIL_ACCOUNTS}>
      <div className="visual-check__rail">
        <SidebarRail
          account={<RailAccount onOpenNavigator={noop} onOpenSettings={noop} profile={PROFILE} />}
          destinations={[
            { id: "inbox", label: "Inbox", onSelect: noop, active: false, count: 3 },
            { id: "thread-board", label: "Board", onSelect: noop, active: false },
            { id: "todos", label: "Notebook", onSelect: noop, active: false, count: 2 },
            { id: "pull-requests", label: "Pull requests", onSelect: noop, active: false },
          ]}
          home={{ onOpen: noop, active: true }}
          navigator={{
            activity: { asks: 2, replying: false, failed: false, unread: false },
            onToggle: noop,
            open: false,
          }}
          onOpenProjects={noop}
          onOpenSettings={noop}
          pinnedProjects={[
            {
              id: String(CODE_PROJECT.id),
              name: "Octant",
              active: true,
              state: "asks",
              onOpen: noop,
            },
            {
              id: String(STOREFRONT.id),
              name: "Storefront",
              active: false,
              state: "working",
              onOpen: noop,
            },
          ]}
          placement="collapsed"
          projects={[
            {
              id: String(FIELD_NOTES.id),
              name: "Field notes",
              active: false,
              state: "done",
              onOpen: noop,
            },
          ]}
        />
      </div>
    </PlanUsageProvider>
  );
}

/**
 * The rail's foot in each way plan usage can show, side by side: the ring
 * round the face in Codex's hue (its account is the nearer its limit), the
 * Usage button above the face, and neither.
 */
function RailUsageScene() {
  return (
    <PlanUsageProvider client={railUsageClient()} instances={RAIL_USAGE_ACCOUNTS}>
      <div className="visual-check__rail-feet">
        {(["ring", "button", "hidden"] as const).map((presentation) => (
          <div
            className="visual-check__rail"
            data-usage-presentation={presentation}
            key={presentation}
          >
            <SidebarRail
              account={
                <RailAccount
                  onOpenNavigator={noop}
                  onOpenSettings={noop}
                  profile={PROFILE}
                  usagePresentation={presentation}
                />
              }
              destinations={[]}
              home={{ onOpen: noop, active: true }}
              onOpenSettings={noop}
              placement="collapsed"
              projects={[]}
            />
          </div>
        ))}
      </div>
    </PlanUsageProvider>
  );
}

/**
 * The rail beside the open sidebar, as the window draws them: plan usage and
 * the person's face at the rail's foot, Working, Snoozed and Settled at the sidebar's.
 */
function RailBesideScene() {
  const actions = {
    "new-thread": noop,
    inbox: noop,
    "thread-board": noop,
    "pull-requests": noop,
    projects: noop,
    plugins: noop,
  };
  return (
    <PlanUsageProvider client={planUsageClient()} instances={RAIL_ACCOUNTS}>
      <ShellFrame
        chrome={<header className="window-chrome" />}
        contextSidebarWidth={360}
        material="opaque"
        onCommitSidebarWidth={noop}
        onPreviewSidebarWidth={noop}
        sidebar={
          <ShellSidebar
            navigation={{ actions }}
            inboxCount={12}
            onAddFolder={noop}
            onOpenArchive={noop}
            onOpenNavigator={noop}
            onOpenSettings={noop}
            projectSection={
              <ProjectSidebarSection
                activityMode={THREAD_ROUTE.checkout}
                archivedProjects={[]}
                availabilityByProject={new Map()}
                now={new Date(VISUAL_NOW)}
                onArchive={noop}
                onMove={noop}
                onProjectOpen={noop}
                onReorder={noop}
                onRestore={noop}
                onSelectThread={noop}
                projects={[CODE_PROJECT]}
                projectViewsEnabled
                projectViewsMode={THREAD_ROUTE.checkout}
                threads={SIDEBAR_THREADS}
              />
            }
            railBeside
            settings={{
              ...defaultShellSettings(),
              userProfile: PROFILE,
              sidebarDestinations: {
                order: [],
                visibility: [{ id: "board", visibility: "shown" }],
              },
            }}
            settingsShortcut="⌘,"
            threadSearch={IDLE_SEARCH}
          />
        }
        sidebarRailBeside
        sidebarResizable={false}
        sidebarWidth={280}
        wideContextOpen={false}
        windowControls={<WindowControls {...SHELL_WINDOW_CONTROLS} />}
        workspace={<main className="workspace-layer" />}
      />
    </PlanUsageProvider>
  );
}

/** A composer's artifact host that names no artifact and opens nothing. */
const SCENE_ARTIFACT_HOST: ComposerArtifactHost = {
  newest: async () => undefined,
  open: () => undefined,
};

/** Puts the caret after the composer's text once the box holds it, as a person's is. */
async function caretAfterComposerText(text: string): Promise<void> {
  const deadline = performance.now() + 10_000;
  let input = document.querySelector<HTMLElement>(".composer-input");
  while (input?.textContent !== text) {
    if (performance.now() > deadline) throw new Error(`The composer never held ${text}.`);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    input = document.querySelector<HTMLElement>(".composer-input");
  }
  input.focus();
  const caret = document.createRange();
  caret.selectNodeContents(input);
  caret.collapse(false);
  window.getSelection()?.removeAllRanges();
  window.getSelection()?.addRange(caret);
}

/** Opens the plus menu's Draft rows, once the drafts have loaded and put them there. */
async function openDraftMenu(): Promise<void> {
  const plus = '[aria-label="Add attachment or thread action"]';
  const draftRow = '[role="menuitem"][aria-haspopup="menu"]';
  await drawn(plus)();
  if (document.querySelector('[role="menu"]') === null) {
    document.querySelector<HTMLElement>(plus)?.click();
  }
  await drawn(draftRow)();
  const row = document.querySelector<HTMLElement>(draftRow);
  if (row?.hasAttribute("data-popup-open") === false) {
    row?.focus();
    row?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  }
  await drawn(`${draftRow}[data-popup-open]`)();
}

/** The Project's other pull requests, for the one a person links by hand; GitHub answers no read. */
const SCENE_PULL_REQUEST_LINKING: PullRequestLinking = {
  projectId: CODE_PROJECT.id,
  repository: "octant-labs/octant",
  host: "github.com",
  client: {
    queryProjectPullRequests: async () =>
      ({
        rows: [
          [51, "Remember the width of the side panel", "kim-larsen", "open"],
          [50, "Say when a server last answered", "sam-ito", "open"],
          [48, "Move the usage rings into the rail and keep their order", "ada", "draft"],
          [47, "Shorter names in the branch menu", "kim-larsen", "open"],
          [43, "Close a tab with the middle button", "ada", "open"],
          [41, "Read long logs without a pause", "sam-ito", "open"],
          [38, "Keep the caret in view while a list grows", "ada", "open"],
          [36, "Sort Projects by last use", "kim-larsen", "open"],
        ].map(([number, title, author, state]) => ({
          projectId: CODE_PROJECT.id,
          repositoryOwner: "octant-labs",
          repositoryName: "octant",
          number,
          title,
          author,
          state: "open",
          draft: state === "draft",
          headBranch: `feature/${String(number)}`,
        })),
      }) as never,
    refreshProjectPullRequestDetail: async () =>
      ({ detail: { state: "unavailable" }, freshness: { status: "stale" } }) as never,
  },
  onLink: async () => undefined,
  onUnlink: async () => undefined,
};

const RENDERERS: ReadonlyArray<SceneRenderer> = [
  ...ACCESS_LEVEL_RENDERERS,
  {
    id: "qa-paired-devices-confirm",
    render: () => ACCESS_LEVEL_RENDERERS.find((r) => r.id === "qa-paired-devices")?.render(),
  },
  { id: "new-thread", render: () => <NewThreadScene /> },
  { id: "new-thread-coordinator", render: () => <NewThreadScene coordinator /> },
  { id: "new-thread-no-project", render: () => <FolderlessDraftScene /> },
  { id: "new-thread-tools-off", render: () => <FolderlessDraftScene toolsOff /> },
  { id: "new-thread-projects", render: () => <NewThreadProjectsScene /> },
  { id: "new-thread-environment", render: () => <NewThreadEnvironmentScene /> },
  { id: "new-thread-model-picker", render: () => <NewThreadScene /> },
  {
    id: "thread-model-picker-three",
    render: () => <ThreadScene picker={<CatalogModelPicker count={3} />} />,
    settled: openCatalogPicker,
  },
  {
    id: "thread-model-picker-seven",
    render: () => <ThreadScene picker={<CatalogModelPicker count={7} />} />,
    settled: openCatalogPicker,
  },
  {
    id: "thread-model-picker-usage",
    render: () => <ThreadScene picker={<UsageModelPicker />} />,
    settled: openCatalogPicker,
  },
  {
    id: "thread-model-picker-agents",
    render: () => <ThreadScene picker={<AgentsModelPicker />} />,
    settled: openCatalogPicker,
  },
  {
    id: "new-thread-commands",
    render: () => (
      <OctantCommandProvider commands={SLASH_COMMANDS}>
        <NewThreadScene prompt="/" />
      </OctantCommandProvider>
    ),
    // The caret goes after the "/" once it is in the box, where a person who
    // typed it has theirs; the scene's press then opens the command menu.
    settled: () => caretAfterComposerText("/"),
  },
  {
    // Octant's artifact commands in the same menu, narrowed by "/de" to the
    // deck and the design.
    id: "new-thread-artifact-commands",
    render: () => (
      <OctantCommandProvider commands={SLASH_COMMANDS}>
        <ComposerArtifactHostContext value={SCENE_ARTIFACT_HOST}>
          <NewThreadScene prompt="/de" />
        </ComposerArtifactHostContext>
      </OctantCommandProvider>
    ),
    settled: () => caretAfterComposerText("/de"),
  },
  {
    // The person's saved prompts under the commands a bare "/" lists.
    id: "new-thread-prompts",
    render: () => (
      <SavedNotesContext value={SAVED_NOTES}>
        <ComposerArtifactHostContext value={SCENE_ARTIFACT_HOST}>
          <NewThreadScene prompt="/" />
        </ComposerArtifactHostContext>
      </SavedNotesContext>
    ),
    settled: () => caretAfterComposerText("/"),
  },
  {
    // What the plus menu does with the words written now, Save as prompt among it.
    id: "new-thread-draft-menu",
    render: () => (
      <SavedNotesContext value={SAVED_NOTES}>
        <NewThreadScene prompt="Review this branch as a careful reader." />
      </SavedNotesContext>
    ),
    settled: openDraftMenu,
  },
  {
    // The side panel is the dock's Environment tool. The panel renders in place
    // when no dock host exists, so it is drawn on its own in a dock-width pane.
    id: "code-side-panel",
    render: () => {
      const pullRequestActions: PullRequestActions = {
        activeMode: THREAD_ROUTE.checkout,
        openInSidePanel: noop,
        openAsTab: noop,
        openInBrowser: noop,
        openInSystemBrowser: noop,
        copyLink: noop,
        addressOf: (identity) => githubPullRequestUrl(identity, "github.com"),
      };
      return (
        <Pane>
          <div style={{ width: 320 }}>
            <TrackerReferenceProvider ports={CODE_TRACKER_PORTS}>
              <PullRequestActionsContext.Provider value={pullRequestActions}>
                <ThreadSubagentsContext value={subagentsRead(SUBAGENT_TRAY_ENTRIES)}>
                  <CheckoutEnvironment
                    active
                    agentRunClient={SCENE_SUBAGENTS_CLIENT}
                    automationClient={threadRoutinesClient()}
                    environmentOpen
                    onExecute={async () => undefined}
                    onOpenAgents={noop}
                    onOpenChanges={noop}
                    onOpenGit={noop}
                    onOpenPullRequests={noop}
                    onOpenRoutine={noop}
                    onOpenThreadPullRequest={noop}
                    onOpenUsageDashboard={noop}
                    onCreatePullRequest={noop}
                    project={CODE_PROJECT}
                    projectClient={codeProjectClient()}
                    pullRequestReviewClient={pullRequestReviewClient()}
                    sourceClient={codeSourceClient()}
                    sources={CODE_SOURCES}
                    tab={CODE_TAB}
                    threadMove={{ hostName: "Studio", isThisComputer: true }}
                    linkedIssues={CODE_LINKED_ISSUES}
                    onLinkIssue={async () => undefined}
                    onOpenThreadPage={noop}
                    onUnlinkIssue={async () => undefined}
                    threadIssues={CODE_TOUCHED_ISSUES}
                    threadPullRequests={CHECKOUT_THREAD_PULL_REQUESTS}
                    usageDashboardClient={threadUsageClient()}
                  >
                    {null}
                  </CheckoutEnvironment>
                </ThreadSubagentsContext>
              </PullRequestActionsContext.Provider>
            </TrackerReferenceProvider>
          </div>
        </Pane>
      );
    },
  },
  {
    // Linking a pull request to a thread by hand: what it lists, and the
    // Project's others under the field.
    id: "code-link-pull-request",
    render: () => (
      <LinkedPullRequestsDialog
        linking={SCENE_PULL_REQUEST_LINKING}
        listed={(CHECKOUT_THREAD_PULL_REQUESTS?.items ?? []).slice(0, 2)}
        onClose={noop}
      />
    ),
  },
  {
    id: "settings-appearance",
    render: () => (
      <SettingsView
        glassOffNote="Glass is off because macOS Reduce transparency is on."
        initialDeepLink={{ section: "appearance" }}
        nativeBoundsAvailable
        onResetLayout={noop}
        onResetNativeBounds={noop}
        onSearchChange={noop}
        onSettingsChange={noop}
        search=""
        settings={defaultShellSettings()}
        sidebarVibrancySupported
        themeController={themeController()}
      />
    ),
  },
  {
    id: "settings-disabled-switches",
    settled: async () => {
      // Centring through every ancestor also scrolled the window by half
      // the toolbar height, clipping the Settings heading in the rail.
      const options = { block: "center", container: "nearest" } as const;
      document
        .querySelector('[data-setting-id="next-message-suggestions-folder"]')
        ?.scrollIntoView(options);
    },
    render: () => (
      <SettingsView
        initialDeepLink={{ section: "threads", setting: "next-message-suggestions-folder" }}
        nativeBoundsAvailable
        onResetLayout={noop}
        onResetNativeBounds={noop}
        onSearchChange={noop}
        onSettingsChange={noop}
        search=""
        settings={{
          ...defaultShellSettings(),
          nextMessageSuggestions: {
            enabled: false,
            modes: [THREAD_ROUTE.text, THREAD_ROUTE.checkout],
          },
        }}
        sidebarVibrancySupported
        themeController={themeController()}
      />
    ),
  },
  {
    // One of Octant's own photographs in use: Background opens on the kind it
    // is of, and the theme cards show it in both schemes.
    id: "settings-background-picture",
    render: () => (
      <SettingsView
        glassOffNote="Glass is off because macOS Reduce transparency is on."
        initialDeepLink={{ section: "appearance", setting: "app-background" }}
        nativeBoundsAvailable
        onResetLayout={noop}
        onResetNativeBounds={noop}
        onSearchChange={noop}
        onSettingsChange={noop}
        search=""
        settings={defaultShellSettings()}
        sidebarVibrancySupported
        themeController={themeController({
          ...DEFAULT_THEME_SETTINGS,
          appBackground: {
            ...DEFAULT_THEME_SETTINGS.appBackground,
            kind: "builtin",
            presetId: "lofoten-night",
            effect: "none",
          },
        })}
      />
    ),
  },
  {
    // A drawn scene in use, with its Effect fold open.
    id: "settings-background-custom",
    render: () => (
      <SettingsView
        glassOffNote="Glass is off because macOS Reduce transparency is on."
        initialDeepLink={{ section: "appearance", setting: "app-background" }}
        nativeBoundsAvailable
        onResetLayout={noop}
        onResetNativeBounds={noop}
        onSearchChange={noop}
        onSettingsChange={noop}
        search=""
        settings={defaultShellSettings()}
        sidebarVibrancySupported
        themeController={themeController({
          ...DEFAULT_THEME_SETTINGS,
          appBackground: {
            ...DEFAULT_THEME_SETTINGS.appBackground,
            kind: "pixels",
            scene: "drift",
          },
        })}
      />
    ),
  },
  {
    id: "settings-workflows",
    render: () => (
      <SettingsView
        initialDeepLink={{ section: "experimental", setting: "workflows" }}
        nativeBoundsAvailable
        onResetLayout={noop}
        onResetNativeBounds={noop}
        onSearchChange={noop}
        onSettingsChange={noop}
        search=""
        settings={defaultShellSettings()}
        sidebarVibrancySupported
        themeController={themeController()}
      />
    ),
  },
  {
    id: "settings-workflow-limits",
    settled: async () => {
      const options = { block: "center", container: "nearest" } as const;
      const limit = document.querySelector('[data-setting-id="workflow-runs-active"]');
      if (!limit) throw new Error("Expected the workflow limits to be visible.");
      limit.scrollIntoView(options);
    },
    render: () => (
      <SettingsView
        initialDeepLink={{ section: "limits", setting: "workflow-runs-active" }}
        nativeBoundsAvailable
        onResetLayout={noop}
        onResetNativeBounds={noop}
        onSearchChange={noop}
        onSettingsChange={noop}
        search=""
        settings={{ ...defaultShellSettings(), workflowsEnabled: true }}
        sidebarVibrancySupported
        themeController={themeController()}
      />
    ),
  },
  {
    id: "settings-data",
    render: () => (
      <SettingsView
        hostControlClient={
          {
            status: async () => ({
              lastBackup: { at: "2026-08-17T21:30:00.000Z", byteLength: 48_234_496 },
            }),
            readDataMap: async () => {
              throw new Error("This computer's data map is unreachable.");
            },
            readThreadRetention: async () => ({ windows: [], tombstones: [] }),
          } as never
        }
        initialDeepLink={{ section: "data" }}
        nativeBoundsAvailable
        onResetLayout={noop}
        onResetNativeBounds={noop}
        onSearchChange={noop}
        onSettingsChange={noop}
        search=""
        settings={defaultShellSettings()}
        sidebarVibrancySupported
        themeController={themeController()}
      />
    ),
  },
  ...HOST_SETTINGS_RENDERERS,
  { id: "settings-connections-map", render: () => <ConnectionsMapScene /> },
  { id: "settings-connections-map-details", render: () => <ConnectionsMapScene /> },
  {
    id: "settings-phone-notifications",
    render: () => <PhoneNotificationScene sender="service" />,
  },
  {
    id: "settings-phone-notifications-own-keys",
    render: () => <PhoneNotificationScene sender="own-keys" />,
  },
  { id: "settings-computer-use-linux", render: () => <ComputerUseOnLinuxScene enabled /> },
  {
    id: "settings-computer-use-linux-off",
    render: () => <ComputerUseOnLinuxScene enabled={false} />,
  },
  { id: "settings-octant-connect", render: () => <OctantConnectScene /> },
  {
    id: "settings-octant-connect-list",
    render: () => <OctantConnectScene />,
    settled: drawn('[data-setting-id^="connect-entry-00000003"]'),
  },
  { id: "octant-connect-question", render: () => <OctantConnectQuestionScene /> },
  {
    id: "octant-connect-accept",
    render: () => <OctantConnectQuestionScene />,
    // The notice comes with the host's first answer, and the scene presses a button on it.
    settled: drawn(".toast__actions button"),
  },
  {
    id: "settings-octant-connect-waiting",
    render: () => <OctantConnectScene state="waiting" />,
  },
  {
    id: "octant-connect-started-over",
    render: () => <OctantConnectQuestionScene state="started-over" />,
  },
  {
    id: "settings-octant-connect-sign-in",
    render: () => <OctantConnectScene state="ended" />,
    settled: drawn(CONNECT_CONTINUE),
  },
  {
    id: "settings-octant-connect-signed-out",
    render: () => <OctantConnectScene state="signed-out" />,
    settled: drawn('[data-setting-id="connect-address"]'),
  },
  {
    id: "settings-octant-connect-terms",
    render: () => <OctantConnectScene state="leaving" />,
    settled: drawn('[data-setting-id="connect-terms"]'),
  },
  {
    id: "octant-connect-terms",
    render: () => <OctantConnectQuestionScene state="leaving" />,
  },
  {
    id: "settings-octant-connect-delete",
    render: () => <OctantConnectScene state="leaving" />,
    settled: drawn(CONNECT_DELETE),
  },
  {
    id: "settings-sign-in-check",
    render: () => <OctantConnectScene state="signing-in" />,
    settled: drawn('[aria-label="Incoming sign-in requests"] button'),
  },
  {
    id: "settings-sync-connect",
    render: () => <OctantConnectScene state="syncing" />,
    settled: drawn('[data-setting-id="sync-connect-code"] button'),
  },
  {
    id: "settings-sync-connect-code",
    render: () => <OctantConnectScene state="syncing" />,
    settled: drawn('[data-setting-id="sync-connect-code"] button'),
  },
  {
    id: "settings-sync-connect-turn-on",
    render: () => <OctantConnectScene state="not-syncing" />,
    settled: drawn('[data-setting-id="sync-connect"] [role="switch"]'),
  },
  {
    id: "settings-sync-connect-room",
    render: () => <OctantConnectScene state="nearly-full" />,
    settled: drawn('[data-setting-id="sync-connect-space"] button'),
  },
  {
    id: "settings-sync-connect-room-delete",
    render: () => <OctantConnectScene state="nearly-full" />,
    settled: async () => {
      const opens = '[data-setting-id="sync-connect-space"] button';
      await drawn(opens)();
      document.querySelector<HTMLElement>(opens)?.click();
      await drawn(".connect-room__list button")();
    },
  },
  {
    id: "octant-connect-room",
    render: () => <OctantConnectQuestionScene state="nearly-full" />,
  },
  {
    id: "settings-usage",
    render: () => (
      <PlanUsageProvider client={planUsageClient()} instances={RAIL_ACCOUNTS.slice(0, 1)}>
        <SettingsView
          initialDeepLink={{ section: "usage" }}
          nativeBoundsAvailable
          onResetLayout={noop}
          onResetNativeBounds={noop}
          onSearchChange={noop}
          onSettingsChange={noop}
          search=""
          settings={defaultShellSettings()}
          sidebarVibrancySupported
          usageClient={
            {
              query: async () => USAGE_LEDGER,
              export: noop,
              reset: noop,
              retain: noop,
            } as never
          }
        />
      </PlanUsageProvider>
    ),
  },
  {
    id: "settings-usage-health",
    render: () => (
      <div className="visual-check__pane settings-view">
        <div className="settings-view__content">
          <div className="settings-view__content-inner">
            <div className="settings-usage-stack">
              <TurnDiagnosticsWorkspace
                client={turnHealthClient}
                embedded
                now={() => Date.parse(VISUAL_NOW)}
                onOpenSubject={noop}
                timeZone="UTC"
              />
            </div>
          </div>
        </div>
      </div>
    ),
  },
  {
    id: "settings-usage-history",
    render: () => (
      <SettingsView
        initialDeepLink={{ section: "usage" }}
        localUsageHistoryClient={{ load: async () => localUsageHistoryFixture() }}
        providerController={{ instances: USAGE_LIMIT_ACCOUNTS } as never}
        providerUsageLimitsClient={usageLimitsClient()}
        nativeBoundsAvailable
        onResetLayout={noop}
        onResetNativeBounds={noop}
        onSearchChange={noop}
        onSettingsChange={noop}
        search=""
        settings={defaultShellSettings()}
        sidebarVibrancySupported
        usageClient={
          {
            query: async () => USAGE_LEDGER,
            export: noop,
            reset: noop,
            retain: noop,
          } as never
        }
      />
    ),
  },
  {
    id: "connector-library",
    render: () => (
      <div className="visual-check__pane settings-view">
        <div className="settings-view__content">
          <div className="settings-view__content-inner">
            <LibraryView
              disabled={false}
              items={buildLibrary({ snapshot: undefined })}
              onOpen={noop}
              onPluginDesired={noop}
              onTrust={noop}
            />
          </div>
        </div>
      </div>
    ),
  },
  {
    id: "settings-instructions-empty",
    render: () => (
      <SettingsView
        initialDeepLink={{ section: "instructions" }}
        nativeBoundsAvailable
        octantInstructionsClient={
          {
            read: async () => ({
              kind: "octant-instructions",
              instructions: "",
              orchestration: "",
              version: 0,
              orchestrationVersion: 0,
              canChange: true,
            }),
          } as never
        }
        onResetLayout={noop}
        onResetNativeBounds={noop}
        onSearchChange={noop}
        onSettingsChange={noop}
        search=""
        settings={defaultShellSettings()}
        sidebarVibrancySupported
      />
    ),
  },
  {
    id: "settings-web-search",
    render: () => (
      <SettingsView
        hostControlClient={{ readWebSearch: async () => WEB_SEARCH } as never}
        initialDeepLink={{ section: "integrations" }}
        nativeBoundsAvailable
        onResetLayout={noop}
        onResetNativeBounds={noop}
        onSearchChange={noop}
        onSettingsChange={noop}
        search=""
        settings={defaultShellSettings()}
        sidebarVibrancySupported
      />
    ),
  },
  {
    id: "settings-secret-stores-unavailable",
    render: () => (
      <SettingsView
        initialDeepLink={{ section: "secret-stores" }}
        nativeBoundsAvailable
        onResetLayout={noop}
        onResetNativeBounds={noop}
        onSearchChange={noop}
        onSettingsChange={noop}
        search=""
        secretStoresClient={
          {
            read: async () => ({ kind: "secret-stores-view", brokerAvailable: false, stores: [] }),
            execute: async () => ({ kind: "secret-stores-aws-cli-key", reference: null }),
          } as never
        }
        settings={defaultShellSettings()}
        sidebarVibrancySupported
      />
    ),
  },
  {
    id: "settings-usage-unpriced",
    render: () => (
      <SettingsView
        initialDeepLink={{ section: "usage" }}
        localUsageHistoryClient={{ load: async () => unpricedUsageHistoryFixture() }}
        providerController={{ instances: USAGE_LIMIT_ACCOUNTS } as never}
        providerUsageLimitsClient={usageLimitsClient()}
        nativeBoundsAvailable
        onResetLayout={noop}
        onResetNativeBounds={noop}
        onSearchChange={noop}
        onSettingsChange={noop}
        search=""
        settings={defaultShellSettings()}
        sidebarVibrancySupported
        usageClient={
          {
            query: async () => USAGE_LEDGER,
            export: noop,
            reset: noop,
            retain: noop,
          } as never
        }
      />
    ),
  },
  {
    id: "agents-table",
    render: () => (
      <Pane>
        <AgentsCenter client={agentRunClient()} />
      </Pane>
    ),
  },
  {
    id: "dock-artifacts",
    render: () => (
      <div className="visual-check__dock visual-check__dock--flexible tool-pane">
        <ArtifactDockList
          entries={ARTIFACT_LISTING.entries}
          observedAt={VISUAL_NOW}
          onOpen={noop}
        />
      </div>
    ),
  },
  {
    id: "dock-artifacts-tiled",
    render: () => (
      <div className="visual-check__dock visual-check__dock--tiled tool-pane">
        <ArtifactDockList
          entries={ARTIFACT_LISTING.entries}
          observedAt={VISUAL_NOW}
          onOpen={noop}
        />
      </div>
    ),
  },
  {
    id: "automations-table",
    render: () => (
      <Pane>
        <AutomationCenter
          catalog={automationCatalog()}
          client={automationClient()}
          displayTimeZone="UTC"
          localHostId="local"
          now={() => VISUAL_NOW}
        />
      </Pane>
    ),
  },
  {
    id: "automations-playbooks",
    render: () => {
      const baseCatalog = automationCatalog();
      const firstProjectId = String(baseCatalog.projects[0]?.projectId ?? "project-1");
      return (
        <Pane>
          <AutomationCenter
            catalog={{
              ...baseCatalog,
              coordinators: [
                {
                  hostId: "local",
                  projectId: firstProjectId,
                  projectName: "Docs Project",
                  threadId: "11111111-1111-4111-8111-111111111111",
                  title: "Release lead",
                },
                {
                  hostId: "local",
                  projectId: "22222222-2222-4222-8222-222222222222",
                  projectName: "Octant",
                  threadId: "22222222-2222-4222-8222-222222222222",
                  title: "Triage lead",
                },
              ],
            }}
            client={automationClient()}
            displayTimeZone="UTC"
            localHostId="local"
            now={() => VISUAL_NOW}
            playbooks={{
              serverUrl: "http://127.0.0.1:1",
              windowCapability: "visual-check",
              client: VISUAL_PLAYBOOK_CLIENT,
            }}
          />
        </Pane>
      );
    },
  },
  {
    id: "routine-webhook-conditions",
    render: () => (
      <WebhookConditionsScene
        form={{
          eventFilters: {
            endpoint: "Cb1xQ3vT9kLmN2pR4sUw8y",
            "when-1": "headers.x-github-event is pull_request",
            "when-2": "body.action is opened, reopened",
            "when-3": "body.pull_request.base.ref exists",
          },
        }}
      />
    ),
  },
  {
    // Save stopped at a condition without a value; the one under it was
    // written by a version of Octant that knows more tests than this one.
    id: "routine-webhook-condition-problems",
    render: () => (
      <WebhookConditionsScene
        asked
        form={{
          eventFilters: {
            endpoint: "Cb1xQ3vT9kLmN2pR4sUw8y",
            "when-1": "headers.x-github-event is pull_request",
            "when-3": "body.labels[0].name contains bug",
          },
          conditionEdits: {
            "when-2": { kind: "parts", field: "body.action", comparison: "is", value: "" },
            "when-4": {
              kind: "parts",
              field: "body.pull_request.title",
              comparison: "starts-with",
              value: "Fix, ",
            },
          },
        }}
      />
    ),
  },
  {
    // The file part of the form, for a Project whose runs get checkouts: the
    // case with the most to say before it is turned on.
    id: "routine-file-form",
    render: () => (
      <Pane>
        <form className="automation-editor" aria-label="File routine" noValidate>
          <div className="automation-editor__fields">
            <RoutineFileArrivalFields
              mode={THREAD_ROUTE.checkout}
              trigger={initialRoutineScheduleState(undefined, {
                kind: "file-arrival",
                fileDirectory: "Inbox",
                fileExtensions: "pdf, txt",
                fileExclusions: "processed",
                automaticStartLimit: "8",
              })}
              onChange={noop}
            />
          </div>
        </form>
      </Pane>
    ),
  },
  {
    // A webhook automation opened beside the list: its events, its recent
    // deliveries and what it is set to.
    id: "routine-webhook-detail",
    render: () => (
      <Pane>
        <AutomationCenter
          catalog={automationCatalog()}
          client={automationClient()}
          displayTimeZone="UTC"
          localHostId="local"
          now={() => VISUAL_NOW}
        />
      </Pane>
    ),
    settled: async () => {
      await drawn(".automation-row__open")();
      if (document.querySelector(".automation-detail") === null)
        document.querySelector<HTMLElement>(".automation-row__open")?.click();
      await drawn(".automation-detail .page-list .page-row")();
    },
  },
  {
    // A file automation opened the same way while it holds files for review.
    id: "routine-file-detail",
    render: () => (
      <Pane>
        <AutomationCenter
          catalog={automationCatalog()}
          client={automationClient(heldFileRoutine())}
          displayTimeZone="UTC"
          localHostId="local"
          now={() => VISUAL_NOW}
        />
      </Pane>
    ),
    settled: async () => {
      await drawn(".automation-row__open")();
      if (document.querySelector(".automation-detail") === null)
        document.querySelector<HTMLElement>(".automation-row__open")?.click();
      await drawn('.automation-detail [aria-label="File input"]')();
    },
  },
  {
    // The detail's recent deliveries with one opened: the request as the
    // spoke kept it, and the prompt its run received.
    id: "routine-webhook-delivery",
    render: () => (
      <Pane padded>
        <AutomationEventSourceStatus
          automation={webhookRoutine()}
          source={WEBHOOK_ROUTINE_SOURCE}
          webhookDeliveries={loadWebhookRoutineDeliveries}
          execute={async () => ({ kind: "unconfirmed" }) as never}
          refresh={noop}
        />
      </Pane>
    ),
  },
  {
    id: "projects-table",
    render: () => (
      <Pane>
        <ProjectsDirectory
          onAddProject={noop}
          onCloneRepositories={noop}
          onOpenProject={noop}
          projects={DIRECTORY_PROJECTS}
          railPins={{
            pinnedIds: new Set([String(CODE_PROJECT.id)]),
            pinnableIds: new Set(DIRECTORY_PROJECTS.map((project) => String(project.id))),
            onChange: noop,
          }}
          selectedProjectId={CODE_PROJECT.id}
          workByProject={
            new Map(
              DIRECTORY_PROJECTS.map((project, index) => [
                String(project.id),
                {
                  threads: 3 - index,
                  working: index === 0 ? 1 : 0,
                  needsYou: index === 1 ? 1 : 0,
                  lastActiveAt: `2026-08-1${String(8 - index)}T08:00:00.000Z`,
                },
              ]),
            )
          }
        />
      </Pane>
    ),
  },
  {
    id: "where-menu",
    render: () => (
      <Stage>
        {/* A long branch: the row's name once shrank under it and was drawn
            over the value beside it. */}
        <CodeWhereControl
          branch="feature/settings-setup-guides"
          onWorkspaceChange={noop}
          projectRoot="/Users/example/Dev/Repos/octant"
          remembered={{ value: "current-checkout", onChange: noop }}
          workspace="current-checkout"
          worktreeBranch="feature/issue-204"
        />
      </Stage>
    ),
  },
  {
    id: "project-picker",
    render: () => (
      <Stage>
        <ComposerProjectSelector
          entries={PROJECT_ENTRIES}
          onAddFolder={noop}
          onSelect={noop}
          selection={PROJECT_SELECTION}
        />
      </Stage>
    ),
  },
  {
    id: "mode-picker",
    render: () => (
      <Stage>
        <PermissionModePicker
          autoSupported
          onChange={noop}
          onStrictChange={noop}
          strict={false}
          value="ask-first"
        />
      </Stage>
    ),
  },
  { id: "rail", render: () => <RailScene /> },
  { id: "rail-beside", render: () => <RailBesideScene /> },
  { id: "rail-usage", render: () => <RailUsageScene /> },
  { id: "subagent-progress", render: () => <SubagentProgressScene /> },
  ...groundRenderers({
    start: () => <NewThreadScene />,
    home: (options) => (options.quiet ? <QuietHome /> : <BusyHome />),
    emptyHome: () => <EmptyHome />,
    thread: (options) => <ThreadScene modelPicker={options.modelPicker} />,
    environment: () => <ThreadEnvironmentScene />,
  }),
  ...shellRenderers(
    (window) => <ThreadScene brief={window.briefThread === true} />,
    () => (
      <SettingsView
        initialDeepLink={{ section: "sidebar" }}
        nativeBoundsAvailable
        onBack={noop}
        onResetLayout={noop}
        onResetNativeBounds={noop}
        onSearchChange={noop}
        onSettingsChange={noop}
        search=""
        settings={defaultShellSettings()}
        sidebarVibrancySupported
        themeController={themeController()}
      />
    ),
  ),
  {
    id: "thread-notice-count",
    render: () => <ThreadScene asks={null} notices={COMPOSER_MESSAGES} />,
  },
  {
    id: "thread-notice-popover",
    render: () => <ThreadScene asks={null} notices={COMPOSER_MESSAGES} />,
  },
  {
    id: "thread-dictation",
    render: () => (
      <ThreadScene
        asks={null}
        notices={COMPOSER_MESSAGES}
        prompt="Add a test for the case where"
        strip={{
          attach: <ComposerAttachButton onFileSelected={noop} />,
          dictate: <SceneDictation seconds={7} />,
        }}
      />
    ),
  },
  {
    id: "thread-dictation-silent",
    render: () => (
      <ThreadScene
        asks={null}
        notices={COMPOSER_MESSAGES}
        prompt="Add a test for the case where two people edit the same line at once, and keep the older one passing while you work on it"
        strip={{
          attach: <ComposerAttachButton onFileSelected={noop} />,
          dictate: <SceneDictation seconds={106} silent />,
        }}
      />
    ),
  },
  {
    id: "new-thread-notice",
    render: () => (
      <NewThreadScene errorMessage="That Project could not be selected. Choose it again before starting." />
    ),
  },
  {
    id: "thread-notice-composer",
    render: () => (
      <ThreadNoticeProvider value={THREAD_NOTICE_SLOT}>
        <ThreadNoticeScene />
      </ThreadNoticeProvider>
    ),
  },
  { id: "thread-composer-markdown", render: () => <ThreadScene prompt={MARKDOWN_PROMPT} /> },
  {
    id: "thread-composer-strip",
    render: () => (
      <ThreadScene
        asks={null}
        place={
          <ServerThreadPlace
            location="devbox:/home/build/service"
            onCreatePullRequest={noop}
            onOpenGit={noop}
          />
        }
        strip={{
          attach: <ComposerAttachButton onFileSelected={noop} />,
          extras: (
            <ComposerMark
              icon={<Monitor aria-hidden="true" size={16} />}
              label="Computer destination: Studio desktop. Go back to the default"
              name="Studio desktop"
              onPress={noop}
            />
          ),
          model: <CatalogModelPicker count={3} />,
          access: <PermissionModePicker autoSupported onChange={noop} value="full-access" />,
          actions: {
            kind: "send-or-stop",
            sending: true,
            send: { ariaLabel: "Queue follow-up", empty: true },
            stop: { ariaLabel: "Stop turn", onStop: noop },
          },
        }}
      />
    ),
  },
  { id: "questionnaire-card", render: () => <QuestionnaireCardScene /> },
  { id: "questionnaire-card-paged", render: () => <QuestionnaireCardPagedScene /> },
  ...askRenderers((asks, shape) => <ThreadScene asks={asks} long={shape?.long === true} />),
  ...SETTINGS_PAGES.map((section) => ({
    id: `${SETTINGS_PAGE_SCENE}${section}`,
    render: () => (
      <SettingsView
        githubIssuesReadAvailable={false}
        initialDeepLink={{ section }}
        linearIssuesRead={false}
        nativeBoundsAvailable
        onResetLayout={noop}
        onResetNativeBounds={noop}
        onSearchChange={noop}
        onSettingsChange={noop}
        search=""
        settings={defaultShellSettings()}
        sidebarVibrancySupported
        themeController={themeController()}
      />
    ),
  })),
  ...composerRenderers((parts) => <ThreadScene asks={null} {...parts} />),
  ...splitRenderers(({ running, ...parts }) => (
    <ThreadScene
      {...parts}
      picker={<CatalogModelPicker count={3} />}
      strip={{
        attach: <ComposerAttachButton onFileSelected={noop} />,
        ...(running === true
          ? {
              actions: {
                kind: "send-or-stop",
                sending: true,
                send: { ariaLabel: "Queue follow-up", empty: true },
                stop: { ariaLabel: "Stop turn", onStop: noop },
              },
            }
          : {}),
      }}
    />
  )),
  ...SURFACE_RENDERERS,
  ...PAGE_RENDERERS,
  ...COORDINATOR_RENDERERS,
  ...COORDINATOR_PROPOSAL_RENDERERS,
  ...THREAD_DIRECTION_RENDERERS,
  { id: "new-thread-coordinator-places", render: () => <NewThreadScene coordinator /> },
  { id: "coordinator-places", render: () => <CoordinatorPlacesScene spread /> },
  {
    id: "coordinator-places-refused",
    render: () => <CoordinatorPlacesScene refuses spread={false} />,
  },
  { id: "coordinator-places-home", render: () => <CoordinatorPlacesScene spread={false} /> },
  ...MESSAGE_SENDER_RENDERERS,
  ...THREAD_MESSAGE_RENDERERS,
  ...REVIEW_FLOWS_RENDERERS,
  ...HARNESS_RENDERERS,
  { id: "project-page-folder", render: () => <FolderProjectScene /> },
  { id: "project-page-folder-coordinator", render: () => <FolderProjectScene /> },
  ...WORKFLOW_RUN_RENDERERS,
  ...WORKFLOW_SHEET_RENDERERS,
  ...MENU_RENDERERS,
  ...DAY_PAGE_RENDERERS,
  ...THREAD_TOOL_RENDERERS,
  ...ZEN_RENDERERS,
  ...AGENT_TOOL_RENDERERS,
  ...BROWSER_PANEL_RENDERERS,
  ...CANVAS_LOOK_RENDERERS,
  ...CANVAS_DECK_RENDERERS,
  ...CANVAS_MAKING_RENDERERS,
  ...DESIGN_STUDIO_RENDERERS,
  ...CANVAS_WHITEBOARD_RENDERERS,
  ...CANVAS_CHART_RENDERERS,
  ...WORKFLOW_QUESTION_RENDERERS,
  ...FINISHED_THREAD_RENDERERS,
  ...EMPTY_PAGE_RENDERERS,
  ...FIRST_RUN_RENDERERS,
  ...REVIEW_RENDERERS,
  ...WORKFLOW_PAGE_RENDERERS,
  ...CLOUD_DOCUMENT_RENDERERS,
  ...OFFICE_EDIT_RENDERERS,
  // The rail with the pointer resting on Home: the compact tooltip beside the
  // face.
  { id: "tooltip-rail", render: () => <RailScene /> },
];

const SCENE_QUESTIONNAIRE = {
  allowComment: false,
  questions: [
    {
      id: "q0",
      header: "Layout",
      prompt: "How should the settings page be laid out?",
      selection: "single" as const,
      options: [
        {
          id: "o0",
          label: "Two columns",
          description: "Sections on the left, the chosen section's fields on the right.",
          recommended: true,
        },
        { id: "o1", label: "One long page", description: "Every section stacked in order." },
      ],
    },
    {
      id: "q1",
      header: "Checks",
      prompt: "Which checks should run before the pull request opens?",
      selection: "multiple" as const,
      options: [
        { id: "o0", label: "Lint", description: "Style and obvious mistakes." },
        { id: "o1", label: "Type check" },
        { id: "o2", label: "Unit tests", description: "The fast suite only." },
      ],
    },
    {
      id: "q2",
      header: "Approval",
      prompt: "Who signs off on the change?",
      selection: "single" as const,
      options: [
        { id: "o0", label: "Me" },
        { id: "o1", label: "The design lead" },
      ],
    },
  ],
};

/**
 * A way of answering the card remembers per device, written before the card
 * reads it so each picture shows the layout it names.
 */
function useQuestionnaireLayout(layout: "paged" | "all") {
  useState(() => {
    try {
      globalThis.localStorage.setItem("octant.questionnaire.layout.v1", layout);
    } catch {
      // A page with storage blocked draws the card's own default instead.
    }
    return layout;
  });
}

/** Clicks the option whose words start with `name`, as a person would. */
function clickChoice(root: HTMLElement, name: string) {
  [...root.querySelectorAll<HTMLElement>("[role='radio'], input[type='checkbox']")]
    .find((choice) => (choice.closest("label, button")?.textContent ?? "").startsWith(name))
    ?.click();
}

/**
 * The card an agent's several questions arrive in, every question at once: a
 * choice made, two checks ticked, and a written answer opened from the last
 * question's Other… row in place of its options, with Send kept at the card's
 * foot. The answers are entered through the page as a person would, since
 * the card keeps its draft to itself.
 */
function QuestionnaireCardScene() {
  useQuestionnaireLayout("all");
  // StrictMode runs the effect twice; a second pass would untick the checks.
  const entered = useRef(false);
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".questionnaire");
    if (root === null || entered.current) return;
    entered.current = true;
    clickChoice(root, "Two columns");
    clickChoice(root, "Lint");
    clickChoice(root, "Unit tests");
    root.querySelectorAll<HTMLButtonElement>(".questionnaire__opener")[2]?.click();
    requestAnimationFrame(() => {
      const written = root.querySelector<HTMLTextAreaElement>(".questionnaire__field textarea");
      const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      if (written === null || setValue === undefined) return;
      setValue.call(written, "Whoever reviews the design system that week");
      written.dispatchEvent(new Event("input", { bubbles: true }));
      written.blur();
      // Opening the field scrolled it into view; the picture starts at the top.
      root.querySelector(".questionnaire__body")?.scrollTo({ top: 0 });
    });
  }, []);
  return (
    <ThreadScene
      asks={
        <QuestionnaireCard
          onAnswer={noop}
          onDismiss={noop}
          prompt="Layout · Checks · Approval"
          questionnaire={SCENE_QUESTIONNAIRE}
        />
      }
    />
  );
}

/**
 * The same three questions one at a time: the first answered, its step dot
 * filled, with Back hidden on the first step and Next leading on.
 */
function QuestionnaireCardPagedScene() {
  useQuestionnaireLayout("paged");
  const entered = useRef(false);
  useEffect(() => {
    const root = document.querySelector<HTMLElement>(".questionnaire");
    if (root === null || entered.current) return;
    entered.current = true;
    clickChoice(root, "Two columns");
  }, []);
  return (
    <ThreadScene
      asks={
        <QuestionnaireCard
          onAnswer={noop}
          onDismiss={noop}
          prompt="Layout · Checks · Approval"
          questionnaire={SCENE_QUESTIONNAIRE}
        />
      }
    />
  );
}

const SCENE_SUBAGENTS_CLIENT = {} as Parameters<typeof EnvironmentSubagents>[0]["client"];

/**
 * How a thread shows its subagents: the rows under a turn, a finished child's
 * quiet result line, and Environment's Agents list with running and previous
 * agents. Run times are measured against the fixed clock the page runs on, so a
 * working child's time does not change between frames.
 */
function SubagentProgressScene() {
  return (
    <Pane padded>
      <ThreadSubagentsContext value={subagentsRead(SUBAGENT_ROW_ENTRIES)}>
        <div className="turn-activity__card">
          <TurnSubagentRows window={{ from: SUBAGENT_TURN_STARTED_AT }} />
        </div>
      </ThreadSubagentsContext>
      <ThreadSubagentsContext value={subagentsRead([SUBAGENT_RESULT_ENTRY])}>
        <ChildResultCards text={SUBAGENT_RESULT_DELIVERY} />
      </ThreadSubagentsContext>
      <ThreadSubagentsContext value={subagentsRead(SUBAGENT_TRAY_ENTRIES)}>
        {/* The card's own lists, whose insets put every value on one edge. */}
        <div className="thread-environment-dock">
          <div className="environment-list">
            <EnvironmentSubagents
              client={SCENE_SUBAGENTS_CLIENT}
              onOpenAgents={noop}
              threadId={String(CODE_TAB.threadId)}
            />
          </div>
        </div>
      </ThreadSubagentsContext>
    </Pane>
  );
}

/** Two search services of a person who keeps to the EU: one ready, one held back. */
const WEB_SEARCH = {
  source: "saved",
  settings: {
    policy: "eu-only",
    backends: [
      {
        id: "00000000-0000-4000-8000-0000000000b1",
        kind: "searxng",
        address: "https://search.example/",
        enabled: true,
        statesZdr: false,
        statesEuProcessing: true,
      },
      {
        id: "00000000-0000-4000-8000-0000000000b2",
        kind: "mojeek",
        enabled: true,
        statesZdr: true,
        statesEuProcessing: false,
      },
    ],
  },
  states: [
    { id: "00000000-0000-4000-8000-0000000000b1", state: { kind: "ready" } },
    {
      id: "00000000-0000-4000-8000-0000000000b2",
      state: { kind: "not-eligible", reason: "eu-processing-not-stated" },
    },
  ],
};

export const SCENES: ReadonlyArray<VisualScene> = [...SCENE_LIST, ...MEASURED_SCENES].map(
  (meta) => {
    const renderer = RENDERERS.find((candidate) => candidate.id === meta.id);
    if (renderer === undefined) throw new Error(`Scene ${meta.id} has no renderer.`);
    return { ...renderer, ...meta };
  },
);

export function sceneById(id: string): VisualScene | undefined {
  return SCENES.find((scene) => scene.id === id);
}
