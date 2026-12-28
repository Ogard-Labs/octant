import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { readToolEnabledThreadWithoutFolder } from "../folderless/folderlessToolAuthority";
import { windowAdmitsProject } from "@octant/domain/shell-policy";
import { createHash } from "node:crypto";
import {
  ToolHostId,
  ToolRootId,
  ToolWorktreeId,
  type BrowserThreadId,
  type HostId,
  decodeThreadId,
  type ToolActionAuthority,
  type WindowId,
} from "@octant/contracts";
import { Schema } from "effect";
import type { FolderThreadProjection } from "../folder/folderThreadProjection";
import type { PersistenceService } from "../persistence/persistenceService";
import { isRoutineHostScope } from "../routineHostScope";
import type { WindowReachReader } from "../windowReach";
import type { BrowserAuthorityResolver } from "./browserAutomationService";

const decodeToolHostId = Schema.decodeUnknownSync(ToolHostId);
const decodeToolRootId = Schema.decodeUnknownSync(ToolRootId);
const decodeToolWorktreeId = Schema.decodeUnknownSync(ToolWorktreeId);

export interface BrowserAuthorityResolverOptions {
  readonly hostId: typeof ToolHostId.Type;
  /** Workspace shell identity; distinct from the ToolHostId authority namespace. */
  readonly workspaceHostId: HostId;
  readonly persistence: Pick<
    PersistenceService,
    "readProject" | "readThreadWithCheckout" | "readThreadWithoutFolder" | "readProviderInstance"
  >;
  /** What a window shows; without it no window reaches a thread's browser. */
  readonly readWindowReach?: WindowReachReader;
  readonly folderThreads: Pick<FolderThreadProjection, "read">;
  /**
   * True when `scopeId` is a live device directly paired by the host's own
   * person (no desktop shell workspace is stored for it). Hub-introduced and
   * restricted devices must return false.
   */
  readonly isPersonPairedDevice?: (scopeId: WindowId) => boolean;
}

export class ServerBrowserAuthorityResolver implements BrowserAuthorityResolver {
  readonly #options: BrowserAuthorityResolverOptions;

  constructor(options: BrowserAuthorityResolverOptions) {
    this.#options = options;
  }

  resolve(
    threadId: BrowserThreadId,
    mode: ToolActionAuthority["mode"],
  ): ToolActionAuthority | undefined {
    if (mode === THREAD_ROUTE.text) {
      const thread = readToolEnabledThreadWithoutFolder(
        this.#options.persistence,
        decodeThreadId(threadId),
      );
      if (thread === undefined || thread.lifecycle !== "active") return undefined;
      const provider = this.#options.persistence.readProviderInstance(thread.providerInstanceId);
      if (provider?.enabled !== true) return undefined;
      return {
        hostId: this.#options.hostId,
        mode,
        ...(thread.projectId === undefined ? {} : { projectId: thread.projectId }),
        providerInstanceId: thread.providerInstanceId,
        extension: { kind: "core" },
      };
    }
    if (mode === THREAD_ROUTE.folder) {
      const thread = this.#options.folderThreads.read(decodeThreadId(threadId));
      if (thread === undefined || thread.lifecycle !== "active") return undefined;
      const project = this.#options.persistence.readProject(thread.projectId);
      const provider = this.#options.persistence.readProviderInstance(thread.providerInstanceId);
      if (
        project?.type !== THREAD_ROUTE.folder ||
        project.lifecycle !== "active" ||
        provider?.enabled !== true
      ) {
        return undefined;
      }
      const revision = project.bindingHistory.at(-1);
      // Folder threads carry the binding they were created against. A missing or
      // stale revision cannot borrow the Project's current root.
      if (revision === undefined || revision.revisionId !== thread.bindingRevisionId) {
        return undefined;
      }
      return {
        hostId: this.#options.hostId,
        mode,
        projectId: thread.projectId,
        rootId: decodeToolRootId(revision.revisionId),
        providerInstanceId: thread.providerInstanceId,
        extension: { kind: "core" },
      };
    }

    const thread = this.#options.persistence.readThreadWithCheckout(decodeThreadId(threadId));
    if (thread === undefined || thread.lifecycle !== "active") return undefined;
    const project = this.#options.persistence.readProject(thread.projectId);
    const provider = this.#options.persistence.readProviderInstance(thread.providerInstanceId);
    if (
      project?.type !== THREAD_ROUTE.checkout ||
      project.lifecycle !== "active" ||
      provider?.enabled !== true
    ) {
      return undefined;
    }
    const revision = project.bindingHistory.at(-1);
    if (revision?.revisionId !== thread.bindingRevisionId) return undefined;
    return {
      hostId: this.#options.hostId,
      mode,
      projectId: thread.projectId,
      rootId: decodeToolRootId(thread.bindingRevisionId),
      worktreeId: decodeToolWorktreeId(thread.checkoutId),
      providerInstanceId: thread.providerInstanceId,
      extension: { kind: "core" },
    };
  }

  canAccessWindow(
    windowId: WindowId,
    threadId: BrowserThreadId,
    mode: ToolActionAuthority["mode"],
  ): boolean {
    const authority = this.resolve(threadId, mode);
    if (authority === undefined) return false;
    // A routine's turn runs as the host, which owns every Project; its thread
    // is still bound to the routine's Project by the authority resolved above.
    if (isRoutineHostScope(windowId)) return true;
    // A device the host's own person paired holds no desktop window workspace,
    // and reaches any active thread whose authority resolved above.
    if (this.#options.isPersonPairedDevice?.(windowId) === true) return true;
    const reach = this.#options.readWindowReach?.(windowId);
    if (reach === undefined) return false;
    const context = reach.contextByMode[mode];
    if (context.mode !== mode || String(context.host) !== String(this.#options.workspaceHostId)) {
      return false;
    }
    // The Projects the window shows are its boundary: its lead, its panes' own
    // and those of the threads on its Zen desk. A thread may keep running after the user selects another pane;
    // pane selection is presentation state, not a new authority grant.
    return windowAdmitsProject(reach, mode, authority.projectId ?? null);
  }
}

export function deriveToolHostId(seed: string): typeof ToolHostId.Type {
  const digest = createHash("sha256").update("octant.tool-host.v1\0").update(seed).digest("hex");
  return decodeToolHostId(
    `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`,
  );
}
