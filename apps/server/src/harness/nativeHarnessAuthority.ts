import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { Schema } from "effect";
import { LOCAL_HOST_ID, ToolRootId, ToolWorktreeId } from "@octant/contracts";
import type {
  ThreadWithCheckout,
  ThreadRoute,
  FolderThreadAccess,
  ThreadWithFolderGrant,
  ThreadExternalContentTaint,
  ToolActionAuthority,
  ToolHostId,
} from "@octant/contracts";
import { folderAccessOf } from "@octant/domain";
import { ServerBrowserAuthorityResolver } from "../browser/browserAuthorityResolver";
import type { PersistenceService } from "../persistence/persistenceService";
import { ToolCallAuthorityService } from "../toolCallAuthorityService";
import type { FolderThreadProjection } from "../folder/folderThreadProjection";

const decodeToolRootId = Schema.decodeUnknownSync(ToolRootId);
const decodeToolWorktreeId = Schema.decodeUnknownSync(ToolWorktreeId);

export interface NativeHarnessAuthorityOptions {
  readonly hostId: ToolHostId;
  readonly persistence: Pick<
    PersistenceService,
    "readProject" | "readThreadWithCheckout" | "readProviderInstance" | "readThreadWithoutFolder"
  >;
  readonly folderThreads: Pick<FolderThreadProjection, "read">;
  /**
   * The access a folder thread's running turn holds. A goal-loop round can run
   * ask-first on an auto-accept thread; edits answer to the round, not the
   * thread. Without it, or with no turn running, Work edits ask first.
   */
  readonly runningFolderTurnAccess?: (threadId: string) => FolderThreadAccess | undefined;
  readonly readThreadTaint: (threadId: string) => ThreadExternalContentTaint;
  /** Whether Strict is on for a thread now; absent reads as Strict. */
  readonly readStrict?: (threadId: string) => boolean;
  /**
   * Whether a checkout thread runs in a server Project, on the checkout that
   * Project derives. Such a Project lives in its own catalog, not in the
   * Project catalog the resolver reads.
   */
  readonly holdsServerCheckoutThread?: (thread: ThreadWithCheckout) => boolean;
  /** Whether a folder thread runs in a server folder Project, on the binding that Project derives. */
  readonly holdsServerFolderThread?: (thread: ThreadWithFolderGrant) => boolean;
  readonly clock?: () => string;
}

export interface NativeHarnessAuthority {
  /** The authority a thread holds right now, or nothing when it speaks for nothing. */
  readonly resolve: (threadId: string, mode: ThreadRoute) => ToolActionAuthority | undefined;
  readonly service: ToolCallAuthorityService;
}

/**
 * The harness's view of the single authority choke point.
 *
 * Granted authority comes from the thread's own durable record — a Chat
 * thread and its Project when it has one, a folder thread's bound root, a Code
 * thread's checkout — and the live facts the policy needs come from the same
 * records plus the taint projection. Nothing is taken from the model's request.
 */
export function createNativeHarnessAuthority(
  options: NativeHarnessAuthorityOptions,
): NativeHarnessAuthority {
  const resolver = new ServerBrowserAuthorityResolver({
    hostId: options.hostId,
    workspaceHostId: LOCAL_HOST_ID,
    persistence: options.persistence,
    folderThreads: options.folderThreads,
  });
  // Chat resolves through the same resolver as Work and Code. A text thread
  // needs no Project to hold authority: most new text threads have none, and
  // requiring one refused every harness tool call on them as stale.
  // A server thread holds its Project's authority as a local thread holds
  // its own: active thread, enabled provider, and the root and checkout its
  // Project derives. Its tools act only on the server.
  const serverCodeAuthority = (threadId: string): ToolActionAuthority | undefined => {
    const thread = options.persistence.readThreadWithCheckout(threadId as never);
    if (thread === undefined || thread.lifecycle !== "active") return undefined;
    if (options.holdsServerCheckoutThread?.(thread) !== true) return undefined;
    const provider = options.persistence.readProviderInstance(thread.providerInstanceId);
    if (provider?.enabled !== true) return undefined;
    return {
      hostId: options.hostId,
      mode: THREAD_ROUTE.checkout,
      projectId: thread.projectId,
      rootId: decodeToolRootId(thread.bindingRevisionId),
      worktreeId: decodeToolWorktreeId(thread.checkoutId),
      providerInstanceId: thread.providerInstanceId,
      extension: { kind: "core" },
    };
  };
  const serverWorkAuthority = (threadId: string): ToolActionAuthority | undefined => {
    const thread = options.folderThreads.read(threadId as never);
    if (thread === undefined || thread.lifecycle !== "active") return undefined;
    if (thread.bindingRevisionId === undefined) return undefined;
    if (options.holdsServerFolderThread?.(thread) !== true) return undefined;
    const provider = options.persistence.readProviderInstance(thread.providerInstanceId);
    if (provider?.enabled !== true) return undefined;
    return {
      hostId: options.hostId,
      mode: THREAD_ROUTE.folder,
      projectId: thread.projectId,
      rootId: decodeToolRootId(thread.bindingRevisionId),
      providerInstanceId: thread.providerInstanceId,
      extension: { kind: "core" },
    };
  };
  const resolve = (threadId: string, mode: ThreadRoute): ToolActionAuthority | undefined =>
    resolver.resolve(threadId as never, mode) ??
    (mode === THREAD_ROUTE.checkout
      ? serverCodeAuthority(threadId)
      : mode === THREAD_ROUTE.folder
        ? serverWorkAuthority(threadId)
        : undefined);
  const service = new ToolCallAuthorityService({
    resolveGrantedAuthority: (threadId, mode) => resolve(threadId, mode),
    resolveLiveFacts: ({ threadId, mode }) => {
      const code =
        mode === THREAD_ROUTE.checkout
          ? options.persistence.readThreadWithCheckout(threadId as never)
          : undefined;
      // A folder turn's access is the running turn's: the thread's own, clamped
      // to a goal-loop round's or routine's ceiling. It means what the same
      // Code posture means, Full access included; no turn at all asks.
      const folderThreadAccess =
        mode === THREAD_ROUTE.folder ? options.runningFolderTurnAccess?.(threadId) : undefined;
      const executionPolicy =
        code?.executionPolicy ?? folderAccessOf(folderThreadAccess ?? "ask-first").executionPolicy;
      return {
        // The harness is only composed for a provider that runs app-managed
        // tools; a provider that cannot never reaches this service.
        providerAppManagedTools: "supported",
        host: { computerUseEnabled: false },
        executionPolicy,
        approvalSatisfied: executionPolicy === "full-access",
        externalContentIngested: options.readThreadTaint(threadId).externalContentIngested,
        strict: options.readStrict?.(threadId) ?? true,
        ...(code?.toolConstraints === undefined ? {} : { toolConstraints: code.toolConstraints }),
        ...(code?.profileDisplayName === undefined
          ? {}
          : { profileDisplayName: code.profileDisplayName }),
      };
    },
    ...(options.clock === undefined ? {} : { clock: options.clock }),
  });
  return { resolve, service };
}
