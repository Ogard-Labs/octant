// The receiving computer's side of another member's agent acting on threads
// here: it reads a target's mode and level, and runs each action through the
// same folder and checkout thread actions a folder turn uses on a thread in another
// Project, as the host's own scope with nobody to ask.

import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeThreadId,
  type ThreadWithCheckout,
  type ProjectId,
  type SiblingThreadId,
  type FolderThreadAccess,
  type ThreadWithFolderGrant,
} from "@octant/contracts";
import { permissionModeOf, folderAccessOfMode } from "@octant/domain";
import type {
  ExternalContentIngestionResult,
  RecordExternalContentIngestionInput,
} from "../context/externalContentIngestionStore";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import {
  createCrossProjectLaunch,
  type CrossProjectLaunchHost,
  type ThreadActionsForCaller,
  type ThreadActionsForOutsideCaller,
} from "../siblingThreads/crossProjectLaunch";
import { executeLifecycleOperation, parseLaunchSpecs } from "../siblingThreads/siblingThreadTools";
import type { ThreadLifecycleToolOutcome } from "../siblingThreads/threadLifecyclePort";
import type { PeerThreadActionsJournal } from "./peerThreadActionsJournal";
import type { PeerThreadActionsHostPort } from "./peerThreadsService";

export interface PeerThreadActionsHostDependencies {
  readonly readThreadWithCheckout: (threadId: string) => ThreadWithCheckout | undefined;
  readonly readThreadWithFolderGrant: (threadId: string) => ThreadWithFolderGrant | undefined;
  readonly journal: Pick<PeerThreadActionsJournal, "startedBy" | "recordReceived">;
  /** Code's thread actions, bound once the Code runtime has wired. */
  readonly [THREAD_ROUTE.checkout]: () => ThreadActionsForCaller | undefined;
  /** Work's thread actions and launch host, bound once Work has wired. */
  readonly [THREAD_ROUTE.folder]: () =>
    | {
        readonly actions: ThreadActionsForOutsideCaller;
        readonly launchHost: CrossProjectLaunchHost;
      }
    | undefined;
  /** Strict for a thread here, or for the Project a launch starts in. */
  readonly strict: (
    target: { readonly threadId: string } | { readonly projectId: string },
  ) => boolean;
  readonly recordExternalContentIngestion: (
    input: RecordExternalContentIngestionInput,
  ) => ExternalContentIngestionResult;
  readonly uuid: () => string;
  readonly clock: () => string;
}

const unavailable = (): ThreadLifecycleToolOutcome => ({
  result: {
    status: "refused",
    error: "unavailable",
    message: "Thread actions are unavailable on that computer now.",
  },
  isError: true,
});

// Nobody sits at this computer for another member's agent: an action that
// would ask (Strict on the thread, or a level above the ceiling) is refused
// as not approved, as it is for any other turn nobody can be asked for.
const nobodyToAsk = async () => "unavailable" as const;

