import type { ModelPickerSelection, PickerGroup } from "@octant/domain";
import { useCallback, useEffect, useRef, useState } from "react";
import { lazyOr } from "../lib/lazyOr";
import { OctantButton } from "../ui/base/OctantButton";
import type { ComposerNoticeItem } from "./ComposerNotice";
import type { DraftStartResultsProps } from "./DraftStartResults";
import {
  draftStartModelLabel,
  startBatchCreatedNothing,
  type DraftStartResult,
} from "./draftStartStay";
import type { ComposerStashSource } from "./useNewTaskComposerStash";
import type { NewTaskCreateFromSelection } from "./useNewTaskPrompt";

const LazyDraftStartResults = lazyOr<DraftStartResultsProps>(
  async () => (await import("./DraftStartResults")).DraftStartResults,
  ({ results }) => (
    <>
      {results
        .map((result) =>
          result.outcome.status === "started"
            ? `${result.label}: started.`
            : `${result.label}: ${result.outcome.reason}`,
        )
        .join(" ")}
    </>
  ),
);

export interface DraftStayRestoreState {
  readonly mounted: boolean;
  readonly nextDraftStarted: boolean;
  readonly restoreSource: (source: NewTaskCreateFromSelection) => void;
}

export interface UseDraftStayStartsOptions {
  readonly providerGroups: ReadonlyArray<PickerGroup>;
  readonly fallbackSelection?: ModelPickerSelection | undefined;
  readonly prompt: string;
  readonly stashSource?: ComposerStashSource | undefined;
  readonly hasNextDraft?: (() => boolean) | undefined;
}

export interface DraftStayStartsController {
  /**
   * Queues one background start (or multi-model batch) to run after any
   * earlier start-and-stay calls finish, records each outcome, and invokes
   * `restoreWhenEmpty` only when nothing was created.
   */
  readonly enqueue: (
    run: () => Promise<ReadonlyArray<DraftStartResult>>,
    restoreWhenEmpty?: (state: DraftStayRestoreState) => void,
  ) => void;
  /** Notice card listing outcomes of background starts, or `undefined` when none. */
  readonly notice: ComposerNoticeItem | undefined;
}

/**
 * Shared start-and-stay queue, outcome notice, and safe restore check for the
 * Chat, Work, and Code start composers. Starts run sequentially so one start's
 * refusal is never read as another's, and a late refusal from an unmounted
 * composer never overwrites a replacement draft.
 */
export function useDraftStayStarts(options: UseDraftStayStartsOptions): DraftStayStartsController {
  const latestPrompt = useRef(options.prompt);
  latestPrompt.current = options.prompt;
  const latestStashSource = useRef(options.stashSource);
  latestStashSource.current = options.stashSource;
  const latestHasNextDraft = useRef(options.hasNextDraft);
  latestHasNextDraft.current = options.hasNextDraft;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const [results, setResults] = useState<ReadonlyArray<DraftStartResult>>([]);

  const enqueue = useCallback(
    (
      run: () => Promise<ReadonlyArray<DraftStartResult>>,
      restoreWhenEmpty?: (state: DraftStayRestoreState) => void,
    ) => {
      const step = async () => {
        const batch = await run();
        if (mounted.current && batch.length > 0) {
          setResults((current) => [...current, ...batch]);
        }
        if (restoreWhenEmpty !== undefined && startBatchCreatedNothing(batch)) {
          const nextDraftStarted =
            latestPrompt.current !== "" ||
            latestStashSource.current?.current !== undefined ||
            latestHasNextDraft.current?.() === true;
          restoreWhenEmpty({
            mounted: mounted.current,
            nextDraftStarted,
            restoreSource: (source) => {
              if (mounted.current && !nextDraftStarted) {
                latestStashSource.current?.change(source);
              }
            },
          });
        }
      };
      queue.current = queue.current.then(step, step).catch(() => undefined);
    },
    [],
  );

  const notice: ComposerNoticeItem | undefined =
    results.length === 0
      ? undefined
      : {
          key: "start-results",
          tone: results.some((result) => result.outcome.status === "refused")
            ? "warning"
            : "neutral",
          role: "status",
          text: (
            <LazyDraftStartResults
              results={results.map((result) => ({
                label: draftStartModelLabel(
                  options.providerGroups,
                  result.selection ?? options.fallbackSelection,
                ),
                outcome: result.outcome,
              }))}
            />
          ),
          action: (
            <OctantButton onClick={() => setResults([])} size="sm" type="button" variant="ghost">
              Dismiss
            </OctantButton>
          ),
        };

  return { enqueue, notice };
}
