import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import {
  MAX_NAVIGATOR_SETTING_VALUE_TEXT_LENGTH,
  MAX_NAVIGATOR_START_THREADS,
  MAX_NAVIGATOR_THREAD_MESSAGE_LENGTH,
  MAX_NAVIGATOR_THREAD_TITLE_LENGTH,
  NAVIGATOR_TOOL_NAME,
  SettingsSectionId,
  decodeSettingsDeepLink,
  decodeShellSettings,
  type AggregateVersion,
  type ApprovalOutsideContent,
  type ThreadId,
  type MessageSender,
  type NavigatorProposalAction,
  type ProviderToolDefinition,
  type SettingsDeepLink,
  type ShellSettings,
  type WindowId,
} from "@octant/contracts";
import {
  SIBLING_THREAD_UNREACHABLE,
  isNavigatorManagedSetting,
  navigatorManagedSettings,
} from "@octant/domain";
import type { AppManagedToolSet } from "../folderless/folderlessTurnRunner";
import { withToolFamilyHelp } from "../providers/appManagedToolSet";
import type { NavigatorOpenTarget } from "./navigatorOpenRequests";
import type {
  NavigatorProposalApplied,
  NavigatorProposalOutcome,
  NavigatorProposalService,
} from "./navigatorProposalService";

/**
 * Where the host's Stop is bound once the part of the host that owns it is
 * built, which is after Navigator's tools are contributed.
 */
export interface NavigatorStopSlot {
  current?: (input: {
    readonly mode: FolderBoundRoute;
    readonly threadId: string;
  }) => Promise<boolean>;
}

/** A folder or checkout thread Navigator named, as the host resolved its reference. */
export interface NavigatorThreadTarget {
  readonly threadId: string;
  readonly mode: FolderBoundRoute;
  readonly title: string;
  readonly projectTitle?: string;
}

/** A Project a new thread could start in. */
export interface NavigatorProjectTarget {
  readonly projectId: string;
  readonly title: string;
  readonly mode: FolderBoundRoute;
}

/** One thread a start-thread card shows, as the host resolved it when asked. */
type NewThread = Extract<NavigatorProposalAction, { kind: "start-thread" }>["threads"][number];

/** What came of starting one thread of a confirmed card. */
type NewThreadOutcome =
  | {
      readonly status: "started";
      readonly thread: NewThread;
      readonly threadId: string;
      readonly messageSent: boolean;
    }
  | { readonly status: "not-started"; readonly thread: NewThread; readonly reason: string };

export interface NavigatorToolsInput {
  readonly windowId: WindowId;
  /** Navigator's own conversation, where the card is shown. */
  readonly threadId: ThreadId;
  readonly proposals: Pick<NavigatorProposalService, "propose">;
  /**
   * The thread a reference from `octant_threads` names, or `undefined` unless
   * Navigator may see it now. Asked again when the person confirms.
   */
  readonly resolveThread: (reference: string) => NavigatorThreadTarget | undefined;
  /** Sends a message into a thread as the window that confirmed, through that mode's own send. */
  readonly sendTurn: (input: {
    readonly windowId: WindowId;
    readonly mode: FolderBoundRoute;
    readonly threadId: string;
    readonly prompt: string;
    readonly sender: MessageSender;
  }) => Promise<boolean>;
  /** The Stop a person presses on a thread; absent until the host has bound it. */
  readonly stopThread: () =>
    | ((input: { readonly mode: FolderBoundRoute; readonly threadId: string }) => Promise<boolean>)
    | undefined;
  readonly readSettings: () => {
    readonly settings: ShellSettings;
    readonly version: AggregateVersion;
  };
  /** Replaces the settings as the window that confirmed, through the shell's own command. */
  readonly replaceSettings: (input: {
    readonly windowId: WindowId;
    readonly settings: ShellSettings;
    readonly expectedVersion: AggregateVersion;
  }) => void;
  /** What Navigator's conversation has read from outside, for the card to say. */
  readonly outsideContent: () => ApprovalOutsideContent | undefined;
  /** The folder and checkout Projects the window that sent this turn can reach now. */
  readonly listProjects: () => ReadonlyArray<NavigatorProjectTarget>;
  /**
   * Starts a thread in a Project as the window that confirmed, on the model
   * and access level a new thread there gets, and sends its first message.
   */
  readonly startThread: (input: {
    readonly windowId: WindowId;
    readonly projectId: string;
    readonly title: string;
    readonly prompt: string;
    readonly sender: MessageSender;
  }) => Promise<
    | { readonly status: "started"; readonly threadId: string; readonly messageSent: boolean }
    | { readonly status: "not-started"; readonly message: string }
  >;
  /**
   * Asks the window that sent this turn to show a thread or a Settings page.
   * False when that window already has too many unshown requests.
   */
  readonly requestOpen: (target: NavigatorOpenTarget) => boolean;
  /**
   * Notes a thread a confirmed card started or messaged, for the window that
   * confirmed it to follow in Navigator's panel. Called after the act, and
   * never fails it.
   */
  readonly follow: (input: {
    readonly windowId: WindowId;
    readonly mode: FolderBoundRoute;
    readonly threadId: string;
    readonly title: string;
    readonly act: "started" | "messaged";
  }) => void;
}

