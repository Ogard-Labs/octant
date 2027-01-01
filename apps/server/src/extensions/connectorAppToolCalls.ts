import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { WindowId } from "@octant/contracts";
import type {
  ConnectorAppToolCallOutcome,
  ConnectorAppToolCallRefusal,
  ConnectorAppToolCallRequest,
} from "@octant/contracts/connector-apps";
import type { FoundConnectorApp } from "../connectorAppSource";
import type { ToolEffectLedger } from "../toolEffects/toolEffectLedger";
import type { AgentPluginMcpSessionManager } from "./agentPluginMcpSessionManager";
import type { ExtensionToolThread } from "./folderlessExtensionResolver";

/** Who asked, as the route resolved the authenticated principal. */
export interface ConnectorAppToolCallCaller {
  /** The local window's or the paired device's service scope. */
  readonly scopeId: WindowId;
  /** A local window, or a device the host's own person paired. */
  readonly actsAsHostPerson: boolean;
}

/**
 * The thread reads an app's call needs, bound once the Canvas routes that own
 * them are built; until then every call finds no app.
 */
export interface ConnectorAppReadsSlot {
  current?: Pick<Parameters<typeof createConnectorAppToolCalls>[0], "mayDrive" | "findApp">;
  /** Sends text into a thread as the composer does; bound once the modes are wired. */
  sendMessage?: (input: {
    readonly windowId: string;
    readonly mode: ConnectorAppToolCallRequest["mode"];
    readonly threadId: string;
    readonly prompt: string;
  }) => Promise<boolean>;
}

export type ConnectorAppToolCalls = (
  caller: ConnectorAppToolCallCaller,
  request: ConnectorAppToolCallRequest,
  signal?: AbortSignal,
) => Promise<ConnectorAppToolCallOutcome>;

/**
 * A tool call a connector app's page asked for, checked on the host before
 * anything reaches the server, each check a named refusal: the host's own
 * person, at a window or a device they paired, who may drive the thread; the
 * app the call kept; a live session of the thread's scope at the package the
 * app came from; a tool of that server offered to apps; then the session
 * manager's own checks, the approval, and the dispatch.
 *
 * The call's intent and settlement are recorded on a turn record of its own,
 * a fresh id per call, as an agent run's calls are: no turn of the thread is
 * running, and a restart's notes for the thread's turns never read it.
 */
export function createConnectorAppToolCalls(deps: {
  /** The thread's Open check for this scope, which is who may drive it. */
  readonly mayDrive: (
    scopeId: WindowId,
    thread: Pick<ConnectorAppToolCallRequest, "mode" | "threadId">,
  ) => Promise<boolean>;
  readonly findApp: (
    scopeId: WindowId,
    request: Pick<ConnectorAppToolCallRequest, "mode" | "threadId" | "turnId" | "toolCallId">,
  ) => Promise<FoundConnectorApp | undefined>;
  /** The thread's Project and posture as it stands now. */
  readonly thread: (
    mode: ConnectorAppToolCallRequest["mode"],
    threadId: string,
  ) => ExtensionToolThread | undefined;
  readonly sessions: Pick<AgentPluginMcpSessionManager, "callToolForApp">;
  readonly ledger: Pick<ToolEffectLedger, "forTurn">;
  readonly uuid: () => string;
}): ConnectorAppToolCalls {
  const refused = (reason: ConnectorAppToolCallRefusal): ConnectorAppToolCallOutcome => ({
    kind: "refused",
    reason,
  });
  return async (caller, request, signal) => {
    const found = await findCallerApp(deps, caller, request);
    if (found.kind === "refused") return found;
    const { app, thread } = found;
    if (app.packageDigest === undefined) return refused("connector-not-connected");
    const packageDigest = app.packageDigest;
    let outcome: ConnectorAppToolCallOutcome = refused("failed");
    const recorded = deps.ledger
      .forTurn({ threadId: request.threadId, turnId: deps.uuid() })
      .tools({
        definitions: [{ name: request.name, inputSchema: { type: "object" } }],
        execute: async () => {
          outcome = await deps.sessions.callToolForApp({
            windowId: caller.scopeId,
            mode: request.mode,
            thread,
            extensionId: app.extensionId,
            componentId: app.componentId,
            version: app.packageVersion,
            digest: packageDigest,
            name: request.name,
            inputJson: request.inputJson,
            currentThread: () => deps.thread(request.mode, request.threadId),
            ...(signal === undefined ? {} : { signal }),
          });
          // A refusal before dispatch took no effect, but the record cannot
          // tell it from a failure after one; both settle as failed.
          return { result: null, isError: outcome.kind !== "result" || outcome.isError };
        },
      });
    // A ledger that cannot record the call's intent never runs it, and the
    // outcome stays failed.
    await recorded.execute({ name: request.name, inputJson: request.inputJson });
    return outcome;
  };
}

