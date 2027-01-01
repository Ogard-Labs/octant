import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ReplyDetailLevel } from "@octant/contracts/shell";
import type { DockBarItem } from "../shell/dockBarControls";
import type { ThreadRestRowActions } from "../app/threadRestRowActions";
import { SCRATCH_PROJECT_GROUP_LABEL } from "../projects/scratchProject";
import { snoozeRow, threadRowRestState } from "../projects/threadRowRest";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import type { SnoozeRequest } from "../projects/ThreadSnooze";
import { threadSnoozeChoices } from "@octant/domain";
import { interfaceLocale } from "../theme/interfaceLocale";
import { timestampFormatHour12 } from "../theme/timestampFormat";
import { nextReplyDetailLevel } from "@octant/domain/reply-detail-policy";
import {
  REPLY_DETAIL_DESCRIPTIONS,
  REPLY_DETAIL_LABELS,
  REPLY_DETAIL_LEVELS,
} from "../transcript/replyDetail";
import type { OctantCommand } from "./commandModel";

/**
 * The host facts every command is derived from.
 *
 * Nothing here is invented by the renderer: each list is something the shell
 * already holds and already renders elsewhere. A source the host cannot answer
 * for arrives empty, and contributes no commands rather than a dead entry.
 */
export interface OctantCommandSources {
  readonly onNewCoordinator?: () => void;
  readonly onNewThread: () => void;
  readonly onOpenSearch: () => void;
  /** Opens the full search on these words, which reads every message too. */
  readonly onSearchMessages?: (query: string) => void;
  readonly onOpenSettings: () => void;
  readonly onTroubleshoot?: () => void;
  /**
   * Reply detail: the default and, when a thread is in front, that thread's
   * level. Absent while the window has no settings to change.
   */
  readonly replyDetail?: CommandReplyDetail;
  /** Opens the Review page for unread threads. */
  readonly onOpenReview?: () => void;
  /** Jumps to the next thread waiting on the person. Absent when none waits. */
  readonly onJumpToNextWaiting?: () => void;
  /** Opens Zen. Absent when this window cannot enter it. */
  readonly onOpenZen?: () => void;
  /** Absent in a window that has no Navigator. */
  readonly onOpenNavigator?: () => void;
  /** Shows or hides the sidebar, the same action as its chord and its button. */
  readonly onToggleSidebar?: () => void;
  /** The pages the rail and sidebar open, by the label they carry there and in its order. */
  readonly destinations?: ReadonlyArray<CommandDestination>;
  /** Settings pages that open without a native capability. */
  readonly settingsPages?: ReadonlyArray<CommandSettingsPage>;
  /** The tools the dock can open for the thread in front. */
  readonly dockTools?: ReadonlyArray<CommandDockTool>;
  /**
   * The bar controls the pane in front offers, so its named commands live in
   * the palette too — each command runs the exact callback the bar's own
   * button, switch or menu row invokes.
   */
  readonly focusedToolCommands?: {
    readonly toolLabel: string;
    readonly items: ReadonlyArray<DockBarItem>;
  };
  readonly onOpenDockTool?: (tool: CommandDockTool) => void;
  /** Opens quick add for a new to-do over the current page. */
  readonly onNewTodo?: () => void;
  readonly onNewNote?: () => void;
  readonly onNewPrompt?: () => void;
  /**
   * The thread in front, as its sidebar row holds it, with that row's own rest
   * and pin actions. Absent on drafts, on pages that cover the workspace, and
   * for a thread the window has no row for.
   */
  readonly frontThread?: CommandFrontThread;
  readonly threads: ReadonlyArray<CommandThread>;
  /** Display names include the shared No Project label for scratch folders. */
  readonly projectNames: ReadonlyMap<string, string>;
  readonly onOpenThread: (thread: CommandThread) => void;
  readonly projects: ReadonlyArray<CommandProject>;
  readonly onOpenProject: (project: CommandProject) => void;
  /** Opens bulk GitHub repository cloning; absent when GitHub onboarding is unavailable. */
  readonly onCloneRepositories?: () => void;
  /** Opens adding several folders as checkout Projects; absent while Code is off. */
  readonly onAddFolders?: () => void;
  readonly skills: ReadonlyArray<CommandSkill>;
  readonly pluginServers: ReadonlyArray<CommandPluginServer>;
  /**
   * Apple projects the host listed in the active checkout thread's checkout. A
   * thread with none contributes no workbench command, because there would be
   * nothing for the workbench to open.
   */
  readonly appleProjects: ReadonlyArray<CommandAppleProject>;
  readonly onOpenAppleProject: (project: CommandAppleProject) => void;
  /**
   * Opens Find in repository or Go to file for the checkout thread in view, the
   * dialog its chords open. Absent when no checkout thread is in view.
   */
  readonly onOpenCodeSearch?: (scope: "content" | "path") => void;
  /**
   * The saved actions of the checkout Project in view. A window with no such
   * Project contributes none, so the palette never offers a button the header
   * would not show.
   */
  readonly projectActions?: ReadonlyArray<CommandProjectAction>;
  readonly onRunProjectAction?: (action: CommandProjectAction) => void;
}

