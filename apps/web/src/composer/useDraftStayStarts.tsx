import { defaultDraftScope } from "./threadDraftScopes";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { composerTextReplaced } from "@octant/client-runtime/typed-composer-text";
import type { ModelPickerSelection, PickerGroup } from "@octant/domain";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { lazyOr } from "../lib/lazyOr";
import type { ComposerNoticeItem } from "./ComposerNotice";
import type { DraftStartResultsProps } from "./DraftStartResults";
import {
  captureDraftStartOutcome,
  draftStartModelLabel,
  startBatchCreatedNothing,
  type DraftStartResult,
} from "./draftStartStay";
import type { ComposerStashSource } from "./useNewTaskComposerStash";
import type { FirstSendIdentity } from "./firstSend";
import type { QueuedFirstSends } from "./firstSendStore";
import {
  NewTaskDraftScopeContext,
  NewTaskDraftsContext,
  newTaskTypedScope,
  type NewTaskCreateFromSelection,
} from "./useNewTaskPrompt";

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

interface Submission {
  readonly mode: FirstSendIdentity["mode"];
  readonly projectId?: string | undefined;
  readonly authorityHostId?: string | undefined;
  readonly models?: ReadonlyArray<ModelPickerSelection | undefined>;
  readonly prompt: string;
  readonly images?: ReadonlyArray<File> | undefined;
  readonly typedByPerson?: boolean | undefined;
  readonly clear: () => void;
}

function newIdentity(submission: Submission): FirstSendIdentity {
  const { mode } = submission;
  switch (mode) {
    case THREAD_ROUTE.checkout:
      return { mode, operationId: crypto.randomUUID() };
    case THREAD_ROUTE.text:
      return { mode, submissionId: crypto.randomUUID() };
    case THREAD_ROUTE.folder:
      return {
        mode,
        requestId: crypto.randomUUID(),
        turnId: crypto.randomUUID(),
        authorityHostId: submission.authorityHostId ?? "local",
      };
  }
}

type RunBatch = (
  capture: typeof captureDraftStartOutcome,
) => Promise<ReadonlyArray<DraftStartResult>>;

export interface DraftStayStartsController {
  readonly reserving: boolean;
  /**
   * Queues one background start (or multi-model batch) to run after any
   * earlier start-and-stay calls finish, records each outcome, and invokes
   * `restoreWhenEmpty` only when nothing was created.
   */
  readonly enqueue: (
    submission: Submission,
    run: RunBatch,
    restoreWhenEmpty?: (state: DraftStayRestoreState) => void,
  ) => void;
  /** The outcomes of background starts, or `undefined` when none. */
  readonly notice: ComposerNoticeItem | undefined;
}

