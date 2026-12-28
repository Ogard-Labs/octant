import { type ThreadStream } from "@octant/contracts/thread-route";
import {
  decodeContextSubjectRef,
  type ContextCompactionReceipt,
  type ContextSubjectRef,
} from "@octant/contracts/context";
import { useEffect, useState } from "react";
import { samePollingData } from "../polling/samePollingData";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSeparatorWithLabel } from "../ui/base/OctantSeparator";
import { useComposerContextMeterScope } from "./composerContextMeterScope";
import { compactionResultLine, limitNearNotice } from "./sessionCompactionPresentation";

/**
 * The compactions the host journaled for one thread, oldest first. Each pane
 * asks the host about its own thread, so a pane that is not the active one
 * still shows its dividers and no pane ever shows another thread's. It asks
 * again when the transcript's rows change (a new row, or a row that moved on
 * to a later time), which is when a turn may have compacted the session, and when the active thread's own compaction state
 * moves.
 */
export function useCompactionReceipts(
  subject: ContextSubjectRef | undefined,
  rowsRevision: string,
): ReadonlyArray<ContextCompactionReceipt> {
  const compaction = useComposerContextMeterScope().compaction;
  const client = compaction?.client;
  const activeCount = compaction?.controller.state?.completedCompactions?.length;
  const [read, setRead] = useState<{
    readonly key: string;
    readonly receipts: ReadonlyArray<ContextCompactionReceipt>;
  }>();
  const aggregateType = subject?.aggregateType;
  const aggregateId = subject?.aggregateId;
  const key = aggregateType === undefined ? "" : `${aggregateType}:${aggregateId}`;
  useEffect(() => {
    if (client === undefined || aggregateType === undefined || aggregateId === undefined) return;
    const abort = new AbortController();
    client
      .readCompaction({ aggregateType, aggregateId }, abort.signal)
      .then((state) => {
        if (abort.signal.aborted) return;
        const receipts = state.completedCompactions ?? NONE;
        setRead((current) =>
          current !== undefined &&
          current.key === key &&
          samePollingData(current.receipts, receipts)
            ? current
            : { key, receipts },
        );
      })
      .catch(() => undefined);
    return () => abort.abort();
  }, [activeCount, aggregateId, aggregateType, client, key, rowsRevision]);
  // An answer for a thread this transcript no longer shows is never drawn.
  return read !== undefined && read.key === key ? read.receipts : NONE;
}

const MAX_COMPACTION_SUBJECT_CACHE = 256;
const compactionSubjectCache = new Map<string, ContextSubjectRef>();

/** The compaction subject of one thread, for a transcript to show its own dividers. */
export function threadCompactionSubject(
  aggregateType: ThreadStream,
  threadId: string,
): ContextSubjectRef {
  const key = `${aggregateType}:${threadId}`;
  const cached = compactionSubjectCache.get(key);
  if (cached !== undefined) return cached;
  const decoded = decodeContextSubjectRef({ aggregateType, aggregateId: threadId });
  if (compactionSubjectCache.size >= MAX_COMPACTION_SUBJECT_CACHE) {
    const oldestKey = compactionSubjectCache.keys().next().value;
    if (oldestKey !== undefined) compactionSubjectCache.delete(oldestKey);
  }
  compactionSubjectCache.set(key, decoded);
  return decoded;
}

const NONE: ReadonlyArray<ContextCompactionReceipt> = [];

/**
 * Where each compaction falls among a transcript's rows: before the first row
 * that ended after the compaction completed, so a requested compaction sits
 * between two turns and a runtime's own sits ahead of the reply it happened in.
 * A row with no time of its own takes the time of the row before it. Compactions
 * after every row come back as `trailing`. A compaction ahead of the first
 * loaded row belongs to history that is not loaded, so it is left out.
 */
export function placeCompactions<T>(
  items: ReadonlyArray<T>,
  receipts: ReadonlyArray<ContextCompactionReceipt>,
  itemAt: (item: T) => string | undefined,
): {
  readonly before: ReadonlyMap<number, ReadonlyArray<ContextCompactionReceipt>>;
  readonly trailing: ReadonlyArray<ContextCompactionReceipt>;
} {
  const before = new Map<number, ContextCompactionReceipt[]>();
  const trailing: ContextCompactionReceipt[] = [];
  let previous = Number.NEGATIVE_INFINITY;
  const times = items.map((item) => {
    const at = itemAt(item);
    if (at !== undefined) previous = Date.parse(at);
    return previous;
  });
  for (const receipt of receipts) {
    const completed = Date.parse(receipt.completedAt);
    const index = times.findIndex((time) => time > completed);
    if (index === 0) continue;
    if (index === -1) {
      trailing.push(receipt);
      continue;
    }
    before.set(index, [...(before.get(index) ?? []), receipt]);
  }
  return { before, trailing };
}

/**
 * A quiet rule that says the session was compacted here, and how. After the
 * limit rule it also says the thread is ready to move, with a way to pick
 * the next model, since that is why the rule ran.
 */
export function CompactionDivider(props: { readonly receipt: ContextCompactionReceipt }) {
  const scope = useComposerContextMeterScope();
  const names = scope.compaction?.names ?? { provider: () => undefined, model: () => undefined };
  const line = compactionResultLine({ status: "completed", receipt: props.receipt }, names);
  const notice = limitNearNotice(props.receipt, names);
  const divider = (
    <OctantSeparatorWithLabel aria-label={line} className="py-2" data-compaction-divider="">
      {line}
    </OctantSeparatorWithLabel>
  );
  if (notice === undefined) return divider;
  return (
    <>
      {divider}
      <div className="flex flex-wrap items-center justify-center gap-2 pb-2 text-center text-sm text-muted-foreground">
        <p>{notice}</p>
        {/* Offered only where it reaches this thread's own composer: the
            active pane's, writing to the thread the receipt is for. */}
        {scope.requestModelPicker === undefined ||
        !scope.visible ||
        scope.subjectKey !==
          `${String(props.receipt.subject.aggregateType)}:${String(props.receipt.subject.aggregateId)}` ? null : (
          <OctantButton onClick={scope.requestModelPicker} size="sm" type="button">
            Switch model
          </OctantButton>
        )}
      </div>
    </>
  );
}
