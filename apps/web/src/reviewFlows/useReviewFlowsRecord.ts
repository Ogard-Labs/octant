import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  EMPTY_REVIEW_FLOWS_DOCUMENT,
  type ReviewFlowsBoundName,
  type ReviewFlowsDocument,
  type ReviewFlowsPlace,
  type ReviewFlowsView,
} from "@octant/contracts/review-flows";
import {
  ReviewFlowsClientFailure,
  type ReviewFlowsClient,
} from "@octant/client-runtime/review-flows-client";
import type { ModelRoleNames } from "@octant/domain/model-role-names";
import { checkReviewFlowsSave } from "@octant/domain/review-flows-policy";

/** Why a save was not made, and where, so the section can say it under that field. */
export interface ReviewFlowsProblem {
  readonly message: string;
  readonly at?: ReviewFlowsPlace;
  readonly bound?: ReviewFlowsBoundName;
}

export type ReviewFlowsSaveOutcome =
  | { readonly kind: "saved" }
  /** The edit left the document as it was, so nothing was sent. */
  | { readonly kind: "unchanged" }
  /** Another window changed the flows first. They have been read again. */
  | { readonly kind: "stale" }
  | ({ readonly kind: "refused" } & ReviewFlowsProblem)
  | { readonly kind: "failed"; readonly message: string };

export type ReviewFlowsEdit = (document: ReviewFlowsDocument) => ReviewFlowsDocument;

/**
 * The review flows' record as Settings holds it. Every edit replaces the whole
 * document under the version it was read at. Edits wait for the one before
 * them and are made to the document that one left, so two quick edits (a name
 * typed, then a note) both land.
 */
export interface ReviewFlowsRecord {
  /** Absent where this page has no way to read flows. */
  readonly status: "absent" | "loading" | "ready" | "error";
  readonly error: string | undefined;
  readonly view: ReviewFlowsView | undefined;
  /** The flows as shown: the stored document, or the one being saved. */
  readonly document: ReviewFlowsDocument;
  readonly saving: boolean;
  save(edit: ReviewFlowsEdit, roleNames: ModelRoleNames): Promise<ReviewFlowsSaveOutcome>;
}

export type ReviewFlowsRecordClient = Pick<ReviewFlowsClient, "read" | "change">;

export const REVIEW_FLOWS_STALE_MESSAGE = "Changed elsewhere. Reloaded; make your change again.";

export function useReviewFlowsRecord(
  client: ReviewFlowsRecordClient | undefined,
): ReviewFlowsRecord {
  const [view, setView] = useState<ReviewFlowsView>();
  const [pending, setPending] = useState<ReviewFlowsDocument>();
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string>();
  // The record as last read, for an edit that runs after the one before it
  // was saved and before this component has drawn the result.
  const latest = useRef<ReviewFlowsView>(undefined);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const load = useCallback(async () => {
    if (client === undefined) return;
    try {
      const current = await client.read();
      latest.current = current;
      setView(current);
      setStatus("ready");
    } catch (failure) {
      setError(
        failure instanceof ReviewFlowsClientFailure
          ? failure.message
          : "Review flows are unavailable.",
      );
      setStatus("error");
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = useCallback(
    (edit: ReviewFlowsEdit, roleNames: ModelRoleNames): Promise<ReviewFlowsSaveOutcome> => {
      const run = async (): Promise<ReviewFlowsSaveOutcome> => {
        const stored = latest.current;
        if (client === undefined || stored === undefined) {
          return { kind: "failed", message: "Review flows are unavailable." };
        }
        const next = edit(stored.document);
        if (next === stored.document) return { kind: "unchanged" };
        // The same rules the host applies, asked here first so a field problem
        // shows without a round trip. The block's size is the host's to judge:
        // it is measured with the role names the host holds.
        const verdict = checkReviewFlowsSave({ stored: stored.document, next, roleNames });
        if (verdict.kind === "refused" && verdict.bound !== "blockCharacters") {
          return {
            kind: "refused",
            message: verdict.message,
            ...(verdict.at === undefined ? {} : { at: verdict.at }),
            ...(verdict.bound === undefined ? {} : { bound: verdict.bound }),
          };
        }
        setPending(next);
        try {
          const result = await client.change({ expectedVersion: stored.version, document: next });
          if (result.kind === "review-flows") {
            latest.current = result;
            setView(result);
            return { kind: "saved" };
          }
          if (result.reason === "stale-version") {
            await load();
            return { kind: "stale" };
          }
          return {
            kind: "refused",
            message: result.message,
            ...(result.at === undefined ? {} : { at: result.at }),
            ...(result.bound === undefined ? {} : { bound: result.bound }),
          };
        } catch (failure) {
          return {
            kind: "failed",
            message:
              failure instanceof ReviewFlowsClientFailure
                ? failure.message
                : "Review flows could not be saved.",
          };
        } finally {
          setPending(undefined);
        }
      };
      const done = queue.current.then(run);
      queue.current = done;
      return done;
    },
    [client, load],
  );

  return useMemo(
    () => ({
      status: client === undefined ? "absent" : status,
      error,
      view,
      document: pending ?? view?.document ?? EMPTY_REVIEW_FLOWS_DOCUMENT,
      saving: pending !== undefined,
      save,
    }),
    [client, status, error, view, pending, save],
  );
}
