import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  readCodeRequests,
  answerCodeRequest,
  checkoutApprovalOpensThread,
  codeRequestId,
  type AgentCodeRequest,
} from "./agentCodeRequests";
import {
  answerWorkQuestionnaire,
  answerWorkRequest,
  answerWorkSecret,
  readWorkRequests,
  stepWorkQuestionnaire,
  workLevelChangeText,
  workQuestionnaireAwaitsComment,
  workQuestionnaireText,
  workRequestId,
  type AgentQuestionnaireAnswer,
  type AgentWorkRequest,
  type QuestionnaireHost,
} from "./agentWorkRequests";
import type {
  NativeHarnessApproval,
  NativeHarnessSessionView,
  ThreadRoute,
  Questionnaire,
} from "@octant/contracts";
import { nativeHarnessApprovalSessionAnswer } from "@octant/domain";
import {
  childDetailLines,
  childListLines,
  childrenAfterRead,
  childQuestion,
  listAgentChildren,
  pickAgentChild,
  readAgentChild,
  replyToAgentChild,
  type AgentChild,
} from "./agentChildren";
import {
  agentThreadPort,
  createAgentThread,
  openAgentThreadById,
  pickAgentModel,
  attachAgentThread,
  isAgentSnapshotRunning,
  type AgentThreadPort,
  type AgentThreadSnapshot,
} from "./agentThread";
import { takeSteeringFollowUp, type AgentSteeringFollowUp } from "./agentSteeringFollowUp";
import { randomUUID } from "node:crypto";
import { readdir } from "node:fs/promises";
import { join, relative } from "node:path";
import {
  activateAgentFollowUp,
  answerAgentQuestion,
  attachmentMediaType,
  changeAgentThreadModel,
  commandAgentSession,
  contextPercent,
  approvalDecisionBody,
  approvalText,
  chosenCommandHosts,
  decideAgentApproval,
  preselectedCommandHosts,
  listAgentModels,
  startableAgentModels,
  listAgentNavigation,
  type AgentNavigationThread,
  openAgentSideChat,
  previewAgentFollowUp,
  readAgentGoal,
  readAgentSession,
  reviseAgentGoal,
  steerAgent,
  takeAgentSteering,
  uploadAgentAttachment,
  type AgentModelChoice,
} from "./agentHost";
import {
  forkAgentThread,
  listAgentCheckpoints,
  markAgentCheckpoint,
  restoreAgentCheckpoint,
  type AgentBranchResult,
} from "./agentBranches";
import { AgentWake, followAgentThread } from "./agentLiveFeed";
import {
  decideSiteApproval,
  listAgentSiteApprovals,
  type AgentSiteApproval,
} from "./agentSiteApprovals";
import { notifyDesktop } from "./agentNotify";
import {
  defaultCheckpointLabel,
  describeAgentGoal,
  describeAgentGoalLedger,
  goalPanelPageSize,
  goalPanelRequest,
  approvalPanelHosts,
  paletteFor,
  readTuiApprovalAnswer,
  retryFooterText,
  statusLineFrom,
  tasksFrom,
  transcriptFrom,
  type TuiPalette,
  type TuiThemeId,
  type TuiToolLine,
  type TuiTranscriptEntry,
  approvalPanelOutsideContent,
  mentionAttachmentPath,
} from "./agentTuiModel";
import { ProjectBootstrap, McpServerConnectionListing, decodeHostAnswer } from "@octant/contracts";
import { agentTuiMark } from "./agentTuiMark";
import { agentFileMentions, completeAgentFileMention } from "./agentTuiMentions";
import { compactTextChunks, terminalMarkdownTables } from "./agentTuiMarkdown";
import { agentTuiLayout } from "./agentTuiLayout";
import type { OpenedLocalControlSession } from "./localControl";
import {
  readAgentDiff,
  searchAgentCheckoutPaths,
  selectAgentDiff,
  type AgentDiff,
} from "./agentDiff";

export interface RunAgentTuiInput {
  readonly session: OpenedLocalControlSession;
  readonly threadId: string;
  readonly mode?: ThreadRoute;
  readonly themeId?: TuiThemeId | undefined;
  readonly pollIntervalMs?: number;
  readonly signal?: AbortSignal;
  /** Start with tool diffs and output expanded (what Ctrl+E toggles). */
  readonly verbose?: boolean;
  /** No desktop notification when a turn ends. */
  readonly quiet?: boolean;
  /** Sent as the first message once the thread has been read, as if typed. */
  readonly openingPrompt?: string;
}

const MAX_FILE_SUGGESTIONS = 8;
const MAX_SCANNED_FILES = 4_000;
const SKIPPED_DIRECTORIES = new Set(["node_modules", ".git", "dist", "build", ".cache"]);

type OpenTui = typeof import("@opentui/core");

const HINT =
  "Enter sends · Enter while working queues a note · Esc stops · Ctrl+E details · Ctrl+R reasoning · PgUp/PgDn scroll · ? help";
const REASONING_FENCE = /```(?:reasoning|thinking)\n([\s\S]*?)```|<think>([\s\S]*?)<\/think>/g;
const QUIT_WINDOW_MS = 1_500;
/** Which list or panel the screen shows in place of the hint, if any. */
type TuiListing =
  | "threads"
  | "models"
  | "agents"
  | "agent"
  | "goal"
  | "palette"
  | "files"
  | undefined;

type ComposerDraftProvenance = {
  readonly threadId: string;
  readonly requestId?: string;
};

const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧"];
const SHOWN_TOOL_LINES = 4;
const SHOWN_TASKS = 6;

/**
 * The full-screen terminal front end for one harness thread: the same
 * conversation, actions, questions, and follow-ups the app shows, drawn with
 * the app's own theme tokens. The terminal library is loaded only here, so
 * `--plain` and every other command never touch it; a host that cannot load
 * it falls back to the line mode rather than failing the command.
 */
export async function runAgentTui(input: RunAgentTuiInput): Promise<number | "unavailable"> {
  let tui: OpenTui;
  try {
    tui = await import("@opentui/core");
  } catch {
    return "unavailable";
  }
  const renderer = await tui.createCliRenderer({
    exitOnCtrlC: false,
    targetFps: 30,
    useMouse: true,
  });
  // From here the terminal is in raw mode on the alternate screen; every
  // exit, including a failure while setting up, must give it back.
  try {
    const mode = (await renderer.waitForThemeMode(400)) === "light" ? "light" : "dark";
    const screen = mountAgentScreen(tui, renderer, paletteFor(input.themeId, mode), input);
    return await screen.run();
  } finally {
    renderer.destroy();
  }
}

/** Mounts the screen on a renderer the caller owns, so a test renderer can capture it. */
export function mountAgentScreen(
  tui: OpenTui,
  renderer: Awaited<ReturnType<OpenTui["createCliRenderer"]>>,
  palette: TuiPalette,
  input: RunAgentTuiInput,
): { readonly run: () => Promise<number>; readonly refresh: () => Promise<void> } {
  const screen = new AgentScreen(tui, renderer, palette, input);
  return { run: () => screen.run(), refresh: () => screen.refresh() };
}

class AgentScreen {
  readonly #tui: OpenTui;
  readonly #renderer: Awaited<ReturnType<OpenTui["createCliRenderer"]>>;
  readonly #palette: TuiPalette;
  readonly #input: RunAgentTuiInput;
  #thread: AgentThreadSnapshot | undefined;
  #port: AgentThreadPort;
  #session: NativeHarnessSessionView | null | undefined;
  /** A Browser call waiting on a site; not a harness approval, so read on its own. */
  #siteApproval: AgentSiteApproval | undefined;
  /** The hosts ticked on the waiting command approval that lists them. */
  #hostTicks:
    | { readonly approvalId: string; readonly ticked: ReadonlySet<number>; readonly page: number }
    | undefined;
  #codeRequest: AgentCodeRequest | undefined;
  #workRequest: AgentWorkRequest | undefined;
  /** The answers given so far to the waiting Work or Chat questionnaire, bound to its request. */
  #questionnaireAnswers:
    | { readonly requestId: string; readonly answers: ReadonlyArray<AgentQuestionnaireAnswer> }
    | undefined;
  /**
   * The masked answer being typed to a Work question that asks for a secret.
   * It lives only here: the composer is blurred while it is typed, the panel
   * shows only its length, and it is dropped once sent, cleared or the
   * request changes, so it never reaches the transcript, a draft or a note.
   */
  #secret: { readonly requestId: string; value: string } | undefined;
  #destroyed = false;
  #refreshSequence = 0;
  #lastAskId: string | undefined;
  #composerDraft: ComposerDraftProvenance | undefined;
  #settingComposerText = false;
  #requestReadRefusal: string | undefined;
  #note = "";
  #drawn = "";
  #streamingStructure = "";
  #updateStreaming: ((text: string) => void) | undefined;
  #streamingText = "";
  #ticks = 0;
  #lastCtrlC = 0;
  #flushingSteering = false;
  readonly #steeringFollowUps = new Map<string, AgentSteeringFollowUp>();
  #verbose = false;
  #showReasoning = false;
  #showHelp = false;
  #threadId: string;
  #mode: ThreadRoute;
  /**
   * The thread a Side Chat is about, while the screen shows that Side Chat.
   * Steering and goal changes are refused here: Side Chat only reads.
   */
  #home: { readonly threadId: string; readonly mode: ThreadRoute } | undefined;
  #threads: ReadonlyArray<AgentNavigationThread> = [];
  #models: ReadonlyArray<AgentModelChoice> = [];
  readonly #wake = new AgentWake();
  /** Ends the live feed of the thread on screen; a switch starts a new one. */
  #feed = new AbortController();
  #listing: TuiListing;
  /** The helper agents `/agents` last listed, and the lines of the one `/agent N` opened. */
  #children: ReadonlyArray<AgentChild> = [];
  #childLines: ReadonlyArray<string> = [];
  /** The goal ledger the Goal panel shows, read when /goal opened it. */
  #goalLines: ReadonlyArray<string> = [];
  #diff: Extract<AgentDiff, { kind: "ready" }> | undefined;
  #checkoutChanges: AgentDiff | undefined;
  #checkoutChangesReadAt: number | undefined;
  #mcpLines = ["MCP: unreported"];
  #lastMcpRead = 0;
  #showSidebar: boolean | undefined;
  #showInfo: boolean | undefined;
  #markdownCache = new Map<string, import("@opentui/core").StyledText>();
  #suggestions:
    | { readonly kind: "file" | "thread"; readonly items: ReadonlyArray<string> }
    | undefined;
  #files: ReadonlyArray<string> | undefined;
  #filesRoot: string | undefined = process.cwd();
  /** The Project and checkout the file cache and root belong to. */
  #filesKey: string | undefined;
  #wasRunning = false;
  #pendingFollowUp:
    | { readonly suggestionId: string; readonly turnId: string; readonly prompt: string }
    | undefined;
  #resolveExit: ((code: number) => void) | undefined;

  readonly #sidebar;
  readonly #info;
  readonly #header;
  readonly #transcript;
  readonly #panel;
  readonly #panelText;
  readonly #tasks;
  readonly #tasksText;
  readonly #composerBox;
  readonly #composer;
  readonly #noteText;
  readonly #footer;

