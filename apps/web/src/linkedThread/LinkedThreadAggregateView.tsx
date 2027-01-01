import type { LinkedThreadAggregate, LinkedThreadTargetResultStatus } from "@octant/contracts";
import type { ParallelRunComparison } from "@octant/domain";
import { Users } from "../ui/icons";
import { LinkedThreadName, ParallelRunComparisonPanel } from "./ParallelRunComparisonPanel";

export interface LinkedThreadAggregateViewProps {
  readonly aggregate: LinkedThreadAggregate;
  /**
   * What each attempt produced, when the host could be asked. Absent on a host
   * that serves no Code operations, which keeps the comparison off the surface
   * rather than showing empty outcomes.
   */
  readonly runs?: {
    readonly comparison: ParallelRunComparison;
    readonly busy: boolean;
    readonly message?: string;
    readonly onBringHome: (threadId: string) => void;
    readonly onRefresh: () => void;
  };
  readonly onOpenThread?: (threadId: string, label: string) => void;
}

const RESULT_TEXT: Record<LinkedThreadTargetResultStatus, string> = {
  created: "Started",
  queued: "Queued",
  rejected: "Not started",
  failed: "Failed",
};

/**
 * The threads a parallel review started, each with the way to it, as one card
 * in the reply. A thread whose work is compared has its row there and no other.
 */
export function LinkedThreadAggregateView(props: LinkedThreadAggregateViewProps) {
  const { aggregate, onOpenThread, runs } = props;
  const started = aggregate.results.filter((result) => result.status === "created").length;
  const compared = new Set(runs?.comparison.entries.map((entry) => entry.threadId));
  const others = aggregate.results.filter(
    (result) => result.threadId === undefined || !compared.has(String(result.threadId)),
  );
  return (
    <section aria-label="Parallel review" className="reply-card">
      <div className="reply-card__head linked-threads__head">
        <Users aria-hidden="true" size={16} />
        <strong className="reply-card__title">Parallel review</strong>
        <span role="status">
          {String(started)} of {String(aggregate.requestedCount)} started
        </span>
      </div>
      {others.length === 0 ? null : (
        <ul aria-label="Its threads" className="reply-card__rows">
          {others.map((result) => (
            <li className="reply-card__row" data-status={result.status} key={result.targetIndex}>
              <span>
                <LinkedThreadName
                  label={result.label}
                  onOpen={onOpenThread}
                  threadId={result.threadId === undefined ? undefined : String(result.threadId)}
                />
                {result.reason === undefined ? null : (
                  <span className="linked-threads__reason">{result.reason}</span>
                )}
              </span>
              <span className="linked-threads__state">{RESULT_TEXT[result.status]}</span>
            </li>
          ))}
        </ul>
      )}

      {runs === undefined || compared.size === 0 ? null : (
        <ParallelRunComparisonPanel
          busy={runs.busy}
          comparison={runs.comparison}
          {...(runs.message === undefined ? {} : { message: runs.message })}
          onBringHome={runs.onBringHome}
          onRefresh={runs.onRefresh}
          {...(onOpenThread === undefined ? {} : { onOpenThread })}
        />
      )}
    </section>
  );
}
