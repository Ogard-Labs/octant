import {
  listMobileThreadMentionFiles,
  type MobileMentionFileCandidate,
  type MobileMentionFileScope,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { readMobileAgentMentions } from "@octant/client-runtime/agent-mentions";
import type { AgentMentionCatalog, AgentMentionRequest } from "@octant/contracts/agent-mentions";
import { overflowAgentQuery, withAgentMatches } from "@octant/domain/agent-mentions";
import { useEffect, useMemo, useState } from "react";

export type AgentMentionScope = Pick<AgentMentionRequest, "mode" | "threadId" | "projectId">;

/** A typed query might contain a private filename. Never send one to a linked computer. */
export function useAgentCatalog({
  transport,
  scope,
  member,
  destinationProjectId,
  query,
}: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly scope: AgentMentionScope | undefined;
  readonly member: string | undefined;
  readonly destinationProjectId: string | undefined;
  readonly query: string;
}) {
  const mode = scope?.mode;
  const threadId = scope?.threadId;
  const projectId = scope?.projectId;
  const request = useMemo<AgentMentionRequest | undefined>(
    () =>
      mode && {
        mode,
        ...(threadId ? { threadId } : {}),
        ...(projectId ? { projectId } : {}),
        ...(member ? { member } : {}),
        ...(destinationProjectId ? { destinationProjectId } : {}),
      },
    [mode, threadId, projectId, member, destinationProjectId],
  );
  const [answer, setAnswer] = useState<{
    readonly transport: MobileRemoteTransport;
    readonly request: AgentMentionRequest;
    readonly catalog: AgentMentionCatalog | undefined;
  }>();
  useEffect(() => {
    if (!transport || !request) return;
    const controller = new AbortController();
    void readMobileAgentMentions(transport, request, controller.signal).then((catalog) => {
      if (!controller.signal.aborted) setAnswer({ transport, request, catalog });
    });
    return () => controller.abort();
  }, [transport, request]);
  // Never offer an old result while the new request is waiting for its effect.
  const current =
    answer && answer.request === request && answer.transport === transport ? answer : undefined;
  const search = member === undefined ? overflowAgentQuery(current?.catalog, query) : undefined;
  const [matches, setMatches] = useState<{
    readonly source: NonNullable<typeof current>;
    readonly search: string;
    readonly catalog: AgentMentionCatalog | undefined;
  }>();
  useEffect(() => {
    if (!current || !search) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void readMobileAgentMentions(
        current.transport,
        { ...current.request, search },
        controller.signal,
      ).then((catalog) => {
        if (!controller.signal.aborted) setMatches({ source: current, search, catalog });
      });
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [current, search]);
  return useMemo(() => {
    if (!current?.catalog || !search) return current;
    if (matches?.source !== current || matches.search !== search)
      return { ...current, pending: true };
    return {
      ...current,
      catalog: matches.catalog
        ? withAgentMatches(current.catalog, matches.catalog)
        : current.catalog,
    };
  }, [current, search, matches]);
}

export function useMentionFiles(
  transport: MobileRemoteTransport | undefined,
  scope: MobileMentionFileScope | undefined,
  query: string,
) {
  const [answer, setAnswer] = useState<{
    readonly transport: MobileRemoteTransport;
    readonly scope: MobileMentionFileScope;
    readonly query: string;
    readonly files: ReadonlyArray<MobileMentionFileCandidate>;
  }>();
  useEffect(() => {
    if (!transport || !scope) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void listMobileThreadMentionFiles({
        transport,
        scope,
        query,
        signal: controller.signal,
      }).then((result) => {
        if (controller.signal.aborted) return;
        const files = result.status === "ready" ? result.files.slice(0, 6) : [];
        setAnswer({ transport, scope, query, files });
      });
    }, 180);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [transport, scope, query]);
  if (!transport || !scope) return [];
  return answer &&
    answer.transport === transport &&
    answer.scope === scope &&
    answer.query === query
    ? answer.files
    : undefined;
}
