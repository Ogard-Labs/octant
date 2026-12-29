import {
  CheckoutThreadClientFailure,
  createCheckoutThreadClient,
  type CheckoutThreadClient,
} from "@octant/client-runtime/checkout-thread-client";
import type { CodeRunOutcome, LinkedThreadAggregate } from "@octant/contracts";
import { compareParallelRuns, type ParallelRunComparison } from "@octant/domain";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export interface ParallelRunOutcomesOptions {
  readonly aggregate: LinkedThreadAggregate | undefined;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  /** Injected in tests and on hosts that build the client elsewhere. */
  readonly client?: Pick<CheckoutThreadClient, "executeOperation" | "bootstrap">;
  readonly uuid?: () => string;
}

export interface ParallelRunOutcomes {
  readonly comparison: ParallelRunComparison;
  readonly outcomes: ReadonlyMap<string, CodeRunOutcome>;
  readonly available: boolean;
  readonly busy: boolean;
  readonly message: string | undefined;
  readonly refresh: () => Promise<void>;
  /** Merge one attempt into the Project's checkout. Approval is the host's. */
  readonly bringHome: (threadId: string) => Promise<boolean>;
}

const MAX_DIFF_BYTES = 256 * 1024;
const defaultUuid = () => globalThis.crypto.randomUUID();
const noOutcomes: ReadonlyMap<string, CodeRunOutcome> = new Map();

/**
 * What each attempt on one task produced, and the one gesture that takes one.
 *
 * Every outcome here was measured by the host: this hook asks each attempt's
 * thread to review its own run and keeps the answers. It never merges on its
 * own — bringing a run home is an explicit gesture per attempt, and the host
 * re-reads the run and the Project's checkout before it moves anything.
 */
export function useParallelRunOutcomes(options: ParallelRunOutcomesOptions): ParallelRunOutcomes {
  const { aggregate, serverUrl, windowCapability } = options;
  const injected = options.client;
  const uuid = options.uuid ?? defaultUuid;
  const client = useMemo(() => {
    if (injected !== undefined) return injected;
    if (serverUrl === undefined || windowCapability === undefined) return undefined;
    try {
      return createCheckoutThreadClient({ baseUrl: serverUrl, fetch, windowCapability });
    } catch {
      return undefined;
    }
  }, [injected, serverUrl, windowCapability]);

  const scope = useMemo(
    () => ({
      client,
      attempts: (aggregate?.results ?? []).flatMap((result) =>
        result.threadId === undefined
          ? []
          : [{ threadId: String(result.threadId), label: result.label }],
      ),
    }),
    [aggregate, client],
  );
  const { attempts } = scope;
  const active = useRef<typeof scope | undefined>(undefined);
  const generation = useRef(0);
  // Publish checkout bindings and outcomes together, only for the comparison
  // that requested them. A thread switch can reuse the same attempt IDs.
  const [review, setReview] = useState<{
    readonly scope: typeof scope;
    readonly generation: number;
    readonly outcomes: ReadonlyMap<string, CodeRunOutcome>;
    readonly checkouts: ReadonlyMap<string, string>;
    readonly busy: boolean;
    readonly message: string | undefined;
  }>();
  const current = review?.scope === scope ? review : undefined;
  const outcomes = current?.outcomes ?? noOutcomes;

  const refresh = useCallback(async () => {
    if (active.current !== scope) return;
    if (client === undefined || attempts.length === 0) {
      setReview(undefined);
      return;
    }
    const request = ++generation.current;
    const reading = {
      scope,
      generation: request,
      outcomes: noOutcomes,
      checkouts: new Map<string, string>(),
      busy: true,
      message: undefined,
    };
    setReview(reading);
    let bound: ReadonlyMap<string, string>;
    try {
      const bootstrap = await client.bootstrap();
      if (generation.current !== request) return;
      bound = new Map(
        bootstrap.threads.map((thread) => [String(thread.id), String(thread.checkoutId)]),
      );
    } catch {
      if (generation.current !== request) return;
      setReview({
        ...reading,
        busy: false,
        message: "This computer's threads could not be read.",
      });
      return;
    }
    const next = new Map<string, CodeRunOutcome>();
    for (const attempt of attempts) {
      const checkoutId = bound.get(attempt.threadId);
      if (checkoutId === undefined) continue;
      try {
        const result = await client.executeOperation({
          kind: "review-run",
          operationId: uuid() as never,
          threadId: attempt.threadId as never,
          checkoutId: checkoutId as never,
          gitOperationId: uuid() as never,
          maxDiffBytes: MAX_DIFF_BYTES,
        });
        // An attempt the host cannot review is left without an outcome rather
        // than shown as an empty one: "nothing to bring" and "not read yet"
        // are different answers.
        if (generation.current !== request) return;
        if (result.kind !== "run-reviewed") continue;
        const { reviewScope } = result;
        if (
          reviewScope !== undefined &&
          (reviewScope.threadId !== attempt.threadId || reviewScope.checkoutId !== checkoutId)
        )
          continue;
        next.set(attempt.threadId, result.outcome);
      } catch {
        if (generation.current !== request) return;
      }
    }
    setReview({ ...reading, checkouts: bound, outcomes: next, busy: false });
  }, [attempts, client, scope, uuid]);

  useEffect(() => {
    active.current = scope;
    void refresh();
    return () => {
      active.current = undefined;
      generation.current += 1;
    };
  }, [refresh, scope]);

  const bringHome = useCallback(
    async (threadId: string): Promise<boolean> => {
      if (client === undefined || current?.generation !== generation.current || current.busy)
        return false;
      const outcome = current.outcomes.get(threadId);
      const checkoutId = current.checkouts.get(threadId);
      if (outcome === undefined || checkoutId === undefined) return false;
      const request = ++generation.current;
      setReview({ ...current, generation: request, busy: true, message: undefined });
      const refuse = (message: string, stale: boolean) => {
        if (generation.current !== request) return false;
        const remaining = new Map(current.outcomes);
        if (stale) remaining.delete(threadId);
        setReview({ ...current, generation: request, outcomes: remaining, busy: false, message });
        return false;
      };
      try {
        const result = await client.executeOperation({
          kind: "merge-run",
          operationId: uuid() as never,
          threadId: threadId as never,
          checkoutId: checkoutId as never,
          gitOperationId: uuid() as never,
          confirmation: {
            branch: outcome.branch,
            // The base branch is the one the run's own outcome names, so the
            // confirmation describes the merge the host just measured.
            baseBranch: outcome.baseRef.split("/").at(-1) ?? outcome.baseRef,
            expectedHeadOid: outcome.head,
          },
          authorization: { kind: "full-access" },
        });
        if (generation.current !== request) return false;
        if (result.kind === "operation-failed")
          return refuse(result.failure.message, result.failure.category === "stale");
        await refresh();
        return true;
      } catch (error) {
        return refuse(
          error instanceof Error ? error.message : "The merge could not be run.",
          error instanceof CheckoutThreadClientFailure && error.category === "stale",
        );
      }
    },
    [client, current, refresh, uuid],
  );

  return {
    comparison: useMemo(
      () =>
        compareParallelRuns(
          attempts.map((attempt) => {
            const outcome = outcomes.get(attempt.threadId);
            return {
              threadId: attempt.threadId,
              label: attempt.label,
              ...(outcome === undefined ? {} : { outcome }),
            };
          }),
        ),
      [attempts, outcomes],
    ),
    outcomes,
    available: client !== undefined && attempts.length > 0,
    busy: current?.busy ?? false,
    message: current?.message,
    refresh,
    bringHome,
  };
}
