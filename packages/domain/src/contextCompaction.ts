import type {
  AccountCompactionRules,
  ClaudeQuietCompaction,
  ContextCompactionAvailability,
  ContextCompactionCause,
  ContextEntryId,
  ProviderInstanceId,
  ProviderModelId,
} from "@octant/contracts";

export type ContextCompactionRejectionCode =
  | "unsafe-arithmetic"
  | "invalid-value"
  | "request-shape-mismatch";

export class ContextCompactionRejected extends Error {
  override readonly name = "ContextCompactionRejected";

  constructor(
    readonly code: ContextCompactionRejectionCode,
    message: string,
  ) {
    super(message);
  }
}

function checkedNonNegativeInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new ContextCompactionRejected(
      "invalid-value",
      `${label} must be a non-negative safe integer.`,
    );
  }
  return value;
}

function checkedAdd(left: number, right: number, label: string): number {
  const result = left + right;
  if (!Number.isSafeInteger(result)) {
    throw new ContextCompactionRejected("unsafe-arithmetic", `${label} exceeds safe arithmetic.`);
  }
  return result;
}

function checkedMultiply(left: number, right: number, label: string): number {
  const result = left * right;
  if (!Number.isSafeInteger(result)) {
    throw new ContextCompactionRejected("unsafe-arithmetic", `${label} exceeds safe arithmetic.`);
  }
  return result;
}

export type ContextMaintenanceKind =
  | "duplicate"
  | "superseded"
  | "stale"
  | "reuse-summary"
  | "artifact-reference"
  | "narrow-retrieval"
  | "semantic-summary";

export interface ContextMaintenanceCandidate {
  readonly entryId: ContextEntryId;
  readonly kind: ContextMaintenanceKind;
  readonly priority: number;
}

const maintenanceRank: Readonly<Record<ContextMaintenanceKind, number>> = {
  duplicate: 0,
  superseded: 1,
  stale: 2,
  "reuse-summary": 3,
  "artifact-reference": 4,
  "narrow-retrieval": 5,
  "semantic-summary": 6,
};

export function orderContextMaintenance(
  candidates: ReadonlyArray<ContextMaintenanceCandidate>,
): ReadonlyArray<ContextMaintenanceCandidate> {
  return candidates
    .map((candidate, index) => {
      checkedNonNegativeInteger(candidate.priority, "Maintenance priority");
      return { candidate, index };
    })
    .toSorted(
      (left, right) =>
        maintenanceRank[left.candidate.kind] - maintenanceRank[right.candidate.kind] ||
        left.candidate.priority - right.candidate.priority ||
        left.index - right.index,
    )
    .map(({ candidate }) => candidate);
}

export interface SemanticSummaryMaterial {
  readonly entryId: ContextEntryId;
  readonly sizeTokens: number;
  readonly eligible: boolean;
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId?: ProviderModelId;
}

export interface SemanticSummaryEvaluationInput {
  readonly activeProviderInstanceId: ProviderInstanceId;
  readonly activeModelId: ProviderModelId;
  readonly maintenanceProviderInstanceId?: ProviderInstanceId;
  readonly maintenanceModelId?: ProviderModelId;
  readonly crossVendorOptIn: boolean;
  readonly expectedReuseCount: number;
  readonly expectedSavingsPerReuseTokens: number;
  readonly maintenanceCostTokens: number;
  readonly materials: ReadonlyArray<SemanticSummaryMaterial>;
  readonly maxMaterialTokens: number;
}

export type SemanticSummaryDecision =
  | {
      readonly kind: "summarize";
      readonly providerInstanceId: ProviderInstanceId;
      readonly modelId: ProviderModelId;
      readonly sourceEntryIds: ReadonlyArray<ContextEntryId>;
      readonly boundedMaterialTokens: number;
      readonly expectedGrossSavingsTokens: number;
      readonly expectedNetSavingsTokens: number;
    }
  | {
      readonly kind: "skip";
      readonly reason:
        | "cross-vendor-opt-in-required"
        | "no-eligible-material"
        | "material-limit-exceeded"
        | "not-net-positive";
    };

