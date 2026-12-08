import path from "node:path";
import {
  MAX_CODE_OPERATION_SUMMARY_BYTES,
  type Project,
  type ProviderInstanceId,
  type WindowId,
  type WorkAccess,
} from "@octant/contracts";
import {
  crossProjectLaunchLevel,
  defaultPermissionModeFor,
  effectiveProjectProviderPolicy,
  workAccessOfPosture,
  workThreadAccessOfMode,
} from "@octant/domain";
import type {
  ExternalContentIngestionResult,
  RecordExternalContentIngestionInput,
} from "../context/externalContentIngestionStore";
import type { StructuredOutputStore } from "../structuredOutput/structuredOutputService";
import { formatAgentAuthoredPrompt } from "./threadLifecycleService";
import type {
  CrossProjectLaunch,
  ThreadLaunchLevel,
  ThreadLifecycleToolOutcome,
  ThreadLifecycleToolPort,
  ThreadWorkspaceStrategy,
} from "./threadLifecyclePort";

type AskPerson = (
  summary: string,
  signal?: AbortSignal,
) => Promise<"approved" | "denied" | "cancelled" | "expired" | "unavailable">;

/** The host side of a launch into another Project, the same for every turn. */
export type CrossProjectLaunchHost = Pick<
  CrossProjectLaunchDeps,
  "newThreadLevel" | "start" | "send" | "structuredOutputs"
>;

/**
 * One mode's thread actions for a turn of the other mode, which act on that
 * mode's threads in another Project, and its asks show on the caller's thread.
 */
export type ThreadActionsForOutsideCaller = (input: {
  readonly windowId: WindowId;
  readonly callerProviderInstanceId: ProviderInstanceId;
  readonly askApproval: AskPerson;
  readonly outsideCaller: { readonly threadId: string; readonly projectId: string };
}) => ThreadLifecycleToolPort | undefined;

/** One mode's thread actions for a turn: its own mode's, or (with `outsideCaller`) the other's. */
export type ThreadActionsForCaller = (input: {
  readonly windowId: WindowId;
  readonly callerProviderInstanceId: ProviderInstanceId;
  readonly askApproval?: AskPerson;
  readonly outsideCaller?: { readonly threadId: string; readonly projectId: string };
}) => ThreadLifecycleToolPort | undefined;

/**
 * Work's thread actions and launch host, handed to the Code runtime once Work
 * has wired, as the Work read port is.
 */
export interface WorkThreadActionsSlot {
  current?: {
    readonly actions: ThreadActionsForOutsideCaller;
    readonly launchHost: CrossProjectLaunchHost;
  };
}

/** What the host does for one launch into another Project, bound to the calling turn. */
export interface CrossProjectLaunchDeps {
  readonly uuid: () => string;
  readonly clock: () => string;
  /** The calling turn's level now, in the Work vocabulary the launch rules compare in. */
  readonly callerLevel: () => WorkAccess;
  /**
   * The level New thread gives in that Project, or `undefined` when this
   * window cannot start a thread there, so nothing asks for a launch that
   * could never run.
   */
  readonly newThreadLevel: (windowId: WindowId, projectId: string) => WorkAccess | undefined;
  /** Creates the thread as the window at the level the host decided. */
  readonly start: (
    windowId: WindowId,
    input: {
      readonly projectId: string;
      readonly title: string;
      readonly level: WorkAccess;
      readonly providerInstanceId?: string;
      readonly modelId?: string;
      /** A Code thread's checkout in that Project: its root, or a new worktree. */
      readonly workspaceStrategy?: ThreadWorkspaceStrategy;
    },
  ) => Promise<
    | { readonly status: "started"; readonly mode: "work" | "code"; readonly threadId: string }
    | { readonly status: "not-started"; readonly message: string }
  >;
  /** Sends the thread a turn; false when it did not go. */
  readonly send: (
    windowId: WindowId,
    input: { readonly mode: "work" | "code"; readonly threadId: string; readonly prompt: string },
  ) => Promise<boolean>;
  readonly recordExternalContentIngestion?: (
    input: RecordExternalContentIngestionInput,
  ) => ExternalContentIngestionResult;
  /** Asks the person on the caller's thread. */
  readonly askApproval?: AskPerson;
  /** Where a launched Code thread's structured result is expected and kept. */
  readonly structuredOutputs?: Pick<StructuredOutputStore, "expect" | "clear">;
}

