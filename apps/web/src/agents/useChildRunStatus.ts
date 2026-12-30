import {
  createAgentRunClient,
  type AgentRunClient,
  type AgentRunParentSummaryClientEntry,
} from "@octant/client-runtime";
import type { AgentObservedChild, AgentRunParentThreadId } from "@octant/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { documentIsVisible, scheduleVisibleInterval } from "../polling/documentVisibility";
import { samePollingData } from "../polling/samePollingData";
import {
  useRequestChanges,
  useRequestRereadMs,
  useThreadActivityRevision,
} from "../polling/ThreadActivityRevisions";
import type { AgentHierarchyInputEntry } from "./buildAgentHierarchyModel";
import {
  buildChildRunStatusSummary,
  type ChildRunStatusSummary,
} from "./buildChildRunStatusSummary";

export interface ChildRunStatusOptions {
  /** Injected client; otherwise built from the loopback server URL. */
  readonly client?: AgentRunClient;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  readonly parentThreadId?: AgentRunParentThreadId;
  readonly refreshMs?: number;
  /** Pause new reads while retaining already-known safety controls. */
  readonly enabled?: boolean;
}

/**
 * Whether this parent thread's children are known yet.
 *
 * `loading` is not `ready` with nothing in it: until the host has answered for
 * *this* parent, the hook has no grounds to say the thread has no children, and
 * a surface must not claim emptiness on its behalf.
 */
export type ChildRunStatusReadState = "idle" | "loading" | "ready";

export interface ChildRunStatusController {
  readonly observations: ReadonlyArray<AgentObservedChild>;
  readonly observationsTruncated: boolean;
  readonly entries: ReadonlyArray<AgentHierarchyInputEntry>;
  readonly summary: ChildRunStatusSummary;
  /** Whether the host has answered for the currently bound parent thread. */
  readonly status: ChildRunStatusReadState;
  /** True while the last refresh failed and the shown data is stale. */
  readonly reconnecting: boolean;
  readonly busy: boolean;
  readonly errorMessage: string | undefined;
  /** Cancels every live child of this parent thread. Confirm before calling. */
  readonly stopAll: () => Promise<boolean>;
  readonly cancelRun: (runId: string) => Promise<boolean>;
  readonly acknowledge: (input: {
    readonly runId: string;
    readonly version: number;
  }) => Promise<void>;
  readonly refresh: () => void;
}

const EMPTY_SUMMARY = buildChildRunStatusSummary([]);
const NO_OBSERVATIONS: ReadonlyArray<AgentObservedChild> = [];
const NO_ENTRIES: ReadonlyArray<AgentHierarchyInputEntry> = [];

/**
 * One parent thread's read, tagged with the thread it belongs to.
 *
 * The tag is the whole point: a read is only ever shown, counted, or stopped
 * under the parent it was fetched for, so a thread change can never leave the
 * previous thread's runs behind the new thread's controls. `entries` is
 * `undefined` until the host has answered for that parent.
 */
interface ParentThreadRead {
  readonly observations?: ReadonlyArray<AgentObservedChild>;
  readonly observationsTruncated?: boolean;
  readonly parentThreadId: AgentRunParentThreadId;
  readonly entries: ReadonlyArray<AgentHierarchyInputEntry> | undefined;
  readonly reconnecting: boolean;
}

/** A failed mutation, tagged with the parent thread the user attempted it on. */
interface ParentThreadFailure {
  readonly parentThreadId: AgentRunParentThreadId | undefined;
  readonly message: string;
}

/**
 * Live child-run status for one parent thread.
 *
 * The host owns the hierarchy: this hook polls `parentSummary` and cancels
 * through the existing AgentRun cancel path. It never walks a subtree of its
 * own and never decides which runs a cancel reaches — `scope: "subtree"` means
 * exactly whatever the server's cancel already includes.
 */
