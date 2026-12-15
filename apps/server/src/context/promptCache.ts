import type {
  AutomationDefinition,
  ClaudeQuietCompaction,
  ContextSubjectRef,
  ContextCompactionRecord,
  ProviderInstance,
  ProviderInstanceId,
  TurnUsage,
} from "@octant/contracts";
import { resolveClaudeQuietCompaction } from "@octant/domain/context-compaction";

export interface PromptCache {
  readonly providerInstanceId: ProviderInstanceId;
  readonly minutes: 5 | 60;
}

/** Claude reports cache activity but no deadline. Never infer a hit from the account alone. */
export function promptCacheAfterTurn(
  provider: ProviderInstance | undefined,
  usage: TurnUsage | undefined,
): PromptCache | undefined {
  if (
    provider?.driverKind !== "claude" ||
    ((usage?.cacheReadInputTokens ?? 0) === 0 && (usage?.cacheWriteInputTokens ?? 0) === 0)
  )
    return undefined;
  return {
    providerInstanceId: provider.id,
    minutes: provider.configuration.authentication === "subscription" ? 60 : 5,
  };
}

/** The earliest scheduled continuation wins, including one already due. */
export function nextThreadRun(
  mode: string,
  threadId: string,
  definitions: ReadonlyArray<
    Pick<
      AutomationDefinition,
      "lifecycle" | "mode" | "targetPolicy" | "sessionPolicy" | "originThreadId" | "nextDueAt"
    >
  >,
  wakeups: ReadonlyArray<{
    readonly status: string;
    readonly schedule: { readonly kind: string };
    readonly nextFireAt: string;
  }>,
): number | undefined {
  let next = Infinity;
  let fresh = Infinity;
  for (const definition of definitions) {
    if (
      definition.lifecycle !== "enabled" ||
      definition.targetPolicy !== "same-thread" ||
      definition.mode !== mode ||
      definition.originThreadId !== threadId ||
      definition.nextDueAt === null
    )
      continue;
    const due = Date.parse(definition.nextDueAt);
    if (definition.sessionPolicy === "fresh-each-run") fresh = Math.min(fresh, due);
    else next = Math.min(next, due);
  }
  for (const wakeup of wakeups) {
    if (wakeup.status !== "pending" || wakeup.schedule.kind === "pull-request-merged") continue;
    next = Math.min(next, Date.parse(wakeup.nextFireAt));
  }
  // A fresh run resets the session before a later continuation can reuse it.
  return Number.isFinite(next) && next < fresh ? next : undefined;
}

export function compactedSince(
  latest: ContextCompactionRecord | undefined,
  endedAt: number,
): boolean {
  if (latest === undefined) return false;
  if (latest.status === "running") return true;
  const at = latest.status === "completed" ? latest.receipt.completedAt : latest.failedAt;
  return Date.parse(String(at)) >= endedAt;
}

/**
 * Which of the two background cache rules run. "Before the cache expires" is
 * one of three choices for a quiet Claude thread, so it runs only when the
 * person chose it (or an older record's switch meant it); "Between scheduled
 * runs" is its own switch.
 */
export function promptCacheRules(settings: {
  readonly claudeQuietCompaction?: ClaudeQuietCompaction | undefined;
  readonly claudeCacheCompaction?: boolean | undefined;
  readonly claudeScheduleCompaction?: boolean | undefined;
}): { readonly expiry: boolean; readonly schedule: boolean } {
  return {
    expiry: resolveClaudeQuietCompaction(settings) === "before-cache-expiry",
    schedule: settings.claudeScheduleCompaction === true,
  };
}

/**
 * Each thread's last turn end and the prompt cache it left, kept in memory
 * while this host runs, so a window can be offered to compact a thread whose
 * cache has probably expired. A turn that left no cache forgets the thread:
 * its deadline is no longer known.
 */
export class PromptCacheAfterLastTurn {
  readonly #threads = new Map<string, { readonly endedAt: string; readonly cache: PromptCache }>();

  turnEnded(subject: ContextSubjectRef, endedAt: string, cache: PromptCache | undefined): void {
    const key = `${String(subject.aggregateType)}:${String(subject.aggregateId)}`;
    if (cache === undefined) this.#threads.delete(key);
    else this.#threads.set(key, { endedAt, cache });
  }

  read(
    subject: ContextSubjectRef,
  ): { readonly endedAt: string; readonly cache: PromptCache } | undefined {
    return this.#threads.get(`${String(subject.aggregateType)}:${String(subject.aggregateId)}`);
  }
}