/**
 * Starts threads an agent launches in another Project of this host. Every
 * entry's level is decided before anything starts, and one card covers the
 * call when Strict is on or an entry names a level above the caller's; on a
 * decline nothing starts. A Code thread may start on a new worktree of that
 * Project and be asked for a structured result, as in the caller's own
 * Project; a Work thread takes neither, as Work's own launch refuses them.
 */
export function createCrossProjectLaunch(deps: CrossProjectLaunchDeps): CrossProjectLaunch {
  return async (input, signal) => {
    const newThread = deps.newThreadLevel(input.windowId, input.projectId);
    if (newThread === undefined) {
      return fail("project-unavailable", "No thread can be started in that Project now.");
    }
    if (
      input.mode === "work" &&
      input.threads.some(
        (spec) => spec.workspaceStrategy !== undefined || spec.outputSchema !== undefined,
      )
    ) {
      return fail(
        "invalid-input",
        "workspaceStrategy and outputSchema are for Code threads; a Work thread takes neither.",
      );
    }
    const outputs = deps.structuredOutputs;
    if (outputs === undefined && input.threads.some((spec) => spec.outputSchema !== undefined)) {
      return fail(
        "structured-output-unavailable",
        "Structured output submission is unavailable on this host.",
      );
    }
    const caller = deps.callerLevel();
    const planned = input.threads.map((spec) => ({
      spec,
      ...crossProjectLaunchLevel({
        named: spec.level === undefined ? undefined : workAccessOf(spec.level),
        caller,
        newThread,
      }),
    }));
    // A thread above its caller is a lowered guardrail the journal records
    // with who allowed it, so it asks at every level; Strict asks for all.
    if (input.strict || planned.some((entry) => entry.asks)) {
      const summary = [
        `Start ${String(planned.length)} thread(s) in another Project?`,
        ...planned.map(
          (entry) =>
            `- "${entry.spec.title}" at ${entry.level}${launchDetails(entry.spec)}${entry.spec.message === undefined ? "" : `: ${entry.spec.message}`}`,
        ),
      ]
        .join("\n")
        .trim();
      if (deps.askApproval === undefined) {
        return fail("approval-unavailable", "Human confirmation is required for this action.");
      }
      if (new TextEncoder().encode(summary).byteLength > MAX_CODE_OPERATION_SUMMARY_BYTES) {
        return fail(
          "approval-too-large",
          "This launch's details are too long to show whole in the approval. Shorten the text and ask again.",
        );
      }
      const answer = await deps.askApproval(summary, signal);
      if (answer !== "approved") {
        return fail(
          `action-${answer}`,
          answer === "denied" ? "The person declined this action." : "The action was not approved.",
        );
      }
    }
    const launched: Array<Readonly<Record<string, unknown>>> = [];
    for (const { spec, level } of planned) {
      const started = await deps
        .start(input.windowId, {
          projectId: input.projectId,
          title: spec.title,
          level,
          ...(spec.providerInstanceId === undefined
            ? {}
            : { providerInstanceId: spec.providerInstanceId }),
          ...(spec.modelId === undefined ? {} : { modelId: spec.modelId }),
          ...(spec.workspaceStrategy === undefined
            ? {}
            : { workspaceStrategy: spec.workspaceStrategy }),
        })
        .catch(() => ({
          status: "not-started" as const,
          message: "The thread could not be started.",
        }));
      if (started.status !== "started") {
        launched.push({ title: spec.title, status: "failed", error: started.message });
        continue;
      }
      const reference = `${started.threadId}@${input.projectId}`;
      // Expected before the first message, so a result submitted on the
      // thread's first turn is kept.
      const schema = spec.outputSchema;
      if (schema !== undefined) outputs?.expect(started.threadId, schema);
      const unexpect = () => {
        if (schema !== undefined) outputs?.clear(started.threadId);
      };
      if (spec.message === undefined) {
        launched.push({ title: spec.title, status: "created", reference, level });
        continue;
      }
      // The new thread is marked as holding outside content before the
      // agent's text reaches it, and that text arrives framed as data.
      const marked = deps.recordExternalContentIngestion?.({
        threadId: started.threadId,
        provenance: { origin: "external-content", sourceLabel: "agent-message" },
        contentReference: `agent-thread-launch-${deps.uuid()}`,
        correlationId: deps.uuid(),
        authorized: true,
      });
      if (
        marked === undefined ||
        (marked.kind !== "recorded" && marked.kind !== "already-recorded")
      ) {
        unexpect();
        launched.push({
          title: spec.title,
          status: "created",
          reference,
          level,
          error:
            "Created the thread, but could not mark it before its first message, so none was sent.",
        });
        continue;
      }
      const prompt = formatAgentAuthoredPrompt({
        callerThreadId: input.callerThreadId,
        callerProjectId: input.callerProjectId,
        targetProjectId: input.projectId,
        sentAt: deps.clock(),
        body: spec.message,
        ...(schema === undefined
          ? {}
          : {
              suffix: `Submit your final structured result using octant_submit_output matching this JSON Schema:\n${JSON.stringify(schema)}`,
            }),
      });
      const sent = await deps
        .send(input.windowId, { mode: started.mode, threadId: started.threadId, prompt })
        .catch(() => false);
      if (!sent) unexpect();
      launched.push({
        title: spec.title,
        status: sent ? "started" : "created",
        reference,
        level,
        ...(sent ? {} : { error: "Created the thread, but its first message did not go." }),
      });
    }
    return {
      result: { status: "launched", projectId: input.projectId, threads: launched },
      isError: launched.every((entry) => entry.status === "failed"),
    };
  };
}