const OPERATIONS = [
  "message-thread",
  "stop-thread",
  "read-settings",
  "change-setting",
  "open-thread",
  "open-settings",
  "list-projects",
  "start-thread",
] as const;

const NOT_SHOWN_YET = "Their window has not shown what you already asked it to open.";

const HELP = [
  "message-thread, stop-thread and change-setting each show the person a card and wait for their answer; nothing happens unless they confirm, and a decline is final, so do not ask again.",
  `message-thread takes reference (from octant_threads list) and message (at most ${String(MAX_NAVIGATOR_THREAD_MESSAGE_LENGTH)} characters): once confirmed it is sent into that thread as the person's own message and starts a turn there. A thread that is working may not take it.`,
  "stop-thread takes reference and, once confirmed, stops that thread's running turn and the helpers it started.",
  "read-settings returns the app settings you may ask to change, each with its value now.",
  "change-setting takes setting (a key read-settings returned) and value (the whole new value as JSON); the answer says when the value does not fit the setting.",
  `list-projects returns the Projects a thread can start in. start-thread takes project (an id list-projects returned), message (the thread's first message) and optionally title (at most ${String(MAX_NAVIGATOR_THREAD_TITLE_LENGTH)} characters) for one thread, or threads, a list of up to ${String(MAX_NAVIGATOR_START_THREADS)} of those, for several on one card. Once confirmed, each starts in order on the model and access level a new thread in its Project gets; one that cannot start does not stop the others and is not retried. The answer gives each started thread's reference for octant_threads and says why any other did not start.`,
  "open-thread takes reference and shows that thread in the person's window; open-settings takes section and shows that Settings page. Neither asks, since showing changes nothing; use them when the person asks to see something.",
  "Four Settings pages have a name their section ID does not say: code is Threads, chat-work is Instructions, remote-access is Computers & devices and host is This computer.",
  "Anything else in Settings, such as access levels, limits on agents, providers, grants and updates, is changed by the person in Settings; open the page with open-settings instead of asking.",
].join(" ");

