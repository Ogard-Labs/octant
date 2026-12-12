import { ContextClientFailure, type ContextClient } from "@octant/client-runtime/context-client";
import type { ContextEntryId, ContextSubjectRef } from "@octant/contracts/context";
import type { ContextCommand, ContextInspectorSnapshot } from "@octant/contracts/context-rpc";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRetainedRecord } from "../polling/useRetainedRecord";

export type ContextControllerStatus =
  | "idle"
  | "loading"
  | "ready"
  | "updating"
  | "disconnected"
  /** The host answered, and nothing has planned this subject's context yet. */
  | "not-planned";

export interface ContextController {
  readonly errorMessage?: string;
  readonly rebuild: () => Promise<void>;
  readonly retry: () => Promise<void>;
  readonly setExcluded: (entryId: ContextEntryId, excluded: boolean) => Promise<void>;
  readonly setPinned: (entryId: ContextEntryId, pinned: boolean) => Promise<void>;
  readonly snapshot?: ContextInspectorSnapshot;
  readonly status: ContextControllerStatus;
}

export interface UseContextControllerOptions {
  readonly client: ContextClient;
  /**
   * A value that changes whenever the subject's own turns have moved on. The
   * snapshot measures a conversation that keeps growing, so a controller that
   * only reloads when the subject changes reports the turn the thread was
   * opened on for the rest of the session.
   */
  readonly revision?: number;
  readonly subject: ContextSubjectRef | undefined;
}