/**
 * Who may ask for anything on an app's behalf, each a named refusal: the
 * host's own person, at a window or a device they paired, who may drive the
 * thread; then the app the call kept, and the thread as it stands.
 */
export async function findCallerApp(
  deps: Pick<Parameters<typeof createConnectorAppToolCalls>[0], "mayDrive" | "findApp" | "thread">,
  caller: ConnectorAppToolCallCaller,
  request: Pick<ConnectorAppToolCallRequest, "mode" | "threadId" | "turnId" | "toolCallId">,
): Promise<
  | {
      readonly kind: "found";
      readonly app: FoundConnectorApp["app"];
      readonly thread: ExtensionToolThread;
    }
  | { readonly kind: "refused"; readonly reason: ConnectorAppToolCallRefusal }
> {
  if (!caller.actsAsHostPerson) return { kind: "refused", reason: "not-allowed" };
  const drives = await deps.mayDrive(caller.scopeId, request).catch(() => false);
  if (!drives) return { kind: "refused", reason: "not-allowed" };
  const found = await deps.findApp(caller.scopeId, request).catch(() => undefined);
  const thread = deps.thread(request.mode, request.threadId);
  if (found === undefined || thread === undefined) {
    return { kind: "refused", reason: "app-unavailable" };
  }
  return { kind: "found", app: found.app, thread };
}

/**
 * The thread an app's call is judged under, read as it stands: its Project,
 * and for Work and Code its level and whether it is in Plan. Chat has no Full
 * access and no Plan. A thread that cannot be read has no app to call from.
 */
export function connectorAppCallThread(
  mode: ConnectorAppToolCallRequest["mode"],
  threadId: string,
  reads: {
    readonly readThreadWithoutFolder: (
      id: string,
    ) =>
      | { readonly projectId?: string | undefined; readonly toolsOff?: true | undefined }
      | undefined;
    readonly readThreadWithFolderGrant: (
      id: string,
    ) => { readonly projectId: string; readonly access: string } | undefined;
    readonly readThreadWithCheckout: (
      id: string,
    ) => { readonly projectId: string; readonly executionPolicy: string } | undefined;
  },
): ExtensionToolThread | undefined {
  try {
    if (mode === THREAD_ROUTE.text) {
      const thread = reads.readThreadWithoutFolder(threadId);
      if (thread === undefined || thread.toolsOff === true) return undefined;
      return {
        id: threadId,
        ...(thread.projectId === undefined ? {} : { projectId: String(thread.projectId) }),
      };
    }
    if (mode === THREAD_ROUTE.folder) {
      const thread = reads.readThreadWithFolderGrant(threadId);
      return thread === undefined
        ? undefined
        : {
            id: threadId,
            projectId: String(thread.projectId),
            planTurn: thread.access === "plan",
            fullAccessTurn: thread.access === "full-access",
          };
    }
    const thread = reads.readThreadWithCheckout(threadId);
    return thread === undefined
      ? undefined
      : {
          id: threadId,
          projectId: String(thread.projectId),
          planTurn: thread.executionPolicy === "plan",
          fullAccessTurn: thread.executionPolicy === "full-access",
        };
  } catch {
    return undefined;
  }
}