function startResultsTitle(started: number, refused: number): string {
  if (refused === 0) return started === 1 ? "Thread started" : `${String(started)} threads started`;
  if (started === 0)
    return refused === 1
      ? "Couldn't start the thread"
      : `Couldn't start ${String(refused)} threads`;
  return `${String(started)} started, ${String(refused)} couldn't start`;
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
  const drafts = useContext(NewTaskDraftsContext);
  const draftScope = useContext(NewTaskDraftScopeContext);
  const mounted = useRef(true);
  const waiting = useRef(new Set<() => void>());
  const reserving = useRef(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const finish of waiting.current) finish();
      waiting.current.clear();
    };
  }, []);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const [results, setResults] = useState<ReadonlyArray<DraftStartResult>>([]);

  const enqueue = useCallback(
    async (
      submission: Submission,
      run: RunBatch,
      restoreWhenEmpty?: (state: DraftStayRestoreState) => void,
    ) => {
      if (reserving.current) return;
      const selection = options.fallbackSelection;
      const report = (reason: string) => {
        if (mounted.current)
          setResults((current) => [
            ...current,
            { selection, outcome: { status: "refused", reason } },
          ]);
      };
      const scope = draftScope ?? defaultDraftScope(submission.mode);
      const generation = drafts?.generation(scope);
      let reservation: QueuedFirstSends | undefined;
      if (drafts?.firstSendHost && generation !== undefined) {
        reserving.current = true;
        setBusy(true);
        try {
          // Chips and linked sources can change without editing the text or files.
          const createFrom = drafts.readCreateFrom(scope);
          const mentions = drafts.readMentionChips(scope);
          const extensions = drafts.readExtensionReceipts(scope);
          const access = drafts.readAccessMode(scope);
          const store = await import("./firstSendStore");
          const target = (model: ModelPickerSelection | undefined) => ({
            identity: newIdentity(submission),
            threadId: store.newFirstSendThreadId(submission.mode),
            providerInstanceId: model?.providerInstanceId,
          });
          const [first, ...others] = submission.models ?? [selection];
          reservation = await store
            .queueFirstSends(
              {
                source: {
                  drafts,
                  scope,
                  generation,
                  prompt: submission.prompt,
                  images: submission.images,
                  background: true,
                  ...(submission.typedByPerson ? { typedByPerson: true } : {}),
                },
                projectId: submission.projectId,
                host: drafts.firstSendHost,
              },
              [target(first), ...others.map(target)],
            )
            .catch((error) => {
              report(
                error instanceof store.FirstSendPaused
                  ? error.message
                  : store.FIRST_SEND_STORAGE_ERROR,
              );
              return undefined;
            });
          if (!reservation) return;
          if (!mounted.current) {
            // Settings can unmount the composer during reservation. The receipt
            // owns this message now, but the window still holds the shared draft.
            try {
              if (drafts.generation(scope) === generation) {
                if (drafts.readCreateFrom(scope) === createFrom)
                  drafts.writeCreateFrom(scope, undefined);
                if (drafts.readMentionChips(scope) === mentions)
                  drafts.writeMentionChips(scope, []);
                if (drafts.readExtensionReceipts(scope) === extensions)
                  drafts.writeExtensionReceipts(scope, []);
                if (drafts.readAccessMode(scope) === access)
                  drafts.writeAccessMode(scope, undefined);
                composerTextReplaced(newTaskTypedScope(scope), "");
                drafts.write(scope, "");
                drafts.writeImages(scope, []);
              }
            } finally {
              reservation.finish();
            }
            return;
          }
          waiting.current.add(reservation.finish);
        } catch {
          report("Send paused. This device couldn’t save recovery details.");
          return;
        } finally {
          reserving.current = false;
          if (mounted.current) setBusy(false);
        }
      }
      const finish = () => {
        if (reservation && waiting.current.delete(reservation.finish)) reservation.finish();
      };
      try {
        if (drafts?.generation(scope) === generation) submission.clear();
      } catch {
        finish();
        report("The thread could not be started.");
        return;
      }
      const step = async () => {
        if (reservation && !waiting.current.has(reservation.finish)) return;
        let index = 0;
        try {
          const batch = await run((invoke) =>
            captureDraftStartOutcome((stay) => {
              if (!reservation) return invoke(stay);
              const queued = reservation.receipts[index++];
              // Naming and mentions may have outlived the composer. Never
              // fall through to a new start if this reservation was released.
              if (!queued || !waiting.current.has(reservation.finish)) return false;
              return invoke({ ...stay, queued });
            }),
          );
          if (mounted.current && batch.length > 0) {
            setResults((current) => [...current, ...batch]);
          }
          if (!reservation && restoreWhenEmpty !== undefined && startBatchCreatedNothing(batch)) {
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
        } catch {
          report("The thread could not be started.");
        } finally {
          finish();
        }
      };
      queue.current = queue.current.then(step, step);
    },
    [drafts, draftScope, options.fallbackSelection],
  );

  const refused = results.flatMap(({ outcome }) =>
    outcome.status === "refused" ? [outcome.reason] : [],
  );
  const notice: ComposerNoticeItem | undefined =
    results.length === 0
      ? undefined
      : {
          key: "start-results",
          tone: refused.length > 0 ? "warning" : "neutral",
          role: "status",
          title: startResultsTitle(results.length - refused.length, refused.length),
          // One refusal says why on the line itself. Anything else is a list,
          // each start with its way to the thread, so it stands in the popover.
          ...(results.length === 1 && refused.length === 1
            ? { text: refused[0] }
            : {
                more: (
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
              }),
          onDismiss: () => setResults([]),
        };

  return { enqueue, notice, reserving: busy };
}
