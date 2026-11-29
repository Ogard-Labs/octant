import { AggregateId, AggregateVersion } from "@octant/contracts";
import { Schema } from "effect";
import type { Journal } from "../persistence/journal";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);

const PAGE = 100;

/**
 * Whether a Work or Code thread was settled at or after an instant, even if it
 * has been brought back since. Read from the thread's journaled updates, so an
 * Un-settle is still known after a restart.
 */
export function threadSettledSince(
  journal: Pick<Journal, "replayAggregate">,
  input: {
    readonly aggregateType: "work-thread" | "code-thread";
    readonly threadId: string;
    readonly since: string;
  },
): boolean {
  const since = Date.parse(input.since);
  let afterVersion = 0;
  for (;;) {
    const events = journal.replayAggregate({
      aggregateType: input.aggregateType,
      aggregateId: decodeAggregateId(input.threadId),
      afterVersion: decodeAggregateVersion(afterVersion),
      limit: PAGE,
    });
    for (const event of events) {
      const payload = event.payload as { readonly thread?: { readonly completedAt?: string } };
      const completedAt = payload.thread?.completedAt;
      if (completedAt !== undefined && Date.parse(completedAt) >= since) return true;
    }
    const last = events.at(-1);
    if (last === undefined || events.length < PAGE) return false;
    afterVersion = last.aggregateVersion;
  }
}