export interface CommandReplyDetail {
  readonly defaultLevel: ReplyDetailLevel;
  readonly onSetDefault: (level: ReplyDetailLevel) => void;
  readonly thread?: {
    /** The level the thread is drawn at: its own, else the default. */
    readonly level: ReplyDetailLevel;
    readonly override: ReplyDetailLevel | undefined;
    /** Sets the thread's own level, or `undefined` to follow the default again. */
    readonly onSet: (level: ReplyDetailLevel | undefined) => void;
  };
}

export interface CommandDestination {
  readonly id: string;
  readonly label: string;
  /** The place it is a view of, when it is not a place of its own. */
  readonly within?: string;
  readonly onOpen: () => void;
}

export interface CommandSettingsPage {
  readonly sectionId: string;
  readonly label: string;
  /** Names of pages this one took in, which a person may still type. */
  readonly alsoFoundAs?: ReadonlyArray<string>;
  readonly onOpen: () => void;
}

export interface CommandDockTool {
  readonly id: string;
  readonly label: string;
}

export interface CommandFrontThread {
  readonly thread: Pick<
    ThreadNavigationItem,
    | "threadId"
    | "navigationId"
    | "codeVersion"
    | "title"
    | "pinned"
    | "completedAt"
    | "markedDone"
    | "workDone"
    | "shelf"
    | "autoSettle"
  >;
  /** An absent action offers no command, as it renders no row menu item. */
  readonly actions: ThreadRestRowActions;
  readonly onCustomSnooze?: ((target: SnoozeRequest) => void) | undefined;
  /** Opens the same destination review as Environment's folder row. */
  readonly onReviewMove?: () => void;
}

export interface CommandProjectAction {
  readonly actionId: string;
  readonly name: string;
  readonly command: string;
  readonly projectName: string;
}

export interface CommandThread {
  readonly threadId: string;
  readonly title: string;
  readonly mode: ThreadRoute;
  /**
   * The thread's own Project. The open callback must pass this through, or a
   * cross-Project open dispatches a plain open-tab that the
   * server-authoritative workspace policy rightly rejects.
   */
  readonly projectId?: string;
}

export interface CommandProject {
  readonly projectId: string;
  readonly name: string;
  readonly mode: ThreadRoute;
}

export interface CommandAppleProject {
  /** Checkout-relative path to the `.xcodeproj` or `.xcworkspace`. */
  readonly projectPath: string;
  readonly name: string;
}

export interface CommandSkill {
  /**
   * The source-qualified skill id. It is also the composer reference body, so
   * the host resolves the exact skill the row named rather than a name that
   * two installed packages could both claim.
   */
  readonly skillId: string;
  readonly displayName: string;
  /** Short skill slug (`name`), used for search and native-skill deduplication. */
  readonly skillName?: string;
  /** Plain source label (Project skill, Personal skill, Bundled skill, etc.). */
  readonly sourceLabel?: string;
}

