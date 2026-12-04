import { ACCESS_LEVEL_RENDERERS } from "./accessLevelScenes";
import { DEFAULT_THEME_SETTINGS, type ThemeSettings } from "@octant/contracts/theme";
import type { ProjectId } from "@octant/contracts/projects";
import { decodeWindowId } from "@octant/contracts/shell";
import { defaultShellSettings, defaultWindowWorkspace } from "@octant/domain/shell-policy";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChildResultCards } from "../agents/ChildResultCards";
import { SubagentsTray } from "../agents/ComposerSubagentsTray";
import { TurnSubagentRows, ThreadSubagentsContext } from "../agents/threadSubagents";
import { AgentsCenter } from "../agents/AgentsCenter";
import { ArtifactLibraryView } from "../artifacts/ArtifactLibraryView";
import { ArtifactDockList } from "../dockModules/ArtifactsModule";
import { INITIAL_ARTIFACT_FILTERS } from "../artifacts/useArtifactLibrary";
import { AutomationCenter } from "../automation/AutomationCenter";
import { CodeWhereControl } from "../code/composer/CodeWhereControl";
import { PermissionModePicker } from "../code/PermissionModePicker";
import { ComposerStartTray } from "../composer/ComposerStartTray";
import { ThreadComposer } from "../composer/ThreadComposer";
import { StartSuggestionChip } from "../composer/StartSuggestionChip";
import { WelcomeHeading } from "../composer/WelcomeHeading";
import { CodeThreadEnvironment } from "../environment/CodeThreadEnvironment";
import { ComposerProjectSelector } from "../projects/ComposerProjectSelector";
import { HomeStart } from "../shell/HomeStart";
import { NewThreadFoot } from "../shell/NewThreadFoot";
import { SettingsView } from "../shell/SettingsView";
import { OctantSheet } from "../ui/base/OctantSheet";
import { RailAccount } from "../shell/SidebarProfile";
import { ShellFrame } from "../shell/ShellFrame";
import { ShellSidebar } from "../shell/ShellSidebar";
import { SidebarRail } from "../shell/SidebarRail";
import { WindowControls } from "../shell/WindowControls";
import { ProjectSidebarSection } from "../projects/ProjectSidebarSection";
import { FirstRunOnboarding } from "../onboarding/FirstRunOnboarding";
import type { ThemeController } from "../theme/useThemeController";
import { PlanUsageProvider } from "../usage/PlanUsageContext";
import { RailUsage } from "../usage/RailUsage";
import { SCENE_LIST, type SceneMeta } from "./sceneList";
import {
  agentRunClient,
  ARTIFACT_LISTING,
  automationCatalog,
  automationClient,
  CODE_PROJECT,
  CODE_SOURCES,
  CODE_TAB,
  FIRST_RUN_READINESS,
  codeProjectClient,
  localUsageHistoryFixture,
  modelPickerGroups,
  planUsageClient,
  RAIL_ACCOUNTS,
  SIDEBAR_THREADS,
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
import { ComposerInput } from "../composer/ComposerInput";
import {
  ComposerSlashTypeahead,
  useComposerSlashCommands,
} from "../composer/useComposerSlashCommands";
import type { OctantCommand } from "../palette/commandModel";
import { GitBranch } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCommandProvider } from "../palette/CommandRegistry";
import { ComposerModelPicker } from "../providers/ComposerModelPicker";
import { approvalReason } from "../transcript/approvalReason";
import { ProviderApprovalPrompt } from "../transcript/ProviderApprovalPrompt";
import type { TurnActivity } from "../transcript/turnActivity";
import { TurnActivityRows } from "../transcript/TurnActivityRows";
import { groundRenderers } from "./groundScenes";
import { SHELL_WINDOW_CONTROLS } from "./shellFixtures";
import { shellRenderers } from "./shellScenes";
import { HomeCardsDashboard, SURFACE_RENDERERS } from "./surfaceScenes";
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

const WINDOW_ID = "00000000-0000-4000-8000-000000000301";

const PROJECT_ENTRIES = [
  {
    kind: "saved-project" as const,
    projectId: "00000000-0000-4000-8000-000000000101" as ProjectId,
    displayName: "Octant",
    rootPath: "/Users/example/Dev/Repos/octant",
  },
  {
    kind: "saved-project" as const,
    projectId: "00000000-0000-4000-8000-000000000102" as ProjectId,
    displayName: "Storefront",
    rootPath: "/Users/example/Dev/Repos/storefront",
  },
  {
    kind: "saved-project" as const,
    projectId: "00000000-0000-4000-8000-000000000103" as ProjectId,
    displayName: "Field notes",
    rootPath: "/Users/example/Documents/field-notes",
  },
  { kind: "default-folder" as const, rootPath: "/Users/example/Octant/Work" },
  { kind: "add-folder" as const },
];

