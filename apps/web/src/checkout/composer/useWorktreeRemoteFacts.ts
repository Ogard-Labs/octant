import type {
  CheckoutThreadCommand,
  CheckoutThreadCommandResult,
} from "@octant/contracts/checkout-threads";
import type { ProjectId } from "@octant/contracts/projects";
import type { WorktreeRemoteFacts } from "@octant/domain/code-worktree-source-policy";
import { useEffect, useRef, useState } from "react";

export interface ComposerWorktreeRemoteFacts extends WorktreeRemoteFacts {
  readonly plainFolder?: true;
}

/**
 * D3: Fetches server-authoritative remote facts for a checkout Project so the
 * composer can decide whether "Start from origin" is available and which
 * remote to default to. The server observes the Git repository and returns
 * authoritative remotes/upstream/default. When no project is selected or the
 * server is unavailable, the hook returns undefined so the composer fails
 * closed with no remotes.
 *
 * Each run aborts the previous in-flight request so a stale response never
 * overwrites a newer selection, mirroring useCodeWorktreeSourcePreview.
 */
export function useWorktreeRemoteFacts(options: {
  readonly execute?: (
    command: CheckoutThreadCommand,
    signal?: AbortSignal,
  ) => Promise<CheckoutThreadCommandResult | undefined>;
  readonly projectId?: ProjectId;
  readonly enabled?: boolean;
}): Readonly<{
  remoteFacts: ComposerWorktreeRemoteFacts | undefined;
  loading: boolean;
}> {
  const { execute, projectId, enabled = true } = options;
  const [observation, setObservation] = useState<{
    readonly projectId: ProjectId;
    readonly facts: ComposerWorktreeRemoteFacts;
  }>();
  const [loading, setLoading] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    setObservation(undefined);
    if (execute === undefined || projectId === undefined || !enabled) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    void (async () => {
      try {
        const result = await execute(
          { kind: "get-worktree-remote-facts", projectId },
          controller.signal,
        );
        if (controller.signal.aborted || !mounted.current) return;
        if (result?.kind === "worktree-remote-facts-retrieved" && result.projectId === projectId) {
          const facts: ComposerWorktreeRemoteFacts = {
            remotes: [...result.facts.remotes],
            ...(result.plainFolder === true ? { plainFolder: true } : {}),
            ...(result.facts.upstreamRemote === undefined
              ? {}
              : { upstreamRemote: result.facts.upstreamRemote }),
            ...(result.facts.defaultRemote === undefined
              ? {}
              : { defaultRemote: result.facts.defaultRemote }),
          };
          setObservation({ projectId, facts });
        }
      } catch {
        // No observation means the checkout kind stays unknown.
      } finally {
        if (!controller.signal.aborted && mounted.current) setLoading(false);
      }
    })();
    return () => {
      controller.abort();
    };
  }, [execute, projectId, enabled]);

  // A previous Project's folder kind must never decide the next draft's workspace.
  const remoteFacts =
    enabled && execute !== undefined && observation?.projectId === projectId
      ? observation?.facts
      : undefined;
  return { remoteFacts, loading };
}
