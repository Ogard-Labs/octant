import type { ProjectId, WorkCoordinatorView } from "@octant/contracts";
import type { FolderThreadClient } from "@octant/client-runtime/folder-thread-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { settleWorkCoordinatorAttempt } from "./workCoordinatorProposalAttempt";

export interface WorkCoordinatorState {
  readonly supported: boolean;
  readonly ready: boolean;
  readonly view: WorkCoordinatorView | undefined;
  readonly current: boolean;
  readonly busy: boolean;
  readonly notice: string | undefined;
  readonly failure: string | undefined;
  readonly refresh: () => void;
  readonly mutate: (
    run: () => Promise<
      | { readonly status: "refused"; readonly message: string }
      | { readonly status: string; readonly notice?: string }
    >,
  ) => Promise<void>;
}

/**
 * Loads one folder Project's coordinator designation and pending/recent worker
 * proposals, keeping versioned mutations serialized and settling local
 * session-storage attempts once this computer records an outcome.
 */
export function useWorkCoordinatorState(input: {
  readonly client:
    | Pick<
        FolderThreadClient,
        "readCoordinator" | "executeCoordinator" | "executeCoordinatorProposal"
      >
    | undefined;
  readonly projectId: ProjectId;
  readonly changeRevision?: number;
  readonly onRefreshThreads?: () => void;
}): WorkCoordinatorState {
  const { client, projectId, changeRevision, onRefreshThreads } = input;
  const [view, setView] = useState<WorkCoordinatorView>();
  const [supported, setSupported] = useState(() => client?.readCoordinator !== undefined);
  const [ready, setReady] = useState(true);
  const [failure, setFailure] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const requestId = useRef(0);
  const clientRef = useRef(client);
  clientRef.current = client;
  const refreshThreadsRef = useRef(onRefreshThreads);
  refreshThreadsRef.current = onRefreshThreads;

  useEffect(() => {
    const readCoordinator = client?.readCoordinator;
    if (readCoordinator === undefined) {
      setSupported(false);
      setView(undefined);
      return;
    }
    setSupported(true);
    let cancelled = false;
    const generation = ++requestId.current;
    void readCoordinator(projectId)
      .then((next) => {
        if (cancelled || generation !== requestId.current) return;
        for (const entry of next.proposals) {
          settleWorkCoordinatorAttempt(entry);
        }
        setView(next);
        setReady(true);
        setFailure(undefined);
      })
      .catch((error: unknown) => {
        if (cancelled || generation !== requestId.current) return;
        const status =
          typeof error === "object" &&
          error !== null &&
          "status" in error &&
          typeof error.status === "number"
            ? error.status
            : undefined;
        if (status === 404) {
          setSupported(false);
          setView(undefined);
          return;
        }
        setReady(status !== 0);
        setFailure(
          error instanceof Error && error.message.trim() !== ""
            ? error.message
            : "Coordinator state could not be loaded.",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [client, projectId, changeRevision, reloadTick]);

  const refresh = useCallback(() => {
    setReloadTick((tick) => tick + 1);
  }, []);

  const mutate = useCallback(
    async (
      run: () => Promise<
        | { readonly status: "refused"; readonly message: string }
        | { readonly status: string; readonly notice?: string }
      >,
    ) => {
      if (busy) return;
      setBusy(true);
      setNotice(undefined);
      setFailure(undefined);
      try {
        const result = await run();
        if (result.status === "refused" && "message" in result) {
          setFailure(result.message);
        } else if ("notice" in result && result.notice !== undefined) {
          setNotice(result.notice);
        }
      } catch (error) {
        setFailure(
          error instanceof Error && error.message.trim() !== ""
            ? error.message
            : "This action could not be completed.",
        );
      } finally {
        setBusy(false);
        setReloadTick((tick) => tick + 1);
        refreshThreadsRef.current?.();
      }
    },
    [busy],
  );

  const current =
    supported &&
    ready &&
    view !== undefined &&
    String(view.designation.projectId) === String(projectId);

  return {
    supported,
    ready,
    view,
    current,
    busy,
    notice,
    failure,
    refresh,
    mutate,
  };
}