  constructor(
    tui: OpenTui,
    renderer: Awaited<ReturnType<OpenTui["createCliRenderer"]>>,
    palette: TuiPalette,
    input: RunAgentTuiInput,
  ) {
    this.#tui = tui;
    this.#renderer = renderer;
    renderer.on("destroy", () => {
      this.#destroyed = true;
    });
    this.#palette = palette;
    this.#input = input;
    this.#verbose = input.verbose === true;
    this.#threadId = input.threadId;
    this.#mode = input.mode ?? THREAD_ROUTE.text;
    this.#port = agentThreadPort(input.session, this.#mode, input.threadId);
    const { BoxRenderable, TextRenderable, ScrollBoxRenderable, TextareaRenderable } = tui;
    const root = new BoxRenderable(renderer, {
      width: "100%",
      height: "100%",
      flexDirection: "column",
      backgroundColor: palette.background,
    });
    this.#header = new TextRenderable(renderer, { content: "", height: 1, paddingLeft: 1 });
    this.#transcript = new ScrollBoxRenderable(renderer, {
      flexGrow: 1,
      flexShrink: 1,
      stickyScroll: true,
      stickyStart: "bottom",
      paddingLeft: 1,
      paddingRight: 1,
      contentOptions: { flexDirection: "column", gap: 1 },
    });
    this.#panel = new BoxRenderable(renderer, {
      border: true,
      borderStyle: "rounded",
      borderColor: palette.border,
      titleColor: palette.textSecondary,
      paddingLeft: 1,
      paddingRight: 1,
      marginLeft: 1,
      marginRight: 1,
      flexShrink: 0,
      visible: false,
    });
    this.#panelText = new TextRenderable(renderer, { content: "", wrapMode: "word" });
    this.#panel.add(this.#panelText);
    this.#tasks = new BoxRenderable(renderer, {
      border: true,
      borderStyle: "rounded",
      borderColor: palette.border,
      titleColor: palette.textSecondary,
      paddingLeft: 1,
      paddingRight: 1,
      marginLeft: 1,
      marginRight: 1,
      flexShrink: 0,
      visible: false,
    });
    this.#tasksText = new TextRenderable(renderer, { content: "", wrapMode: "word" });
    this.#tasks.add(this.#tasksText);
    const composerBox = new BoxRenderable(renderer, {
      border: true,
      borderStyle: "rounded",
      borderColor: palette.border,
      focusedBorderColor: palette.accent,
      marginLeft: 1,
      marginRight: 1,
      marginTop: 1,
      paddingLeft: 1,
      height: 5,
      flexShrink: 0,
    });
    this.#composer = new TextareaRenderable(renderer, {
      placeholder: "Type a prompt",
      placeholderColor: palette.muted,
      textColor: palette.text,
      backgroundColor: palette.background,
      focusedBackgroundColor: palette.background,
      flexGrow: 1,
      keyBindings: [
        { name: "return", action: "submit" },
        { name: "return", shift: true, action: "newline" },
      ],
      onContentChange: () => this.#recordComposerContent(),
      onSubmit: () =>
        void this.#submit().catch(() => {
          this.#note = "The host request failed. Retry the command.";
          this.#draw();
        }),
    });
    this.#composerBox = composerBox;
    composerBox.add(this.#composer);
    this.#noteText = new TextRenderable(renderer, { content: "", height: 1, paddingLeft: 2 });
    this.#footer = new TextRenderable(renderer, { content: "", height: 1, paddingLeft: 2 });
    root.add(this.#header);
    const body = new BoxRenderable(renderer, { flexDirection: "row", flexGrow: 1, flexShrink: 1 });
    this.#sidebar = new TextRenderable(renderer, {
      width: 26,
      paddingLeft: 1,
      paddingRight: 1,
      wrapMode: "word",
      content: "",
      fg: palette.textSecondary,
    });
    this.#info = new TextRenderable(renderer, {
      width: 28,
      paddingLeft: 1,
      paddingRight: 1,
      wrapMode: "word",
      content: "",
      fg: palette.textSecondary,
    });
    body.add(this.#sidebar);
    body.add(this.#transcript);
    body.add(this.#info);
    root.add(body);
    renderer.on("resize", () => this.#draw());
    root.add(this.#tasks);
    this.#transcript.add(this.#panel);
    root.add(composerBox);
    root.add(this.#noteText);
    root.add(this.#footer);
    renderer.root.add(root);
    this.#composer.focus();
  }

  run(): Promise<number> {
    return new Promise((resolve) => {
      this.#resolveExit = resolve;
      this.#renderer.keyInput.on("paste", (event) => {
        const request = this.#secretQuestion();
        if (request === undefined) return;
        event.preventDefault();
        // Kept as pasted (a PEM key spans lines); Enter, not a pasted newline, sends it.
        this.#typeSecret(request, new TextDecoder().decode(event.bytes).replace(/\r\n?/g, "\n"));
      });
      const reportAsyncFailure = () => {
        if (this.#destroyed) return;
        this.#note = "The host request failed. Retry the command.";
        this.#draw();
      };
      this.#renderer.keyInput.on("keypress", (key) => {
        const secretRequest = this.#secretQuestion();
        if (secretRequest !== undefined && !key.ctrl && !key.meta) {
          const typed = key.sequence;
          if (key.name === "return" || key.name === "kpenter") {
            key.preventDefault();
            void this.#sendSecret(secretRequest).catch(reportAsyncFailure);
            return;
          }
          if (key.name === "escape" || key.name === "backspace") {
            key.preventDefault();
            this.#typeSecret(
              secretRequest,
              "",
              key.name === "escape" ? 0 : lastGraphemeStart(this.#secret?.value ?? ""),
            );
            return;
          }
          if (
            typed.length > 0 &&
            !typed.startsWith("\x1b") &&
            key.name !== "tab" &&
            ![...typed].some((character) => (character.codePointAt(0) ?? 0) < 0x20)
          ) {
            key.preventDefault();
            this.#typeSecret(secretRequest, typed);
            return;
          }
        }
        if (key.ctrl && key.name === "c") {
          // With text selected, Ctrl+C copies it, as in any terminal; otherwise
          // it stops the turn first, and a second press right after quits.
          const selected = this.#renderer.getSelection()?.getSelectedText() ?? "";
          if (selected.trim().length > 0) {
            void this.#copy(selected).catch(reportAsyncFailure);
            this.#renderer.clearSelection();
            return;
          }
          const now = Date.now();
          const again = now - this.#lastCtrlC < QUIT_WINDOW_MS;
          this.#lastCtrlC = now;
          if (again || !isAgentSnapshotRunning(this.#thread)) resolve(0);
          else void this.#interrupt().catch(reportAsyncFailure);
        } else if (key.name === "escape") {
          if (this.#diff !== undefined) {
            this.#diff = undefined;
            this.#draw();
          } else void this.#interrupt().catch(reportAsyncFailure);
        } else if (key.ctrl && key.name === "b") {
          this.#showSidebar = !(this.#showSidebar ?? agentTuiLayout(this.#renderer.width).sidebar);
          this.#draw();
        } else if (key.ctrl && key.name === "g") {
          this.#showInfo = !(this.#showInfo ?? agentTuiLayout(this.#renderer.width).info);
          this.#draw();
        } else if ((key.ctrl && key.name === "j") || key.sequence === "\n") {
          // Ctrl+J is a raw line feed on terminals without modified-key support.
          key.preventDefault();
          void this.#openNextWaiting().catch(reportAsyncFailure);
        } else if (key.ctrl && key.name === "p") {
          this.#listing = this.#listing === "palette" ? undefined : "palette";
          this.#draw();
        } else if (key.ctrl && key.name === "o") {
          void this.#pauseOrResume().catch(reportAsyncFailure);
        } else if (key.name === "tab" && this.#suggestions?.items[0] !== undefined) {
          const suggestion = this.#suggestions.items[0];
          const completed =
            this.#suggestions.kind === "file"
              ? completeAgentFileMention(suggestion.slice(1))
              : suggestion;
          this.#setComposerText(
            this.#composer.plainText.replace(
              /(^|\s)([@#])(?:"(?:\\.|[^"\\])*"?|[^\s@#]*)$/,
              (_match, leading: string) => leading + completed + " ",
            ),
          );
          this.#suggestions = undefined;
          this.#draw();
        } else if (key.ctrl && key.name === "e") {
          this.#verbose = !this.#verbose;
          this.#draw();
        } else if (key.ctrl && key.name === "r") {
          this.#showReasoning = !this.#showReasoning;
          this.#draw();
        } else if (key.name === "pageup" || key.name === "pagedown") {
          const page = Math.max(1, this.#transcript.height - 2);
          this.#transcript.scrollBy(key.name === "pageup" ? -page : page);
        } else if (key.name === "home" && key.ctrl) {
          this.#transcript.scrollTo(0);
        } else if (key.name === "end" && key.ctrl) {
          this.#transcript.scrollTo(this.#transcript.scrollHeight);
        } else if (!key.ctrl && !key.meta) {
          // The composer has not taken the key yet; look after it has.
          setTimeout(() => void this.#suggest().catch(() => undefined), 0);
        }
      });
      void listAgentModels(
        this.#input.session,
        this.#port.mode === THREAD_ROUTE.checkout ? "coding" : this.#port.mode,
      )
        .then((models) => {
          this.#models = models;
          this.#draw();
        })
        .catch(() => undefined);
      this.#input.signal?.addEventListener("abort", () => resolve(1), { once: true });
      const stopped = new AbortController();
      const stop = () => {
        stopped.abort();
        this.#feed.abort();
      };
      this.#input.signal?.addEventListener("abort", stop, { once: true });
      this.#renderer.on("destroy", stop);
      this.#follow(this.#mode);
      void this.#redrawOnChange(stopped.signal).catch(() => undefined);
      const opening = this.#input.openingPrompt;
      if (opening !== undefined) {
        // Through the composer, so @file mentions and slash commands in the
        // opening prompt behave exactly as they would typed.
        void this.refresh()
          .then(() => {
            this.#setComposerText(opening);
            return this.#submit();
          })
          .catch(reportAsyncFailure);
      }
    });
  }

  /**
   * Redraws whenever the thread changes. One read at a time: changes that
   * land during a read wake the next one rather than queueing more.
   */
  async #redrawOnChange(signal: AbortSignal): Promise<void> {
    // Harness questions and approvals have no stream; this is how long one can
    // wait unseen while the thread itself is quiet.
    const fallback = this.#input.pollIntervalMs ?? 1_000;
    while (!signal.aborted) {
      await this.refresh().catch(() => undefined);
      await this.#wake.next(fallback, signal);
    }
  }

  #follow(mode: ThreadRoute): void {
    this.#feed.abort();
    this.#feed = new AbortController();
    followAgentThread(this.#input.session, mode, this.#threadId, this.#wake, this.#feed.signal);
  }

  #captureComposerDraft(): ComposerDraftProvenance {
    return {
      threadId: this.#threadId,
      ...(this.#lastAskId === undefined ? {} : { requestId: this.#lastAskId }),
    };
  }

  #recordComposerContent(): void {
    if (this.#settingComposerText) return;
    const text = this.#composer.plainText;
    if (text.length === 0) {
      this.#composerDraft = undefined;
      return;
    }
    this.#composerDraft ??= this.#captureComposerDraft();
  }

  #setComposerText(
    text: string,
    provenance: ComposerDraftProvenance | undefined = this.#composerDraft,
  ): void {
    this.#settingComposerText = true;
    try {
      this.#composer.setText(text);
    } finally {
      this.#settingComposerText = false;
    }
    this.#composerDraft =
      text.length === 0 ? undefined : (provenance ?? this.#captureComposerDraft());
  }

  /** The waiting Work question that asks for a secret, typed into the masked entry. */
  #secretQuestion(): AgentWorkRequest | undefined {
    const request = this.#workRequest;
    return request?.kind === "question" && request.secret === true ? request : undefined;
  }

  /** Appends to the masked answer, after keeping its first `keep` characters. */
  #typeSecret(request: AgentWorkRequest, text: string, keep?: number): void {
    const id = workRequestId(request);
    const value = this.#secret?.requestId === id ? this.#secret.value : "";
    this.#secret = { requestId: id, value: value.slice(0, keep ?? value.length) + text };
    this.#draw();
  }

  async #sendSecret(request: AgentWorkRequest): Promise<void> {
    const value = this.#secret?.requestId === workRequestId(request) ? this.#secret.value : "";
    // Dropped before the host answers, so a failure cannot leave it behind.
    this.#secret = undefined;
    this.#note = (await answerWorkSecret(this.#input.session, request, value)) ?? "";
    await this.refresh();
  }

  /**
   * The question set answered here one question at a time: a Work request's,
   * or the one a folderless turn is parked on, whose host takes only the whole
   * structured response.
   */
  #openQuestionnaire():
    | {
        readonly id: string;
        readonly questionnaire: Questionnaire;
        readonly host: QuestionnaireHost;
      }
    | undefined {
    const request = this.#workRequest;
    if (request !== undefined)
      return request.kind === "question" &&
        request.secret !== true &&
        request.questionnaire !== undefined
        ? {
            id: workRequestId(request),
            questionnaire: request.questionnaire,
            host: THREAD_ROUTE.folder,
          }
        : undefined;
    const asked = this.#thread?.pendingQuestion;
    return asked?.questionnaire !== undefined &&
      this.#codeRequest === undefined &&
      !this.#session?.questions.some((question) => question.status === "pending")
      ? { id: asked.id, questionnaire: asked.questionnaire, host: THREAD_ROUTE.text }
      : undefined;
  }

  /** A bare "?" is a questionnaire answer or comment here, not the key list (Work accepts it). */
  #answersWorkQuestionnaire(): boolean {
    return this.#openQuestionnaire() !== undefined;
  }

  #awaitsQuestionnaireComment(): boolean {
    const open = this.#openQuestionnaire();
    return (
      open !== undefined &&
      workQuestionnaireAwaitsComment(open.questionnaire, this.#answersTo(open.id))
    );
  }

  #answersTo(requestId: string): ReadonlyArray<AgentQuestionnaireAnswer> {
    return this.#questionnaireAnswers?.requestId === requestId
      ? this.#questionnaireAnswers.answers
      : [];
  }

  async refresh(): Promise<void> {
    const refreshSequence = ++this.#refreshSequence;
    const readingThreadId = this.#threadId;
    const readingMode = this.#mode;
    const [thread, session, sites, codeRequests, workRequests] = await Promise.all([
      this.#port.read(),
      readAgentSession(this.#input.session, this.#threadId),
      listAgentSiteApprovals(this.#input.session, this.#port.mode, this.#threadId).catch(() => []),
      readingMode === THREAD_ROUTE.checkout
        ? readCodeRequests(this.#input.session, readingThreadId)
        : Promise.resolve({ kind: "ready", requests: [] } as const),
      readingMode === THREAD_ROUTE.folder
        ? readWorkRequests(this.#input.session, readingThreadId)
        : Promise.resolve({ kind: "ready", requests: [] } as const),
    ]);
    let navigationFailed = false;
    const navigation = await listAgentNavigation(this.#input.session, readingMode).catch(() => {
      navigationFailed = true;
      return this.#threads;
    });
    if (
      this.#destroyed ||
      refreshSequence !== this.#refreshSequence ||
      readingThreadId !== this.#threadId ||
      readingMode !== this.#mode
    )
      return;
    if (navigationFailed) this.#note = "Thread list unavailable; retrying.";
    else if (this.#note === "Thread list unavailable; retrying.") this.#note = "";
    this.#threads = navigation;
    // A checkout thread's checkout can change without its Project changing, and a
    // managed worktree is not the Project root, so the cache follows both.
    const filesKey = `${thread?.projectId ?? ""}\u0000${thread?.checkoutId ?? ""}`;
    if (filesKey !== this.#filesKey) {
      this.#filesKey = filesKey;
      this.#files = undefined;
      this.#filesRoot = thread?.mode === THREAD_ROUTE.text ? process.cwd() : undefined;
      if (thread?.projectId !== undefined && thread.checkoutKind !== "managed-worktree") {
        const projects = await this.#input.session.send({
          path: "/api/projects/bootstrap",
          method: "GET",
        });
        if (
          this.#destroyed ||
          refreshSequence !== this.#refreshSequence ||
          readingThreadId !== this.#threadId
        )
          return;
        if (projects.status === 200) {
          const project = decodeHostAnswer(ProjectBootstrap)(projects.body).active.find(
            (project) => String(project.id) === thread.projectId,
          );
          if (project?.type === THREAD_ROUTE.checkout || project?.type === THREAD_ROUTE.folder)
            this.#filesRoot = project.binding?.canonicalRoot;
        }
      }
    }
    this.#thread = thread;
    this.#session = session === "unavailable" ? undefined : session;
    this.#siteApproval = sites[0];
    const refusedRequestRead =
      codeRequests.kind === "refused"
        ? codeRequests
        : workRequests.kind === "refused"
          ? workRequests
          : undefined;
    this.#requestReadRefusal = refusedRequestRead?.message;
    if (refusedRequestRead === undefined) {
      this.#codeRequest = codeRequests.kind === "ready" ? codeRequests.requests[0] : undefined;
      this.#workRequest = workRequests.kind === "ready" ? workRequests.requests[0] : undefined;
      if (
        this.#questionnaireAnswers !== undefined &&
        this.#openQuestionnaire()?.id !== this.#questionnaireAnswers.requestId
      )
        this.#questionnaireAnswers = undefined;
      if (
        this.#secret !== undefined &&
        (this.#workRequest === undefined ||
          workRequestId(this.#workRequest) !== this.#secret.requestId)
      )
        this.#secret = undefined;
      if (this.#note.startsWith("Provider requests are unavailable: ")) this.#note = "";
    } else {
      this.#note = `Provider requests are unavailable: ${refusedRequestRead.message}`;
    }
    const running = isAgentSnapshotRunning(thread);
    if (this.#wasRunning && !running && this.#input.quiet !== true) {
      const outcome = thread?.turns.at(-1)?.outcome ?? "ended";
      notifyDesktop(
        "Octant",
        `${thread?.title ?? "Thread"} — turn ${outcome === "completed" ? "finished" : outcome}`,
      );
    }
    this.#wasRunning = running;
    if (Date.now() - this.#lastMcpRead >= 10000) {
      this.#lastMcpRead = Date.now();
      void this.#input.session
        .send({ path: "/api/extensions/connections", method: "POST", body: { kind: "list" } })
        .then((response) => {
          this.#mcpLines =
            response.status === 200
              ? decodeHostAnswer(McpServerConnectionListing)(response.body).servers.map(
                  (server) => `${server.serverName}: ${server.state}`,
                )
              : ["MCP: unreported"];
          if (this.#mcpLines.length === 0) this.#mcpLines = ["No host MCP servers"];
          this.#draw();
        })
        .catch(() => {
          this.#mcpLines = ["MCP: unavailable"];
        });
    }
    this.#draw();
    // Not awaited: a Chat send answers only when its turn ends, and the
    // redraws that show the reply arriving are this same loop.
    void this.#flushSteering().catch(() => undefined);
  }

  /** Live matches for an `@file` or `#thread` token at the end of the composer. */
  async #suggest(): Promise<void> {
    if (this.#destroyed) return;
    const text = this.#composer.plainText;
    const token = /(?:^|\s)([@#])(?:"((?:\\.|[^"\\])*)"?|([^\s@#]*))$/.exec(text);
    if (token === null) {
      if (this.#suggestions !== undefined) {
        this.#suggestions = undefined;
        this.#draw();
      }
      return;
    }
    const needle = (token[2] ?? token[3] ?? "").toLowerCase();
    if (token[1] === "#") {
      if (this.#threads.length === 0)
        this.#threads = await listAgentNavigation(this.#input.session, this.#mode);
      const items = this.#threads
        .filter((thread) => String(thread.id) !== this.#threadId)
        .filter((thread) => thread.title.toLowerCase().includes(needle))
        .slice(0, MAX_FILE_SUGGESTIONS)
        .map((thread) => `#${thread.title}`);
      this.#suggestions = { kind: "thread", items };
    } else {
      const thread = this.#thread;
      const files =
        thread?.mode === THREAD_ROUTE.checkout && thread.checkoutId !== undefined
          ? await searchAgentCheckoutPaths(
              this.#input.session,
              thread.id,
              thread.checkoutId,
              token[2] ?? token[3] ?? "",
            )
          : (this.#files ??= this.#filesRoot === undefined ? [] : await scanFiles(this.#filesRoot));
      if (this.#destroyed) return;
      const items = files
        .filter((file) => file.toLowerCase().includes(needle))
        .slice(0, MAX_FILE_SUGGESTIONS)
        .map((file) => `@${file}`);
      this.#suggestions = { kind: "file", items };
    }
    this.#draw();
  }

  /** `@file` tokens become attachments, `#thread` tokens become mentions; the prompt keeps the names. */
  async #resolveMentions(text: string): Promise<{
    readonly prompt: string;
    readonly attachmentIds: string[];
    readonly threadMentionIds: string[];
    readonly refused: string[];
  }> {
    const attachmentIds: string[] = [];
    const threadMentionIds: string[] = [];
    const refused: string[] = [];
    const fileMentions = agentFileMentions(text);
    for (const mention of fileMentions) {
      const path = mention.path;
      if (attachmentMediaType(path) === undefined) continue;
      // Coding runtimes read source paths inside the bound Project. Images use
      // the mode's staged attachment route, as in the app composer.
      if (this.#port.mode !== THREAD_ROUTE.text && !attachmentMediaType(path)?.startsWith("image/"))
        continue;
      const attached = mentionAttachmentPath({
        path,
        filesRoot: this.#filesRoot,
        checkoutKind: this.#thread?.checkoutKind,
      });
      if (attached.kind === "refused") {
        refused.push(attached.message);
        continue;
      }
      const uploaded = await uploadAgentAttachment(
        this.#input.session,
        this.#threadId,
        attached.path,
        this.#port.mode,
      );
      if (uploaded.kind === "uploaded") attachmentIds.push(uploaded.attachmentId);
      else refused.push(uploaded.message);
    }
    let prompt = text;
    for (const mention of [...fileMentions].reverse()) {
      prompt = prompt.slice(0, mention.start) + mention.path + prompt.slice(mention.end);
    }
    for (const match of text.matchAll(/(?:^|\s)#([^\s@#]+)/g)) {
      const fragment = (match[1] ?? "").toLowerCase();
      if (this.#threads.length === 0)
        this.#threads = await listAgentNavigation(this.#input.session, this.#mode);
      const byNumber = /^\d+$/.test(fragment) ? this.#threads[Number(fragment) - 1] : undefined;
      const thread =
        byNumber ??
        this.#threads.find(
          (entry) => entry.title.toLowerCase().replace(/\s+/g, "-") === fragment,
        ) ??
        this.#threads.find((entry) => entry.title.toLowerCase().includes(fragment));
      if (thread === undefined) continue;
      threadMentionIds.push(String(thread.id));
      prompt = prompt.replace(match[0], `${match[0].startsWith(" ") ? " " : ""}${thread.title}`);
    }
    return {
      prompt,
      attachmentIds,
      threadMentionIds,
      refused,
    };
  }

  async #switchThread(threadId: string, mode: ThreadRoute = THREAD_ROUTE.text): Promise<void> {
    const opened = await openAgentThreadById(this.#input.session, threadId);
    if (opened.kind === "refused") {
      this.#note = opened.message;
      this.#draw();
      return;
    }
    if (this.#composerDraft?.requestId !== undefined) this.#setComposerText("");
    this.#diff = undefined;
    this.#checkoutChanges = undefined;
    this.#checkoutChangesReadAt = undefined;
    this.#requestReadRefusal = undefined;
    this.#codeRequest = undefined;
    this.#workRequest = undefined;
    this.#questionnaireAnswers = undefined;
    this.#secret = undefined;
    this.#hostTicks = undefined;
    mode = opened.mode;
    this.#threadId = threadId;
    this.#mode = mode;
    this.#port = agentThreadPort(this.#input.session, mode, threadId);
    this.#follow(mode);
    this.#drawn = "";
    this.#updateStreaming = undefined;
    this.#streamingStructure = "";
    this.#lastAskId = undefined;
    this.#listing = undefined;
    this.#children = [];
    this.#childLines = [];
    this.#pendingFollowUp = undefined;
    for (const child of this.#transcript.getChildren()) {
      if (child !== this.#panel) child.destroyRecursively();
    }
    await this.refresh();
    if (!this.#destroyed) this.#transcript.scrollTo(this.#transcript.scrollHeight);
  }

  async #openNextWaiting(): Promise<void> {
    const next = this.#threads.find(
      (thread) => thread.awaitingInput && thread.id !== this.#threadId,
    );
    if (next === undefined) this.#note = "No other waiting thread is currently reported.";
    else await this.#switchThread(next.id, next.mode);
    this.#draw();
  }

  /**
   * A note the lead never reached during its turn becomes the next prompt.
   * The host hands the queued notes to one client only, so a second terminal
   * or the app watching the same turn end cannot send them again.
   */
  async #flushSteering(): Promise<void> {
    const queued = (this.#session?.steering ?? []).filter((note) => note.status === "queued");
    if (
      queued.length === 0 ||
      this.#flushingSteering ||
      this.#steeringFollowUps.has(this.#threadId) ||
      this.#thread === undefined ||
      isAgentSnapshotRunning(this.#thread) ||
      this.#session?.session.status === "running"
    ) {
      return;
    }
    this.#flushingSteering = true;
    const threadId = this.#threadId;
    const port = this.#port;
    try {
      const retained = await takeSteeringFollowUp({
        displayedText: queued.map((note) => note.text).join("\n\n"),
        take: () => takeAgentSteering(this.#input.session, threadId),
        send: (text) => port.send(text),
      });
      if (retained !== undefined) this.#steeringFollowUps.set(threadId, retained);
    } finally {
      this.#flushingSteering = false;
      this.#draw();
    }
  }

  /** Copies through the terminal (OSC 52, works over SSH) and the host clipboard, best effort. */
  async #copy(text: string): Promise<void> {
    let copied = false;
    try {
      copied = this.#renderer.copyToClipboardOSC52(text);
    } catch {
      // A terminal without OSC 52 just says no; the host clipboard may still take it.
    }
    try {
      const host = this.#tui.createHostClipboard();
      const written = await host.writeText(text);
      copied = copied || written.status === "written";
      await host.dispose();
    } catch {
      // No host clipboard on this machine.
    }
    const lines = text.split("\n").length;
    this.#note = copied
      ? `Copied ${lines === 1 ? `${text.length} characters` : `${lines} lines`}.`
      : "This terminal does not let Octant reach the clipboard.";
    this.#draw();
  }

  async #interrupt(): Promise<void> {
    if (this.#thread === undefined) return;
    const result = await this.#port.interrupt();
    this.#note =
      result.kind === "refused"
        ? result.message
        : result.kind === "interrupted"
          ? "Stopping the turn…"
          : "Nothing is running.";
    await this.refresh();
  }

  /**
   * The hosts ticked on this approval: the person's own ticks, or the host's
   * preselection until they change one.
   */
  #ticked(approval: NativeHarnessApproval): ReadonlySet<number> {
    return this.#hostTicks !== undefined && this.#hostTicks.approvalId === String(approval.id)
      ? this.#hostTicks.ticked
      : preselectedCommandHosts(approval);
  }

  /** The page of the approval's host list on screen. */
  #hostPage(approval: NativeHarnessApproval): number {
    return this.#hostTicks !== undefined && this.#hostTicks.approvalId === String(approval.id)
      ? this.#hostTicks.page
      : 0;
  }

  #draw(): void {
    if (this.#destroyed) return;
    const { t, fg, bold, dim } = this.#tui;
    const p = this.#palette;
    const session = this.#session;
    const layout = agentTuiLayout(this.#renderer.width);
    this.#sidebar.visible = this.#showSidebar ?? layout.sidebar;
    this.#info.visible = this.#showInfo ?? layout.info;
    const projectThreads = this.#threads.filter(
      (thread) => thread.projectId === this.#thread?.projectId,
    );
    const groupOf = (thread: AgentNavigationThread) =>
      thread.awaitingInput
        ? "Needs you"
        : thread.executing
          ? "Working"
          : thread.readyForReview
            ? "Finished"
            : "Idle";
    this.#sidebar.content = [
      "Threads · /new",
      "",
      ...["Needs you", "Working", "Finished", "Idle"].flatMap((group) => {
        const threads = projectThreads.filter((thread) => groupOf(thread) === group);
        return threads.length === 0
          ? []
          : [
              group,
              ...threads
                .slice(0, 16)
                .map(
                  (thread) =>
                    `${thread.id === this.#threadId ? "●" : "○"} ${this.#threads.indexOf(thread) + 1}. ${thread.title}`,
                ),
              "",
            ];
      }),
    ].join("\n");
    const cost = session?.session.usage?.costUsd;
    const percentUsed = contextPercent(this.#thread, this.#models);
    const contextLabel =
      percentUsed === undefined ? "Context: unreported" : `Context: ${percentUsed}%`;
    const costLabel = cost === undefined ? "Cost: unreported" : `Cost: $${cost.toFixed(4)}`;
    this.#composerBox.title = ` ${this.#thread?.modelId ?? "model"} · ${this.#thread?.modelOptionValues?.effort ?? this.#thread?.modelOptionValues?.reasoning_effort ?? this.#thread?.modelOptionValues?.reasoning ?? "default effort"} · ${this.#thread?.access ?? "access unreported"} `;
    this.#info.content = [
      this.#thread?.title ?? "Thread",
      "",
      `Model: ${this.#thread?.modelId ?? "Unavailable"}`,
      "",
      "Context and usage",
      contextLabel,
      costLabel,
      ...this.#mcpLines,
      "",
      "Current checkout changes",
      this.#checkoutChangesReadAt === undefined
        ? "No cached snapshot; open /files or /diff to refresh."
        : "Cached checkout snapshot · " +
          Math.floor((Date.now() - this.#checkoutChangesReadAt) / 1000) +
          "s ago",
      ...(this.#checkoutChanges?.kind === "ready"
        ? [
            ...this.#checkoutChanges.files.map(
              (file) => `${file.path} +${file.additions}/−${file.deletions}`,
            ),
            ...this.#checkoutChanges.missingPaths.map((path) => `${path} (no diff text)`),
            ...(this.#checkoutChanges.truncated ? ["Truncated"] : []),
          ]
        : [this.#checkoutChanges?.kind === "refused" ? this.#checkoutChanges.message : ""]),
      this.#requestReadRefusal === undefined
        ? ""
        : `Requests unavailable: ${this.#requestReadRefusal}`,
      "/files lists files · /diff reviews",
      "",
      "/model changes model",
      "/next-waiting opens an ask",
    ].join("\n");
    const title = this.#thread?.title ?? "Octant";
    const status = session?.session.status ?? "";
    const statusColor =
      status === "running"
        ? p.success
        : status.startsWith("paused") ||
            status === "budget-limited" ||
            status === "recovery-required"
          ? p.warning
          : status === "failed"
            ? p.danger
            : p.muted;
    this.#ticks += 1;
    const spinner = SPINNER[this.#ticks % SPINNER.length] ?? "";
    const sideChat = this.#home === undefined ? "" : " · Side Chat · /back returns";
    const percent = contextPercent(this.#thread, this.#models);
    const context =
      percent === undefined
        ? ""
        : `  ${"▰".repeat(Math.round(percent / 20))}${"▱".repeat(5 - Math.round(percent / 20))} ${percent}% context`;
    this.#header.content = t`${fg(p.accent)(bold("◆ Octant"))} ${fg(p.muted)("·")} ${fg(p.text)(title)}${dim(fg(p.muted)(sideChat))}  ${fg(statusColor)(status === "running" ? `${spinner} running` : status)}${dim(fg(percent !== undefined && percent >= 80 ? p.warning : p.muted)(context))}`;

    const entries = transcriptFrom(this.#thread, session);
    // Chat keeps its question on the turn, not in the harness session.
    const pending =
      session?.questions.find((question) => question.status === "pending") ??
      this.#thread?.pendingQuestion;
    if (
      pending !== undefined ||
      session?.approvals?.some((entry) => entry.status === "pending") ||
      this.#siteApproval !== undefined ||
      this.#codeRequest !== undefined ||
      this.#workRequest !== undefined
    ) {
      this.#listing = undefined;
      this.#suggestions = undefined;
      this.#showHelp = false;
    }
    const nextAskId =
      (this.#workRequest === undefined ? undefined : workRequestId(this.#workRequest)) ??
      (this.#codeRequest === undefined ? undefined : codeRequestId(this.#codeRequest)) ??
      pending?.id ??
      session?.approvals?.find((entry) => entry.status === "pending")?.id ??
      this.#siteApproval?.id;
    this.#lastAskId = nextAskId;
    // A new ask must not be hidden behind review.
    if (
      pending !== undefined ||
      session?.approvals?.some((entry) => entry.status === "pending") ||
      this.#siteApproval !== undefined ||
      this.#codeRequest !== undefined ||
      this.#workRequest !== undefined
    )
      this.#diff = undefined;
    const digest = JSON.stringify(
      this.#diff === undefined
        ? [
            entries,
            pending?.id,
            this.#pendingFollowUp?.suggestionId,
            session?.steering,
            this.#verbose,
            this.#showReasoning,
          ]
        : ["checkout-diff", this.#diff],
    );
    const live = entries.some((entry) => entry.kind === "lead" && entry.live !== undefined);
    const lastEntry = entries.at(-1);
    const plainLive =
      this.#diff === undefined &&
      lastEntry?.kind === "lead" &&
      lastEntry.outcome === "streaming" &&
      !lastEntry.text.includes("<think>");
    const structure = plainLive
      ? JSON.stringify([
          entries.slice(0, -1),
          { ...lastEntry, text: "" },
          this.#verbose,
          this.#showReasoning,
          pending?.id,
        ])
      : "";
    if (
      plainLive &&
      structure === this.#streamingStructure &&
      this.#updateStreaming !== undefined &&
      lastEntry.text.startsWith(this.#streamingText)
    ) {
      const delta = lastEntry.text.slice(this.#streamingText.length);
      if (delta.length > 0) this.#updateStreaming(lastEntry.text);
      this.#streamingText = lastEntry.text;
      this.#drawn = digest;
    } else if (digest !== this.#drawn || (live && this.#diff === undefined)) {
      this.#drawn = digest;
      this.#streamingStructure = structure;
      this.#updateStreaming = undefined;
      for (const child of this.#transcript.getChildren()) {
        if (child !== this.#panel) child.destroyRecursively();
      }
      if (this.#diff === undefined) {
        if (entries.length === 0) {
          this.#transcript.add(
            new this.#tui.TextRenderable(this.#renderer, {
              content: this.#renderer.width >= 100 ? agentTuiMark : "◆",
              fg: p.accent,
            }),
          );
          this.#transcript.add(
            new this.#tui.TextRenderable(this.#renderer, {
              content: `Octant ${process.env.OCTANT_CLI_VERSION ?? "source"} · ${this.#thread?.modelId ?? "Reading model…"}\nDescribe a task to start. Ctrl+P opens commands.`,
              fg: p.textSecondary,
            }),
          );
        }
        for (const entry of entries) this.#transcript.add(this.#entryBox(entry, spinner));
      } else {
        const diff = this.#diff;
        const lines = [
          `Current checkout changes${diff.branch === undefined ? "" : ` · ${diff.branch}`}`,
          "May include changes from outside this thread. Esc or /diff returns.",
          ...(diff.truncated ? ["Diff truncated by the host; later changes may be missing."] : []),
          ...diff.missingPaths.map((path) => `No diff text available: ${path}`),
          ...(diff.text.length === 0 && diff.missingPaths.length === 0
            ? ["No uncommitted changes."]
            : diff.text.split("\n")),
        ];
        const chunks = lines.map((line, i) => {
          const color =
            line.startsWith("+") && !line.startsWith("+++")
              ? p.success
              : line.startsWith("-") && !line.startsWith("---")
                ? p.danger
                : line.startsWith("@@")
                  ? p.accent
                  : p.textSecondary;
          return fg(color)(`${line}${i === lines.length - 1 ? "" : "\n"}`);
        });
        this.#transcript.add(
          new this.#tui.TextRenderable(this.#renderer, {
            content: new this.#tui.StyledText(chunks),
            wrapMode: "word",
          }),
        );
        this.#transcript.scrollTo(0);
      }
    }

    this.#transcript.remove(this.#panel);
    this.#transcript.add(this.#panel);
    const tasks = tasksFrom(this.#thread, session);
    if (tasks.total > 0) {
      this.#tasks.title = ` Tasks ${tasks.done}/${tasks.total} `;
      this.#tasksText.content = this.#tasksLines(tasks);
      this.#tasks.visible = true;
    } else {
      this.#tasks.visible = false;
    }

    // A secret is typed into the masked entry, never the composer that echoes it.
    const masking = this.#secretQuestion() !== undefined;
    // Not focusable either, so a click cannot hand the composer keys meant for the secret.
    if (masking && this.#composer.focused) this.#composer.blur();
    this.#composer.focusable = !masking;
    if (!masking && !this.#composer.focused) this.#composer.focus();
    const approval = session?.approvals?.find((entry) => entry.status === "pending");
    const site = this.#siteApproval;
    if (this.#workRequest !== undefined) {
      const request = this.#workRequest;
      this.#panel.title = request.kind === "approval" ? " Approval " : " Question ";
      this.#panelText.content =
        request.text +
        "\n" +
        (this.#requestReadRefusal === undefined
          ? ""
          : `Request status unavailable: ${this.#requestReadRefusal}\n`) +
        (request.kind === "approval"
          ? (request.levelChange === undefined
              ? ""
              : workLevelChangeText(request.levelChange) + "\n") + "y allow · n deny — then Enter"
          : request.secret === true
            ? "Type or paste the secret. It is never shown. Enter sends it; Esc clears it." +
              (this.#secret === undefined || this.#secret.value.length === 0
                ? ""
                : `\n${String(this.#secret.value.length)} characters typed.`)
            : request.questionnaire !== undefined
              ? workQuestionnaireText(
                  request.questionnaire,
                  this.#answersTo(workRequestId(request)),
                )
              : request.options
                  .map((option, index) => String(index + 1) + ". " + option.label)
                  .join("\n") + "\nType an answer, then Enter.");
      this.#panel.visible = true;
    } else if (this.#codeRequest !== undefined) {
      const request = this.#codeRequest;
      this.#panel.title =
        request.kind === "approval" ? " Provider approval " : " Provider question ";
      this.#panelText.content =
        request.text +
        "\n" +
        (this.#requestReadRefusal === undefined
          ? ""
          : `Request status unavailable: ${this.#requestReadRefusal}\n`) +
        (request.kind === "approval"
          ? (checkoutApprovalOpensThread(request) ?? "y allow once · n deny — then Enter")
          : request.options.map((option, index) => `${index + 1}. ${option.label}`).join("\n") +
            "\nType an answer, then Enter.");
      this.#panel.visible = true;
    } else if (this.#listing === "files") {
      this.#panel.title = " Current checkout files ";
      const paths =
        this.#checkoutChanges?.kind === "ready"
          ? [
              ...this.#checkoutChanges.files.map((file) => file.path),
              ...this.#checkoutChanges.missingPaths,
            ]
          : [];
      this.#panelText.content =
        this.#checkoutChanges?.kind === "refused"
          ? this.#checkoutChanges.message
          : paths.length === 0
            ? "No changed files reported yet."
            : paths.map((path, index) => `${index + 1}. ${path}`).join("\n") +
              "\nType a number and Enter to review the file.";
      this.#panel.visible = true;
    } else if (this.#requestReadRefusal !== undefined) {
      this.#panel.title = " Requests unavailable ";
      this.#panelText.content = this.#requestReadRefusal;
      this.#panel.visible = true;
    } else if (this.#listing === "palette") {
      this.#panel.title = " Command palette ";
      this.#panelText.content =
        "diff · review checkout changes\nthreads · list sessions\nnew · start a session\nmodel · choose provider/model\nnext-waiting · open a pending ask\nagents · list agents\ngoal · objective\nType a command and Enter. Ctrl+P closes.";
      this.#panel.visible = true;
    } else if (this.#suggestions !== undefined && this.#suggestions.items.length > 0) {
      this.#panel.title = this.#suggestions.kind === "file" ? " Files " : " Threads ";
      this.#panel.borderColor = p.border;
      this.#panelText.content = t`${fg(p.textSecondary)(this.#suggestions.items.join("\n"))}\n${dim(fg(p.muted)(this.#suggestions.kind === "file" ? "Tab completes the first match; finish the path to attach it." : "Type the rest of the title; the thread's transcript is read-only context for this turn."))}`;
      this.#panel.visible = true;
    } else if (this.#listing === "threads") {
      this.#panel.title = " Threads ";
      this.#panel.borderColor = p.border;
      const lines = this.#threads.slice(0, 9).map((thread, index) => {
        const here = String(thread.id) === this.#threadId;
        return `${here ? "●" : "○"} ${index + 1}. ${thread.title}${thread.executing ? "  working" : ""}`;
      });
      this.#panelText.content = t`${fg(p.textSecondary)(lines.length === 0 ? "No threads yet." : lines.join("\n"))}\n${dim(fg(p.muted)("/open N switches to one."))}`;
      this.#panel.visible = true;
    } else if (this.#listing === "agents" || this.#listing === "agent") {
      const listed = this.#listing === "agents";
      this.#panel.title = listed ? " Agents " : " Agent ";
      this.#panel.borderColor = p.border;
      const lines = listed
        ? childListLines(this.#children, Date.now(), this.#childrenAsking(this.#session))
        : this.#childLines;
      this.#panelText.content = t`${fg(p.textSecondary)(lines.join("\n"))}\n${dim(fg(p.muted)(listed ? "/agent N shows one; /agent N <message> replies." : "/agents lists them again."))}`;
      this.#panel.visible = true;
    } else if (this.#listing === "models") {
      this.#panel.title = " Models ";
      this.#panel.borderColor = p.border;
      const lines = startableAgentModels(this.#models)
        .slice(0, 9)
        .map((model, index) => {
          const here =
            this.#thread !== undefined &&
            model.instanceId === this.#thread.providerInstanceId &&
            model.modelId === this.#thread.modelId;
          return `${here ? "●" : "○"} ${index + 1}. ${model.displayName}  ${model.endpoint}${model.contextLimit === undefined ? "" : `  ${Math.round(model.contextLimit / 1000)}k`}`;
        });
      this.#panelText.content = t`${fg(p.textSecondary)(lines.length === 0 ? "No enabled provider offers a model yet. Add one in Settings › Providers & Models." : lines.join("\n"))}\n${dim(fg(p.muted)("/model N switches the thread's model."))}`;
      this.#panel.visible = true;
    } else if (this.#listing === "goal") {
      this.#panel.title = " Goal ";
      this.#panel.borderColor = p.border;
      this.#panelText.content = t`${fg(p.textSecondary)(this.#goalLines.join("\n"))}\n${dim(fg(p.muted)("/goal revise text changes the objective. /goal closes this; /goal 2 shows another page."))}`;
      this.#panel.visible = true;
    } else if (this.#showHelp) {
      this.#panel.title = " Keys ";
      this.#panel.borderColor = p.border;
      this.#panelText.content = t`${fg(p.textSecondary)(
        [
          "Enter        send · while the lead works: queue a note for its next step",
          "Shift+Enter  new line",
          "Esc          stop the running turn        Ctrl+C  stop, twice to quit",
          "Ctrl+E       show / hide diffs and output  Ctrl+R  show / hide reasoning",
          "Ctrl+B/G     thread list / information · Ctrl+J next waiting",
          "Ctrl+P       command palette · Ctrl+O pause / resume        PgUp/PgDn · Ctrl+Home/End  scroll",
          "/next N      take a suggested follow-up    /pause /resume /model /threads /open N /quit",
          "/files       list files · /diff N reviews one · Esc returns",
          "/effort value changes a reported effort setting",
          "/side text   ask Side Chat, which only reads  /back  return to the thread",
          "/steer text  note for the lead's next step    /goal · /goal revise text",
          "/notes       show retained notes · /notes copy · /notes discard",
          "/fork        fork at the last reply           /checkpoint · /checkpoints · /restore N",
          "/agents      list the agents                  /agent N shows one · /agent N text replies",
          "drag + Ctrl+C  copy selected text           /copy   copy the last reply",
          "y · a · n    answer an approval            1..9 or text  answer a question",
        ].join("\n"),
      )}\n${dim(fg(p.muted)("Enter or ? closes this."))}`;
      this.#panel.visible = true;
    } else if (approval !== undefined) {
      this.#panel.title = " Approval ";
      this.#panel.borderColor = p.warning;
      const { question, call, why } = approvalText(approval);
      const outside =
        approval.outsideContent === undefined
          ? ""
          : approvalPanelOutsideContent(approval.outsideContent);
      const outsideBlock = outside === "" ? "" : `${outside}\n`;
      const listed = approvalPanelHosts(approval, this.#ticked(approval), this.#hostPage(approval));
      const hosts = listed.summary === undefined ? listed.rows : [...listed.rows, listed.summary];
      // Only an ask whose answer can be kept shows `a`, and one that can only be
      // kept, as a child's whose runtime has no one-call allow, shows no `y`.
      const sessionAnswer = nativeHarnessApprovalSessionAnswer(
        approval,
        this.#session?.approvalAnswers,
      );
      const allow =
        sessionAnswer === "only" ? { key: "", words: "" } : { key: "y", words: " allow · " };
      const keep =
        sessionAnswer === undefined
          ? { key: "", words: "" }
          : { key: "a", words: " allow for this session · " };
      this.#panelText.content =
        hosts.length > 0
          ? t`${fg(p.text)(bold(question))}\n${fg(p.textSecondary)(call)}\n${dim(fg(p.muted)(why.join("\n")))}\n${fg(p.warning)(outsideBlock)}${dim(fg(p.muted)("It may reach only the hosts you tick, for this command alone."))}\n${fg(p.textSecondary)(hosts.join("\n"))}\n${fg(p.accent)("number")}${fg(p.textSecondary)(" tick or untick · ")}${fg(p.success)("y")}${fg(p.textSecondary)(" allow with the ticked hosts · ")}${fg(p.danger)("n")}${fg(p.textSecondary)(" deny — then Enter")}`
          : t`${fg(p.text)(bold(question))}\n${fg(p.textSecondary)(call)}\n${dim(fg(p.muted)(why.join("\n")))}\n${fg(p.warning)(outsideBlock)}${fg(p.success)(allow.key)}${fg(p.textSecondary)(allow.words)}${fg(p.accent)(keep.key)}${fg(p.textSecondary)(keep.words)}${fg(p.danger)("n")}${fg(p.textSecondary)(" deny — then Enter")}`;
      this.#panel.visible = true;
    } else if (site !== undefined) {
      this.#panel.title = " Site approval ";
      this.#panel.borderColor = p.warning;
      this.#panelText.content =
        site.mode === THREAD_ROUTE.folder
          ? t`${fg(p.text)(bold("Browser"))} ${fg(p.textSecondary)(`wants to open ${site.origin}`)}\n${fg(p.success)("y")}${fg(p.textSecondary)(" allow · ")}${fg(p.accent)("a")}${fg(p.textSecondary)(" always allow this site · ")}${fg(p.danger)("n")}${fg(p.textSecondary)(" deny — then Enter")}`
          : t`${fg(p.text)(bold("Browser"))} ${fg(p.textSecondary)(`wants to open ${site.origin}`)}\n${fg(p.success)("y")}${fg(p.textSecondary)(" allow · ")}${fg(p.danger)("n")}${fg(p.textSecondary)(" deny — then Enter")}`;
      this.#panel.visible = true;
    } else if (pending !== undefined) {
      this.#panel.title = " Question ";
      this.#panel.borderColor = p.accent;
      const meanings = "descriptions" in pending ? pending.descriptions : undefined;
      const options = pending.options.map((option, index) => {
        const meaning = meanings?.[index];
        return `  ${index + 1}. ${option}${meaning === undefined ? "" : ` — ${meaning}`}`;
      });
      const open = this.#openQuestionnaire();
      this.#panelText.content =
        open?.host === THREAD_ROUTE.text && open.id === String(pending.id)
          ? t`${fg(p.text)(pending.prompt)}\n${fg(p.textSecondary)(workQuestionnaireText(open.questionnaire, this.#answersTo(open.id)))}`
          : t`${fg(p.text)(pending.prompt)}${options.length === 0 ? "" : "\n"}${fg(p.textSecondary)(options.join("\n"))}\n${dim(fg(p.muted)("Type a number or an answer, then Enter."))}`;
      this.#panel.visible = true;
    } else if (this.#steeringFollowUps.has(this.#threadId)) {
      const retained = this.#steeringFollowUps.get(this.#threadId);
      this.#panel.title = " Retained steering notes ";
      this.#panel.borderColor = p.warning;
      const actions = "Check the conversation and queue first · /notes copy · /notes discard";
      this.#panelText.content = t`${fg(p.warning)(retained?.message ?? "")}\n${fg(p.text)(retained?.text ?? "")}\n${dim(fg(p.muted)(actions))}`;
      this.#panel.visible = true;
    } else if (this.#pendingFollowUp !== undefined) {
      this.#panel.title = " Follow-up ";
      this.#panel.borderColor = p.accent;
      this.#panelText.content = t`${fg(p.text)(this.#pendingFollowUp.prompt)}\n${dim(fg(p.muted)("Enter y to create it, anything else to leave it."))}`;
      this.#panel.visible = true;
    } else if (session?.followUps !== undefined && session.followUps.suggestions.length > 0) {
      this.#panel.title = " Suggested next ";
      this.#panel.borderColor = p.border;
      const lines = session.followUps.suggestions.map((suggestion, index) => {
        const done = session.activatedFollowUpIds.some(
          (id) => String(id) === String(suggestion.id),
        );
        return `${done ? "●" : "○"} ${index + 1}. ${suggestion.title}  [${suggestion.target}]`;
      });
      this.#panelText.content = t`${fg(p.textSecondary)(lines.join("\n"))}\n${dim(fg(p.muted)("/next N takes one."))}`;
      this.#panel.visible = true;
    } else {
      this.#panel.visible = false;
    }

    this.#noteText.content =
      this.#note.length === 0 ? t`${dim(fg(p.muted)(HINT))}` : t`${fg(p.warning)(this.#note)}`;
    const detail = session?.session.detail;
    const retrying = retryFooterText(session, Date.now());
    this.#footer.content = t`${dim(fg(p.muted)(`${statusLineFrom(this.#thread, session)} · ${contextLabel} · ${costLabel} · Ctrl+P`))}${retrying === undefined ? "" : dim(fg(p.muted)(`  ${retrying}`))}${detail === undefined ? "" : fg(p.warning)(`  ${detail}`)}`;
    this.#renderer.requestRender();
  }

  #tasksLines(tasks: ReturnType<typeof tasksFrom>): import("@opentui/core").StyledText {
    const { StyledText, fg, bold, dim } = this.#tui;
    const p = this.#palette;
    const shown = tasks.items.slice(0, SHOWN_TASKS);
    const chunks: import("@opentui/core").TextChunk[] = [];
    if (tasks.finished > 0) chunks.push(fg(p.success)(`+${tasks.finished} done\n`));
    if (shown.length === 0 && tasks.lead.length === 0) chunks.push(fg(p.muted)("All done."));
    shown.forEach((task, index) => {
      const suffix = index < shown.length - 1 || tasks.lead.length > 0 ? "\n" : "";
      chunks.push(
        task.status === "in-progress"
          ? fg(p.text)(bold(`◐ ${task.title}${suffix}`))
          : task.status === "blocked"
            ? fg(p.warning)(`◌ ${task.title}${suffix}`)
            : fg(p.textSecondary)(`○ ${task.title}${suffix}`),
      );
    });
    const more = tasks.items.length - shown.length;
    if (more > 0) chunks.push(dim(fg(p.muted)(`\n+${more} more`)));
    tasks.lead.slice(0, SHOWN_TASKS).forEach((task, index, listed) => {
      const suffix = index < listed.length - 1 ? "\n" : "";
      chunks.push(
        task.status === "in-progress"
          ? fg(p.text)(bold(`◐ ${task.title}${suffix}`))
          : task.status === "done"
            ? fg(p.success)(`✓ ${task.title}${suffix}`)
            : fg(p.textSecondary)(`○ ${task.title}${suffix}`),
      );
    });
    const moreLead = tasks.lead.length - SHOWN_TASKS;
    if (moreLead > 0) chunks.push(dim(fg(p.muted)(`\n+${moreLead} more`)));
    return new StyledText(chunks);
  }

  #entryBox(entry: TuiTranscriptEntry, spinner: string) {
    const { BoxRenderable, TextRenderable, t, fg, bold, dim } = this.#tui;
    const p = this.#palette;
    const box = new BoxRenderable(this.#renderer, { flexDirection: "column" });
    if (entry.kind === "you") {
      box.add(
        new TextRenderable(this.#renderer, {
          content: t`${fg(p.you)("◆")} ${fg(p.text)(bold("You"))} ${dim(fg(p.muted)(`· ${entry.at}`))}`,
        }),
      );
      box.add(this.#body(entry.text, false));
      return box;
    }
    const outcomeColor =
      entry.outcome === "completed"
        ? p.success
        : entry.outcome === "streaming" || entry.outcome === "queued"
          ? p.accent
          : p.danger;
    const live = entry.outcome === "streaming" || entry.outcome === "queued";
    box.add(
      new TextRenderable(this.#renderer, {
        content: t`${fg(p.accent)("●")} ${fg(p.text)(bold("Lead"))} ${dim(fg(p.muted)(`· ${entry.at}`))}${live ? fg(p.accent)("  working…") : entry.outcome === "completed" ? "" : fg(outcomeColor)(`  ${entry.outcome}`)}`,
      }),
    );
    if (entry.text.length > 0) box.add(this.#body(entry.text, true, entry.outcome === "streaming"));
    if (entry.failure !== undefined)
      box.add(
        new TextRenderable(this.#renderer, {
          content: `Provider failure: ${entry.failure}`,
          fg: p.danger,
          wrapMode: "word",
        }),
      );
    if (entry.actions !== undefined) {
      const a = entry.actions;
      const routeNote = a.route === "primary" ? "" : ` · ${a.route}`;
      const counts = [
        `${a.toolCalls} ${a.toolCalls === 1 ? "action" : "actions"}`,
        ...(a.edits > 0 ? [`${a.edits} ${a.edits === 1 ? "edit" : "edits"}`] : []),
      ];
      const tree = new BoxRenderable(this.#renderer, { paddingLeft: 2, flexDirection: "column" });
      box.add(tree);
      tree.add(
        new TextRenderable(this.#renderer, {
          content: t`${fg(p.textSecondary)(counts.join(" · "))}${a.failed > 0 ? fg(p.danger)(` · ${a.failed} failed`) : ""} ${dim(fg(p.muted)(`· ${a.model}${routeNote} · ${a.duration}${a.speed === undefined ? "" : ` · ${a.speed}`}`))}`,
        }),
      );
      this.#toolTree(tree, a.tools, a.toolCalls, undefined);
    } else if (entry.live !== undefined) {
      const tree = new BoxRenderable(this.#renderer, { paddingLeft: 2, flexDirection: "column" });
      box.add(tree);
      this.#toolTree(tree, entry.live, entry.live.length, spinner);
    }
    if (live) {
      for (const note of this.#session?.steering ?? []) {
        box.add(
          new TextRenderable(this.#renderer, {
            content: t`  ${fg(note.status === "queued" ? p.warning : p.success)(note.status === "queued" ? "⧖ queued" : "✓ delivered")} ${dim(fg(p.muted)("▸"))} ${fg(p.text)(note.text)}`,
          }),
        );
      }
    }
    return box;
  }

  /**
   * The turn's calls as a tree: the last few in full, the rest folded into
   * one "+N completed" line, and a spinner on the call still running.
   */
  #toolTree(
    into: import("@opentui/core").BoxRenderable,
    tools: ReadonlyArray<TuiToolLine>,
    total: number,
    spinner: string | undefined,
  ): void {
    const { TextRenderable, t, fg, dim } = this.#tui;
    const p = this.#palette;
    if (!this.#verbose && total > 0) {
      const failed = tools.filter((tool) => tool.status !== "ok").length;
      into.add(
        new TextRenderable(this.#renderer, {
          content: t`${fg(failed > 0 ? p.warning : p.textSecondary)(`${spinner ?? "+"} ${total} actions${failed === 0 ? "" : ` · ${failed} failed/refused`} · Ctrl+E expands`)}`,
        }),
      );
      return;
    }
    const shown = this.#verbose ? tools : tools.slice(-SHOWN_TOOL_LINES);
    const folded = total - shown.length;
    const width = Math.max(4, ...shown.map((tool) => tool.name.length));
    if (folded > 0) {
      into.add(
        new TextRenderable(this.#renderer, {
          content: t`${dim(fg(p.muted)("├"))} ${fg(p.success)("✓")} ${dim(fg(p.muted)(`+${folded} earlier actions`))}`,
        }),
      );
    }
    // Every recorded call has finished; the one in flight is not known by
    // name, so the spinner gets its own last line rather than masking a result.
    shown.forEach((tool, index) => {
      const last = index === shown.length - 1 && spinner === undefined;
      const mark = tool.status === "ok" ? fg(p.success)("✓") : fg(p.danger)("✗");
      const name = fg(p.accent)(tool.name.padEnd(width));
      const summary = fg(tool.status === "ok" ? p.textSecondary : p.danger)(tool.summary);
      const tail = dim(
        fg(p.muted)(`  ${tool.duration}${tool.status === "ok" ? "" : ` · ${tool.status}`}`),
      );
      into.add(
        new TextRenderable(this.#renderer, {
          content: t`${dim(fg(p.muted)(last ? "└" : "├"))} ${mark} ${name} ${summary}${tail}`,
        }),
      );
      if (this.#verbose && tool.detail !== undefined) into.add(this.#detail(tool));
    });
    if (spinner !== undefined) {
      into.add(
        new TextRenderable(this.#renderer, {
          content: t`${dim(fg(p.muted)("└"))} ${fg(p.accent)(spinner)} ${fg(p.textSecondary)("working")}`,
        }),
      );
    }
  }

  /** An edit's diff or a command's output, indented under its line. */
  #detail(tool: TuiToolLine) {
    const { BoxRenderable, TextRenderable } = this.#tui;
    const p = this.#palette;
    const box = new BoxRenderable(this.#renderer, {
      paddingLeft: 4,
      marginBottom: 1,
      flexDirection: "column",
    });
    const detail = tool.detail ?? "";
    if (detail.startsWith("--- ")) {
      const { StyledText, fg, dim } = this.#tui;
      const lines = detail
        .split("\n")
        .filter((line) => !line.startsWith("---") && !line.startsWith("+++"));
      const chunks = lines.map((line, index) => {
        const eol = index < lines.length - 1 ? "\n" : "";
        if (line.startsWith("@@")) return dim(fg(p.muted)(`${line}${eol}`));
        if (line.startsWith("+")) return fg(p.success)(`${line}${eol}`);
        if (line.startsWith("-")) return fg(p.danger)(`${line}${eol}`);
        return fg(p.textSecondary)(`${line}${eol}`);
      });
      box.add(
        new TextRenderable(this.#renderer, { content: new StyledText(chunks), wrapMode: "none" }),
      );
      return box;
    }
    const lines = detail.split("\n");
    const shown = lines.slice(-12);
    box.add(
      new TextRenderable(this.#renderer, {
        content: `${lines.length > shown.length ? `… ${lines.length - shown.length} more lines\n` : ""}${shown.join("\n")}`,
        fg: tool.status === "ok" ? p.muted : p.danger,
        wrapMode: "word",
      }),
    );
    return box;
  }

  /**
   * A reply as markdown, with any reasoning the model wrote in a fenced
   * block or think tags folded into one dim line until Ctrl+R opens it.
   */
  #body(text: string, markdown = true, streaming = false) {
    const { BoxRenderable, TextRenderable, t, fg, dim } = this.#tui;
    const p = this.#palette;
    const box = new BoxRenderable(this.#renderer, { paddingLeft: 2, flexDirection: "column" });
    const reasoning: string[] = [];
    const visible = text
      .replace(
        REASONING_FENCE,
        (_match, fenced: string | undefined, tagged: string | undefined) => {
          const body = (fenced ?? tagged ?? "").trim();
          if (body.length > 0) reasoning.push(body);
          return "";
        },
      )
      .trim();
    if (reasoning.length > 0) {
      const lines = reasoning.join("\n").split("\n");
      box.add(
        new TextRenderable(this.#renderer, {
          content: this.#showReasoning
            ? t`${dim(fg(p.muted)("› reasoning"))}\n${dim(fg(p.textSecondary)(lines.join("\n")))}`
            : t`${dim(fg(p.muted)(`› reasoning · ${lines.length} ${lines.length === 1 ? "line" : "lines"} · Ctrl+R`))}`,
          wrapMode: "word",
        }),
      );
    }
    if (visible.length === 0) return box;
    if (streaming && reasoning.length === 0) {
      const blocks: {
        source: string;
        fence: boolean;
        node: import("@opentui/core").TextRenderable;
      }[] = [];
      const update = (source: string) => {
        const lines = terminalMarkdownTables(source).split("\n");
        let fence = false;
        for (let start = 0, index = 0; start < lines.length; start += 32, index++) {
          const part = lines.slice(start, start + 32);
          const text = part.join("\n");
          const previous = blocks[index];
          if (previous === undefined) {
            const node = new TextRenderable(this.#renderer, {
              content: this.#markdown(text, fence),
              fg: p.text,
              wrapMode: "word",
            });
            box.add(node);
            blocks.push({ source: text, fence, node });
          } else if (previous.source !== text || previous.fence !== fence) {
            previous.node.content = this.#markdown(text, fence);
            previous.source = text;
            previous.fence = fence;
          }
          for (const line of part) if (line.startsWith("```")) fence = !fence;
        }
      };
      update(visible);
      this.#updateStreaming = update;
      this.#streamingText = visible;
      return box;
    }
    const bodyText = new TextRenderable(this.#renderer, {
      content:
        markdown && /[`*_#>|]|^\s*[-+]\s/m.test(visible)
          ? this.#markdown(terminalMarkdownTables(visible))
          : visible,
      fg: p.text,
      wrapMode: "word",
    });
    box.add(bodyText);
    return box;
  }

  /**
   * Just enough markdown for a reply to read well in a terminal: headings,
   * bold, inline code, bullets, and fenced code. Deterministic and cheap, so
   * a streaming reply restyles on every poll without a parser in the way.
   */
  #markdown(text: string, startsInFence = false): import("@opentui/core").StyledText {
    const cached = this.#markdownCache.get(`${startsInFence}:${text}`);
    if (cached !== undefined) return cached;
    const { StyledText, fg, bold, dim } = this.#tui;
    const p = this.#palette;
    const chunks: import("@opentui/core").TextChunk[] = [];
    let inFence = startsInFence;
    const lines = text.split("\n");
    lines.forEach((line, index) => {
      const eol = index < lines.length - 1 ? "\n" : "";
      if (line.startsWith("```")) {
        inFence = !inFence;
        const info = line.slice(3).trim();
        chunks.push(dim(fg(p.muted)(`${inFence ? `┌ ${info}` : "└"}${eol}`)));
        return;
      }
      if (inFence) {
        chunks.push(fg(p.muted)("│ "));
        const tokens = line.split(
          /(\b(?:const|let|function|return|import|from|export|class|interface|type|async|await|if|else|throw|new|def|fn|pub|use)\b|"[^"\n]*"|'[^'\n]*'|\b\d+(?:\.\d+)?\b)/g,
        );
        tokens.forEach((token, index) =>
          chunks.push(fg(index % 2 === 1 ? p.accent : p.textSecondary)(token)),
        );
        chunks.push(fg(p.muted)(eol));
        return;
      }
      const heading = /^(#{1,6})\s+(.*)$/.exec(line);
      if (heading !== null) {
        chunks.push(fg(p.accent)(bold(`${heading[2] ?? ""}${eol}`)));
        return;
      }
      const bullet = /^(\s*)[-*]\s+(.*)$/.exec(line);
      const quote = line.startsWith("> ");
      let rest = bullet !== null ? (bullet[2] ?? "") : quote ? line.slice(2) : line;
      if (bullet !== null) chunks.push(fg(p.textSecondary)(`${bullet[1] ?? ""}• `));
      if (quote) chunks.push(dim(fg(p.muted)("│ ")));
      const inline = /(\*\*[^*]+\*\*|`[^`]+`)/g;
      let cursor = 0;
      for (const match of rest.matchAll(inline)) {
        const at = match.index ?? 0;
        if (at > cursor) chunks.push(fg(quote ? p.muted : p.text)(rest.slice(cursor, at)));
        const token = match[0];
        if (token.startsWith("**")) chunks.push(fg(p.text)(bold(token.slice(2, -2))));
        else chunks.push(fg(p.success)(token.slice(1, -1)));
        cursor = at + token.length;
      }
      if (cursor < rest.length) chunks.push(fg(quote ? p.muted : p.text)(rest.slice(cursor)));
      rest = "";
      chunks.push(fg(p.text)(eol));
    });
    const styled = new StyledText(compactTextChunks(chunks));
    if (this.#markdownCache.size >= 128) this.#markdownCache.clear();
    this.#markdownCache.set(`${startsInFence}:${text}`, styled);
    return styled;
  }

  async #submit(): Promise<void> {
    const originalText = this.#composer.plainText;
    const originalDraft =
      this.#composerDraft ?? (originalText.length === 0 ? undefined : this.#captureComposerDraft());
    const entered = originalText.trim();
    const text =
      this.#listing === "files" && /^\d+$/.test(entered)
        ? `/diff ${entered}`
        : this.#listing === "palette" && entered.length > 0
          ? entered.startsWith("/")
            ? entered
            : `/${entered}`
          : entered;
    if (this.#listing === "palette") this.#listing = undefined;
    this.#setComposerText("");
    if (this.#showHelp) {
      this.#showHelp = false;
      this.#draw();
      if (text === "?" || text.length === 0) return;
    } else if (
      (text === "?" && !this.#answersWorkQuestionnaire()) ||
      text === "/help" ||
      text === "/keys"
    ) {
      this.#showHelp = true;
      this.#pendingFollowUp = undefined;
      this.#draw();
      return;
    }
    // An empty line is an answer only to a questionnaire's optional comment.
    if (text.length === 0 && !this.#awaitsQuestionnaireComment()) return;
    const pendingFollowUp = this.#pendingFollowUp;
    this.#pendingFollowUp = undefined;
    this.#note = "";
    if (text === "/notes" || text.startsWith("/notes ")) {
      const threadId = this.#threadId;
      const retained = this.#steeringFollowUps.get(threadId);
      if (this.#flushingSteering) this.#note = "Waiting for the host to answer about the notes.";
      else if (retained === undefined)
        this.#note = "No retained steering notes in this terminal for this thread.";
      else if (text === "/notes copy") await this.#copy(retained.text);
      else if (text === "/notes discard") this.#steeringFollowUps.delete(threadId);
      else this.#note = retained.message;
      this.#listing = undefined;
      this.#draw();
      return;
    }
    if (text === "/quit" || text === "/exit") {
      this.#resolveExit?.(0);
      return;
    }
    if (text === "/info") {
      this.#showInfo = !(this.#showInfo ?? agentTuiLayout(this.#renderer.width).info);
      this.#draw();
      return;
    }
    if (text === "/sidebar") {
      this.#showSidebar = !(this.#showSidebar ?? agentTuiLayout(this.#renderer.width).sidebar);
      this.#draw();
      return;
    }
    if (text === "/files") {
      if (this.#listing === "files") this.#listing = undefined;
      else {
        this.#listing = "files";
        const threadId = this.#threadId;
        const checkoutId = this.#thread?.checkoutId;
        if (this.#thread?.mode !== THREAD_ROUTE.checkout || checkoutId === undefined)
          this.#note = "This thread has no checkout to browse.";
        else if (
          this.#session?.approvals?.some((entry) => entry.status === "pending") ||
          this.#session?.questions.some((entry) => entry.status === "pending") ||
          this.#siteApproval !== undefined ||
          this.#codeRequest !== undefined ||
          this.#workRequest !== undefined
        )
          this.#note = "Answer the pending request before opening checkout files.";
        else {
          this.#note = "";
          this.#checkoutChanges = undefined;
          this.#checkoutChangesReadAt = undefined;
          const observed = await readAgentDiff(this.#input.session, threadId, checkoutId);
          if (
            threadId === this.#threadId &&
            String(checkoutId) === String(this.#thread?.checkoutId)
          ) {
            this.#checkoutChanges = observed;
            this.#checkoutChangesReadAt = observed.kind === "ready" ? Date.now() : undefined;
            if (observed.kind === "refused") this.#note = observed.message;
          }
        }
      }
      this.#draw();
      return;
    }
    if (text === "/diff" || text.startsWith("/diff ")) {
      if (this.#diff !== undefined) this.#diff = undefined;
      else if (
        this.#thread?.mode !== THREAD_ROUTE.checkout ||
        this.#thread.checkoutId === undefined
      )
        this.#note = "This thread has no checkout to review.";
      else if (
        this.#session?.approvals?.some((entry) => entry.status === "pending") ||
        this.#session?.questions.some((entry) => entry.status === "pending") ||
        this.#siteApproval !== undefined ||
        this.#codeRequest !== undefined ||
        this.#workRequest !== undefined
      )
        this.#note = "Answer the pending request before opening checkout review.";
      else {
        const threadId = this.#threadId;
        const argument = text.slice("/diff".length).trim();
        const listed =
          this.#checkoutChanges?.kind === "ready"
            ? [
                ...this.#checkoutChanges.files.map((file) => file.path),
                ...this.#checkoutChanges.missingPaths,
              ]
            : [];
        const path = /^\d+$/.test(argument) ? listed[Number(argument) - 1] : argument;
        const checkoutId = this.#thread.checkoutId;
        const observed = await readAgentDiff(this.#input.session, threadId, checkoutId);
        if (
          threadId === this.#threadId &&
          String(checkoutId) === String(this.#thread?.checkoutId) &&
          observed.kind === "ready"
        ) {
          this.#checkoutChanges = observed;
          this.#checkoutChangesReadAt = Date.now();
        }
        let diff = observed;
        if (argument.length > 0 && diff.kind === "ready")
          diff =
            path === undefined
              ? { kind: "refused", message: "Choose a file number from /files." }
              : selectAgentDiff(diff, path);
        if (threadId === this.#threadId) {
          if (diff.kind === "refused") this.#note = diff.message;
          else {
            this.#diff = diff;
            this.#listing = undefined;
            this.#suggestions = undefined;
            this.#showHelp = false;
          }
        }
      }
      this.#draw();
      return;
    }
    if (text === "/pause" || text === "/resume") {
      await this.#pauseOrResume(text === "/pause" ? "pause" : "resume");
      return;
    }
    this.#suggestions = undefined;
    if (text === "/copy") {
      const reply = [...(this.#thread?.turns ?? [])]
        .reverse()
        .find((turn) => turn.reply.length > 0);
      if (reply === undefined) this.#note = "Nothing to copy yet.";
      else await this.#copy(reply.reply);
      this.#draw();
      return;
    }
    if (text === "/new") {
      const response = await this.#input.session.send({
        path: "/api/projects/bootstrap",
        method: "GET",
      });
      const project =
        response.status === 200
          ? decodeHostAnswer(ProjectBootstrap)(response.body).active.find(
              (entry) => String(entry.id) === this.#thread?.projectId,
            )
          : undefined;
      if (this.#mode !== THREAD_ROUTE.text && project === undefined) {
        this.#note = "The Project is unavailable.";
        this.#draw();
        return;
      }
      const model = this.#models.find(
        (entry) =>
          entry.instanceId === this.#thread?.providerInstanceId &&
          entry.modelId === this.#thread?.modelId,
      );
      const created = await createAgentThread(this.#input.session, {
        mode: this.#mode,
        title: "New session",
        projectName: project?.name,
        ...(model === undefined ? {} : { model: `${model.endpoint}/${model.modelId}` }),
      });
      if (created.kind === "refused") this.#note = created.message;
      else await this.#switchThread(created.threadId, created.mode);
      this.#draw();
      return;
    }
    if (text === "/next-waiting") {
      await this.#openNextWaiting();
      return;
    }
    if (text === "/threads") {
      this.#threads = await listAgentNavigation(this.#input.session, this.#mode);
      this.#listing = this.#listing === "threads" ? undefined : "threads";
      this.#draw();
      return;
    }
    if (text === "/agents") {
      if (!(await this.#loadChildren())) {
        this.#listing = undefined;
        this.#draw();
        return;
      }
      this.#listing = this.#listing === "agents" ? undefined : "agents";
      this.#draw();
      return;
    }
    if (text === "/agent" || text.startsWith("/agent ")) {
      await this.#agent(text.slice("/agent".length).trim());
      return;
    }
    if (text.startsWith("/open")) {
      const index = Number(text.slice("/open".length).trim()) - 1;
      const target = this.#threads[index];
      if (target === undefined) {
        this.#note = "Pick a thread by number from /threads: /open 2";
        this.#draw();
        return;
      }
      await this.#switchThread(String(target.id));
      return;
    }
    if (text === "/effort" || text.startsWith("/effort ")) {
      const thread = this.#thread;
      const model = this.#models.find(
        (entry) =>
          entry.instanceId === thread?.providerInstanceId && entry.modelId === thread?.modelId,
      );
      const option = model?.options?.find(
        (option) => option.kind === "selection" && /effort|reasoning/i.test(option.id),
      );
      const value = text.slice("/effort".length).trim();
      if (thread === undefined || option?.kind !== "selection")
        this.#note = "This model does not report an effort setting.";
      else if (!option.values.includes(value))
        this.#note = `Choose an effort: ${option.values.join(", ")}`;
      else {
        const changed = await changeAgentThreadModel(this.#input.session, thread, {
          instanceId: thread.providerInstanceId,
          modelId: thread.modelId,
          modelOptionValues: { ...thread.modelOptionValues, [option.id]: value },
        });
        this.#note = changed.kind === "refused" ? changed.message : `Effort: ${value}`;
        await this.refresh();
      }
      this.#draw();
      return;
    }
    if (text === "/model" || text.startsWith("/model ")) {
      const argument = text.slice("/model".length).trim();
      if (argument.length === 0) {
        this.#models = await listAgentModels(
          this.#input.session,
          this.#port.mode === THREAD_ROUTE.checkout ? "coding" : this.#port.mode,
        );
        this.#listing = this.#listing === "models" ? undefined : "models";
        this.#draw();
        return;
      }
      const choice = /^\d+$/.test(argument)
        ? startableAgentModels(this.#models)[Number(argument) - 1]
        : pickAgentModel(this.#models, argument);
      if (choice === undefined || this.#thread === undefined) {
        this.#note = "Pick a model by number from /model: /model 2";
        this.#draw();
        return;
      }
      const changed = await changeAgentThreadModel(this.#input.session, this.#thread, choice);
      this.#note = changed.kind === "refused" ? changed.message : `Now on ${choice.displayName}.`;
      this.#listing = undefined;
      await this.refresh();
      return;
    }
    // /goal toggles its own panel, so it needs the listing this command found.
    const listingBefore = this.#listing;
    this.#listing = undefined;
    if (text === "/next" || text.startsWith("/next ")) {
      await this.#previewFollowUp(text.slice("/next".length).trim());
      return;
    }
    if (text === "/side" || text.startsWith("/side ")) {
      await this.#side(text.slice("/side".length).trim(), originalDraft);
      return;
    }
    if (text === "/back") {
      const home = this.#home;
      if (home === undefined) this.#note = "This is the thread itself; /side opens its Side Chat.";
      else {
        this.#home = undefined;
        await this.#switchThread(home.threadId, home.mode);
      }
      this.#draw();
      return;
    }
    if (text === "/goal" || text.startsWith("/goal ")) {
      await this.#goal(text.slice("/goal".length).trim(), listingBefore);
      return;
    }
    if (
      text === "/fork" ||
      text === "/checkpoints" ||
      text === "/checkpoint" ||
      text.startsWith("/checkpoint ") ||
      text.startsWith("/restore")
    ) {
      await this.#branch(text);
      return;
    }
    if (text.startsWith("/steer ")) {
      await this.#steer(text.slice("/steer".length).trim());
      return;
    }
    this.#pendingFollowUp = pendingFollowUp;
    const requestBoundDraftChanged =
      originalDraft?.requestId !== undefined &&
      (originalDraft.threadId !== this.#threadId || originalDraft.requestId !== this.#lastAskId);
    const ordinaryDraftWouldAnswer =
      originalDraft !== undefined &&
      originalDraft.requestId === undefined &&
      this.#lastAskId !== undefined;
    if (
      this.#requestReadRefusal !== undefined ||
      requestBoundDraftChanged ||
      ordinaryDraftWouldAnswer
    ) {
      this.#setComposerText(originalText, originalDraft);
      this.#note =
        this.#requestReadRefusal !== undefined
          ? "Provider requests are unavailable. Review or clear the draft before answering."
          : requestBoundDraftChanged
            ? "The request changed or was answered elsewhere. Review or clear the draft before answering."
            : "A request appeared after this draft. Review or clear this draft before answering.";
      this.#draw();
      return;
    }
    if (this.#pendingFollowUp !== undefined) {
      const pending = this.#pendingFollowUp;
      this.#pendingFollowUp = undefined;
      if (/^y(es)?$/i.test(text)) await this.#activateFollowUp(pending);
      else this.#note = "Left as a suggestion.";
      this.#draw();
      return;
    }
    const questionnaireRequest = this.#workRequest;
    if (
      questionnaireRequest?.kind === "question" &&
      questionnaireRequest.secret !== true &&
      questionnaireRequest.questionnaire !== undefined
    ) {
      const request = questionnaireRequest;
      const step = stepWorkQuestionnaire(
        questionnaireRequest.questionnaire,
        this.#answersTo(workRequestId(request)),
        text,
      );
      if (step.kind === "asking") {
        this.#questionnaireAnswers = { requestId: workRequestId(request), answers: step.answers };
        this.#note = step.note ?? "";
        this.#draw();
        return;
      }
      const refusal = await answerWorkQuestionnaire(this.#input.session, request, step.response);
      // A refused answer starts the questionnaire again rather than keep choices the host rejected.
      this.#questionnaireAnswers = undefined;
      this.#note = refusal ?? "";
      await this.refresh();
      return;
    }
    if (this.#workRequest !== undefined) {
      this.#note = (await answerWorkRequest(this.#input.session, this.#workRequest, text)) ?? "";
      await this.refresh();
      return;
    }
    if (this.#codeRequest !== undefined) {
      this.#note = (await answerCodeRequest(this.#input.session, this.#codeRequest, text)) ?? "";
      await this.refresh();
      return;
    }
    const approval = this.#session?.approvals?.find((entry) => entry.status === "pending");
    if (approval !== undefined) {
      const ticked = this.#ticked(approval);
      const sessionAnswer = nativeHarnessApprovalSessionAnswer(
        approval,
        this.#session?.approvalAnswers,
      );
      const answer = readTuiApprovalAnswer(text, approval, ticked, sessionAnswer);
      if (answer.kind === "tick") {
        this.#hostTicks = {
          approvalId: String(approval.id),
          ticked: answer.ticked,
          page: this.#hostPage(approval),
        };
        this.#draw();
        return;
      }
      if (answer.kind === "page") {
        this.#hostTicks = {
          approvalId: String(approval.id),
          ticked,
          page: approvalPanelHosts(approval, ticked, this.#hostPage(approval) + answer.step).page,
        };
        this.#draw();
        return;
      }
      if (answer.kind === "unknown") {
        this.#note =
          (approval.commandHosts?.length ?? 0) > 0
            ? "Answer the approval first: a host's number, y, or n."
            : sessionAnswer === "only"
              ? "Answer the approval first: a or n."
              : sessionAnswer === "offered"
                ? "Answer the approval first: y, a, or n."
                : "Answer the approval first: y or n.";
        this.#draw();
        return;
      }
      const result = await decideAgentApproval(
        this.#input.session,
        this.#threadId,
        approvalDecisionBody(approval, answer.decision, chosenCommandHosts(approval, ticked)),
      );
      this.#hostTicks = undefined;
      if (result.kind === "approval-refused") this.#note = result.message;
      await this.refresh();
      return;
    }
    const site = this.#siteApproval;
    if (site !== undefined) {
      const lowered = text.toLowerCase();
      const always = site.mode === THREAD_ROUTE.folder && (lowered === "a" || lowered === "always");
      const decision =
        lowered === "y" || lowered === "yes" || always
          ? "approved"
          : lowered === "n" || lowered === "no"
            ? "denied"
            : undefined;
      if (decision === undefined) {
        this.#note =
          site.mode === THREAD_ROUTE.folder
            ? "Answer the site approval first: y, a, or n."
            : "Answer the site approval first: y or n.";
        this.#draw();
        return;
      }
      const result = await decideSiteApproval(this.#input.session, site, decision, always);
      if (result.kind === "refused") this.#note = result.message;
      await this.refresh();
      return;
    }
    const threadQuestion = this.#thread?.pendingQuestion;
    const question = this.#session?.questions.find((entry) => entry.status === "pending");
    if (question === undefined && threadQuestion !== undefined && this.#port.answerQuestion) {
      const open = this.#openQuestionnaire();
      if (open?.host === THREAD_ROUTE.text && open.id === threadQuestion.id) {
        const step = stepWorkQuestionnaire(
          open.questionnaire,
          this.#answersTo(open.id),
          text,
          THREAD_ROUTE.text,
        );
        if (step.kind === "asking") {
          this.#questionnaireAnswers = { requestId: open.id, answers: step.answers };
          this.#note = step.note ?? "";
          this.#draw();
          return;
        }
        const result = await this.#port.answerQuestion(
          threadQuestion,
          JSON.stringify(step.response),
        );
        // A refused answer starts the questionnaire again, as a Work one does.
        this.#questionnaireAnswers = undefined;
        if (result.kind === "refused") this.#note = result.message;
        await this.refresh();
        return;
      }
      const picked = /^\d+$/.test(text) ? threadQuestion.options[Number(text) - 1] : undefined;
      const result = await this.#port.answerQuestion(threadQuestion, picked ?? text);
      if (result.kind === "refused") this.#note = result.message;
      await this.refresh();
      return;
    }
    if (question !== undefined) {
      const picked = /^\d+$/.test(text) ? question.options[Number(text) - 1] : undefined;
      const result = await answerAgentQuestion(
        this.#input.session,
        this.#threadId,
        String(question.id),
        picked ?? text,
      );
      if (result.kind === "refused") this.#note = result.message;
      await this.refresh();
      return;
    }
    if (this.#thread === undefined) {
      this.#note = "The thread could not be read.";
      this.#draw();
      return;
    }
    if (isAgentSnapshotRunning(this.#thread) && this.#home === undefined) {
      // The lead is busy: the note lands at its next tool step, not as a turn.
      await this.#steer(text);
      return;
    }
    const resolved = await this.#resolveMentions(text);
    if (resolved.refused.length > 0) {
      this.#setComposerText(text, originalDraft);
      this.#note = resolved.refused.join(" ");
      this.#draw();
      return;
    }
    const sent = await this.#port.send(resolved.prompt, {
      attachmentIds: resolved.attachmentIds,
      threadMentionIds: resolved.threadMentionIds,
    });
    if (sent.kind === "refused") {
      this.#setComposerText(text, originalDraft);
      this.#note = sent.message;
    }
    await this.refresh();
  }

  /** Queues a note for the lead under an id this client minted, so a retry lands once. */
  async #steer(text: string): Promise<void> {
    if (this.#home !== undefined) {
      this.#note = "Side Chat only reads; /back to steer the thread.";
      this.#draw();
      return;
    }
    if (text.length === 0) {
      this.#note = "Type the note: /steer use sqlite";
      this.#draw();
      return;
    }
    const steered = await steerAgent(this.#input.session, this.#threadId, {
      kind: "queue",
      text,
      noteId: randomUUID(),
    });
    if (steered.kind === "refused") this.#note = steered.message;
    await this.refresh();
  }

  /**
   * Opens this thread's Side Chat in place: a separate Chat that reads the
   * thread and answers about it while the lead keeps working, and can never
   * change it. The thread's own turn is not interrupted or added to.
   */
  async #side(question: string, provenance: ComposerDraftProvenance | undefined): Promise<void> {
    if (this.#home === undefined) {
      const opened = await openAgentSideChat(this.#input.session, this.#threadId);
      if (opened.kind === "refused") {
        this.#note = opened.message;
        this.#draw();
        return;
      }
      this.#home = { threadId: this.#threadId, mode: this.#mode };
      await this.#switchThread(String(opened.sidecar.sidecarThreadId), THREAD_ROUTE.text);
    }
    if (question.length === 0) {
      this.#note = "Side Chat reads this thread and cannot change it. /back returns.";
      this.#draw();
      return;
    }
    const sent = await this.#port.send(question);
    if (sent.kind === "refused") {
      this.#setComposerText(question, provenance);
      this.#note = sent.message;
    }
    await this.refresh();
  }

  /**
   * Forks and checkpoints. A fork or restore is a new thread, and the screen
   * moves to it; the thread it came from keeps every turn and file it had.
   */
  async #branch(text: string): Promise<void> {
    const snapshot = this.#thread;
    if (this.#home !== undefined || snapshot === undefined) {
      this.#note =
        this.#home !== undefined
          ? "Side Chat only reads; /back first."
          : "The thread could not be read.";
      this.#draw();
      return;
    }
    const open = async (result: AgentBranchResult, what: string) => {
      if (result.kind === "refused") {
        this.#note = result.message;
        this.#draw();
        return;
      }
      // A checkout thread acts only through a window that has it open.
      if (result.mode === THREAD_ROUTE.checkout) {
        const attached = await attachAgentThread(this.#input.session, {
          threadId: result.threadId,
          mode: THREAD_ROUTE.checkout,
        });
        if (attached.kind !== "attached") {
          this.#note = `Created ${what} ${result.threadId}, but it could not be opened here: ${
            attached.kind === "refused" ? attached.message : "not found"
          }`;
          this.#draw();
          return;
        }
      }
      await this.#switchThread(result.threadId, result.mode);
      this.#note = `Now on the ${what}. The thread it came from is unchanged.`;
      this.#draw();
    };
    if (text === "/fork") {
      await open(await forkAgentThread(this.#input.session, snapshot), "fork");
      return;
    }
    if (text === "/checkpoint" || text.startsWith("/checkpoint ")) {
      const label = text.slice("/checkpoint".length).trim() || defaultCheckpointLabel();
      const marked = await markAgentCheckpoint(this.#input.session, snapshot, label);
      this.#note =
        marked.kind === "refused"
          ? marked.message
          : `Marked checkpoint "${marked.checkpoint.label}".`;
      this.#draw();
      return;
    }
    const listed = await listAgentCheckpoints(this.#input.session, this.#threadId);
    if (listed.kind === "refused") {
      this.#note = listed.message;
      this.#draw();
      return;
    }
    if (text === "/checkpoints") {
      this.#note =
        listed.checkpoints.length === 0
          ? "No checkpoints yet. /checkpoint marks the last reply."
          : listed.checkpoints
              .map((checkpoint, index) => `${index + 1}. ${checkpoint.label}`)
              .join("   ");
      this.#draw();
      return;
    }
    const picked = listed.checkpoints[Number(text.slice("/restore".length).trim()) - 1];
    if (picked === undefined) {
      this.#note = "Pick a checkpoint by number from /checkpoints: /restore 1";
      this.#draw();
      return;
    }
    await open(
      await restoreAgentCheckpoint(
        this.#input.session,
        picked,
        `${snapshot.title} (${picked.label})`,
      ),
      "restored thread",
    );
  }

  /** Reads the thread's helpers; a refusal clears the list so another thread's are never offered. */
  async #loadChildren(): Promise<boolean> {
    const read = childrenAfterRead(await listAgentChildren(this.#input.session, this.#threadId));
    this.#children = read.children;
    if (read.refusal === undefined) return true;
    this.#childLines = [];
    this.#note = read.refusal;
    return false;
  }

  /** The helpers whose question is waiting on the person, by run id. */
  #childrenAsking(session: NativeHarnessSessionView | null | undefined): ReadonlySet<string> {
    return new Set(
      this.#children
        .filter((child) => childQuestion(session, child) !== undefined)
        .map((child) => String(child.runId)),
    );
  }

  /** `/agent N` opens one helper; `/agent N <message>` steers, follows up on, or answers it. */
  async #agent(argument: string): Promise<void> {
    if (this.#home !== undefined) {
      this.#note = "Side Chat only reads; /back to work with the thread's agents.";
      this.#draw();
      return;
    }
    const [reference = ""] = argument.split(/\s+/);
    const message = argument.slice(reference.length).trim();
    if (!(await this.#loadChildren())) {
      this.#draw();
      return;
    }
    const child = pickAgentChild(this.#children, reference);
    if (child === undefined) {
      this.#note = "Pick an agent by number from /agents: /agent 1";
      this.#draw();
      return;
    }
    const session = this.#session ?? null;
    if (message.length > 0) {
      const replied = await replyToAgentChild(
        this.#input.session,
        this.#threadId,
        child,
        message,
        childQuestion(session, child),
      );
      this.#note =
        replied.kind === "refused"
          ? replied.message
          : replied.how === "answered"
            ? "Answered."
            : "Sent to the agent.";
      await this.refresh();
    }
    const read = await readAgentChild(this.#input.session, child);
    this.#childLines = childDetailLines(
      child,
      read,
      childQuestion(this.#session ?? null, child),
      Date.now(),
    );
    this.#listing = "agent";
    this.#draw();
  }

  /** Shows the goal, or revises its objective against the version just read. */
  async #goal(argument: string, listingBefore: TuiListing): Promise<void> {
    if (this.#home !== undefined) {
      this.#note = "Side Chat only reads; /back to change the goal.";
      this.#draw();
      return;
    }
    const read = await readAgentGoal(this.#input.session, this.#threadId);
    if (read.kind === "refused" || read.goal === null) {
      this.#note = read.kind === "refused" ? read.message : "This thread has no goal.";
      this.#draw();
      return;
    }
    const revise = /^revise\s+(.+)$/s.exec(argument);
    const request = goalPanelRequest(argument, listingBefore === "goal");
    if (revise === null && request === undefined) {
      this.#note = "Revise the objective with: /goal revise <new objective>";
      this.#draw();
      return;
    }
    if (revise === null) {
      if (request?.kind === "page") {
        this.#goalLines = describeAgentGoalLedger(read.goal, {
          size: goalPanelPageSize(this.#renderer.terminalHeight),
          number: request.number,
        });
        this.#listing = "goal";
      }
      this.#draw();
      return;
    }
    const revised = await reviseAgentGoal(this.#input.session, read.goal, (revise[1] ?? "").trim());
    if (revised.kind === "refused") this.#note = revised.message;
    else if (revised.kind === "stale") {
      const now = await readAgentGoal(this.#input.session, this.#threadId);
      this.#note = `The goal changed on another screen first; nothing was revised. Now: ${
        now.kind === "goal" && now.goal !== null ? describeAgentGoal(now.goal) : "unreadable"
      }`;
    } else this.#note = "Goal revised.";
    await this.refresh();
  }

  async #pauseOrResume(action?: "pause" | "resume"): Promise<void> {
    const session = this.#session;
    if (session === null || session === undefined) {
      this.#note = "No harness session yet.";
      this.#draw();
      return;
    }
    const paused = session.session.status !== "running" && session.session.status !== "idle";
    const result = await commandAgentSession(
      this.#input.session,
      session,
      action ?? (paused ? "resume" : "pause"),
    );
    if (result.kind === "refused") this.#note = result.message;
    await this.refresh();
  }

  async #previewFollowUp(argument: string): Promise<void> {
    const session = this.#session;
    if (session === null || session === undefined || session.followUps === undefined) {
      this.#note = "No follow-ups have been suggested yet.";
      this.#draw();
      return;
    }
    const suggestion = /^\d+$/.test(argument)
      ? session.followUps.suggestions[Number(argument) - 1]
      : undefined;
    if (suggestion === undefined) {
      this.#note = "Pick one by number: /next 1";
      this.#draw();
      return;
    }
    const previewed = await previewAgentFollowUp(
      this.#input.session,
      this.#threadId,
      String(suggestion.id),
    );
    if (previewed.kind === "refused") {
      this.#note = previewed.message;
      this.#draw();
      return;
    }
    const target =
      previewed.preview.wouldCreate.kind === "same-thread"
        ? "continues in this thread"
        : previewed.preview.wouldCreate.kind === "new-thread"
          ? "starts a new thread"
          : "starts a new thread on its own worktree";
    this.#pendingFollowUp = {
      suggestionId: String(suggestion.id),
      turnId: String(session.followUps.turnId),
      prompt: `${suggestion.title} — ${target}\n${suggestion.prompt}`,
    };
    this.#draw();
  }

  async #activateFollowUp(pending: {
    readonly suggestionId: string;
    readonly turnId: string;
  }): Promise<void> {
    const result = await activateAgentFollowUp(
      this.#input.session,
      this.#threadId,
      pending.turnId,
      pending.suggestionId,
    );
    if (result.kind !== "follow-up-activated") {
      this.#note = result.message;
      return;
    }
    const created = result.created;
    if (created.kind === "same-thread") {
      const suggestion = this.#session?.followUps?.suggestions.find(
        (entry) => String(entry.id) === pending.suggestionId,
      );
      if (suggestion !== undefined && this.#thread !== undefined) {
        const sent = await this.#port.send(suggestion.prompt);
        if (sent.kind === "refused") {
          this.#setComposerText(suggestion.prompt);
          this.#note = sent.message;
        }
      }
    } else if (created.threadId !== undefined) {
      this.#note = `Created thread ${created.threadId} — octant agent --thread ${created.threadId}`;
    }
    await this.refresh();
  }
}

/** Files under the working directory for `@` completion, bounded and without the usual noise. */
async function scanFiles(root: string): Promise<ReadonlyArray<string>> {
  const found: string[] = [];
  const pending = [root];
  while (pending.length > 0 && found.length < MAX_SCANNED_FILES) {
    const directory = pending.shift()!;
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") && entry.name !== ".env.example") continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRECTORIES.has(entry.name)) pending.push(path);
      } else if (found.length < MAX_SCANNED_FILES) {
        found.push(relative(root, path));
      }
    }
  }
  return found.sort();
}

/** Where the last user-perceived character starts, so Backspace never splits one. */
function lastGraphemeStart(value: string): number {
  let start = 0;
  for (const { index } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(value))
    start = index;
  return start;
}
