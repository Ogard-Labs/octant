import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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

function emptyState(mode: OctantMode): ThreadFolderState {
  return { mode, folders: [], memberships: [], version: 0 as ThreadFolderState["version"] };
}

/**
 * Loads the thread folder client and fetches per-mode folder state ONLY when
 * `enabled` is true. When `enabled` is false (default), makes zero HTTP
 * requests and never dynamically imports the client chunk.
 */
export function useThreadFolders(
  input: UseThreadFoldersInput,
): ThreadFoldersController | undefined {
  const [state, setState] = useState<ThreadFolderState>(() => emptyState(input.mode));
  const [proposals, setProposals] = useState<ReadonlyArray<ThreadFolderProposal>>([]);
  const [undoNotice, setUndoNotice] = useState<
    { readonly undoToken: ThreadFolderUndoToken; readonly summary: string } | undefined
  >(undefined);
  const clientRef = useRef<ThreadFolderClient | undefined>(undefined);

  const loadClient = useCallback(async (): Promise<ThreadFolderClient | undefined> => {
    if (!input.enabled || input.baseUrl === undefined || input.windowCapability === undefined) {
      return undefined;
    }
    const { createThreadFolderClient } =
      await import("@octant/client-runtime/thread-folder-client");
    const client = createThreadFolderClient({
      baseUrl: input.baseUrl,
      fetch: input.fetchPort,
      windowCapability: input.windowCapability,
    });
    clientRef.current = client;
    return client;
  }, [input.baseUrl, input.enabled, input.fetchPort, input.windowCapability]);

  useEffect(() => {
    if (!input.enabled || input.baseUrl === undefined || input.windowCapability === undefined) {
      clientRef.current = undefined;
      return;
    }
    const abortController = new AbortController();
    let cancelled = false;

    void loadClient().then((client) => {
      if (cancelled || client === undefined) return;
      void Promise.all([
        client.readState(input.mode, abortController.signal).catch(() => undefined),
        client.listProposals(input.mode, abortController.signal).catch(() => undefined),
      ]).then(([nextState, nextProposals]) => {
        if (cancelled) return;
        if (nextState !== undefined) setState(nextState);
        if (nextProposals !== undefined) setProposals(nextProposals.proposals);
      });
    });

    return () => {
      cancelled = true;
      abortController.abort();
    };
  }, [
    input.baseUrl,
    input.enabled,
    input.mode,
    input.refreshToken,
    input.windowCapability,
    loadClient,
  ]);

  const runCommand = useCallback(
    async (command: ThreadFolderCommand) => {
      const client = clientRef.current ?? (await loadClient());
      if (client === undefined) return;
      try {
        const next = await client.execute(command);
        setState(next);
      } catch {
        // Keep current view if a transient host failure occurs.
      }
    },
    [loadClient],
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
      const client = clientRef.current ?? (await loadClient());
      if (client === undefined) return undefined;
      return client.previewRule({ mode: input.mode, folderId, rule });
    },
    [input.mode, loadClient],
  );

  const suggestRelated = useCallback(
    async (folderId: ThreadFolderId): Promise<ReadonlyArray<ThreadFolderRelatedSuggestion>> => {
      const client = clientRef.current ?? (await loadClient());
      if (client === undefined) return [];
      const response = await client.suggestRelated({ mode: input.mode, folderId });
      return response.suggestions;
    },
    [input.mode, loadClient],
  );

  const approveProposal = useCallback(
    async (proposal: ThreadFolderProposal, groups: ReadonlyArray<ThreadFolderProposalGroup>) => {
      const client = clientRef.current ?? (await loadClient());
      if (client === undefined) return;
      const result = await client.decideProposal({
        kind: "approve",
        proposalId: proposal.proposalId,
        groups,
      });
      setProposals((current) =>
        current.filter((candidate) => String(candidate.proposalId) !== String(proposal.proposalId)),
      );
      if (result.status === "approved") {
        setState(result.state);
        setUndoNotice({ undoToken: result.undoToken, summary: result.summary });
      }
    },
    [loadClient],
  );

  const dismissProposal = useCallback(
    async (proposal: ThreadFolderProposal) => {
      const client = clientRef.current ?? (await loadClient());
      if (client === undefined) return;
      await client.decideProposal({ kind: "dismiss", proposalId: proposal.proposalId });
      setProposals((current) =>
        current.filter((candidate) => String(candidate.proposalId) !== String(proposal.proposalId)),
      );
    },
    [loadClient],
  );

  const undoLastProposal = useCallback(async () => {
    if (undoNotice === undefined) return;
    const client = clientRef.current ?? (await loadClient());
    if (client === undefined) return;
    const response = await client.undo({ mode: input.mode, undoToken: undoNotice.undoToken });
    setState(response.state);
    setUndoNotice(undefined);
  }, [input.mode, loadClient, undoNotice]);

  const dismissUndoNotice = useCallback(() => {
    setUndoNotice(undefined);
  }, []);

  return useMemo(() => {
    if (!input.enabled) return undefined;
    return {
      state,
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
    input.enabled,
    moveFolder,
    previewFolderRule,
    proposals,
    reorderFolders,
    saveFolderRule,
    state,
    suggestRelated,
    togglePinFolder,
    unassignThread,
    undoLastProposal,
    undoNotice,
    updateFolder,
  ]);
}
