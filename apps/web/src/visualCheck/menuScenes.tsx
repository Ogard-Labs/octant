import { createRef } from "react";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { OctantCommandProvider } from "../palette/CommandRegistry";
import { CommandPaletteDialog } from "../palette/CommandPaletteDialog";
import { buildOctantCommands } from "../palette/buildOctantCommands";
import { ComposerAttachButton, type ComposerThreadAction } from "../composer/ComposerAttachButton";
import { ComposerInput } from "../composer/ComposerInput";
import { ThreadComposer } from "../composer/ThreadComposer";
import { ThreadInfo, ThreadInfoGroup } from "../composer/ThreadInfo";
import {
  ComposerContextMeterGate,
  ComposerContextMeterProvider,
} from "../context/composerContextMeterScope";
import { ContextInspector } from "../context/ContextInspector";
import { contextFixture } from "../context/contextFixtures";
import { ContinueElsewhere } from "../continuity/ContinueElsewhere";
import { SnoozeDialog } from "../projects/ThreadSnoozeDialog";
import { RailAccount } from "../shell/SidebarProfile";
import { SidebarRail } from "../shell/SidebarRail";
import { ThreadNotesProvider, type ThreadNotesServices } from "../threadNotes/ThreadNotes";
import { ThreadStatsProvider } from "../threadStats/threadStatsScope";
import { SavedNotesContext } from "../todos/savedNotes";
import { TurnActionMenu } from "../transcript/TurnActionMenu";
import { OctantDialog } from "../ui/base/OctantDialog";
import "../ui/base/octant-form-dialog.css";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { Archive, Bookmark, Globe, Info, Layers, ListChecks } from "../ui/icons";
import { PlanUsageProvider } from "../usage/PlanUsageContext";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import {
  CODE_PROJECT,
  RAIL_USAGE_ACCOUNTS,
  railUsageClient,
  SIDEBAR_THREADS,
  STOREFRONT,
} from "./fixtures";
import { SAVED_NOTES } from "./savedNotesFixture";
import { drawn } from "./surfaceScenes";

/**
 * Scenes for the menus and small dialogs a person opens every day: the account
 * menu, one message's actions, the command palette, Snooze and a deletion.
 * Each is the real component over fixed data, with no host behind it.
 */

const noop = (): void => undefined;
const nowhere = { current: null };
const inspectorFocus = createRef<HTMLButtonElement>();

function AccountMenuScene() {
  return (
    <PlanUsageProvider client={railUsageClient()} instances={RAIL_USAGE_ACCOUNTS}>
      <div className="visual-check__rail">
        <SidebarRail
          account={
            <RailAccount
              onOpenNavigator={noop}
              onOpenSettings={noop}
              profile={{ ...defaultShellSettings().userProfile, displayName: "Ada Lovelace" }}
            />
          }
          destinations={[
            { id: "inbox", label: "Inbox", onSelect: noop, active: false, count: 3 },
            { id: "thread-board", label: "Board", onSelect: noop, active: false },
            { id: "todos", label: "Notebook", onSelect: noop, active: false, count: 2 },
          ]}
          home={{ onOpen: noop, active: true }}
          onOpenSettings={noop}
          placement="collapsed"
          projects={[]}
        />
      </div>
    </PlanUsageProvider>
  );
}

function MessageMenuScene() {
  return (
    <SavedNotesContext value={SAVED_NOTES}>
      <section aria-label="Thread conversation" className="checkout-workspace">
        <div className="checkout-workspace__conversation transcript-scroll">
          <div className="checkout-workspace__transcript thread-column">
            <TurnActionMenu
              actions={[
                { label: "Fork from here", value: "fork" },
                { label: "Rewind to here…", value: "rewind" },
                { label: "Mark as checkpoint…", value: "checkpoint-mark" },
                { label: "Review changes since this message", value: "review-since" },
                { label: "Restore files to this point…", value: "restore-files" },
                { label: "Copy message", value: "copy-references", startsGroup: true },
              ]}
              onAction={noop}
              words={{ kind: "prompt", text: "Keep the focus in the composer after I send." }}
            >
              <article aria-label="Assistant message" className="turn-agent">
                The composer keeps focus after you send now.
              </article>
            </TurnActionMenu>
          </div>
        </div>
      </section>
    </SavedNotesContext>
  );
}