export function useContextController(options: UseContextControllerOptions): ContextController {
  const { client, revision } = options;
  const aggregateType = options.subject?.aggregateType;
  const aggregateId = options.subject?.aggregateId;
  const subject = useMemo<ContextSubjectRef | undefined>(
    () =>
      aggregateType === undefined || aggregateId === undefined
        ? undefined
        : { aggregateType, aggregateId },
    [aggregateId, aggregateType],
  );
  const [status, setStatus] = useState<ContextControllerStatus>(
    subject === undefined ? "idle" : "loading",
  );
  const [snapshot, setSnapshot] = useState<ContextInspectorSnapshot | undefined>(undefined);
  const [errorMessage, setErrorMessage] = useState<string | undefined>(undefined);
  const snapshotRef = useRef<ContextInspectorSnapshot | undefined>(undefined);
  const requestRef = useRef<AbortController | undefined>(undefined);
  const inFlightRef = useRef(false);

  const accept = useCallback((next: ContextInspectorSnapshot) => {
    snapshotRef.current = next;
    setSnapshot(next);
    setErrorMessage(undefined);
    setStatus("ready");
  }, []);

  const reload = useCallback(
    async (afterSequence?: ContextInspectorSnapshot["sequence"]) => {
      requestRef.current?.abort();
      if (subject === undefined) {
        snapshotRef.current = undefined;
        setSnapshot(undefined);
        setErrorMessage(undefined);
        setStatus("idle");
        return;
      }
      const controller = new AbortController();
      requestRef.current = controller;
      inFlightRef.current = true;
      setStatus(snapshotRef.current === undefined ? "loading" : "updating");
      setErrorMessage(undefined);
      let backoffMs = MIN_CONTEXT_RETRY_MS;
      try {
        for (;;) {
          try {
            const next = await client.inspect(
              {
                subject,
                ...(afterSequence === undefined ? {} : { afterSequence }),
              },
              controller.signal,
            );
            if (requestRef.current === controller) inFlightRef.current = false;
            if (!controller.signal.aborted) accept(next);
            return;
          } catch (error) {
            if (controller.signal.aborted) return;
            // A subject nothing has planned yet is an empty answer from a host that
            // replied, so it must not raise an alert or offer a retry that cannot
            // change anything.
            if (error instanceof ContextClientFailure && error.category === "not-planned") {
              if (requestRef.current === controller) inFlightRef.current = false;
              setStatus("not-planned");
              setErrorMessage(undefined);
              return;
            }
            setStatus("disconnected");
            setErrorMessage(publicError(error));
            /*
             * A host that did not answer is a host to wait for: this pane asks
             * while the local service may still be starting, and giving up left
             * it reading "Context is unavailable" for the session on a machine
             * that was healthy a second later. Every other category is an answer
             * the host meant, and asking again would only collect it twice.
             */
            if (!worthAskingAgain(error)) return;
            await waitForRetry(controller.signal, backoffMs);
            if (controller.signal.aborted) return;
            backoffMs = Math.min(backoffMs * 2, MAX_CONTEXT_RETRY_MS);
          }
        }
      } finally {
        if (requestRef.current === controller) inFlightRef.current = false;
      }
    },
    [accept, client, subject],
  );

  useEffect(() => {
    snapshotRef.current = undefined;
    setSnapshot(undefined);
    if (subject === undefined) {
      requestRef.current?.abort();
      setErrorMessage(undefined);
      setStatus("idle");
      return () => requestRef.current?.abort();
    }
    void reload();
    return () => requestRef.current?.abort();
  }, [reload, subject]);

  const observedRevision = useRef(revision);
  const revisionRef = useRef(revision);
  revisionRef.current = revision;
  const revisionTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const lastRevisionReloadAtRef = useRef(Number.NEGATIVE_INFINITY);

  useEffect(() => {
    lastRevisionReloadAtRef.current = Number.NEGATIVE_INFINITY;
    return () => {
      if (revisionTimerRef.current !== undefined) {
        clearTimeout(revisionTimerRef.current);
        revisionTimerRef.current = undefined;
      }
    };
  }, [reload, subject]);

  useEffect(() => {
    // A caller without a change revision cannot advance this reading using
    // the revision left behind by a previously focused subject.
    if (revision === undefined || observedRevision.current === revision) return;
    const measured = snapshotRef.current;
    if (subject === undefined) return;
    // A completed empty reading is different from an in-flight first load:
    // the first turn can create a plan after the host said none existed.
    if (measured === undefined && status !== "not-planned") return;
    // Bound refresh cadence without starving continuous 200ms streaming ticks or
    // aborting an in-flight inspect: once the active request finishes, its state
    // transition re-runs this effect if the revision moved on.
    if (inFlightRef.current || revisionTimerRef.current !== undefined) return;
    const elapsed = Date.now() - lastRevisionReloadAtRef.current;
    const delayMs = Math.max(0, 350 - elapsed);
    if (delayMs === 0) {
      lastRevisionReloadAtRef.current = Date.now();
      observedRevision.current = revision;
      void reload(snapshotRef.current?.sequence);
      return;
    }
    revisionTimerRef.current = setTimeout(() => {
      revisionTimerRef.current = undefined;
      if (inFlightRef.current) return;
      const latest = revisionRef.current;
      if (latest === undefined || observedRevision.current === latest) return;
      lastRevisionReloadAtRef.current = Date.now();
      observedRevision.current = latest;
      void reload(snapshotRef.current?.sequence);
    }, delayMs);
  }, [reload, revision, snapshot, status, subject]);

  const execute = useCallback(
    async (command: ContextCommand) => {
      if (subject === undefined) return;
      requestRef.current?.abort();
      const controller = new AbortController();
      requestRef.current = controller;
      inFlightRef.current = true;
      setStatus("updating");
      setErrorMessage(undefined);
      try {
        const result = await client.execute(command, controller.signal);
        if (requestRef.current === controller) inFlightRef.current = false;
        if (controller.signal.aborted) return;
        if (result.kind === "compaction-started") await reload(snapshotRef.current?.sequence);
        else accept(result.snapshot);
      } catch (error) {
        if (requestRef.current === controller) inFlightRef.current = false;
        if (controller.signal.aborted) return;
        if (error instanceof ContextClientFailure && error.category === "stale") {
          await reload(snapshotRef.current?.sequence);
          return;
        }
        setStatus("disconnected");
        setErrorMessage(publicError(error));
      } finally {
        if (requestRef.current === controller) inFlightRef.current = false;
      }
    },
    [accept, client, reload, subject],
  );

  const updateOverrides = useCallback(
    async (entryId: ContextEntryId, kind: "exclude" | "pin", enabled: boolean) => {
      const current = snapshotRef.current;
      if (current === undefined || subject === undefined) return;
      const overrides = current.next.manifest.overrides;
      const pinned = new Set(overrides.pinnedEntryIds);
      const excluded = new Set(overrides.excludedEntryIds);
      const selected = kind === "pin" ? pinned : excluded;
      if (enabled) selected.add(entryId);
      else selected.delete(entryId);
      await execute({
        kind: "update-context-overrides",
        subject,
        expectedManifestId: current.next.manifest.id,
        overrides: {
          pinnedEntryIds: [...pinned],
          excludedEntryIds: [...excluded],
        },
      });
    },
    [execute, subject],
  );

  const retry = useCallback(() => reload(snapshotRef.current?.sequence), [reload]);
  const rebuild = useCallback(async () => {
    const current = snapshotRef.current;
    if (current === undefined || subject === undefined) return;
    await execute({
      kind: "rebuild-context-plan",
      subject,
      expectedManifestId: current.next.manifest.id,
    });
  }, [execute, subject]);
  const setPinned = useCallback(
    (entryId: ContextEntryId, pinned: boolean) => updateOverrides(entryId, "pin", pinned),
    [updateOverrides],
  );
  const setExcluded = useCallback(
    (entryId: ContextEntryId, excluded: boolean) => updateOverrides(entryId, "exclude", excluded),
    [updateOverrides],
  );
  // One identity while nothing in it moved, so the composer meter scope that
  // takes the controller whole can bail out of a render that changed none of it.
  return useRetainedRecord({
    status,
    ...(snapshot === undefined ? {} : { snapshot }),
    ...(errorMessage === undefined ? {} : { errorMessage }),
    retry,
    rebuild,
    setPinned,
    setExcluded,
  });
}

const MIN_CONTEXT_RETRY_MS = 100;
const MAX_CONTEXT_RETRY_MS = 10_000;

/**
 * Whether a refusal describes a host that may simply not be up yet. The client
 * reports every unreachable transport as `unavailable`; every other category
 * names something waiting cannot change.
 */
function worthAskingAgain(error: unknown): boolean {
  return error instanceof ContextClientFailure && error.category === "unavailable";
}

async function waitForRetry(signal: AbortSignal, delayMs: number): Promise<void> {
  if (signal.aborted) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(done, delayMs);
    signal.addEventListener("abort", done, { once: true });
    function done() {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    }
  });
}

function publicError(error: unknown): string {
  if (error instanceof ContextClientFailure && error.category === "interrupted") {
    return "Context update was interrupted.";
  }
  if (error instanceof ContextClientFailure && error.category === "blocked") {
    return "The requested context update is blocked by the safe budget.";
  }
  if (error instanceof ContextClientFailure && error.category === "unauthorized") {
    return "This window is not authorized to inspect that context.";
  }
  return "Context is unavailable. Retry the local connection.";
}
