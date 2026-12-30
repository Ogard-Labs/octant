import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ExtensionProjectOfferMode } from "@octant/contracts/extension-events";
import type {
  ExtensionEffectiveSnapshot,
  ExtensionEffectiveStateQuery,
  ExtensionSnapshot,
  McpServerConnectionListing,
  McpServerConnectionRequest,
} from "@octant/contracts/extension-rpc";
import {
  decodeThreadId,
  type ThreadId,
  type Thread,
  type ThreadWithCheckout,
  type ThreadWithFolderGrant,
} from "@octant/contracts";
import { hasThreadFolder, threadRoute } from "@octant/domain/thread-policy";
import { ExtensionProviderFamily } from "@octant/contracts/extensions";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ProjectId } from "@octant/contracts/projects";
import { resolveDraftExtensionReference, revalidateExtensionSelection } from "@octant/plugin-host";
import { Schema } from "effect";
import type { ExtensionInstallInfo } from "../persistence/extensionProjection";
import { buildCatalogs, type ExtensionSelectionSubject } from "./folderlessExtensionResolver";
import { draftAddressing, rebindDraftSelections } from "./selectedExtensions";
import { planThreadMcpOffers } from "./threadMcpOfferPlanner";

const decodeProviderFamily = Schema.decodeUnknownSync(ExtensionProviderFamily);

export type ThreadMcpSignInRequest = Extract<
  McpServerConnectionRequest,
  { readonly kind: "thread-sign-in" }
>;

/** What the host's own records say about the thread's next turn. */
export interface ThreadMcpSignInThread {
  readonly projectId: ProjectId | null;
  readonly version: number;
  readonly createdAt?: string;
  readonly createdSequence?: number;
  readonly providerInstanceId: ExtensionSelectionSubject["providerInstanceId"];
  readonly modelId: ExtensionSelectionSubject["modelId"];
  readonly providerFamily: ExtensionProviderFamily;
  readonly pinnedExtensionIds: ReadonlyArray<string>;
  readonly suppressedExtensionIds?: ReadonlyArray<string>;
  /** The connectors the thread was created with because they were marked for every new thread. */
  readonly offeredExtensionIds: ReadonlyArray<string>;
  readonly reinstalledExtensions?: ReadonlyMap<string, ExtensionInstallInfo>;
  /**
   * The thread works in a Project on a server, whose turns carry only
   * connectors reached over an address.
   */
  readonly onServer?: true;
}

/** Reads what a thread's next turn would run as, from the host's records. */
export function createThreadMcpSignInThreads(records: {
  readonly readThread: (threadId: ThreadId) => Thread | undefined;
  readonly driverKind: (
    providerInstanceId: ExtensionSelectionSubject["providerInstanceId"],
  ) => string | undefined;
  readonly onServer: (projectId: string) => boolean;
  readonly strict: (threadId: string) => boolean;
  /** Undefined until the provider has been observed. */
  readonly carriesAppManagedTools: (
    thread: ThreadWithFolderGrant | ThreadWithCheckout,
  ) => boolean | undefined;
  readonly pinnedExtensionIds: (projectId: string) => ReadonlyArray<string>;
  readonly suppressedExtensionIds?: (projectId: string) => ReadonlyArray<string>;
  readonly extensionInstallInfo?: (extensionId: string) => ExtensionInstallInfo | undefined;
  readonly threadCreatedSequence?: (threadId: string) => number | undefined;
  readonly platform: string;
}): (mode: ThreadRoute, threadId: string) => ThreadMcpSignInThread | undefined {
  return (mode, threadId) => {
    // Windows Strict runs no Octant-operated tool, in any mode.
    if (records.platform === "win32" && records.strict(threadId)) return undefined;
    const thread = records.readThread(decodeThreadId(threadId));
    if (!thread || thread.toolsOff || threadRoute(thread) !== mode) return undefined;
    // A provider that hasn't been observed yet may still carry these tools.
    const bound = hasThreadFolder(thread);
    if (bound && records.carriesAppManagedTools(thread) === false) return undefined;
    const driverKind = records.driverKind(thread.providerInstanceId);
    if (driverKind === undefined) return undefined;
    const offeredExtensionIds = (thread.offeredExtensionIds ?? []).map(String);
    const reinstalledExtensions = new Map<string, ExtensionInstallInfo>();
    if (records.extensionInstallInfo !== undefined) {
      for (const extId of offeredExtensionIds) {
        const info = records.extensionInstallInfo(extId);
        if (info !== undefined) reinstalledExtensions.set(extId, info);
      }
    }
    const createdSequence = records.threadCreatedSequence?.(threadId);
    const suppressedExtensionIds = bound
      ? (records.suppressedExtensionIds?.(thread.projectId) ?? [])
      : [];
    return {
      projectId: thread.projectId ?? null,
      version: thread.version,
      createdAt: thread.createdAt,
      ...(createdSequence === undefined ? {} : { createdSequence }),
      providerInstanceId: thread.providerInstanceId,
      modelId: thread.modelId,
      providerFamily: decodeProviderFamily(driverKind),
      pinnedExtensionIds: bound ? records.pinnedExtensionIds(thread.projectId) : [],
      ...(suppressedExtensionIds.length === 0 ? {} : { suppressedExtensionIds }),
      offeredExtensionIds,
      ...(reinstalledExtensions.size === 0 ? {} : { reinstalledExtensions }),
      ...(bound && records.onServer(thread.projectId) ? { onServer: true } : {}),
    };
  };
}