export const NAVIGATOR_TOOL_DEFINITION: ProviderToolDefinition = {
  name: NAVIGATOR_TOOL_NAME,
  // The detail is in `help`, so the turn's standing prompt carries only this.
  description:
    "Act for the person in Octant. message-thread and stop-thread (reference from octant_threads list), start-thread (up to 4 threads, each in a project list-projects returned) and change-setting (a key read-settings returned) show them a card and wait; nothing happens unless they confirm, and a decline is final. open-thread and open-settings show a thread or a Settings page in their window at once. Call help first.",
  inputSchema: {
    type: "object",
    properties: {
      operation: { type: "string", enum: ["help", ...OPERATIONS] },
      reference: {
        type: "string",
        maxLength: 160,
        description:
          "For message-thread, stop-thread and open-thread: a reference octant_threads list returned.",
      },
      message: {
        type: "string",
        maxLength: MAX_NAVIGATOR_THREAD_MESSAGE_LENGTH,
        description:
          "For message-thread and start-thread: the message, in the words the thread should read.",
      },
      setting: {
        type: "string",
        description: "For change-setting: the setting's key.",
      },
      value: { description: "For change-setting: the new value." },
      project: { type: "string", description: "For start-thread: Project id." },
      title: {
        type: "string",
        maxLength: MAX_NAVIGATOR_THREAD_TITLE_LENGTH,
        description: "For start-thread: the new thread's title.",
      },
      // Each thread's limits are in help and checked when asked, so the
      // standing prompt does not carry them twice.
      threads: {
        type: "array",
        maxItems: MAX_NAVIGATOR_START_THREADS,
        description: "For start-thread: several at once.",
        items: {
          type: "object",
          properties: {
            project: { type: "string" },
            message: { type: "string" },
            title: { type: "string" },
          },
          required: ["project", "message"],
          additionalProperties: false,
        },
      },
      section: {
        type: "string",
        enum: [...SettingsSectionId.literals],
        description: "Page ID.",
      },
    },
    required: ["operation"],
    additionalProperties: false,
  },
};

const refused = (message: string) => ({
  result: { status: "refused", message },
  isError: true,
});

/** JSON text for a card, cut where the contract's bound falls. */
function valueText(value: unknown): string {
  const text = JSON.stringify(value ?? null);
  return text.length <= MAX_NAVIGATOR_SETTING_VALUE_TEXT_LENGTH
    ? text
    : `${text.slice(0, MAX_NAVIGATOR_SETTING_VALUE_TEXT_LENGTH - 1)}…`;
}

function answer(outcome: NavigatorProposalOutcome, done: string) {
  switch (outcome.status) {
    case "confirmed":
      return { result: { status: "confirmed", message: `The person confirmed. ${done}` } };
    case "declined":
      return {
        result: {
          status: "declined",
          message: "The person declined. Nothing changed. Do not ask again.",
        },
      };
    case "cancelled":
      return { result: { status: "cancelled", message: "The ask was withdrawn unanswered." } };
    case "not-applied":
      return { result: { status: "not-applied", message: outcome.message }, isError: true };
    case "too-many-waiting":
      return refused("Too many asks are waiting on the person. Ask again once they answer.");
  }
}

/**
 * Navigator's own tool for one turn: it asks the person to let it steer one
 * of their threads or change an app setting, and does nothing itself. Each
 * ask is decided when it is made and again when the person confirms, so a
 * thread that closed or a setting that changed meanwhile is not acted on.
 */