export function createPeerThreadActionsHost(
  deps: PeerThreadActionsHostDependencies,
): PeerThreadActionsHostPort {
  const readThread = (projectId: ProjectId, threadId: SiblingThreadId) => {
    const id = String(threadId);
    let checkoutThread: ThreadWithCheckout | undefined;
    let folderThread: ThreadWithFolderGrant | undefined;
    try {
      checkoutThread = deps.readThreadWithCheckout(String(decodeThreadId(id)));
    } catch {
      checkoutThread = undefined;
    }
    if (checkoutThread === undefined) {
      try {
        folderThread = deps.readThreadWithFolderGrant(String(decodeThreadId(id)));
      } catch {
        folderThread = undefined;
      }
    }
    if (checkoutThread !== undefined) {
      return String(checkoutThread.projectId) === String(projectId)
        ? {
            mode: THREAD_ROUTE.checkout,
            level: folderAccessOfMode(permissionModeOf(checkoutThread)),
            providerInstanceId: checkoutThread.providerInstanceId,
          }
        : undefined;
    }
    if (folderThread !== undefined) {
      return String(folderThread.projectId) === String(projectId)
        ? {
            mode: THREAD_ROUTE.folder,
            level: folderThread.access,
            providerInstanceId: folderThread.providerInstanceId,
          }
        : undefined;
    }
    return undefined;
  };

  return {
    thread: (projectId, threadId) => {
      const found = readThread(projectId, threadId);
      return found === undefined ? undefined : { mode: found.mode, level: found.level };
    },
    startedBy: (threadId) => deps.journal.startedBy(threadId),
    record: (entry) => deps.journal.recordReceived(entry),
    run: async (input) => {
      const windowId = ROUTINE_HOST_SCOPE_ID;
      const callerThreadId = input.from.callerThreadId;
      const fromComputer = input.from.computer;
      const strict = deps.strict(
        input.threadId === undefined
          ? { projectId: String(input.projectId) }
          : { threadId: String(input.threadId) },
      );
      const ceiling = (): FolderThreadAccess => input.ceiling;

      if (input.operation === "launch") {
        const launchHost = deps[THREAD_ROUTE.folder]()?.launchHost;
        if (launchHost === undefined) return unavailable();
        const launch = createCrossProjectLaunch({
          uuid: deps.uuid,
          clock: deps.clock,
          callerLevel: ceiling,
          ...launchHost,
          recordExternalContentIngestion: deps.recordExternalContentIngestion,
          ...(input.onStarted === undefined ? {} : { onStarted: input.onStarted }),
        });
        const parsed = parseLaunchSpecs(input.fields, input.mode);
        if (parsed.status === "invalid") {
          return {
            result: { status: "refused", reason: "policy", message: parsed.message },
            isError: true,
          };
        }
        return await launch({
          windowId,
          callerThreadId,
          callerProjectId: String(input.projectId),
          projectId: String(input.projectId),
          mode: input.mode,
          strict,
          threads: parsed.specs,
          fromComputer,
        });
      }

      const threadId = input.threadId;
      if (threadId === undefined) return unavailable();
      const target = readThread(input.projectId, threadId);
      if (target === undefined) return unavailable();
      const forCaller = {
        windowId,
        callerProviderInstanceId: target.providerInstanceId,
        askApproval: nobodyToAsk,
        outsideCaller: {
          threadId: callerThreadId,
          projectId: String(input.projectId),
          fromComputer,
        },
      };
      const port =
        target.mode === THREAD_ROUTE.checkout
          ? deps[THREAD_ROUTE.checkout]()?.(forCaller)
          : deps[THREAD_ROUTE.folder]()?.actions(forCaller);
      if (port === undefined) return unavailable();
      const reference = `${String(threadId)}@${String(input.projectId)}`;

      if (input.operation === "send") {
        const message = input.fields.message;
        if (typeof message !== "string" || message.trim().length === 0) {
          return {
            result: {
              status: "refused",
              reason: "policy",
              message: "send requires a non-empty message.",
            },
            isError: true,
          };
        }
        const mode = input.fields.mode;
        const outputSchema = input.fields.outputSchema;
        return await port.sendDirect({
          windowId,
          callerThreadId,
          strict,
          reference,
          message,
          mode: mode === "queue" || mode === "steer" || mode === "restart" ? mode : "auto",
          ...(typeof input.fields.freshContext === "boolean"
            ? { freshContext: input.fields.freshContext }
            : {}),
          // Carried as a turn here takes it: a checkout thread holds its reply to
          // it, and a folder thread refuses it in its own words.
          ...(typeof outputSchema === "object" &&
          outputSchema !== null &&
          !Array.isArray(outputSchema)
            ? { outputSchema: outputSchema as Readonly<Record<string, unknown>> }
            : {}),
        });
      }

      return await executeLifecycleOperation({
        operation: input.operation,
        fields: { ...input.fields, reference },
        lifecycle: port,
        windowId,
        callerThreadId,
        mode: target.mode,
        posture: "approval-gated",
        strict,
        signal: undefined,
      });
    },
  };
}
