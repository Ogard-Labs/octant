import type { ContextClient } from "@octant/client-runtime/context-client";
import type { UsageClient } from "@octant/client-runtime/usage-client";
import type { ContextSubjectRef } from "@octant/contracts/context";
import { useSyncExternalStore } from "react";
import { documentIsVisible } from "../polling/documentVisibility";
import { useThreadTurnMetrics } from "../threadStats/useThreadTurnMetrics";
import { useContextController } from "./useContextController";
import { useSessionCompaction } from "./useSessionCompaction";

function subscribeVisibility(change: () => void): () => void {
  document.addEventListener("visibilitychange", change);
  return () => document.removeEventListener("visibilitychange", change);
}

/**
 * A covering page leaves the active thread mounted. Pause the composer's
 * optional reads together, keeping commands and running compactions alive.
 */
export function useThreadMeters(options: {
  readonly contextClient: ContextClient;
  readonly usageClient: Pick<UsageClient, "query">;
  readonly subject: ContextSubjectRef | undefined;
  readonly covered: boolean;
  readonly navigationRevision: number;
  readonly codeSequence: number | undefined;
}) {
  const { contextClient, usageClient, subject, navigationRevision, codeSequence } = options;
  const visible = useSyncExternalStore(subscribeVisibility, documentIsVisible, documentIsVisible);
  const paused = options.covered || !visible;
  // Code exposes the transcript sequence. Chat and Work keep their transcripts
  // in the panes, so their context meters follow the navigation feed.
  const contextRevision =
    subject?.aggregateType === "thread.checkout" ? codeSequence : navigationRevision;
  const contextController = useContextController({
    client: contextClient,
    subject,
    paused,
    ...(contextRevision === undefined ? {} : { revision: contextRevision }),
  });
  // Turn endings move navigation in every mode, even when the Code sequence
  // hasn't changed. They affect both the figures and compaction availability.
  const threadStatsSummary = useThreadTurnMetrics({
    client: usageClient,
    threadId: subject?.aggregateId,
    paused,
    revision: navigationRevision,
  });
  const sessionCompaction = useSessionCompaction({
    client: contextClient,
    subject,
    paused,
    revision: navigationRevision,
    onSettled: () => void contextController.retry(),
  });
  return {
    contextController,
    sessionCompaction,
    threadStatsSummary,
    receiptClient: paused ? undefined : contextClient,
  };
}