const PROJECT_SELECTION = {
  projectId: "00000000-0000-4000-8000-000000000101" as ProjectId,
  displayName: "Octant",
};

function themeController(settings: ThemeSettings = DEFAULT_THEME_SETTINGS): ThemeController {
  return {
    status: "ready",
    settings,
    draft: settings,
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

function Stage(props: { readonly children: ReactNode }) {
  return <div className="visual-check__stage">{props.children}</div>;
}

/** The commands the `/` scene lists: two groups, so each shows its label. */
const SLASH_COMMANDS: ReadonlyArray<OctantCommand> = [
  { id: "mode:plan", title: "Plan", group: "Modes", action: { kind: "run", run: noop } },
  { id: "mode:auto", title: "Auto", group: "Modes", action: { kind: "run", run: noop } },
  { id: "go:inbox", title: "Inbox", group: "Go to", action: { kind: "run", run: noop } },
  {
    id: "go:settings",
    title: "Settings",
    group: "Go to",
    detail: "General",
    action: { kind: "run", run: noop },
  },
];

/** The labels of Code's four ready-made first prompts, as New thread offers them. */
const CODE_SUGGESTION_LABELS = [
  "Fix a failing test",
  "Add missing tests",
  "Explain this codebase",
  "Review my changes",
] as const;

/**
 * New thread: the question, the box, and under it the one row of controls:
 * the Project, its branch and "Create from…" leading, the model and the access
 * control at its end, with the plan usage line above the box; then Code's four
 * suggestions and, at the sheet's foot, the line of counts and the way Home.
 * New thread is a draft-thread surface of the whole app shell, so this draws
 * its heading and the shared composer frame the same way the shell does, with
 * a plain text message field and no host behind it. With `commands`, a "/" is
 * typed and the command menu is open over the page. With `cards`, Home's cards
 * stand under the suggestions, for the scenes that show how a card reads over
 * a ground.
 */
function HomeScene(props: { readonly commands?: boolean; readonly cards?: boolean }) {
  const groups = modelPickerGroups();
  const chosen = groups[0];
  const [draft, setDraft] = useState(props.commands === true ? "/" : "");
  const slash = useComposerSlashCommands({ draft, onDraftChange: setDraft });
  // The "/" is typed once, when the scene first draws.
  const typed = useRef(false);
  useEffect(() => {
    if (props.commands !== true || typed.current) return;
    typed.current = true;
    slash.sync("/", 1);
  });
  return (
    <PlanUsageProvider client={planUsageClient()} instances={RAIL_ACCOUNTS}>
      <section aria-label="New code thread" className="draft-thread">
        <div className="welcome">
          <div className="welcome__heading">
            <WelcomeHeading projectName="Octant" />
          </div>
          <div className="composer-stack">
            <ThreadComposer
              input={
                <ComposerInput
                  aria-label="First message"
                  className="composer-input"
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder="Describe what to build"
                  value={draft}
                />
              }
              notices={[]}
              planUsage={{ providerInstanceId: String(RAIL_ACCOUNTS[0]?.id) }}
              row={{
                actions: { kind: "send", send: { ariaLabel: "Start", disabled: true } },
                approval: <PermissionModePicker autoSupported onChange={noop} value="ask-first" />,
                trailing: (
                  <ComposerModelPicker
                    ariaLabel="Provider and model"
                    groups={groups}
                    menuSide="bottom"
                    modelOptions={[
                      {
                        id: "effort",
                        displayName: "Effort",
                        values: ["low", "medium", "high", "xhigh", "max"],
                        value: "high",
                      },
                    ]}
                    onModelOptionChange={noop}
                    onSelect={noop}
                    selectedModelId={chosen?.sections[0]?.models[0]?.model.id}
                    selectedProviderInstanceId={chosen?.instance.id}
                  />
                ),
              }}
              startContext={
                <ComposerStartTray
                  branch={
                    <OctantButton className="composer-tray__item" type="button" variant="bare">
                      <GitBranch aria-hidden="true" size={12} />
                      <span>feature/settings-setup-guides</span>
                    </OctantButton>
                  }
                  createFrom={
                    <OctantButton className="composer-tray__item" type="button" variant="bare">
                      Create from…
                    </OctantButton>
                  }
                  project={
                    <ComposerProjectSelector
                      entries={PROJECT_ENTRIES}
                      onAddFolder={noop}
                      onSelect={noop}
                      selection={PROJECT_SELECTION}
                    />
                  }
                />
              }
              {...(props.commands === true
                ? { typeahead: <ComposerSlashTypeahead controller={slash} /> }
                : {})}
            />
          </div>
          <div aria-label="Suggested prompts" className="start-suggestions" role="group">
            {CODE_SUGGESTION_LABELS.map((label) => (
              <StartSuggestionChip key={label}>{label}</StartSuggestionChip>
            ))}
          </div>
          {props.cards === true ? <HomeStart dashboard={<HomeCardsDashboard />} /> : null}
          <NewThreadFoot needYou={2} onOpenHome={noop} working={2} />
        </div>
      </section>
    </PlanUsageProvider>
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

/**
 * A thread as it reads over a ground: a message, a reply with the turn's steps,
 * the approval it waits on, and the composer, all in the thread's one column.
 * The transcript is drawn from its shared classes and parts, with no host
 * behind it, so the picture shows the plate behind the column and the ground
 * beside it rather than a live conversation.
 */
/** A thread; with `modelPicker`, its composer row also carries the model picker. */
function ThreadScene(props: { readonly modelPicker?: boolean }) {
  return (
    <section aria-label="Code thread" className="code-thread-workspace">
      <div className="code-thread-workspace__conversation transcript-scroll">
        <div className="code-thread-workspace__transcript thread-column">
          <article aria-label="Your message" className="code-thread-workspace__message turn-user">
            <div className="bubble">
              <p>The composer loses focus after I send. Find the cause and fix it.</p>
            </div>
          </article>
          <article className="code-thread-workspace__message turn-agent">
            <TurnActivityRows activity={THREAD_TURN_ACTIVITY} running />
            <p>
              The editor was keyed by the draft revision, so every send remounted it and focus fell
              back to the page. It is now keyed by the thread, and focus returns to the editor once
              the send resolves.
            </p>
          </article>
        </div>
      </div>
      <div aria-label="Pending provider requests" className="thread-pending-requests thread-column">
        <ProviderApprovalPrompt
          command="bun test apps/web/src/composer"
          kind="command"
          onAnswer={noop}
          onRememberForProject={noop}
          reason={approvalReason("ask-first")}
          summary="Run the composer tests?"
        />
      </div>
      <ThreadComposer
        className="thread-composer code-thread-workspace__composer thread-column"
        input={
          <ComposerInput
            aria-label="Follow-up message"
            className="composer-input"
            onChange={noop}
            placeholder="Reply…"
            value=""
          />
        }
        notices={[]}
        row={{
          actions: { kind: "send", send: { ariaLabel: "Send", disabled: true } },
          approval: <PermissionModePicker autoSupported onChange={noop} value="ask-first" />,
          ...(props.modelPicker === true ? { trailing: <ThreadModelPicker /> } : {}),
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

/** The Environment section beside that thread, from the side panel's fixtures. */
function ThreadEnvironmentScene() {
  return (
    <CodeThreadEnvironment
      active
      automationClient={threadRoutinesClient()}
      deliveryOutcome="opened-pr"
      environmentOpen
      onExecute={async () => undefined}
      onOpenRoutine={noop}
      onOpenUsageDashboard={noop}
      project={CODE_PROJECT}
      projectClient={codeProjectClient()}
      tab={CODE_TAB}
      usageDashboardClient={threadUsageClient()}
    >
      {null}
    </CodeThreadEnvironment>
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
          activeMode="code"
          destinations={[
            { id: "thread-board", label: "Board", onSelect: noop, active: false },
            { id: "todos", label: "To-dos", onSelect: noop, active: false, count: 2 },
            { id: "pull-requests", label: "Pull requests", onSelect: noop, active: false },
          ]}
          home={{ onOpen: noop, active: true }}
          modes={["chat", "work", "code"]}
          navigator={{
            activity: { asks: 2, replying: false, failed: false, unread: false },
            onToggle: noop,
            open: false,
          }}
          onOpenProjects={noop}
          onOpenSettings={noop}
          onSelectMode={noop}
          pinnedProjects={[
            { id: "p1", name: "Octant", active: true, onOpen: noop },
            { id: "p2", name: "Storefront", active: false, onOpen: noop },
          ]}
          placement="collapsed"
          projects={[{ id: "p3", name: "Field notes", active: false, onOpen: noop }]}
          tiles={[{ id: "inbox", count: 3, onSelect: noop }]}
          usage={<RailUsage onOpenUsage={noop} />}
        />
      </div>
    </PlanUsageProvider>
  );
}

/**
 * The rail beside the open sidebar, as the window draws them: plan usage and
 * the person's face at the rail's foot, Working and Settled at the sidebar's.
 */
function RailBesideScene() {
  const actions = {
    "new-code-thread": noop,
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
            codeNavigation={{ actions }}
            inboxCount={3}
            onAddFolder={noop}
            onOpenArchive={noop}
            onOpenNavigator={noop}
            onOpenSettings={noop}
            onSelectMode={noop}
            projectSection={
              <ProjectSidebarSection
                activityMode="code"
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
                threads={SIDEBAR_THREADS}
              />
            }
            railBeside
            settings={{ ...defaultShellSettings(), userProfile: PROFILE }}
            settingsShortcut="⌘,"
            workspace={{ ...defaultWindowWorkspace(decodeWindowId(WINDOW_ID)), activeMode: "code" }}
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

const RENDERERS: ReadonlyArray<SceneRenderer> = [
  ...ACCESS_LEVEL_RENDERERS,
  {
    id: "qa-paired-devices-confirm",
    render: () => ACCESS_LEVEL_RENDERERS.find((r) => r.id === "qa-paired-devices")?.render(),
  },
  { id: "home", render: () => <HomeScene /> },
  { id: "home-model-picker", render: () => <HomeScene /> },
  {
    id: "home-commands",
    render: () => (
      <OctantCommandProvider commands={SLASH_COMMANDS}>
        <HomeScene commands />
      </OctantCommandProvider>
    ),
  },
  {
    // The first-run dialog on its Providers step, with more providers than
    // show before the fold.
    id: "first-run",
    render: () => (
      <FirstRunOnboarding
        codeModelGroups={[]}
        controller={{
          pending: true,
          visible: true,
          submitting: undefined,
          blockedMessage: undefined,
          refused: false,
          complete: noop,
          skip: noop,
          defer: noop,
        }}
        onCreateProject={noop}
        onOpenProviderSettings={noop}
        onRescan={noop}
        onSelectModel={async () => true}
        onSetProviderEnabled={async () => true}
        onStartThread={noop}
        projects={[]}
        readiness={FIRST_RUN_READINESS}
        scanning={false}
        workEnabled
        workModelGroups={[]}
      />
    ),
  },
  {
    // The side panel is the dock's Environment tool. The panel renders in place
    // when no dock host exists, so it is drawn on its own in a dock-width pane.
    id: "code-side-panel",
    render: () => (
      <Pane>
        <div style={{ width: 320 }}>
          <CodeThreadEnvironment
            active
            automationClient={threadRoutinesClient()}
            deliveryOutcome="opened-pr"
            environmentOpen
            onExecute={async () => undefined}
            onOpenRoutine={noop}
            onOpenUsageDashboard={noop}
            project={CODE_PROJECT}
            projectClient={codeProjectClient()}
            pullRequestReviewClient={pullRequestReviewClient()}
            sourceClient={codeSourceClient()}
            sources={CODE_SOURCES}
            tab={CODE_TAB}
            usageDashboardClient={threadUsageClient()}
          >
            {null}
          </CodeThreadEnvironment>
        </div>
      </Pane>
    ),
  },
  {
    id: "settings-appearance",
    render: () => (
      <SettingsView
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
    // Settings as the sheet over the app, in a wide window, on the Sidebar
    // page: the sheet's size, and the thread rows editor on the page itself
    // with its preview beside it.
    id: "settings-sheet-sidebar",
    render: () => (
      <OctantSheet label="Settings" onClose={noop} open>
        <SettingsView
          initialDeepLink={{ section: "sidebar", setting: "sidebar-activity-rows" }}
          nativeBoundsAvailable
          onBack={noop}
          onResetLayout={noop}
          onResetNativeBounds={noop}
          onSearchChange={noop}
          onSettingsChange={noop}
          presentation="sheet"
          search=""
          settings={defaultShellSettings()}
          sidebarVibrancySupported
          themeController={themeController()}
        />
      </OctantSheet>
    ),
  },
  {
    // The character field's Customize fold, open, with a set of its own.
    id: "settings-background-custom",
    render: () => (
      <SettingsView
        initialDeepLink={{ section: "background", setting: "app-background" }}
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
            kind: "characters",
            characterSet: "·•●",
            characterDensity: 70,
            characterSpeed: 30,
          },
        })}
      />
    ),
  },
  {
    id: "settings-usage",
    render: () => (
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
    id: "agents-table",
    render: () => (
      <Pane>
        <AgentsCenter client={agentRunClient()} />
      </Pane>
    ),
  },
  {
    id: "artifacts-table",
    render: () => (
      <Pane padded>
        <ArtifactLibraryView
          busy={false}
          filters={{ ...INITIAL_ARTIFACT_FILTERS, tab: "all" }}
          listing={ARTIFACT_LISTING}
          observedAt={VISUAL_NOW}
          onFiltersChange={noop}
          onOpen={noop}
          onViewChange={noop}
          view="list"
        />
      </Pane>
    ),
  },
  {
    id: "dock-artifacts",
    render: () => (
      <div className="visual-check__dock visual-check__dock--flexible">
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
      <div className="visual-check__dock visual-check__dock--tiled">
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
        <PermissionModePicker autoSupported onChange={noop} value="ask-first" />
      </Stage>
    ),
  },
  { id: "rail", render: () => <RailScene /> },
  { id: "rail-beside", render: () => <RailBesideScene /> },
  { id: "subagent-progress", render: () => <SubagentProgressScene /> },
  ...groundRenderers({
    start: (options) => <HomeScene cards={options.cards} />,
    thread: (options) => <ThreadScene modelPicker={options.modelPicker} />,
    environment: () => <ThreadEnvironmentScene />,
  }),
  ...shellRenderers(() => <ThreadScene />),
  { id: "questionnaire-card", render: () => <QuestionnaireCardScene /> },
  { id: "questionnaire-card-paged", render: () => <QuestionnaireCardPagedScene /> },
  ...SURFACE_RENDERERS,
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
  const pane = useRef<HTMLDivElement>(null);
  // StrictMode runs the effect twice; a second pass would untick the checks.
  const entered = useRef(false);
  useEffect(() => {
    const root = pane.current;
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
    <div className="visual-check__pane visual-check__pane--padded" ref={pane}>
      <QuestionnaireCard
        onAnswer={noop}
        onDismiss={noop}
        prompt="Layout · Checks · Approval"
        questionnaire={SCENE_QUESTIONNAIRE}
      />
    </div>
  );
}

/**
 * The same three questions one at a time: the first answered, its step dot
 * filled, with Back hidden on the first step and Next leading on.
 */
function QuestionnaireCardPagedScene() {
  useQuestionnaireLayout("paged");
  const pane = useRef<HTMLDivElement>(null);
  const entered = useRef(false);
  useEffect(() => {
    const root = pane.current;
    if (root === null || entered.current) return;
    entered.current = true;
    clickChoice(root, "Two columns");
  }, []);
  return (
    <div className="visual-check__pane visual-check__pane--padded" ref={pane}>
      <QuestionnaireCard
        onAnswer={noop}
        onDismiss={noop}
        prompt="Layout · Checks · Approval"
        questionnaire={SCENE_QUESTIONNAIRE}
      />
    </div>
  );
}

const FOLDED_TRAY_STORAGE = { getItem: () => "false", setItem: noop };

/**
 * How a thread shows its subagents: the rows under a turn, a finished child's
 * quiet result line, and the composer's folded card naming what it waits on.
 * Run times are measured against the fixed clock the page runs on, so a
 * working child's time does not change between frames.
 */
function SubagentProgressScene() {
  return (
    <Pane padded>
      <ThreadSubagentsContext value={subagentsRead(SUBAGENT_ROW_ENTRIES)}>
        <TurnSubagentRows window={{ from: SUBAGENT_TURN_STARTED_AT }} />
      </ThreadSubagentsContext>
      <ThreadSubagentsContext value={subagentsRead([SUBAGENT_RESULT_ENTRY])}>
        <ChildResultCards text={SUBAGENT_RESULT_DELIVERY} />
      </ThreadSubagentsContext>
      <SubagentsTray
        entries={SUBAGENT_TRAY_ENTRIES}
        onOpenSubagent={noop}
        onStop={noop}
        onStopAll={noop}
        storage={FOLDED_TRAY_STORAGE}
      />
    </Pane>
  );
}

export const SCENES: ReadonlyArray<VisualScene> = SCENE_LIST.map((meta) => {
  const renderer = RENDERERS.find((candidate) => candidate.id === meta.id);
  if (renderer === undefined) throw new Error(`Scene ${meta.id} has no renderer.`);
  return { ...renderer, ...meta };
});

export function sceneById(id: string): VisualScene | undefined {
  return SCENES.find((scene) => scene.id === id);
}