/** What the host reads and does to start threads for a launch into another Project. */
export interface CrossProjectLaunchHostDeps {
  /** A Project of this host; `undefined` for an unknown or malformed id. */
  readonly readProject: (projectId: string) => Project | undefined;
  /** Code Settings' defaults for a new thread, when they are saved. */
  readonly codeSettings: () =>
    | Parameters<typeof defaultPermissionModeFor>[0]["settings"]
    | undefined;
  /** Work Settings' level for a new thread, when it is saved. */
  readonly workDefaultAccess: () => WorkAccess | undefined;
  /** Starts the thread as the window, at the level the host decided. */
  readonly startProjectThread: (input: {
    readonly windowId: string;
    readonly projectId: string;
    readonly title: string;
    readonly level: WorkAccess;
    readonly providerInstanceId?: string;
    readonly modelId?: string;
    readonly worktree?: {
      readonly branch?: string;
      readonly baseRef?: string;
      readonly startFromOrigin?: boolean;
    };
    readonly launchDecidedByHost: true;
  }) => Promise<
    | { readonly status: "started"; readonly mode: "work" | "code"; readonly threadId: string }
    | { readonly status: "not-started"; readonly message: string }
  >;
  readonly sendTurn: (input: {
    readonly windowId: string;
    readonly mode: "work" | "code";
    readonly threadId: string;
    readonly prompt: string;
  }) => Promise<boolean>;
  readonly structuredOutputs?: Pick<StructuredOutputStore, "expect" | "clear">;
}

/**
 * Where an agent's launch into another Project starts its threads, for a Work
 * or a Code turn: New thread's level there, a start at the level the host
 * decided, and the framed first message once the thread is marked. The window
 * plays no part in the level, so a routine's run gets the level any turn gets;
 * the start tells Code the host decided it, which lets that run's window
 * through (`CodeService.startProjectThread`).
 */