/**
 * Which servers the thread's next turn would get but cannot use until someone
 * signs in. Uses the shared passive `planThreadMcpOffers` planner so Project
 * suppressions, pins, explicit `@` selections, and reinstall invalidation agree
 * with actual turn placement. It connects nothing.
 */
export function createThreadMcpSignInReader(options: {
  readonly snapshot: () => ExtensionSnapshot;
  readonly resolveEffectiveState: (
    snapshot: ExtensionSnapshot,
    query: ExtensionEffectiveStateQuery,
  ) => ExtensionEffectiveSnapshot;
  /** Undefined when there is no such thread, or its turns carry no extension tools. */
  readonly thread: (mode: ThreadRoute, threadId: string) => ThreadMcpSignInThread | undefined;
  /** The listing of these servers, each named `extensionId/componentId`. */
  readonly connections: (servers: ReadonlySet<string>) => Promise<McpServerConnectionListing>;
}): (request: ThreadMcpSignInRequest) => Promise<McpServerConnectionListing> {
  return async ({ mode, threadId, selections, references }) => {
    const none: McpServerConnectionListing = { servers: [] };
    const thread = options.thread(mode, threadId);
    if (thread === undefined) return none;
    const snapshot = options.snapshot();
    const effective = options.resolveEffectiveState(snapshot, {
      scope: {
        hostId: LOCAL_HOST_ID,
        mode,
        projectId: thread.projectId,
        threadId,
        providerFamily: thread.providerFamily,
      },
    });
    const { addressing } = buildCatalogs(snapshot, effective, {
      mode,
      threadId,
      projectId: thread.projectId === null ? null : String(thread.projectId),
      threadVersion: thread.version,
      providerInstanceId: thread.providerInstanceId,
      modelId: thread.modelId,
    });
    // Work and Code rebind a selection the new-task draft made, as their turn
    // does; Chat takes none over to a thread.
    const rebound =
      mode === THREAD_ROUTE.text
        ? selections
        : rebindDraftSelections(selections, addressing.epoch, () =>
            draftAddressing(options.resolveEffectiveState, snapshot, effective, thread, mode),
          ).flatMap((result) => (result.kind === "selected" ? [result.selection] : []));
    const carried = rebound.filter(
      (selection) =>
        revalidateExtensionSelection(selection, addressing, "provider-handoff").kind === "selected",
    );
    // The composer refuses a server whose connection failed, so its draft holds
    // the name alone; the name is resolved here as the composer resolves one.
    const namedBy = new Map<string, string[]>();
    const draftRefs: Array<{
      readonly reference: string;
      readonly extensionId: string;
      readonly componentId: string;
    }> = [];
    for (const reference of references) {
      const resolved = resolveDraftExtensionReference(reference, addressing, "draft");
      if (resolved.kind !== "selected" || resolved.selection.kind !== "plugin") continue;
      if (resolved.selection.componentId === undefined) continue;
      const extId = String(resolved.selection.extensionId);
      const compId = String(resolved.selection.componentId);
      const key = `${extId}/${compId}`;
      namedBy.set(key, [...(namedBy.get(key) ?? []), reference]);
      draftRefs.push({ reference, extensionId: extId, componentId: compId });
    }
    const projectOverrides = new Map<string, ExtensionProjectOfferMode>();
    for (const id of thread.suppressedExtensionIds ?? []) projectOverrides.set(id, "suppress");
    for (const id of thread.pinnedExtensionIds) projectOverrides.set(id, "pin");
    const plan = planThreadMcpOffers({
      mode,
      threadId,
      projectId: thread.projectId === null ? null : String(thread.projectId),
      ...(thread.createdAt === undefined ? {} : { threadCreatedAt: thread.createdAt }),
      ...(thread.createdSequence === undefined
        ? {}
        : { threadCreatedSequence: thread.createdSequence }),
      addressing,
      snapshot,
      effectiveSnapshot: effective,
      explicitSelections: carried,
      draftReferences: draftRefs,
      projectOverrides,
      offeredExtensionIds: thread.offeredExtensionIds,
      carriesTools: true,
      ...(thread.reinstalledExtensions === undefined
        ? {}
        : { installInfoByExtension: thread.reinstalledExtensions }),
    });
    const used = plan.placedServerKeys;
    if (used.size === 0) return none;
    const { servers } = await options.connections(used);
    return {
      servers: servers.flatMap((server) => {
        const key = `${server.extensionId}/${server.componentId}`;
        if (server.state !== "needs-sign-in" || !used.has(key)) return [];
        // A server thread's turn skips or refuses a server that runs a program
        // here, so it never waits on that server's sign-in.
        if (thread.onServer === true && server.transport !== "streamable-http") return [];
        // The composer resolves these names again once this server no longer
        // waits on a sign-in, and leaves the names of other servers alone.
        const refs = namedBy.get(key);
        return [refs === undefined ? server : { ...server, references: refs }];
      }),
    };
  };
}