export function evaluateSemanticSummary(
  input: SemanticSummaryEvaluationInput,
): SemanticSummaryDecision {
  const expectedReuseCount = checkedNonNegativeInteger(
    input.expectedReuseCount,
    "Expected reuse count",
  );
  const expectedSavingsPerReuseTokens = checkedNonNegativeInteger(
    input.expectedSavingsPerReuseTokens,
    "Expected savings per reuse",
  );
  const maintenanceCostTokens = checkedNonNegativeInteger(
    input.maintenanceCostTokens,
    "Maintenance cost",
  );
  const maxMaterialTokens = checkedNonNegativeInteger(
    input.maxMaterialTokens,
    "Material token limit",
  );
  if (
    (input.maintenanceProviderInstanceId === undefined) !==
    (input.maintenanceModelId === undefined)
  ) {
    throw new ContextCompactionRejected(
      "invalid-value",
      "A maintenance provider and model must be configured together.",
    );
  }
  const maintenanceProviderInstanceId =
    input.maintenanceProviderInstanceId ?? input.activeProviderInstanceId;
  const maintenanceModelId = input.maintenanceModelId ?? input.activeModelId;
  if (maintenanceProviderInstanceId !== input.activeProviderInstanceId && !input.crossVendorOptIn) {
    return { kind: "skip", reason: "cross-vendor-opt-in-required" };
  }

  const eligibleMaterials = input.materials.filter(
    (material) =>
      material.eligible &&
      material.providerInstanceId === maintenanceProviderInstanceId &&
      (material.modelId === undefined || material.modelId === maintenanceModelId),
  );
  if (eligibleMaterials.length === 0) {
    return { kind: "skip", reason: "no-eligible-material" };
  }
  const boundedMaterialTokens = eligibleMaterials.reduce(
    (total, material) =>
      checkedAdd(
        total,
        checkedNonNegativeInteger(material.sizeTokens, "Material size"),
        "Combined material size",
      ),
    0,
  );
  if (boundedMaterialTokens > maxMaterialTokens) {
    return { kind: "skip", reason: "material-limit-exceeded" };
  }

  const boundedSavingsPerReuseTokens = Math.min(
    expectedSavingsPerReuseTokens,
    boundedMaterialTokens,
  );
  const expectedGrossSavingsTokens = checkedMultiply(
    expectedReuseCount,
    boundedSavingsPerReuseTokens,
    "Expected summary savings",
  );
  if (expectedGrossSavingsTokens <= maintenanceCostTokens) {
    return { kind: "skip", reason: "not-net-positive" };
  }
  return {
    kind: "summarize",
    providerInstanceId: maintenanceProviderInstanceId,
    modelId: maintenanceModelId,
    sourceEntryIds: eligibleMaterials.map((material) => material.entryId),
    boundedMaterialTokens,
    expectedGrossSavingsTokens,
    expectedNetSavingsTokens: expectedGrossSavingsTokens - maintenanceCostTokens,
  };
}

export interface ContextVarianceInput {
  readonly requestShape: string;
  readonly expectedRequestShape: string;
  readonly plannedInputTokens: number;
  readonly actualInputTokens: number;
  readonly currentVarianceReserve: number;
  readonly maxAdjustmentTokens: number;
}

export interface ContextVarianceResult {
  readonly requestShape: string;
  readonly varianceTokens: number;
  readonly reserveAdjustmentTokens: number;
  readonly nextVarianceReserve: number;
}

export function reconcileContextVariance(input: ContextVarianceInput): ContextVarianceResult {
  if (input.requestShape !== input.expectedRequestShape) {
    throw new ContextCompactionRejected(
      "request-shape-mismatch",
      "Usage variance can only update the matching request shape.",
    );
  }
  const planned = checkedNonNegativeInteger(input.plannedInputTokens, "Planned input");
  const actual = checkedNonNegativeInteger(input.actualInputTokens, "Actual input");
  const currentReserve = checkedNonNegativeInteger(
    input.currentVarianceReserve,
    "Current variance reserve",
  );
  const maxAdjustment = checkedNonNegativeInteger(
    input.maxAdjustmentTokens,
    "Maximum reserve adjustment",
  );
  const varianceTokens = actual - planned;
  if (!Number.isSafeInteger(varianceTokens)) {
    throw new ContextCompactionRejected(
      "unsafe-arithmetic",
      "Observed context variance exceeds safe arithmetic.",
    );
  }

  // Planned input excludes reserves: already covered overhead must not be
  // added again on every turn with the same provider framing.
  const uncoveredVariance = varianceTokens >= 0 ? varianceTokens - currentReserve : varianceTokens;
  const reserveAdjustmentTokens =
    uncoveredVariance >= 0
      ? Math.min(uncoveredVariance, maxAdjustment)
      : -Math.min(Math.floor(Math.abs(uncoveredVariance) / 2), maxAdjustment, currentReserve);
  const nextVarianceReserve = checkedAdd(
    currentReserve,
    reserveAdjustmentTokens,
    "Next variance reserve",
  );
  return {
    requestShape: input.requestShape,
    varianceTokens,
    reserveAdjustmentTokens,
    nextVarianceReserve,
  };
}