export function createCrossProjectLaunchHost(
  deps: CrossProjectLaunchHostDeps,
): CrossProjectLaunchHost {
  return {
    newThreadLevel: (_windowId, projectId) => {
      const project = deps.readProject(projectId);
      if (project === undefined || project.lifecycle !== "active") return undefined;
      if (project.type === "code") {
        const settings = deps.codeSettings() ?? {
          defaultExecutionPolicy: "approval-gated" as const,
        };
        return workThreadAccessOfMode(defaultPermissionModeFor({ project, settings }));
      }
      if (project.type !== "work") return undefined;
      return project.defaultPermissionMode === undefined
        ? deps.workDefaultAccess()
        : workThreadAccessOfMode(project.defaultPermissionMode);
    },
    start: async (windowId, { workspaceStrategy, ...input }) => {
      const project = deps.readProject(input.projectId);
      // A named model must be one the Project's provider rule admits; a
      // Project with a rule takes New thread's model.
      if (
        (input.modelId !== undefined || input.providerInstanceId !== undefined) &&
        project !== undefined &&
        project.type !== "chat" &&
        effectiveProjectProviderPolicy(project).mode !== "all"
      ) {
        return {
          status: "not-started",
          message: "That Project's provider rule chooses its model; start the thread without one.",
        };
      }
      // As Code's own launch: an existing worktree is only the Project's
      // checkout itself, and a worktree is a new one of that Project.
      if (workspaceStrategy?.type === "existing_worktree") {
        const requested = workspaceStrategy.worktreePath?.trim();
        if (
          requested === undefined ||
          requested.length === 0 ||
          project === undefined ||
          project.type === "chat" ||
          path.resolve(requested) !== path.resolve(project.binding.canonicalRoot)
        ) {
          return {
            status: "not-started",
            message:
              'A new thread in another Project starts on its checkout or a new worktree; use workspaceStrategy.type "root" or "worktree".',
          };
        }
      }
      return await deps.startProjectThread({
        windowId: String(windowId),
        ...input,
        ...(workspaceStrategy?.type === "worktree"
          ? {
              worktree: {
                ...(workspaceStrategy.branch === undefined
                  ? {}
                  : { branch: workspaceStrategy.branch }),
                ...(workspaceStrategy.baseRef === undefined
                  ? {}
                  : { baseRef: workspaceStrategy.baseRef }),
                ...(workspaceStrategy.startFromOrigin === undefined
                  ? {}
                  : { startFromOrigin: workspaceStrategy.startFromOrigin }),
              },
            }
          : {}),
        launchDecidedByHost: true,
      });
    },
    send: async (windowId, input) => await deps.sendTurn({ windowId: String(windowId), ...input }),
    ...(deps.structuredOutputs === undefined ? {} : { structuredOutputs: deps.structuredOutputs }),
  };
}

/** What the card names beside a thread's level: its worktree and a structured result. */
function launchDetails(spec: {
  readonly workspaceStrategy?: ThreadWorkspaceStrategy;
  readonly outputSchema?: Readonly<Record<string, unknown>>;
}): string {
  const ws = spec.workspaceStrategy;
  const parts = [
    ...(ws === undefined
      ? []
      : [
          `workspace: ${
            ws.type === "worktree" && ws.branch !== undefined
              ? `worktree:${ws.branch}`
              : ws.type === "existing_worktree" && ws.worktreePath !== undefined
                ? `existing_worktree:${ws.worktreePath}`
                : ws.type
          }`,
        ]),
    ...(spec.outputSchema === undefined ? [] : ["structured output"]),
  ];
  return parts.length === 0 ? "" : ` [${parts.join(", ")}]`;
}

/** A launch level in the Work vocabulary: Code's levels read as their Work equivalents. */
function workAccessOf(level: ThreadLaunchLevel): WorkAccess {
  return level === "approval-gated" ? workAccessOfPosture(level) : level;
}

function fail(error: string, message: string): ThreadLifecycleToolOutcome {
  return { result: { status: "refused", error, message }, isError: true };
}
