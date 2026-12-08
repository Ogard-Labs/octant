import {
  MAX_CODE_OPERATION_SUMMARY_BYTES,
  type ProviderInstanceId,
  type WindowId,
  type WorkAccess,
} from "@octant/contracts";
import { crossProjectLaunchLevel, workAccessOfPosture } from "@octant/domain";
import type {
  ExternalContentIngestionResult,
  RecordExternalContentIngestionInput,
} from "../context/externalContentIngestionStore";
import { formatAgentAuthoredPrompt } from "./threadLifecycleService";
import type {
  CrossProjectLaunch,
  ThreadLaunchLevel,
  ThreadLifecycleToolOutcome,
  ThreadLifecycleToolPort,
} from "./threadLifecyclePort";

type AskPerson = (
  summary: string,
  signal?: AbortSignal,
) => Promise<"approved" | "denied" | "cancelled" | "expired" | "unavailable">;

/** The host side of a launch into another Project, the same for every turn. */
export type CrossProjectLaunchHost = Pick<
  CrossProjectLaunchDeps,
  "newThreadLevel" | "start" | "send"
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
}

/**
 * Starts threads an agent launches in another Project of this host. Every
 * entry's level is decided before anything starts, and one card covers the
 * call when Strict is on or an entry names a level above the caller's; on a
 * decline nothing starts. A Code workspace strategy and a structured-output
 * schema stay with launches in the caller's own Project, where the Code
 * checkout and output store are the caller's.
 */
export function createCrossProjectLaunch(deps: CrossProjectLaunchDeps): CrossProjectLaunch {
  return async (input, signal) => {
    const newThread = deps.newThreadLevel(input.windowId, input.projectId);
    if (newThread === undefined) {
      return fail("project-unavailable", "No thread can be started in that Project now.");
    }
    if (
      input.threads.some(
        (spec) =>
          (spec.workspaceStrategy !== undefined && spec.workspaceStrategy.type !== "root") ||
          spec.outputSchema !== undefined,
      )
    ) {
      return fail(
        "not-available-across-projects",
        "A worktree strategy and outputSchema are for threads in this Project; start the thread without them.",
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
            `- "${entry.spec.title}" at ${entry.level}${entry.spec.message === undefined ? "" : `: ${entry.spec.message}`}`,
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
      });
      const sent = await deps
        .send(input.windowId, { mode: started.mode, threadId: started.threadId, prompt })
        .catch(() => false);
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

/** A launch level in the Work vocabulary: Code's levels read as their Work equivalents. */
function workAccessOf(level: ThreadLaunchLevel): WorkAccess {
  return level === "approval-gated" ? workAccessOfPosture(level) : level;
}

function fail(error: string, message: string): ThreadLifecycleToolOutcome {
  return { result: { status: "refused", error, message }, isError: true };
}
