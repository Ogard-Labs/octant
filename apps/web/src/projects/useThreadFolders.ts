import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { OctantMode } from "@octant/contracts";
import type { ThreadFolderClient } from "@octant/client-runtime/thread-folder-client";
import type {
  ThreadFolderColour,
  ThreadFolderCommand,
  ThreadFolderIcon,
  ThreadFolderId,
  ThreadFolderMoveDirection,
  ThreadFolderProposal,
  ThreadFolderProposalGroup,
  ThreadFolderRelatedSuggestion,
  ThreadFolderRule,
  ThreadFolderRulePreviewResponse,
  ThreadFolderState,
  ThreadFolderUndoToken,
} from "@octant/contracts/thread-folders";
import type { ThreadFolderUndoNotice } from "./ThreadFolderList";

export interface UseThreadFoldersInput {
  readonly enabled: boolean;
  readonly mode: OctantMode;
  readonly baseUrl: string | undefined;
  readonly windowCapability: string | undefined;
  readonly fetchPort: typeof globalThis.fetch;
  /** Incremented whenever the server publishes approval/folder changes. */
  readonly refreshToken?: number;
}

export interface ThreadFoldersController {
  readonly state: ThreadFolderState;
  readonly proposals: ReadonlyArray<ThreadFolderProposal>;
  readonly undoNotice?: ThreadFolderUndoNotice;
  readonly createFolder: (input: {
    readonly name: string;
    readonly icon: ThreadFolderIcon;
    readonly colour: ThreadFolderColour;
  }) => Promise<void>;
  readonly updateFolder: (input: {
    readonly folderId: ThreadFolderId;
    readonly name?: string;
    readonly icon?: ThreadFolderIcon;
    readonly colour?: ThreadFolderColour;
  }) => Promise<void>;
  readonly deleteFolder: (folderId: ThreadFolderId) => Promise<void>;
  readonly togglePinFolder: (folderId: ThreadFolderId, pinned: boolean) => Promise<void>;
  readonly moveFolder: (
    folderId: ThreadFolderId,
    direction: ThreadFolderMoveDirection,
  ) => Promise<void>;
  readonly reorderFolders: (orderedFolderIds: ReadonlyArray<ThreadFolderId>) => Promise<void>;
  readonly assignThread: (threadId: string, folderId: ThreadFolderId) => Promise<void>;
  readonly assignThreads: (
    threadIds: ReadonlyArray<string>,
    folderId: ThreadFolderId,
  ) => Promise<void>;
  readonly unassignThread: (threadId: string) => Promise<void>;
  readonly saveFolderRule: (
    folderId: ThreadFolderId,
    rule: ThreadFolderRule | null,
    applyToExisting: boolean,
  ) => Promise<void>;
  readonly previewFolderRule: (
    folderId: ThreadFolderId,
    rule: ThreadFolderRule,
  ) => Promise<ThreadFolderRulePreviewResponse | undefined>;
  readonly suggestRelated: (
    folderId: ThreadFolderId,
  ) => Promise<ReadonlyArray<ThreadFolderRelatedSuggestion>>;
  readonly approveProposal: (
    proposal: ThreadFolderProposal,
    groups: ReadonlyArray<ThreadFolderProposalGroup>,
  ) => Promise<void>;
  readonly dismissProposal: (proposal: ThreadFolderProposal) => Promise<void>;
  readonly undoLastProposal: () => Promise<void>;
  readonly dismissUndoNotice: () => void;
}

/**
 * Loads the thread folder client and fetches per-mode folder state ONLY when
 * `enabled` is true. When `enabled` is false (default), makes zero HTTP
 * requests and never dynamically imports the client chunk.
 */