export function createNavigatorTools(input: NavigatorToolsInput): AppManagedToolSet {
  const propose = async (
    action: NavigatorProposalAction,
    apply: (windowId: WindowId) => Promise<NavigatorProposalApplied>,
    signal: AbortSignal | undefined,
  ) => {
    const outsideContent = input.outsideContent();
    return await input.proposals.propose({
      windowId: input.windowId,
      proposal: {
        threadId: input.threadId,
        action,
        ...(outsideContent === undefined ? {} : { outsideContent }),
      },
      apply,
      ...(signal === undefined ? {} : { signal }),
    });
  };
  const threadFields = (target: NavigatorThreadTarget) => ({
    threadId: target.threadId,
    mode: target.mode,
    threadTitle: target.title.trim().length === 0 ? "Untitled thread" : target.title.trim(),
    ...(target.projectTitle === undefined || target.projectTitle.trim().length === 0
      ? {}
      : { projectTitle: target.projectTitle.trim() }),
  });
  /** The same thread, if Navigator may still see it when the person confirms. */
  const stillReachable = (reference: string, asked: NavigatorThreadTarget) => {
    const now = input.resolveThread(reference);
    return now !== undefined && now.threadId === asked.threadId && now.mode === asked.mode;
  };
  /** One thread a start-thread call asks for, in a Project the window reaches now. */
  const readNewThread = (
    raw: unknown,
    label: string,
  ):
    | { readonly status: "ok"; readonly thread: NewThread }
    | { readonly status: "refused"; readonly message: string } => {
    const ask: Readonly<Record<string, unknown>> =
      typeof raw === "object" && raw !== null && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : {};
    const project = input.listProjects().find((candidate) => candidate.projectId === ask.project);
    if (project === undefined) {
      return {
        status: "refused",
        message: `${label}That Project cannot be reached. Call list-projects for the ones that can.`,
      };
    }
    const { message } = ask;
    if (
      typeof message !== "string" ||
      message.trim().length === 0 ||
      message.length > MAX_NAVIGATOR_THREAD_MESSAGE_LENGTH
    ) {
      return {
        status: "refused",
        message: `${label}message is required, at most ${String(MAX_NAVIGATOR_THREAD_MESSAGE_LENGTH)} characters.`,
      };
    }
    const prompt = message.trim();
    const named = typeof ask.title === "string" ? ask.title.trim() : "";
    if (named.length > MAX_NAVIGATOR_THREAD_TITLE_LENGTH) {
      return {
        status: "refused",
        message: `${label}title is at most ${String(MAX_NAVIGATOR_THREAD_TITLE_LENGTH)} characters.`,
      };
    }
    return {
      status: "ok",
      thread: {
        projectId: project.projectId,
        projectTitle: project.title.trim().length === 0 ? "Untitled Project" : project.title.trim(),
        mode: project.mode,
        // Untitled, a thread is named by how its first message begins, as one
        // a person starts is.
        title: named.length > 0 ? named : prompt.length <= 60 ? prompt : `${prompt.slice(0, 57)}…`,
        message: prompt,
      },
    };
  };
  /**
   * Starts one thread of a confirmed card, checking again that its Project is
   * still in reach. A thread that cannot start says why and leaves the rest of
   * the card to start; nothing is retried.
   */
  const startOne = async (windowId: WindowId, thread: NewThread): Promise<NewThreadOutcome> => {
    if (!input.listProjects().some((candidate) => candidate.projectId === thread.projectId)) {
      return { status: "not-started", thread, reason: "That Project can no longer be reached." };
    }
    let result: Awaited<ReturnType<NavigatorToolsInput["startThread"]>>;
    try {
      result = await input.startThread({
        windowId,
        projectId: thread.projectId,
        title: thread.title,
        prompt: thread.message,
        sender: navigatorSender,
      });
    } catch (error) {
      return {
        status: "not-started",
        thread,
        reason:
          error instanceof Error && error.message.trim().length > 0
            ? error.message
            : "The thread could not be started.",
      };
    }
    if (result.status === "not-started") {
      return { status: "not-started", thread, reason: result.message };
    }
    input.follow({
      windowId,
      mode: thread.mode,
      threadId: result.threadId,
      title: thread.title,
      act: "started",
    });
    return {
      status: "started",
      thread,
      threadId: result.threadId,
      messageSent: result.messageSent,
    };
  };

  // Every message Navigator sends was confirmed on a card, words and all.
  const navigatorSender: MessageSender = { kind: "navigator", confirmedByPerson: true };

  const tools: AppManagedToolSet = {
    definitions: [NAVIGATOR_TOOL_DEFINITION],
    execute: async ({ name, inputJson, signal }) => {
      if (name !== NAVIGATOR_TOOL_NAME) return refused("That tool is unknown.");
      if (signal?.aborted === true) return refused("The turn was cancelled.");
      let fields: Record<string, unknown>;
      try {
        const raw: unknown = JSON.parse(inputJson);
        if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error();
        fields = raw as Record<string, unknown>;
      } catch {
        return refused("The tool input is invalid.");
      }
      const { operation, reference, message, setting, section } = fields;

      if (operation === "list-projects") {
        return {
          result: {
            status: "ok",
            projects: input
              .listProjects()
              .map(({ projectId, title, mode }) => ({ project: projectId, title, mode })),
          },
        };
      }

      if (operation === "start-thread") {
        const several = fields.threads !== undefined;
        if (
          several &&
          (fields.project !== undefined || message !== undefined || fields.title !== undefined)
        ) {
          return refused(
            "Give project, message and title for one thread, or threads for several, not both.",
          );
        }
        const asks: ReadonlyArray<unknown> = several
          ? Array.isArray(fields.threads)
            ? fields.threads
            : []
          : [fields];
        if (asks.length === 0 || asks.length > MAX_NAVIGATOR_START_THREADS) {
          return refused(
            `threads takes 1 to ${String(MAX_NAVIGATOR_START_THREADS)} threads, each with project and message.`,
          );
        }
        const threads: NewThread[] = [];
        for (const [index, ask] of asks.entries()) {
          const read = readNewThread(ask, several ? `Thread ${String(index + 1)}: ` : "");
          if (read.status === "refused") return refused(read.message);
          threads.push(read.thread);
        }
        const outcomes: NewThreadOutcome[] = [];
        const outcome = await propose(
          { kind: "start-thread", threads },
          async (windowId) => {
            for (const thread of threads) outcomes.push(await startOne(windowId, thread));
            const missed = outcomes.flatMap((done) =>
              done.status === "not-started" ? [done] : [],
            );
            if (missed.length < outcomes.length) return { status: "applied" };
            const [only] = missed;
            return {
              status: "not-applied",
              message:
                missed.length === 1 && only !== undefined
                  ? only.reason
                  : `No thread started. ${missed.map((done) => `${done.thread.title}: ${done.reason}`).join(" ")}`,
            };
          },
          signal,
        );
        if (outcome.status !== "confirmed") return answer(outcome, "");
        const started = outcomes.filter((done) => done.status === "started");
        return {
          result: {
            status: "confirmed",
            message: [
              "The person confirmed.",
              started.length === outcomes.length
                ? "Each thread started; wait on it or read it with octant_threads by its reference."
                : `${String(started.length)} of ${String(outcomes.length)} threads started; each other one says why it did not, and none was retried.`,
              ...(started.some((done) => !done.messageSent)
                ? [
                    "A thread with messageSent false has no first message yet; ask to send it with message-thread.",
                  ]
                : []),
            ].join(" "),
            threads: outcomes.map((done) =>
              done.status === "started"
                ? {
                    title: done.thread.title,
                    status: "started",
                    reference: `${done.threadId}@${done.thread.projectId}`,
                    messageSent: done.messageSent,
                  }
                : { title: done.thread.title, status: "not-started", reason: done.reason },
            ),
          },
        };
      }

      if (operation === "open-settings") {
        let target: SettingsDeepLink;
        try {
          target = decodeSettingsDeepLink({ section });
        } catch {
          return refused(`section must be one of ${SettingsSectionId.literals.join(", ")}.`);
        }
        return input.requestOpen({ kind: "open-settings", target })
          ? { result: { status: "opening", message: "That Settings page is opening." } }
          : refused(NOT_SHOWN_YET);
      }

      if (operation === "open-thread") {
        if (typeof reference !== "string") return refused("reference is required.");
        const target = input.resolveThread(reference);
        if (target === undefined) return refused(SIBLING_THREAD_UNREACHABLE);
        return input.requestOpen({
          kind: "open-thread",
          mode: target.mode,
          threadId: target.threadId,
        })
          ? { result: { status: "opening", message: "That thread is opening in their window." } }
          : refused(NOT_SHOWN_YET);
      }

      if (operation === "read-settings") {
        return {
          result: {
            status: "ok",
            settings: navigatorManagedSettings(input.readSettings().settings),
          },
        };
      }

      if (operation === "message-thread" || operation === "stop-thread") {
        if (typeof reference !== "string") return refused("reference is required.");
        const target = input.resolveThread(reference);
        if (target === undefined) return refused(SIBLING_THREAD_UNREACHABLE);
        if (operation === "stop-thread") {
          if (input.stopThread() === undefined) return refused("Stopping a thread is unavailable.");
          const outcome = await propose(
            { kind: "stop-thread", ...threadFields(target) },
            async () => {
              const stop = input.stopThread();
              if (stop === undefined || !stillReachable(reference, target)) {
                return { status: "not-applied", message: "That thread can no longer be reached." };
              }
              return (await stop({ mode: target.mode, threadId: target.threadId }))
                ? { status: "applied" }
                : { status: "not-applied", message: "The thread could not be stopped." };
            },
            signal,
          );
          return answer(outcome, "The thread was stopped.");
        }
        if (
          typeof message !== "string" ||
          message.trim().length === 0 ||
          message.length > MAX_NAVIGATOR_THREAD_MESSAGE_LENGTH
        ) {
          return refused(
            `message is required, at most ${String(MAX_NAVIGATOR_THREAD_MESSAGE_LENGTH)} characters.`,
          );
        }
        const prompt = message.trim();
        const outcome = await propose(
          { kind: "message-thread", ...threadFields(target), message: prompt },
          async (windowId) => {
            if (!stillReachable(reference, target)) {
              return { status: "not-applied", message: "That thread can no longer be reached." };
            }
            const sent = await input.sendTurn({
              windowId,
              mode: target.mode,
              threadId: target.threadId,
              prompt,
              sender: navigatorSender,
            });
            if (sent) {
              input.follow({
                windowId,
                mode: target.mode,
                threadId: target.threadId,
                title: target.title,
                act: "messaged",
              });
            }
            return sent
              ? { status: "applied" }
              : {
                  status: "not-applied",
                  message:
                    "The thread did not take the message. It may be working; try again when it stops.",
                };
          },
          signal,
        );
        return answer(
          outcome,
          "The message was sent and a turn started there; read the thread later for its reply.",
        );
      }

      if (operation === "change-setting") {
        if (typeof setting !== "string" || !isNavigatorManagedSetting(setting)) {
          return refused(
            "That setting is changed by the person in Settings. Call read-settings for the ones you may ask to change.",
          );
        }
        if (!("value" in fields)) return refused("value is required.");
        const { value } = fields;
        const current = input.readSettings().settings;
        const before = valueText(current[setting]);
        let next: ShellSettings;
        try {
          next = decodeShellSettings({ ...current, [setting]: value });
        } catch (error) {
          return {
            result: {
              status: "invalid",
              message:
                `That value does not fit ${setting}. ${error instanceof Error ? error.message.slice(0, 600) : ""}`.trim(),
            },
            isError: true,
          };
        }
        // The person must see the extra usage disclosure in Settings before
        // enabling a provider request, including for a newly selected mode.
        const previous = current.nextMessageSuggestions;
        const suggestions = next.nextMessageSuggestions;
        if (
          setting === "nextMessageSuggestions" &&
          suggestions?.native === true &&
          (previous?.native !== true ||
            (suggestions.enabled &&
              (!previous.enabled ||
                suggestions.modes.some((mode) => !previous.modes.includes(mode)))))
        ) {
          return refused(
            "Choose Prefer provider in Settings to allow extra requests for this mode.",
          );
        }
        const after = valueText(next[setting]);
        if (after === before) {
          return { result: { status: "unchanged", message: `${setting} already has that value.` } };
        }
        const outcome = await propose(
          { kind: "change-setting", setting, before, after },
          async (windowId) => {
            const fresh = input.readSettings();
            // The card showed a change from `before`; a different value now is
            // a change the person did not see.
            if (valueText(fresh.settings[setting]) !== before) {
              return {
                status: "not-applied",
                message: "That setting changed while the ask was waiting.",
              };
            }
            input.replaceSettings({
              windowId,
              settings: decodeShellSettings({ ...fresh.settings, [setting]: next[setting] }),
              expectedVersion: fresh.version,
            });
            return { status: "applied" };
          },
          signal,
        );
        return answer(outcome, `${setting} is now ${after}.`);
      }

      return refused(`operation must be one of help, ${OPERATIONS.join(", ")}.`);
    },
  };
  return withToolFamilyHelp(tools, { [NAVIGATOR_TOOL_NAME]: HELP });
}
