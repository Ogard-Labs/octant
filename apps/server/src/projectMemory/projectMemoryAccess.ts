import type { WaitingAskListener } from "../waitingAsk";
import {
  decodeMemoryEntryId,
  decodeProjectId,
  type ApprovalOutsideContent,
  type ThreadRoute,
  type ProjectId,
  type ProjectMemoryView,
  type WindowId,
} from "@octant/contracts";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";
import type { ProjectService } from "../projectService";
import {
  agentMemoryCommandFor,
  ProjectMemoryProposalService,
} from "./projectMemoryProposalService";
import { createProjectMemoryTools } from "./projectMemoryTools";

export interface ProjectMemoryTurnScope {
  readonly windowId: WindowId;
  readonly mode: ThreadRoute;
  readonly threadId: string;
  /** Absent for a text thread outside a Project, which is offered no tool. */
  readonly projectId: string | undefined;
  /** Why this turn may not write, such as Plan mode; read on every call. */
  readonly writeRefusal?: () => string | undefined;
  /**
   * Whether the thread is at Full access now, read on every call. Absent for
   * Chat, which has no such level.
   */
  readonly fullAccess?: () => boolean;
  /** Who an entry written with nobody asked names, when that is not the thread: a child run. */
  readonly writerId?: string;
  /** Whether nobody could confirm a write now, beyond what the scope itself says. */
  readonly nobodyToConfirm?: () => boolean;
}

export interface ProjectMemoryAccess {
  readonly proposals: ProjectMemoryProposalService;
  readonly toolsFor: (scope: ProjectMemoryTurnScope) => AppManagedToolSet | undefined;
}

/**
 * Project memory as a thread's agent may use it: `octant_memory` for any
 * thread in a Project, in every mode and on every provider that takes Octant's
 * tools. A write at Full access, or in a Project that lets agents write its
 * memory, goes straight to Project memory's own command path; any other waits
 * for the person through the proposal service, which applies a confirmed
 * change through the same path.
 */
export function createProjectMemoryAccess(input: {
  readonly projects: Pick<ProjectService, "executeAgentMemory">;
  readonly readMemory: (projectId: ProjectId) => ProjectMemoryView | undefined;
  /** The Project's "Agents may write Project memory without asking" setting. */
  readonly agentsWriteWithoutAsking: (projectId: ProjectId) => boolean;
  /** The host acting on its own (a routine's run, a resumed turn): nobody is there to confirm. */
  readonly isHostScope: (windowId: WindowId) => boolean;
  /**
   * Whether this turn's scope can render and decide a confirmation card right
   * now: a live local window or a device the host's person paired at Full.
   * Routine/host scopes, restricted/read-only devices, hub-introduced guests,
   * agent grants, and revoked or expired devices fail closed.
   */
  readonly canConfirmScope: (windowId: WindowId) => boolean;
  readonly outsideContent: (threadId: string) => ApprovalOutsideContent | undefined;
  readonly uuid: () => string;
  readonly now: () => number;
  readonly onChanged?: () => void;
  readonly onAsked?: WaitingAskListener;
}): ProjectMemoryAccess {
  const proposals = new ProjectMemoryProposalService({
    uuid: input.uuid,
    now: input.now,
    apply: (command, origin, actor) => input.projects.executeAgentMemory(command, origin, actor),
    ...(input.onChanged === undefined ? {} : { onChanged: input.onChanged }),
    ...(input.onAsked === undefined ? {} : { onAsked: input.onAsked }),
  });
  return {
    proposals,
    toolsFor: (scope) => {
      if (scope.projectId === undefined) return undefined;
      let projectId: ProjectId;
      try {
        projectId = decodeProjectId(scope.projectId);
      } catch {
        return undefined;
      }
      return createProjectMemoryTools({
        windowId: scope.windowId,
        thread: { id: scope.threadId, mode: scope.mode, projectId },
        readMemory: () => input.readMemory(projectId),
        proposals,
        nobodyToConfirm: () =>
          input.isHostScope(scope.windowId) ||
          !input.canConfirmScope(scope.windowId) ||
          scope.nobodyToConfirm?.() === true,
        ...(scope.writeRefusal === undefined ? {} : { writeRefusal: scope.writeRefusal }),
        fullAccess: () => scope.fullAccess?.() === true,
        projectAllowsUnaskedWrites: () => input.agentsWriteWithoutAsking(projectId),
        writeUnasked: (write) =>
          input.projects.executeAgentMemory(
            agentMemoryCommandFor({ ...write, projectId }, () => decodeMemoryEntryId(input.uuid())),
            {
              kind: "agent-authored",
              mode: scope.mode,
              threadId: scope.writerId ?? scope.threadId,
              unconfirmed: true,
            },
          ),
        outsideContent: () =>
          (scope.writerId === undefined ? undefined : input.outsideContent(scope.writerId)) ??
          input.outsideContent(scope.threadId),
      });
    },
  };
}