export interface ContextLengthRecoveryInput {
  readonly currentMarginTokens: number;
  readonly marginIncreaseTokens: number;
  readonly rebuilds: number;
}

export type ContextLengthRecoveryDecision =
  | { readonly kind: "rebuild-once"; readonly nextMarginTokens: number }
  | { readonly kind: "blocked"; readonly reason: "context-length-repeated" };

export function decideContextLengthRecovery(
  input: ContextLengthRecoveryInput,
): ContextLengthRecoveryDecision {
  const currentMargin = checkedNonNegativeInteger(input.currentMarginTokens, "Current margin");
  const marginIncrease = checkedNonNegativeInteger(input.marginIncreaseTokens, "Margin increase");
  if (marginIncrease === 0) {
    throw new ContextCompactionRejected("invalid-value", "Context recovery margin must increase.");
  }
  const rebuilds = checkedNonNegativeInteger(input.rebuilds, "Context rebuild count");
  if (rebuilds >= 1) {
    return { kind: "blocked", reason: "context-length-repeated" };
  }
  return {
    kind: "rebuild-once",
    nextMarginTokens: checkedAdd(currentMargin, marginIncrease, "Context recovery margin"),
  };
}

export interface SessionCompactionItem {
  /** The latest plan's entry for this item; absent for material newer than that plan. */
  readonly entryId?: ContextEntryId;
  readonly kind: "message" | "summary";
  /** The exchange the item belongs to. Items of one exchange are adjacent. */
  readonly exchangeKey: string;
  readonly tokens: number;
  /** False for pinned, excluded, or already summarized entries. */
  readonly summarizable: boolean;
}

export interface SessionCompactionSelectionInput {
  /** The thread's conversation, oldest first. */
  readonly items: ReadonlyArray<SessionCompactionItem>;
  readonly safeInputBudget: number;
  /**
   * What the summary request adds around the material: its instruction, and a
   * header and speaker label per excerpt. Selecting material up to the whole
   * budget without it would overflow the request exactly when a long session
   * most needs compacting.
   */
  readonly summaryFraming: { readonly fixedTokens: number; readonly perItemTokens: number };
}

export type SessionCompactionSelection =
  | {
      readonly kind: "summarize";
      readonly entryIds: ReadonlyArray<ContextEntryId>;
      readonly materialTokens: number;
      readonly throughExchangeKey: string;
    }
  | { readonly kind: "nothing-to-compact" };

/**
 * Picks what a requested compaction summarizes: the conversation before a tail
 * of the most recent exchanges that fit a quarter of the safe input budget,
 * always keeping the latest exchange. Material that does not fit one safe
 * summary request, framing included, is taken from the oldest end as far as it fits, and the rest
 * stays as it was. A selection that would only re-summarize an earlier summary
 * frees nothing, so it is nothing to compact.
 */