export interface CommandPluginServer {
  /** The composer reference, `@plugin/component`, resolved by the host at send. */
  readonly reference: string;
  readonly displayName: string;
  readonly pluginName: string;
  /** An MCP server the person added in Settings or from Connectors, not a plugin's own. */
  readonly connector?: true;
}

/** Keep the thread's route private and distinguish same-titled rows by Project. */
export function commandThreadDetail(
  thread: CommandThread,
  projectNames: ReadonlyMap<string, string>,
): string {
  return thread.projectId === undefined
    ? SCRATCH_PROJECT_GROUP_LABEL
    : (projectNames.get(thread.projectId) ?? "Thread");
}

/** How many threads and projects one palette query is willing to enumerate. */
const MAX_NAVIGATION_ENTRIES = 40;

/**
 * Build the command list from what the host offers.
 *
 * Every command closes over the callback the equivalent visible control already
 * uses, so running one is indistinguishable — to the server — from clicking
 * that control. Nothing here decides whether an action is permitted.
 */
export function buildOctantCommands(sources: OctantCommandSources): ReadonlyArray<OctantCommand> {
  const commands: Array<OctantCommand> = [];

  for (const destination of sources.destinations ?? []) {
    commands.push({
      id: `destination:${destination.id}`,
      title: destination.label,
      ...(destination.within === undefined ? {} : { detail: destination.within }),
      group: "Go to",
      formerTitles: [`Go to ${destination.label}`],
      keywords: ["open", "page", destination.id.replaceAll("-", " ")],
      action: { kind: "run", run: destination.onOpen },
    });
  }
  commands.push({
    id: "thread:new",
    title: "New thread",
    group: "Threads",
    keywords: ["create", "draft", "start"],
    action: { kind: "run", run: sources.onNewThread },
  });
  if (sources.onNewCoordinator !== undefined) {
    commands.push({
      id: "thread:new:coordinator",
      title: "New coordinator",
      group: "Threads",
      detail: "Start a separate effort with its own workers",
      keywords: ["start", "workers", "create"],
      action: { kind: "run", run: sources.onNewCoordinator },
    });
  }
  commands.push({
    id: "thread:search",
    title: "Search threads",
    group: "Threads",
    keywords: ["find", "filter"],
    action: {
      kind: "run",
      run: sources.onOpenSearch,
      ...(sources.onSearchMessages === undefined ? {} : { search: sources.onSearchMessages }),
    },
  });
  if (sources.onJumpToNextWaiting !== undefined) {
    commands.push({
      id: "thread:next-waiting",
      title: "Jump to the next thread that needs you",
      group: "Threads",
      keywords: ["waiting", "needs you", "approval", "question", "unread", "next"],
      action: { kind: "run", run: sources.onJumpToNextWaiting },
    });
  }
  if (sources.onOpenReview !== undefined) {
    commands.push({
      id: "thread:review",
      title: "Review unread threads",
      group: "Threads",
      keywords: ["review", "finished", "review finished", "unread", "triage", "to review"],
      action: { kind: "run", run: sources.onOpenReview },
    });
  }
  if (sources.frontThread !== undefined) {
    commands.push(...frontThreadCommands(sources.frontThread));
  }
  for (const thread of sources.threads.slice(0, MAX_NAVIGATION_ENTRIES)) {
    commands.push({
      id: `thread:${thread.mode}:${thread.threadId}`,
      title: thread.title,
      group: "Threads",
      detail: commandThreadDetail(thread, sources.projectNames),
      keywords: ["open"],
      action: { kind: "run", run: () => sources.onOpenThread(thread) },
    });
  }

  if (sources.onCloneRepositories !== undefined) {
    commands.push({
      id: "project:clone-repositories",
      title: "Clone repositories",
      group: "Projects",
      detail: "GitHub",
      keywords: ["clone", "github", "git", "bulk", "multiple", "repositories", "repos"],
      action: { kind: "run", run: sources.onCloneRepositories },
    });
  }

  if (sources.onAddFolders !== undefined) {
    commands.push({
      id: "project:add-folders",
      title: "Add folders as Projects",
      group: "Projects",
      keywords: ["folders", "several", "multiple", "bulk", "local", "repositories", "repos"],
      action: { kind: "run", run: sources.onAddFolders },
    });
  }

  for (const project of sources.projects.slice(0, MAX_NAVIGATION_ENTRIES)) {
    commands.push({
      id: `project:${project.projectId}`,
      title: project.name,
      group: "Projects",
      mark: { name: project.name, projectId: project.projectId },
      keywords: ["open"],
      action: { kind: "run", run: () => sources.onOpenProject(project) },
    });
  }

  for (const skill of sources.skills) {
    commands.push({
      id: `skill:${skill.skillId}`,
      title: skill.displayName,
      group: "Skills",
      detail: skill.sourceLabel ?? "Skill",
      keywords: [
        "skill",
        skill.skillId,
        ...(skill.skillName === undefined ? [] : [skill.skillName]),
        ...(skill.sourceLabel === undefined ? [] : [skill.sourceLabel]),
      ],
      action: { kind: "address", reference: `$${skill.skillId}` },
    });
  }

  for (const server of sources.pluginServers) {
    commands.push({
      id: `plugin:${server.reference}`,
      title: server.displayName,
      group: server.connector === true ? "Connectors" : "Plugins",
      detail: server.connector === true ? "Connector" : `MCP server · ${server.pluginName}`,
      keywords: [
        server.connector === true ? "connector" : "plugin",
        "mcp",
        server.pluginName,
        server.reference,
      ],
      action: { kind: "address", reference: server.reference },
    });
  }

  for (const action of sources.projectActions ?? []) {
    const run = sources.onRunProjectAction;
    if (run === undefined) break;
    commands.push({
      id: `project-action:${action.actionId}`,
      title: action.name,
      group: "Actions",
      detail: `${action.projectName} · ${action.command}`,
      keywords: ["run", "action", action.command, action.projectName],
      action: { kind: "run", run: () => run(action) },
    });
  }

  for (const project of sources.appleProjects.slice(0, MAX_NAVIGATION_ENTRIES)) {
    commands.push({
      id: `apple:${project.projectPath}`,
      title: `Open Apple workbench for ${project.name}`,
      group: "Workspace",
      detail: "Build, run, and Simulator destinations",
      keywords: ["apple", "xcode", "simulator", "build", "run", project.name],
      action: { kind: "run", run: () => sources.onOpenAppleProject(project) },
    });
  }

  const openCodeSearch = sources.onOpenCodeSearch;
  if (openCodeSearch !== undefined) {
    commands.push(
      {
        id: "code:content-search",
        title: "Find in repository",
        group: "Workspace",
        detail: "Text inside the files of this thread's repository",
        keywords: ["search", "find", "text", "grep", "code"],
        action: { kind: "run", run: () => openCodeSearch("content") },
      },
      {
        id: "code:file-search",
        title: "Go to file",
        group: "Workspace",
        detail: "A file in this thread's repository by name",
        keywords: ["open", "file", "quick open", "code"],
        action: { kind: "run", run: () => openCodeSearch("path") },
      },
    );
  }

  commands.push({
    id: "settings:open",
    title: "Open Settings",
    group: "Settings",
    keywords: ["preferences", "providers", "appearance"],
    action: { kind: "run", run: sources.onOpenSettings },
  });
  if (sources.onTroubleshoot !== undefined) {
    commands.push({
      id: "settings:troubleshoot",
      title: "Troubleshoot Octant",
      group: "Settings",
      keywords: ["diagnostics", "support", "problem", "failure", "bug report"],
      action: { kind: "run", run: sources.onTroubleshoot },
    });
  }
  // A page is named once, under the Settings heading: "Settings: " on every row
  // read as one long flat list. It still ranks by the prefixed name.
  for (const page of sources.settingsPages ?? []) {
    commands.push({
      id: `settings-page:${page.sectionId}`,
      title: page.label,
      rankedTitle: `Settings: ${page.label}`,
      formerTitles: (page.alsoFoundAs ?? []).map((name) => `Settings: ${name}`),
      group: "Settings",
      keywords: ["settings", "preferences", "page", page.label],
      action: { kind: "run", run: page.onOpen },
    });
  }

  const replyDetail = sources.replyDetail;
  if (replyDetail !== undefined) {
    const keywords = ["reply detail", "thinking", "tool calls", "expand", "collapse"];
    // "hide steps" and "quiet" name only the quieter levels: shared by every
    // command, a search for them ranked the cycle first, which from Low steps
    // to Medium and shows more.
    const levelKeywords = (level: ReplyDetailLevel) =>
      level === "answers" || level === "failures"
        ? [...keywords, level, "hide steps", "quiet"]
        : [...keywords, level];
    const thread = replyDetail.thread;
    if (thread !== undefined) {
      commands.push({
        id: "thread:reply-detail-cycle",
        title: "Change reply detail in this thread",
        group: "Threads",
        detail: `Now ${REPLY_DETAIL_LABELS[thread.level]}`,
        keywords: [...keywords, "cycle", "next"],
        action: { kind: "run", run: () => thread.onSet(nextReplyDetailLevel(thread.level)) },
      });
      // Choosing the level already in effect would do nothing.
      for (const level of REPLY_DETAIL_LEVELS) {
        if (level === thread.level) continue;
        commands.push({
          id: `thread:reply-detail:${level}`,
          // "Show answers only in this thread", not "answers only reply detail".
          title:
            level === "answers" || level === "failures"
              ? `Show ${REPLY_DETAIL_LABELS[level].toLowerCase()} in this thread`
              : `Show ${REPLY_DETAIL_LABELS[level].toLowerCase()} reply detail in this thread`,
          group: "Threads",
          detail: REPLY_DETAIL_DESCRIPTIONS[level],
          keywords: levelKeywords(level),
          action: { kind: "run", run: () => thread.onSet(level) },
        });
      }
      if (thread.override !== undefined) {
        commands.push({
          id: "thread:reply-detail:default",
          title: "Use the default reply detail in this thread",
          group: "Threads",
          detail: `Default: ${REPLY_DETAIL_LABELS[replyDetail.defaultLevel]}`,
          keywords: [...keywords, "default"],
          action: { kind: "run", run: () => thread.onSet(undefined) },
        });
      }
    }
    for (const level of REPLY_DETAIL_LEVELS) {
      if (level === replyDetail.defaultLevel) continue;
      commands.push({
        id: `settings:reply-detail:${level}`,
        title: `Set the default reply detail to ${REPLY_DETAIL_LABELS[level]}`,
        group: "Settings",
        detail: "Threads without their own level follow it",
        keywords: [...levelKeywords(level), "default"],
        action: { kind: "run", run: () => replyDetail.onSetDefault(level) },
      });
    }
  }

  if (sources.onToggleSidebar !== undefined) {
    commands.push({
      id: "workspace:toggle-sidebar",
      title: "Show or hide the sidebar",
      group: "Workspace",
      keywords: ["sidebar", "collapse", "expand", "panel"],
      action: { kind: "run", run: sources.onToggleSidebar },
    });
  }
  const openDockTool = sources.onOpenDockTool;
  if (openDockTool !== undefined) {
    for (const tool of sources.dockTools ?? []) {
      commands.push({
        id: `dock-tool:${tool.id}`,
        title: `Open ${tool.label}`,
        group: "Workspace",
        detail: "Dock tool",
        keywords: ["dock", "tool", "panel", tool.label],
        action: { kind: "run", run: () => openDockTool(tool) },
      });
    }
  }

  const focusedTool = sources.focusedToolCommands;
  if (focusedTool !== undefined) {
    for (const item of focusedTool.items) {
      // Text and tool-drawn nodes say or draw something; they are not
      // commands. A disabled control stays unreachable, as its button is.
      if (item.kind === "button") {
        if (item.disabled === true) continue;
        commands.push({
          id: `tool-command:${item.id}`,
          title: item.label,
          group: "Workspace",
          detail: focusedTool.toolLabel,
          keywords: [focusedTool.toolLabel, item.label],
          action: { kind: "run", run: item.onSelect },
        });
      } else if (item.kind === "menu") {
        for (const entry of item.items) {
          if (entry.disabled === true) continue;
          commands.push({
            id: `tool-command:${item.id}:${entry.id}`,
            title: entry.label,
            group: "Workspace",
            detail: `${focusedTool.toolLabel} — ${item.label}`,
            keywords: [focusedTool.toolLabel, entry.label],
            action: { kind: "run", run: () => item.onSelect(entry.id) },
          });
        }
      } else if (item.kind === "choice") {
        for (const option of item.options) {
          commands.push({
            id: `tool-command:${item.id}:${option.id}`,
            title: option.label,
            group: "Workspace",
            detail: `${focusedTool.toolLabel} — ${item.label}`,
            keywords: [focusedTool.toolLabel, item.label, option.label],
            action: { kind: "run", run: () => item.onChange(option.id) },
          });
        }
      }
    }
  }

  if (sources.onNewTodo !== undefined) {
    commands.push({
      id: "workspace:new-todo",
      title: "New to-do",
      group: "Actions",
      keywords: ["todo", "to-do", "add", "remember", "list"],
      action: { kind: "run", run: sources.onNewTodo },
    });
  }
  if (sources.onNewNote !== undefined) {
    commands.push({
      id: "workspace:new-note",
      title: "New note",
      group: "Actions",
      keywords: ["write", "add", "remember"],
      action: { kind: "run", run: sources.onNewNote },
    });
  }
  if (sources.onNewPrompt !== undefined) {
    commands.push({
      id: "workspace:new-prompt",
      title: "New prompt",
      group: "Actions",
      keywords: ["write", "save", "reuse"],
      action: { kind: "run", run: sources.onNewPrompt },
    });
  }
  if (sources.onOpenNavigator !== undefined) {
    commands.push({
      id: "workspace:navigator",
      title: "Open Navigator",
      group: "Workspace",
      keywords: ["ask", "assistant", "help"],
      action: { kind: "run", run: sources.onOpenNavigator },
    });
  }
  if (sources.onOpenZen !== undefined) {
    commands.push({
      id: "workspace:zen-mode",
      title: "Toggle Zen desk",
      group: "Workspace",
      keywords: ["zen", "desk", "side by side", "focus"],
      action: { kind: "run", run: sources.onOpenZen },
    });
  }

  return commands;
}