/** Everything a checkout thread's + menu can hold, registered as its controls do. */
const ADD_ACTIONS: ReadonlyArray<ComposerThreadAction> = [
  { icon: <ListChecks size={16} />, label: "Propose plan", onSelect: noop },
  { icon: <Layers size={16} />, label: "Preview comparison…", onSelect: noop },
  {
    choices: {
      onChange: noop,
      options: [
        { id: "off", label: "Off" },
        { id: "on", label: "On" },
      ],
      value: "off",
    },
    icon: <Globe size={16} />,
    label: "Web research",
    onSelect: noop,
  },
  { about: "draft", icon: <Archive size={16} />, label: "Save draft", onSelect: noop },
  { about: "draft", icon: <Bookmark size={16} />, label: "Saved drafts", onSelect: noop },
  { about: "thread", icon: <Info size={16} />, label: "Thread info", onSelect: noop },
];

function AddMenuScene() {
  return (
    <section aria-label="Thread conversation" className="checkout-workspace">
      <div className="checkout-workspace__conversation transcript-scroll" />
      <ThreadComposer
        className="thread-composer checkout-workspace__composer thread-column"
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
          attach: <ComposerAttachButton onFileSelected={noop} threadActions={ADD_ACTIONS} />,
        }}
      />
    </section>
  );
}

const PALETTE_THREADS = SIDEBAR_THREADS.filter((thread) => !("shelf" in thread)).map((thread) => ({
  ...thread,
  mode: THREAD_ROUTE.checkout,
}));

const PALETTE_COMMANDS = buildOctantCommands({
  destinations: [
    { id: "home", label: "Home", onOpen: noop },
    { id: "inbox", label: "Inbox", onOpen: noop },
    { id: "thread-board", label: "Board", onOpen: noop },
    { id: "todos", label: "Notebook", onOpen: noop },
    { id: "pull-requests", label: "Pull requests", onOpen: noop },
  ],
  projectNames: new Map([[String(CODE_PROJECT.id), "Octant"]]),
  onNewThread: noop,
  onOpenSearch: noop,
  onSearchMessages: noop,
  onOpenSettings: noop,
  onOpenReview: noop,
  onOpenZen: noop,
  onToggleSidebar: noop,
  onNewTodo: noop,
  threads: [],
  onOpenThread: noop,
  projects: [CODE_PROJECT, STOREFRONT].map((project) => ({
    projectId: String(project.id),
    name: project.name,
    mode: THREAD_ROUTE.checkout,
  })),
  onOpenProject: noop,
  skills: [],
  pluginServers: [],
  appleProjects: [],
  onOpenAppleProject: noop,
});

function PaletteScene() {
  return (
    <OctantCommandProvider
      commands={PALETTE_COMMANDS}
      threads={{
        read: () => PALETTE_THREADS,
        projectNames: new Map([[String(CODE_PROJECT.id), "Octant"]]),
        onOpenThread: noop,
      }}
    >
      <CommandPaletteDialog onClose={noop} restoreFocus={nowhere} takeTypedAhead={() => ""} />
    </OctantCommandProvider>
  );
}

const never = () => new Promise<never>(() => undefined);
const THREAD_NOTES: ThreadNotesServices = {
  add: never,
  edit: never,
  notes: never,
  recap: never,
  remove: never,
};