export function selectSessionCompaction(
  input: SessionCompactionSelectionInput,
): SessionCompactionSelection {
  const safeInputBudget = checkedNonNegativeInteger(input.safeInputBudget, "Safe input budget");
  const exchanges: Array<{ key: string; items: Array<SessionCompactionItem>; tokens: number }> = [];
  for (const item of input.items) {
    const tokens = checkedNonNegativeInteger(item.tokens, "Conversation item size");
    const last = exchanges.at(-1);
    if (last !== undefined && last.key === item.exchangeKey) {
      last.items.push(item);
      last.tokens = checkedAdd(last.tokens, tokens, "Exchange size");
    } else {
      exchanges.push({ key: item.exchangeKey, items: [item], tokens });
    }
  }
  const latest = exchanges.at(-1);
  if (latest === undefined) return { kind: "nothing-to-compact" };
  const tailBudget = Math.floor(safeInputBudget / 4);
  let tailStart = exchanges.length - 1;
  let tailTokens = latest.tokens;
  while (tailStart > 0) {
    const previous = exchanges[tailStart - 1];
    if (previous === undefined) break;
    const withPrevious = checkedAdd(tailTokens, previous.tokens, "Tail size");
    if (withPrevious > tailBudget) break;
    tailTokens = withPrevious;
    tailStart -= 1;
  }
  const perItemTokens = checkedNonNegativeInteger(
    input.summaryFraming.perItemTokens,
    "Summary framing per item",
  );
  const entryIds: Array<ContextEntryId> = [];
  let materialTokens = 0;
  let requestTokens = checkedNonNegativeInteger(
    input.summaryFraming.fixedTokens,
    "Summary framing",
  );
  let throughExchangeKey: string | undefined;
  const older = exchanges
    .slice(0, tailStart)
    .flatMap((exchange) => exchange.items.map((item) => ({ item, key: exchange.key })));
  for (const { item, key } of older) {
    if (!item.summarizable || item.entryId === undefined) continue;
    const withItem = checkedAdd(
      requestTokens,
      checkedAdd(item.tokens, perItemTokens, "Summary excerpt"),
      "Summary request",
    );
    if (withItem > safeInputBudget) break;
    entryIds.push(item.entryId);
    requestTokens = withItem;
    materialTokens = checkedAdd(materialTokens, item.tokens, "Summary material");
    if (item.kind === "message") throughExchangeKey = key;
  }
  return throughExchangeKey === undefined
    ? { kind: "nothing-to-compact" }
    : { kind: "summarize", entryIds, materialTokens, throughExchangeKey };
}

export interface SessionCompactionFacts {
  /** `host-policy` is the host acting on a rule the person set in Settings. */
  readonly principal: "local-window" | "host-policy" | "remote-device";
  readonly modeEnabled: boolean;
  /** Who owns the conversation, and so who alone can change what it sends. */
  readonly owner: "host" | "runtime";
  /** The runtime's own compaction, reported by its adapter. Ignored for the host. */
  readonly runtimeCompaction: "supported" | "unsupported" | "unavailable";
  /**
   * Whether a turn on the thread would be admitted, as far as the thread and
   * its Project decide it. A compaction refuses where the next turn would.
   */
  readonly turnAdmission:
    | "admitted"
    | "project-unavailable"
    | "model-options-unsupported"
    | "thread-paused"
    | "host-draining";
  readonly hasSession: boolean;
  readonly compactionRunning: boolean;
  readonly turnRunning: boolean;
  readonly providerAvailable: boolean;
  readonly spendCeilingReached: boolean;
  readonly somethingToCompact: boolean;
}

/**
 * Whether a thread can be compacted now. Permanent refusals come before
 * transient ones, so a window hides the action rather than offering a retry
 * that can never succeed.
 */
export function decideSessionCompaction(
  facts: SessionCompactionFacts,
): ContextCompactionAvailability {
  const refuse = (
    reason: Extract<ContextCompactionAvailability, { status: "refused" }>["reason"],
  ) => ({ status: "refused", reason }) as const;
  if (facts.principal === "remote-device") return refuse("remote-client");
  if (!facts.modeEnabled) return refuse("mode-disabled");
  if (facts.owner === "runtime") {
    if (facts.runtimeCompaction === "unsupported") return refuse("runtime-cannot-compact");
    if (facts.runtimeCompaction === "unavailable") return refuse("runtime-version-unsupported");
  }
  if (facts.turnAdmission !== "admitted") return refuse(facts.turnAdmission);
  if (!facts.hasSession) return refuse("no-session");
  if (facts.compactionRunning) return refuse("compaction-running");
  if (facts.turnRunning) return refuse("turn-running");
  if (!facts.providerAvailable) return refuse("provider-unavailable");
  if (facts.spendCeilingReached) return refuse("spend-ceiling-reached");
  if (!facts.somethingToCompact) return refuse("nothing-to-compact");
  return { status: "available" };
}

/**
 * How many points of the window a thread must fill beyond where a rule's last
 * attempt left it before the rule tries again. A summary that was not smaller,
 * a runtime that failed, or a compaction that freed little because the kept
 * tail alone passes the share would otherwise be paid for after every turn.
 */
export const WINDOW_FILL_RETRY_POINTS = 5;