/**
 * Pin, settle, snooze and archive for the thread in front, under the row
 * menu's labels and conditions, except that Archive says "this thread". The
 * snooze times are flat, one command each, because the palette has no submenu.
 * A row names no thread: they all act on the one in front, and its title under
 * each of ten rows read every thread twice. A snooze's second line is when it
 * wakes.
 */
function frontThreadCommands(front: CommandFrontThread): ReadonlyArray<OctantCommand> {
  const { actions, thread } = front;
  const threadId = thread.navigationId ?? thread.threadId;
  const { pinned, closed, reopenLabel, snoozed } = threadRowRestState(thread);
  const commands: Array<OctantCommand> = [];
  const offer = (id: string, title: string, run: () => void, detail?: string): void => {
    commands.push({
      id: `thread:front:${id}`,
      title,
      group: "Threads",
      ...(detail === undefined ? {} : { detail }),
      keywords: ["this thread", "current thread", thread.title],
      action: { kind: "run", run },
    });
  };
  const { onPinThread, onCompleteThread, onReopenThread, onSnoozeThread, onWakeThread } = actions;
  if (front.onReviewMove) {
    commands.push({
      id: "thread:front:move-computer",
      title: "Move thread to another computer…",
      group: "Threads",
      detail: "Go on with it on a computer you have linked",
      keywords: ["transfer", "handover", "device", "environment", thread.title],
      action: { kind: "run", run: front.onReviewMove },
    });
  }
  if (onPinThread !== undefined) {
    offer(
      "pin",
      pinned ? "Unpin" : "Pin",
      () => onPinThread(threadId, !pinned),
      pinned ? "Let it stand among the other threads" : "Keep it at the top of the sidebar",
    );
  }
  if (closed) {
    if (onReopenThread !== undefined) {
      offer(
        "reopen",
        reopenLabel,
        () => onReopenThread(threadId),
        "Put it back among the threads you work on",
      );
    }
  } else if (onCompleteThread !== undefined) {
    offer(
      "settle",
      "Settle",
      () => onCompleteThread(threadId),
      "You are done with it for now; it moves to Settled",
    );
  }
  const { onSetAutoSettle } = actions;
  if (onSetAutoSettle !== undefined) {
    const never = thread.autoSettle === "never";
    offer(
      never ? "auto-settle-default" : "auto-settle-never",
      never ? "Settle automatically by default" : "Never settle automatically",
      () => onSetAutoSettle(threadId, never ? "default" : "never"),
      never ? "Follow the time set in Settings" : "Keep it among your threads until you settle it",
    );
  }
  if (snoozed) {
    if (onWakeThread !== undefined)
      offer("wake", "Wake", () => onWakeThread(threadId), "Show it again now");
  } else if (onSnoozeThread !== undefined) {
    for (const preset of threadSnoozeChoices(
      new Date(),
      timestampFormatHour12(),
      interfaceLocale,
    )) {
      offer(
        `snooze:${preset.id}`,
        `Snooze · ${preset.label}`,
        () => {
          // The list may have been built a while before it is run, so the wake
          // time is worked out again. A time of day that has since stopped
          // being offered keeps the one listed, and the host decides.
          const now = threadSnoozeChoices(new Date()).find((entry) => entry.id === preset.id);
          snoozeRow(thread, actions, (now ?? preset).until);
        },
        preset.whenLabel,
      );
    }
    const open = front.onCustomSnooze;
    if (open !== undefined) {
      const checkChoices = actions.checkChoicesFor?.(threadId);
      const request = {
        title: thread.title,
        checkChoices,
        onSnooze: (until: string) => snoozeRow(thread, actions, until),
      };
      if (checkChoices !== undefined)
        offer(
          "snooze:choices",
          "Snooze…",
          () => open({ ...request, choosePreset: true }),
          "Choose a time or pending checks",
        );
      offer("snooze:custom", "Snooze · Custom…", () => open(request), "Choose a day and a time");
    }
  }
  // Last, as in the row menu; Undo takes it back. It says which thread because
  // Archive alone is the page of that name, one row above it in a search.
  const { onArchiveThread } = actions;
  if (onArchiveThread !== undefined) {
    offer(
      "archive",
      "Archive this thread",
      () => onArchiveThread(threadId),
      "Take it out of the sidebar; find it again under Archive",
    );
  }
  return commands;
}

/** The commands that act on Zen itself, which keep it open when run from its desk. */
const ZEN_COMMAND_IDS: ReadonlySet<string> = new Set(["workspace:navigator", "workspace:zen-mode"]);

/**
 * The window's commands as Zen's desk offers them. Zen covers the workspace,
 * so a command that opens a thread, a page or a tool there leaves Zen first,
 * as Navigator showing a thread does; otherwise it would act behind the desk
 * where the person cannot see it. Opening Navigator (Zen's own panel) and
 * Zen's toggle act on Zen, and an address only fills the composer in focus.
 */
export function commandsInZen(
  commands: ReadonlyArray<OctantCommand>,
  exitZen: () => void,
): ReadonlyArray<OctantCommand> {
  return commands.map((command) => {
    const action = command.action;
    if (action.kind !== "run" || ZEN_COMMAND_IDS.has(command.id)) return command;
    return {
      ...command,
      action: {
        kind: "run",
        run: () => {
          exitZen();
          action.run();
        },
      },
    };
  });
}