export function useChildRunStatus(options: ChildRunStatusOptions): ChildRunStatusController {
  const client = useMemo(() => {
    if (options.client !== undefined) return options.client;
    if (options.serverUrl === undefined || options.windowCapability === undefined) return undefined;
    try {
      return createAgentRunClient({
        baseUrl: options.serverUrl,
        fetch: globalThis.fetch,
        windowCapability: options.windowCapability,
      });
    } catch {
      return undefined;
    }
  }, [options.client, options.serverUrl, options.windowCapability]);

  const [read, setRead] = useState<ParentThreadRead | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<ParentThreadFailure | undefined>(undefined);
  const [refreshToken, setRefreshToken] = useState(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const parentThreadId = options.parentThreadId;
  // Anything read for another parent thread is the previous thread's data. It
  // is discarded here, during render, so the change takes effect on the very
  // frame the new thread appears — before an effect runs, before the new
  // thread's read resolves, and whether or not that read ever succeeds.
  const current =
    client !== undefined && parentThreadId !== undefined && read?.parentThreadId === parentThreadId
      ? read
      : undefined;
  const entries = current?.entries ?? NO_ENTRIES;
  const observations = current?.observations ?? NO_OBSERVATIONS;
  const observationsTruncated = current?.observationsTruncated === true;
  // Children that exist can finish or report at any second; a parent with
  // none can only gain one from a turn's tool, so it re-reads slowly and on
  // the host's notice that a thread's agents changed.
  const refreshMs =
    options.refreshMs ?? (entries.length + observations.length > 0 ? 1_000 : 30_000);
  const rereadMs = useRequestRereadMs(Math.max(10, refreshMs));
  const changes = (useRequestChanges() ?? 0) + (useThreadActivityRevision("threadFollowUps") ?? 0);
  const changesRead = useRef(changes);
  const readAfterChange = useRef<(() => void) | undefined>(undefined);
  const status: ChildRunStatusReadState =
    client === undefined || parentThreadId === undefined
      ? "idle"
      : current?.entries === undefined
        ? "loading"
        : "ready";
  const reconnecting = current?.reconnecting ?? false;
  // "They are still running" names *this* thread's children, so the message is
  // scoped to the thread whose stop failed and never follows the user away.
  const errorMessage =
    failure !== undefined && failure.parentThreadId === parentThreadId
      ? failure.message
      : undefined;

  useEffect(() => {
    if (client === undefined || parentThreadId === undefined || options.enabled === false) return;
    let cancelled = false;
    let inFlight = false;
    let overtaken = false;
    const load = async () => {
      if (!documentIsVisible() || inFlight) return;
      inFlight = true;
      overtaken = false;
      try {
        const summary = await client.parentSummary(parentThreadId);
        if (cancelled || !mounted.current) return;
        const entries = summary.entries.map(toHierarchyEntry);
        setRead((previous) => {
          if (
            previous?.parentThreadId === parentThreadId &&
            previous.reconnecting === false &&
            previous.entries !== undefined &&
            samePollingData(previous.entries, entries) &&
            samePollingData(
              previous.observations ?? NO_OBSERVATIONS,
              summary.observations ?? NO_OBSERVATIONS,
            ) &&
            previous.observationsTruncated === (summary.observationsTruncated === true)
          ) {
            return previous;
          }
          return {
            parentThreadId,
            entries,
            observations: summary.observations ?? NO_OBSERVATIONS,
            observationsTruncated: summary.observationsTruncated === true,
            reconnecting: false,
          };
        });
      } catch {
        // Keep this parent's last server-authored hierarchy visible and say so,
        // rather than blanking the chrome and implying the children
        // disappeared. A parent with no answer yet stays empty: saying nothing
        // is honest, showing another thread's runs is not.
        if (cancelled || !mounted.current) return;
        setRead((previous) =>
          previous?.parentThreadId === parentThreadId
            ? { ...previous, reconnecting: true }
            : { parentThreadId, entries: undefined, reconnecting: true },
        );
      } finally {
        inFlight = false;
        if (overtaken && !cancelled) void load();
      }
    };
    const stop = scheduleVisibleInterval(() => void load(), rereadMs, { runImmediately: true });
    readAfterChange.current = () => {
      if (inFlight) overtaken = true;
      else void load();
    };
    return () => {
      cancelled = true;
      readAfterChange.current = undefined;
      stop();
    };
  }, [client, options.enabled, parentThreadId, refreshToken, rereadMs]);

  // A read that is out when something changes is kept, and one more follows it.
  // Letting it go would draw nothing for as long as changes come faster than
  // the host answers.
  useEffect(() => {
    if (changesRead.current === changes) return;
    changesRead.current = changes;
    readAfterChange.current?.();
  }, [changes]);

  const summary = useMemo(
    () => (entries.length === 0 ? EMPTY_SUMMARY : buildChildRunStatusSummary(entries)),
    [entries],
  );

  const refresh = useCallback(() => setRefreshToken((current) => current + 1), []);

  const cancelRuns = useCallback(
    async (runIds: ReadonlyArray<string>): Promise<boolean> => {
      if (client === undefined || runIds.length === 0) return false;
      setBusy(true);
      setFailure(undefined);
      try {
        // One refused run never keeps the rest running, so each is asked.
        const refused = new Set<string>();
        for (const runId of runIds) {
          try {
            // `subtree` is the existing cancel scope: nested descendants are in
            // scope only because the server's own cancel already includes them.
            const { results } = await client.cancel({ runId: runId as never, scope: "subtree" });
            // The host answers with ordinary command receipts. A failed receipt
            // is still a recorded outcome, not a successful stop.
            if (results.some((receipt) => receipt.kind === "run-command-failed"))
              refused.add(runId);
          } catch {
            refused.add(runId);
          }
        }
        // The host refuses a run that has already ended too: one that finished
        // meanwhile, or that waited for a run this stop just ended. Only a run
        // it still lists as live was not stopped.
        const failed = refused.size > 0 && (await anyStillLive(client, parentThreadId, refused));
        if (mounted.current) {
          if (failed) {
            setFailure({
              parentThreadId,
              message: "Agents could not be stopped. They are still running.",
            });
          }
          refresh();
        }
        return !failed;
      } finally {
        if (mounted.current) setBusy(false);
      }
    },
    [client, parentThreadId, refresh],
  );

  const stopAll = useCallback(
    () => cancelRuns(selectTopLevelStoppableRunIds(entries, summary.stoppableRunIds)),
    [cancelRuns, entries, summary.stoppableRunIds],
  );

  const cancelRun = useCallback((runId: string) => cancelRuns([runId]), [cancelRuns]);

  const acknowledge = useCallback(
    async (input: { readonly runId: string; readonly version: number }) => {
      if (client === undefined) return;
      try {
        const result = await client.acknowledge({
          runId: input.runId as never,
          expectedVersion: input.version,
        });
        // A refused receipt is a recorded outcome, not a review: the row would
        // otherwise stay put with nothing saying why.
        if (result.kind === "run-command-failed" && mounted.current) {
          setFailure({ parentThreadId, message: result.message });
        }
        if (mounted.current) refresh();
      } catch {
        if (mounted.current) {
          setFailure({ parentThreadId, message: "The agent could not be marked reviewed." });
        }
      }
    },
    [client, parentThreadId, refresh],
  );

  return {
    observations,
    observationsTruncated,
    entries,
    summary,
    status,
    reconnecting,
    busy,
    errorMessage,
    stopAll,
    cancelRun,
    acknowledge,
    refresh,
  };
}

/**
 * The stoppable runs that still need their own cancellation.
 *
 * A `subtree` cancel already reaches every descendant of the run it names, so
 * submitting a descendant whose ancestor is in the same stop asks the host to
 * cancel a run the first request already cancelled. The host answers a
 * cancellation with no live target as unauthorized, which would report a
 * successful stop as a failure. Only ancestry the server itself reported is
 * used: this walks the summary's own `parentRunId` links and decides nothing
 * about which runs a cancel reaches.
 *
 * Runs that have not started come first. Stopping a working run frees its slot
 * and settles what waited for it, so a held run left for later would start, or
 * be recorded as failed, moments before its own stop.
 */
function selectTopLevelStoppableRunIds(
  entries: ReadonlyArray<AgentHierarchyInputEntry>,
  stoppableRunIds: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const stoppable = new Set(stoppableRunIds);
  const parentOf = parentLinks(entries);
  const topLevel = stoppableRunIds.filter((runId) => !hasAncestorIn(runId, parentOf, stoppable));
  const held = new Set(
    entries
      .filter((entry) => entry.lifecycleStatus === "waiting" || entry.lifecycleStatus === "queued")
      .map((entry) => entry.runId),
  );
  return [
    ...topLevel.filter((runId) => held.has(runId)),
    ...topLevel.filter((runId) => !held.has(runId)),
  ];
}

type ParentLinks = ReadonlyMap<string, string | undefined>;

function parentLinks(entries: ReadonlyArray<AgentHierarchyInputEntry>): ParentLinks {
  return new Map(entries.map((entry) => [entry.runId, entry.parentRunId]));
}

/** Whether a run sits under any of these runs, by the links the host reported. */
function hasAncestorIn(runId: string, parentOf: ParentLinks, runs: ReadonlySet<string>): boolean {
  const seen = new Set<string>([runId]);
  let ancestor = parentOf.get(runId);
  while (ancestor !== undefined && !seen.has(ancestor)) {
    if (runs.has(ancestor)) return true;
    seen.add(ancestor);
    ancestor = parentOf.get(ancestor);
  }
  return false;
}

/** Whether the host still lists any of these runs, or a run under one, as live. An unread answer counts as live. */
async function anyStillLive(
  client: AgentRunClient,
  parentThreadId: AgentRunParentThreadId | undefined,
  runs: ReadonlySet<string>,
): Promise<boolean> {
  if (parentThreadId === undefined) return true;
  try {
    const entries = (await client.parentSummary(parentThreadId)).entries.map(toHierarchyEntry);
    const parentOf = parentLinks(entries);
    return buildChildRunStatusSummary(entries).stoppableRunIds.some(
      (runId) => runs.has(runId) || hasAncestorIn(runId, parentOf, runs),
    );
  } catch {
    return true;
  }
}

/**
 * Project a server parent-summary entry onto the hierarchy row shape the
 * existing panel already renders, so the compact chrome and the detail list
 * agree without a second projection.
 */
function toHierarchyEntry(entry: AgentRunParentSummaryClientEntry): AgentHierarchyInputEntry {
  return {
    runId: String(entry.runId),
    ...(entry.parentRunId === undefined ? {} : { parentRunId: String(entry.parentRunId) }),
    ...(entry.compareGroup === undefined ? {} : { compareGroup: entry.compareGroup }),
    role: entry.role,
    task: entry.task,
    lifecycleStatus: entry.lifecycleStatus,
    executionKind: entry.executionKind,
    usageQuality: entry.usageQuality,
    resultAcknowledgement: entry.resultAcknowledgement,
    ...(entry.route === undefined ? {} : { route: entry.route }),
    ...(entry.normalizedReasoning === undefined
      ? {}
      : { normalizedReasoning: entry.normalizedReasoning }),
    ...(entry.recoveryReason === undefined ? {} : { recoveryReason: entry.recoveryReason }),
    ...(entry.heldBeforeStart === undefined ? {} : { heldBeforeStart: entry.heldBeforeStart }),
    ...(entry.startsByItself === undefined ? {} : { startsByItself: entry.startsByItself }),
    ...(entry.resultHeldBecause === undefined
      ? {}
      : { resultHeldBecause: entry.resultHeldBecause }),
    ...(entry.usageLimit === undefined ? {} : { usageLimit: entry.usageLimit }),
    ...(entry.latestStep === undefined ? {} : { latestStep: entry.latestStep }),
    ...(entry.resultDeliveryOutcome === undefined
      ? {}
      : { resultDeliveryOutcome: entry.resultDeliveryOutcome }),
    ...(entry.result === undefined ? {} : { result: entry.result }),
    ...(entry.resultPackets === undefined ? {} : { resultPackets: entry.resultPackets }),
    ...(entry.resultsTruncated === undefined ? {} : { resultsTruncated: entry.resultsTruncated }),
    version: entry.version,
    ...(entry.createdAt === undefined ? {} : { createdAt: entry.createdAt }),
    updatedAt: entry.updatedAt,
  };
}