export interface WindowFillFacts {
  /** The person's rule for this kind of thread; `null` means never. */
  readonly thresholdPercent: number | null;
  /** What the window held at the thread's latest report. */
  readonly tokens: number;
  /** The model's window; undefined when nothing has named one. */
  readonly contextWindow: number | undefined;
  /**
   * Where the thread's latest rule compaction left the window, in percent: the
   * fill after it for one that completed, the fill it started from for one
   * that failed. Absent when there is none, or a completed one gave no figure.
   */
  readonly previousAttempt?: { readonly leftPercent: number };
}

/**
 * Whether a rule the person set should compact the thread now, and the cause
 * the compaction records. A window nobody has named is never guessed at.
 */
export function decideWindowFillCompaction(
  facts: WindowFillFacts,
): ContextCompactionCause | undefined {
  const { thresholdPercent, tokens, contextWindow } = facts;
  if (thresholdPercent === null || contextWindow === undefined || contextWindow <= 0) {
    return undefined;
  }
  if (tokens * 100 < thresholdPercent * contextWindow) return undefined;
  const filledPercent = Math.min(100, Math.floor((tokens * 100) / contextWindow));
  const previous = facts.previousAttempt;
  if (previous !== undefined && filledPercent < previous.leftPercent + WINDOW_FILL_RETRY_POINTS) {
    return undefined;
  }
  return { kind: "window-fill", filledPercent, thresholdPercent };
}

/**
 * One item of the conversation a compaction reads, oldest first: an earlier
 * summary or a message, keyed by its source, with the text the summary would
 * read and whether it may be summarized (a pinned or excluded entry may not).
 */
export interface CompactionPrefixItem {
  readonly key: string;
  readonly content: string;
  readonly summarizable: boolean;
}

/**
 * Whether a summary prepared in the background still stands for the
 * conversation now. It covers a prefix, so the conversation must still begin
 * with exactly that prefix, item for item: a pin, an exclusion, an edit or a
 * rewind inside it means the summary would restate something the person
 * changed. What came after the prefix is free to grow.
 */
export function compactionPrefixHolds(
  summarizedPrefix: ReadonlyArray<CompactionPrefixItem>,
  current: ReadonlyArray<CompactionPrefixItem>,
): boolean {
  if (current.length < summarizedPrefix.length) return false;
  return summarizedPrefix.every((prepared, index) => {
    const now = current[index];
    return (
      now !== undefined &&
      now.key === prepared.key &&
      now.content === prepared.content &&
      now.summarizable === prepared.summarizable
    );
  });
}

/**
 * How far toward its compaction point a harness request must reach before a
 * summary is prepared in the background, in percent of the point. Early
 * enough that a long step usually finishes it before the point; late enough
 * that a turn which never reaches the point rarely pays for one.
 */
export const BACKGROUND_PREPARATION_PERCENT = 65;

/**
 * Whether a request this large should start a background summary. One that
 * went unused since the conversation's latest compaction (it was discarded,
 * or the turn ended before it was ready) stops further ones until the next
 * compaction: the person pays for at most one unused summary per window
 * crossing, as the turn-end rule would spend one.
 */
export function preparesInBackground(facts: {
  readonly requestTokens: number;
  readonly pointTokens: number;
  readonly unusedSinceCompaction: boolean;
}): boolean {
  if (facts.pointTokens <= 0 || facts.unusedSinceCompaction) return false;
  return facts.requestTokens * 100 >= facts.pointTokens * BACKGROUND_PREPARATION_PERCENT;
}

/**
 * The least a window must hold before the idle rule compacts it. Below this
 * the next turn re-reads little, so the compaction's own full read of the
 * window would cost more than it saves.
 */
export const IDLE_COMPACTION_MIN_TOKENS = 20_000;

/**
 * The rule for a Claude Code thread whose prompt cache has probably expired.
 * A record written before the choice existed keeps its meaning: the older
 * "Before cache expiry" switch on stays that rule, and anything else takes
 * the default, which offers to compact when the person returns.
 */
export function resolveClaudeQuietCompaction(settings: {
  readonly claudeQuietCompaction?: ClaudeQuietCompaction | undefined;
  readonly claudeCacheCompaction?: boolean | undefined;
}): ClaudeQuietCompaction {
  if (settings.claudeQuietCompaction !== undefined) return settings.claudeQuietCompaction;
  return settings.claudeCacheCompaction === true ? "before-cache-expiry" : "when-you-return";
}