export function useThreadFolders(
  input: UseThreadFoldersInput,
): ThreadFoldersController | undefined {
  const { baseUrl, enabled, fetchPort, mode, windowCapability } = input;
  const scope = useMemo(
    () => ({ baseUrl, enabled, fetchPort, mode, windowCapability }),
    [baseUrl, enabled, fetchPort, mode, windowCapability],
  );
  const [catalog, setCatalog] = useState<{
    readonly scope: typeof scope;
    readonly state: ThreadFolderState;
  }>();
  const [proposals, setProposals] = useState<ReadonlyArray<ThreadFolderProposal>>([]);
  const [undoNotice, setUndoNotice] = useState<
    { readonly undoToken: ThreadFolderUndoToken; readonly summary: string } | undefined
  >(undefined);
  const active = useRef<
    { readonly scope: typeof scope; readonly client: ThreadFolderClient } | undefined
  >(undefined);
  // A row menu or a pending command may outlive its pane. Only the client
  // that supplied the current folder list can change it or publish Undo.
  const currentClient = useCallback(
    () => (active.current?.scope === scope ? active.current.client : undefined),
    [scope],
  );
  useLayoutEffect(() => {
    return () => {
      active.current = undefined;
    };
  }, [scope]);

  useEffect(() => {
    const { baseUrl, enabled, fetchPort, mode, windowCapability } = scope;
    if (!enabled || baseUrl === undefined || windowCapability === undefined) return;
    const abort = new AbortController();
    const { signal } = abort;
    void import("@octant/client-runtime/thread-folder-client").then(
      async ({ createThreadFolderClient }) => {
        if (signal.aborted) return;
        const client =
          currentClient() ??
          createThreadFolderClient({ baseUrl, fetch: fetchPort, windowCapability });
        const [next, pending] = await Promise.all([
          client.readState(mode, signal).catch(() => undefined),
          client.listProposals(mode, signal).catch(() => undefined),
        ]);
        if (signal.aborted || next?.mode !== mode) return;
        if (currentClient() === undefined) {
          active.current = { scope, client };
          setUndoNotice(undefined);
          if (pending === undefined) setProposals([]);
        }
        setCatalog({ scope, state: next });
        if (pending !== undefined) {
          setProposals(pending.proposals.filter((proposal) => proposal.mode === mode));
        }
      },
    );
    return () => abort.abort();
  }, [scope, currentClient, input.refreshToken]);

  const runCommand = useCallback(
    async (command: ThreadFolderCommand) => {
      const client = currentClient();
      if (client === undefined) return;
      try {
        const next = await client.execute(command);
        if (currentClient() === client && next.mode === scope.mode)
          setCatalog({ scope, state: next });
      } catch {
        // Keep current view if a transient host failure occurs.
      }
    },
    [currentClient, scope],
  );

  const createFolder = useCallback(
    (payload: {
      readonly name: string;
      readonly icon: ThreadFolderIcon;
      readonly colour: ThreadFolderColour;
    }) =>
      runCommand({
        kind: "create-folder",
        mode: input.mode,
        name: payload.name,
        icon: payload.icon,
        colour: payload.colour,
      }),
    [input.mode, runCommand],
  );

  const updateFolder = useCallback(
    (payload: {
      readonly folderId: ThreadFolderId;
      readonly name?: string;
      readonly icon?: ThreadFolderIcon;
      readonly colour?: ThreadFolderColour;
    }) =>
      runCommand({
        kind: "update-folder",
        mode: input.mode,
        folderId: payload.folderId,
        ...(payload.name === undefined ? {} : { name: payload.name }),
        ...(payload.icon === undefined ? {} : { icon: payload.icon }),
        ...(payload.colour === undefined ? {} : { colour: payload.colour }),
      }),
    [input.mode, runCommand],
  );

  const deleteFolder = useCallback(
    (folderId: ThreadFolderId) => runCommand({ kind: "delete-folder", mode: input.mode, folderId }),
    [input.mode, runCommand],
  );

  const togglePinFolder = useCallback(
    (folderId: ThreadFolderId, pinned: boolean) =>
      runCommand({ kind: "set-folder-pinned", mode: input.mode, folderId, pinned }),
    [input.mode, runCommand],
  );

  const moveFolder = useCallback(
    (folderId: ThreadFolderId, direction: ThreadFolderMoveDirection) =>
      runCommand({ kind: "move-folder", mode: input.mode, folderId, direction }),
    [input.mode, runCommand],
  );

  const reorderFolders = useCallback(
    (orderedFolderIds: ReadonlyArray<ThreadFolderId>) =>
      runCommand({ kind: "reorder-folders", mode: input.mode, orderedFolderIds }),
    [input.mode, runCommand],
  );

  const assignThread = useCallback(
    (threadId: string, folderId: ThreadFolderId) =>
      runCommand({ kind: "assign-thread", mode: input.mode, threadId, folderId }),
    [input.mode, runCommand],
  );

  const assignThreads = useCallback(
    (threadIds: ReadonlyArray<string>, folderId: ThreadFolderId) =>
      threadIds.length === 0
        ? Promise.resolve()
        : runCommand({ kind: "assign-threads", mode: input.mode, threadIds, folderId }),
    [input.mode, runCommand],
  );

  const unassignThread = useCallback(
    (threadId: string) => runCommand({ kind: "unassign-thread", mode: input.mode, threadId }),
    [input.mode, runCommand],
  );

  const saveFolderRule = useCallback(
    (folderId: ThreadFolderId, rule: ThreadFolderRule | null, applyToExisting: boolean) =>
      runCommand({
        kind: "save-folder-rule",
        mode: input.mode,
        folderId,
        rule,
        applyToExisting,
      }),
    [input.mode, runCommand],
  );

  const previewFolderRule = useCallback(
    async (
      folderId: ThreadFolderId,
      rule: ThreadFolderRule,
    ): Promise<ThreadFolderRulePreviewResponse | undefined> => {
      const client = currentClient();
      if (client === undefined) return undefined;
      const preview = await client.previewRule({ mode: input.mode, folderId, rule });
      return currentClient() === client ? preview : undefined;
    },
    [input.mode, currentClient],
  );

  const suggestRelated = useCallback(
    async (folderId: ThreadFolderId): Promise<ReadonlyArray<ThreadFolderRelatedSuggestion>> => {
      const client = currentClient();
      if (client === undefined) return [];
      const response = await client.suggestRelated({ mode: input.mode, folderId });
      return currentClient() === client ? response.suggestions : [];
    },
    [input.mode, currentClient],
  );

  const approveProposal = useCallback(
    async (proposal: ThreadFolderProposal, groups: ReadonlyArray<ThreadFolderProposalGroup>) => {
      const client = currentClient();
      if (client === undefined || proposal.mode !== scope.mode) return;
      const result = await client.decideProposal({
        kind: "approve",
        proposalId: proposal.proposalId,
        groups,
      });
      if (currentClient() !== client) return;
      setProposals((current) =>
        current.filter((candidate) => String(candidate.proposalId) !== String(proposal.proposalId)),
      );
      if (result.status === "approved" && result.state.mode === scope.mode) {
        setCatalog({ scope, state: result.state });
        setUndoNotice({ undoToken: result.undoToken, summary: result.summary });
      }
    },
    [currentClient, scope],
  );

  const dismissProposal = useCallback(
    async (proposal: ThreadFolderProposal) => {
      const client = currentClient();
      if (client === undefined || proposal.mode !== scope.mode) return;
      await client.decideProposal({ kind: "dismiss", proposalId: proposal.proposalId });
      if (currentClient() !== client) return;
      setProposals((current) =>
        current.filter((candidate) => String(candidate.proposalId) !== String(proposal.proposalId)),
      );
    },
    [currentClient, scope],
  );

  const undoLastProposal = useCallback(async () => {
    if (undoNotice === undefined) return;
    const client = currentClient();
    if (client === undefined) return;
    const response = await client.undo({ mode: input.mode, undoToken: undoNotice.undoToken });
    if (currentClient() !== client || response.state.mode !== scope.mode) return;
    setCatalog({ scope, state: response.state });
    setUndoNotice(undefined);
  }, [input.mode, currentClient, scope, undoNotice]);

  const dismissUndoNotice = useCallback(() => {
    if (currentClient() !== undefined) setUndoNotice(undefined);
  }, [currentClient]);

  return useMemo(() => {
    if (catalog?.scope !== scope) return undefined;
    return {
      state: catalog.state,
      proposals,
      ...(undoNotice === undefined ? {} : { undoNotice }),
      createFolder,
      updateFolder,
      deleteFolder,
      togglePinFolder,
      moveFolder,
      reorderFolders,
      assignThread,
      assignThreads,
      unassignThread,
      saveFolderRule,
      previewFolderRule,
      suggestRelated,
      approveProposal,
      dismissProposal,
      undoLastProposal,
      dismissUndoNotice,
    };
  }, [
    approveProposal,
    assignThread,
    assignThreads,
    createFolder,
    deleteFolder,
    dismissProposal,
    dismissUndoNotice,
    catalog,
    moveFolder,
    previewFolderRule,
    proposals,
    reorderFolders,
    saveFolderRule,
    scope,
    suggestRelated,
    togglePinFolder,
    unassignThread,
    undoLastProposal,
    undoNotice,
    updateFolder,
  ]);
}