/** A thread's panel, opened the way the person opens it: from the plus. */
function ThreadInfoScene() {
  const threadId = "visual-thread-info";
  return (
    <ThreadStatsProvider
      subjectKey={threadId}
      summary={{
        turns: [],
        turnCount: 3,
        usage: { inputTokens: 48_000, cacheReadInputTokens: 44_160, outputTokens: 3_100 },
        metrics: {
          turns: 3,
          measuredTurns: 3,
          precision: "exact",
          decodeOutputTokens: 410,
          decodeMs: 10_000,
          toolMs: 0,
          timeToFirstTokenTotalMs: 2_700,
        },
      }}
    >
      <ComposerContextMeterProvider status="not-planned" subjectKey={threadId}>
        <ComposerContextMeterGate enabled>
          <ThreadNotesProvider services={THREAD_NOTES}>
            <section aria-label="Thread conversation" className="checkout-workspace">
              <div className="checkout-workspace__conversation transcript-scroll" />
              <ThreadComposer
                className="thread-composer checkout-workspace__composer thread-column"
                info={
                  <ThreadInfo notes={{ threadId }}>
                    <ThreadInfoGroup label="Continue">
                      <ContinueElsewhere
                        groups={[]}
                        mode="code"
                        onPolicyChange={noop}
                        onProviderChange={noop}
                        policy="preserve"
                        selected={{
                          providerInstanceId: "claude" as never,
                          modelId: "opus" as never,
                        }}
                        threadId={threadId}
                      />
                    </ThreadInfoGroup>
                  </ThreadInfo>
                }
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
                presentation="follow-up"
                row={{
                  actions: { kind: "send", send: { ariaLabel: "Send", disabled: true } },
                  attach: <ComposerAttachButton onFileSelected={noop} />,
                }}
              />
            </section>
          </ThreadNotesProvider>
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>
    </ThreadStatsProvider>
  );
}

/** The page settles a scene twice, and a second press would close the panel again. */
const pressed = new WeakSet<Element>();

async function openThreadInfo(): Promise<void> {
  const plus = '[aria-label="Add attachment or thread action"]';
  await drawn(plus)();
  const button = document.querySelector<HTMLElement>(plus);
  if (button !== null && !pressed.has(button)) {
    pressed.add(button);
    button.click();
    await drawn('[role="menuitem"]')();
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      .find((row) => row.textContent === "Thread info")
      ?.click();
  }
  await drawn(".thread-info__panel:not([hidden])")();
  // Without the keyboard on it, the plus is drawn by the open panel alone.
  button?.blur();
}

export const MENU_RENDERERS = [
  { id: "menu-account", render: () => <AccountMenuScene /> },
  { id: "menu-add", render: () => <AddMenuScene /> },
  { id: "menu-thread-info", render: () => <ThreadInfoScene />, settled: openThreadInfo },
  { id: "menu-message", render: () => <MessageMenuScene /> },
  { id: "menu-palette", render: () => <PaletteScene />, settled: drawn(".command-palette") },
  {
    id: "dialog-snooze",
    render: () => (
      <SnoozeDialog
        onClose={noop}
        request={{ title: "Fix the export of wide tables", onSnooze: noop, choosePreset: true }}
      />
    ),
    settled: drawn(".thread-snooze__choices"),
  },
  {
    id: "dialog-delete",
    render: () => (
      <OctantConfirmDialog
        confirmLabel="Delete flow"
        destructive
        onCancel={noop}
        onConfirm={noop}
        title="Delete Release review?"
      >
        This deletes the review flow and its schedule. Reviews it already wrote stay where they are.
      </OctantConfirmDialog>
    ),
    settled: drawn(".octant-confirmation"),
  },
  {
    id: "dialog-context-inspector",
    render: () => (
      <OctantDialog
        className="octant-form-dialog context-inspector-dialog"
        initialFocus={inspectorFocus}
        label="Context inspector"
        labelledBy="context-inspector-title"
        onClose={noop}
        open
      >
        <ContextInspector
          busy={false}
          initialFocus={inspectorFocus}
          onClose={noop}
          onRebuild={noop}
          onSetExcluded={noop}
          onSetPinned={noop}
          snapshot={contextFixture({ health: "watch" })}
        />
      </OctantDialog>
    ),
    settled: drawn(".context-inspector"),
  },
];