/** Every compaction rule as one provider account follows it. */
export interface EffectiveCompactionRules {
  readonly autoCompactOctantWindowPercent: number | null;
  readonly autoCompactRuntimeWindowPercent: number | null;
  readonly autoCompactIdleMinutes: number | null;
  readonly claudeQuietCompaction: ClaudeQuietCompaction;
  readonly autoCompactLimitPercent: number | null;
  readonly backgroundCompaction: boolean;
  readonly claudeScheduleCompaction: boolean;
}

/**
 * The compaction rules a thread on this provider account follows: the
 * account's own choice where it made one, and the host-wide setting for every
 * rule it left at "Use default" (maintainer decision, 2026-12-14). With no
 * account, or a record from before account choices existed, every rule is
 * the host-wide one, read as `resolveClaudeQuietCompaction` reads it.
 */
export function resolveAccountCompactionRules(
  settings: {
    readonly autoCompactOctantWindowPercent: number | null;
    readonly autoCompactRuntimeWindowPercent: number | null;
    readonly autoCompactIdleMinutes: number | null;
    readonly autoCompactLimitPercent: number | null;
    readonly claudeQuietCompaction?: ClaudeQuietCompaction | undefined;
    readonly claudeCacheCompaction?: boolean | undefined;
    readonly claudeScheduleCompaction?: boolean | undefined;
    readonly backgroundCompaction?: boolean | undefined;
    readonly accountCompaction?:
      | { readonly [instance: string]: AccountCompactionRules | undefined }
      | undefined;
  },
  providerInstanceId: ProviderInstanceId | undefined,
): EffectiveCompactionRules {
  const own =
    providerInstanceId === undefined
      ? undefined
      : settings.accountCompaction?.[String(providerInstanceId)];
  return {
    autoCompactOctantWindowPercent:
      own?.autoCompactOctantWindowPercent !== undefined
        ? own.autoCompactOctantWindowPercent
        : settings.autoCompactOctantWindowPercent,
    autoCompactRuntimeWindowPercent:
      own?.autoCompactRuntimeWindowPercent !== undefined
        ? own.autoCompactRuntimeWindowPercent
        : settings.autoCompactRuntimeWindowPercent,
    autoCompactIdleMinutes:
      own?.autoCompactIdleMinutes !== undefined
        ? own.autoCompactIdleMinutes
        : settings.autoCompactIdleMinutes,
    claudeQuietCompaction: own?.claudeQuietCompaction ?? resolveClaudeQuietCompaction(settings),
    autoCompactLimitPercent:
      own?.autoCompactLimitPercent !== undefined
        ? own.autoCompactLimitPercent
        : settings.autoCompactLimitPercent,
    backgroundCompaction: own?.backgroundCompaction ?? settings.backgroundCompaction === true,
    claudeScheduleCompaction:
      own?.claudeScheduleCompaction ?? settings.claudeScheduleCompaction === true,
  };
}

/** The most a thread must hold before the return offer, whatever its window. */
export const RETURN_COMPACTION_MAX_THRESHOLD_TOKENS = 150_000;

export interface ReturnCompactionFacts {
  /** The person's resolved rule (`resolveClaudeQuietCompaction`). */
  readonly rule: ClaudeQuietCompaction;
  /**
   * When the thread's prompt cache is estimated to expire, in epoch
   * milliseconds: the end of its last turn plus the account's cache time.
   * Undefined when that turn reported no cache use, so no deadline is known.
   */
  readonly cacheExpiresAt: number | undefined;
  readonly now: number;
  /** A compaction ran, or is running, since the thread's last turn ended. */
  readonly compactedSinceLastTurn: boolean;
  /** Whether a runtime keeps the thread's session, so compacting it is the runtime's. */
  readonly runtimeKeepsSession: boolean;
  /** What the window held at the thread's latest report. */
  readonly tokens: number;
  /** The model's window, when known. */
  readonly contextWindow: number | undefined;
}

export type ReturnCompactionOffer =
  /** The cache has probably expired: offer to compact before the person's next message. */
  | { readonly kind: "offer"; readonly cacheExpiresAt: number }
  /** Everything holds but the deadline, which is still ahead. */
  | { readonly kind: "later"; readonly cacheExpiresAt: number };

/**
 * The fewest tokens a thread must hold for the return offer: the smaller of
 * 150,000 and half the model's window, and never under the idle rule's floor.
 * Below it, the next turn's cache miss costs less than the compaction's own
 * read of the window.
 */
