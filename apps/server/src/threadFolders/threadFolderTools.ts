import type { ThreadRoute, WindowId } from "@octant/contracts";
import type {
  PlatformThreadFolderHostPort,
  PlatformToolHostPort,
} from "@octant/plugin-host/ports/platform-tools";
import {
  builtinThreadFoldersToolPlugin,
  composeBuiltinPlatformToolSet,
  FILE_THREADS_TOOL_DEFINITION,
  FILE_THREADS_TOOL_NAME,
  ORGANIZE_THREADS_TOOL_DEFINITION,
  ORGANIZE_THREADS_TOOL_NAME,
} from "@octant/plugin-host/platform-tools";
import type { AppManagedToolSet } from "../folderless/folderlessTurnRunner";
import { ThreadFolderServiceError, type ThreadFolderServiceApi } from "./threadFolderService";

export {
  FILE_THREADS_TOOL_DEFINITION,
  FILE_THREADS_TOOL_NAME,
  ORGANIZE_THREADS_TOOL_DEFINITION,
  ORGANIZE_THREADS_TOOL_NAME,
};

export interface ThreadFolderToolsInput {
  readonly windowId: WindowId;
  readonly defaultMode: ThreadRoute;
  readonly sourceThreadId?: string;
  readonly allowed?: () => boolean;
  readonly service: Pick<
    ThreadFolderServiceApi,
    "isAgentProposalsEnabled" | "readState" | "listOpenThreads" | "createProposal"
  >;
}

/**
 * Capability-scoped host adapter implementing `PlatformThreadFolderHostPort`.
 * Keeps window identity, thread-folder persistence, settings checks, and
 * approval-card staging host-owned.
 */
export function createThreadFolderHostPort(
  input: ThreadFolderToolsInput,
): PlatformThreadFolderHostPort {
  return {
    defaultMode: input.defaultMode,
    isAvailable: () => input.service.isAgentProposalsEnabled(),
    readOpenThreads: (mode) => {
      try {
        const state = input.service.readState(mode);
        const threads = input.service.listOpenThreads(mode);
        const counts = new Map<string, number>();
        for (const membership of state.memberships) {
          const key = String(membership.folderId);
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
        return {
          status: "ok",
          mode,
          folders: state.folders.map((folder) => ({
            id: folder.id,
            name: folder.name,
            colour: folder.colour,
            icon: folder.icon,
            pinned: folder.pinned,
            threadCount: counts.get(String(folder.id)) ?? 0,
          })),
          threads,
        };
      } catch (error) {
        if (error instanceof ThreadFolderServiceError) {
          return { status: error.category, message: error.message };
        }
        return { status: "failed", message: "Could not complete the thread group request." };
      }
    },
    createProposal: (proposalInput) => {
      try {
        const proposal = input.service.createProposal(input.windowId, {
          mode: proposalInput.mode,
          ...(input.sourceThreadId === undefined ? {} : { sourceThreadId: input.sourceThreadId }),
          summary: proposalInput.summary,
          groups: proposalInput.groups,
        });
        const threadCount = proposal.groups.reduce(
          (total, group) => total + group.threadIds.length,
          0,
        );
        return {
          status: "proposed",
          proposalId: proposal.proposalId,
          mode: proposal.mode,
          summary: proposal.summary,
          groupCount: proposal.groups.length,
          threadCount,
          groups: proposal.groups,
        };
      } catch (error) {
        if (error instanceof ThreadFolderServiceError) {
          return { status: error.category, message: error.message };
        }
        return { status: "failed", message: "Could not complete the thread group request." };
      }
    },
  };
}

/**
 * Composes `organize_threads` and `file_threads` strictly through
 * `@octant/plugin-host/platform-tools` over `PlatformThreadFolderHostPort`.
 * Returns `undefined` when either `threadFoldersEnabled` or
 * `threadFoldersAgentProposalsEnabled` is off so default turns incur zero
 * prompt or tool overhead.
 */
export function createThreadFolderTools(
  input: ThreadFolderToolsInput,
): AppManagedToolSet | undefined {
  const port: PlatformToolHostPort = {
    turn: {
      mode: input.defaultMode,
      inPlan: () => false,
      fullAccess: () => false,
      allowed: input.allowed ?? (() => true),
    },
    threadFolders: createThreadFolderHostPort(input),
  };
  const set = composeBuiltinPlatformToolSet({
    plugins: [builtinThreadFoldersToolPlugin],
    port,
  });
  if (set.definitions.length === 0) {
    return undefined;
  }
  return {
    definitions: set.definitions,
    execute: async ({ name, inputJson, signal }) => {
      const outcome = await set.execute({
        name,
        inputJson,
        ...(signal === undefined ? {} : { signal }),
      });
      return outcome.isError === true
        ? { result: outcome.result, isError: true }
        : { result: outcome.result };
    },
  };
}