export function returnCompactionMinTokens(contextWindow: number | undefined): number {
  const half =
    contextWindow === undefined ? RETURN_COMPACTION_MAX_THRESHOLD_TOKENS : contextWindow / 2;
  return Math.max(
    IDLE_COMPACTION_MIN_TOKENS,
    Math.min(RETURN_COMPACTION_MAX_THRESHOLD_TOKENS, Math.floor(half)),
  );
}

/**
 * Whether to offer, when the person comes back to a thread, to compact it
 * before their message. Only a thread whose prompt cache deadline Octant
 * estimated qualifies; a compaction since its last turn, a small window, or
 * a runtime that does not keep the session rule it out.
 */
export function decideReturnCompactionOffer(
  facts: ReturnCompactionFacts,
): ReturnCompactionOffer | undefined {
  const { cacheExpiresAt } = facts;
  if (
    facts.rule !== "when-you-return" ||
    cacheExpiresAt === undefined ||
    !Number.isFinite(cacheExpiresAt) ||
    facts.compactedSinceLastTurn ||
    !facts.runtimeKeepsSession ||
    facts.tokens < returnCompactionMinTokens(facts.contextWindow)
  )
    return undefined;
  return facts.now >= cacheExpiresAt
    ? { kind: "offer", cacheExpiresAt }
    : { kind: "later", cacheExpiresAt };
}

export interface IdleFacts {
  /** The person's rule, in minutes; `null` means never. */
  readonly thresholdMinutes: number | null;
  /** When the thread's last turn ended, and now, in epoch milliseconds. */
  readonly lastTurnEndedAt: number;
  readonly now: number;
  /** What the window held at the thread's latest report. */
  readonly tokens: number;
}

/** Whether the thread has been quiet long enough, and holds enough, to compact. */
export function decideIdleCompaction(facts: IdleFacts): ContextCompactionCause | undefined {
  const { thresholdMinutes, lastTurnEndedAt, now, tokens } = facts;
  if (thresholdMinutes === null) return undefined;
  const idleMinutes = Math.floor((now - lastTurnEndedAt) / 60_000);
  if (idleMinutes < thresholdMinutes || tokens < IDLE_COMPACTION_MIN_TOKENS) return undefined;
  return { kind: "idle", idleMinutes, thresholdMinutes };
}

export interface AccountWindowFacts {
  readonly window: string;
  readonly status: "allowed" | "warning" | "exhausted";
  /** Share used, 0 to 1, when the provider reports one. */
  readonly utilization?: number | undefined;
  readonly resetsAt?: string | undefined;
}

export interface LimitFacts {
  /** The person's rule, in percent; `null` means never. */
  readonly thresholdPercent: number | null;
  /** The account windows the thread's provider instance last reported. */
  readonly windows: ReadonlyArray<AccountWindowFacts>;
  /** Epoch milliseconds. */
  readonly now: number;
}

/**
 * Whether the thread's provider is close enough to an account limit to
 * compact the thread and ready it to move, the cause it records, and the
 * crossing it answers: one window's period, named by when it resets. The same
 * crossing seen again is the same compaction, so a thread is compacted once
 * per limit period, not once per turn. A window that names no reset, or has
 * already reset, cannot tell one period from the next and is passed over.
 */
export function decideLimitCompaction(
  facts: LimitFacts,
): { readonly cause: ContextCompactionCause; readonly crossing: string } | undefined {
  const { thresholdPercent, windows, now } = facts;
  if (thresholdPercent === null) return undefined;
  let chosen: { readonly window: AccountWindowFacts; readonly usedPercent: number } | undefined;
  for (const window of windows) {
    if (window.resetsAt === undefined || !(Date.parse(window.resetsAt) > now)) continue;
    const used =
      window.utilization !== undefined
        ? // 0.58 × 100 is 57.999…; the nudge keeps a reported 58% at 58.
          Math.floor(window.utilization * 100 + 1e-9)
        : window.status === "exhausted"
          ? 100
          : undefined;
    if (used === undefined || used < thresholdPercent) continue;
    if (chosen === undefined || used > chosen.usedPercent) chosen = { window, usedPercent: used };
  }
  if (chosen === undefined) return undefined;
  return {
    cause: {
      kind: "limit-near",
      window: chosen.window.window,
      usedPercent: Math.min(100, chosen.usedPercent),
      thresholdPercent,
    },
    crossing: `${chosen.window.window}:${String(chosen.window.resetsAt)}`,
  };
}
