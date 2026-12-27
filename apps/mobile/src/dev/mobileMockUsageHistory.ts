import type {
  LocalUsageHistoryCostTotals,
  LocalUsageHistoryDay,
  LocalUsageHistoryGroup,
  LocalUsageHistoryResponse,
  LocalUsageHistoryTokenTotals,
} from "@octant/contracts";
import { usageCalendarDays } from "@octant/domain/usage-history-presentation";

/** How much each sample model is used on a full day, and what a million tokens of it cost. */
const MODELS = [
  { provider: "claude-code", id: "claude-opus-4-6", tokens: 9_400_000, usd: 1.32, sessions: 6 },
  { provider: "claude-code", id: "claude-haiku-4-5", tokens: 2_100_000, usd: 0.21, sessions: 3 },
  { provider: "codex", id: "gpt-5.2-codex", tokens: 6_200_000, usd: 0.88, sessions: 4 },
  { provider: "opencode", id: "qwen3-coder", tokens: 1_700_000, usd: undefined, sessions: 2 },
] as const;

type SampleModel = (typeof MODELS)[number];

/** A quiet weekend, a busy midweek, and the odd day with nothing at all. */
function share(day: string, model: number): number {
  const at = Date.parse(`${day}T12:00:00Z`);
  const number = Math.floor(at / 86_400_000);
  const weekday = new Date(at).getUTCDay();
  if (weekday === 0 || number % 11 === 3) return 0;
  // The third provider was only taken up lately, and not every day.
  if (model === 3 && number % 3 !== 0) return 0;
  const swing = ((number * 37 + model * 53) % 61) / 61;
  return (weekday === 6 ? 0.25 : 0.55) + swing * 0.75;
}

interface Use {
  readonly model: SampleModel;
  readonly tokens: number;
  readonly sessions: number;
}

function totalsOf(uses: ReadonlyArray<Use>): LocalUsageHistoryTokenTotals {
  const totalTokens = uses.reduce((sum, use) => sum + use.tokens, 0);
  const outputTokens = Math.round(totalTokens * 0.04);
  const inputTokens = totalTokens - outputTokens;
  const cacheReadInputTokens = Math.round(inputTokens * 0.83);
  const cacheWriteInputTokens = Math.round(inputTokens * 0.06);
  const sessionCount = uses.reduce((sum, use) => sum + use.sessions, 0);
  const requestCount = sessionCount * 14;
  const measured = { measured: requestCount, total: requestCount };
  return {
    inputTokens,
    totalTokens,
    outputTokens,
    uncachedInputTokens: inputTokens - cacheReadInputTokens - cacheWriteInputTokens,
    cacheReadInputTokens,
    cacheWriteInputTokens,
    requestCount,
    sessionCount,
    componentCoverage: {
      uncachedInput: measured,
      cacheRead: measured,
      cacheWrite: measured,
      reasoning: { measured: 0, total: requestCount },
    },
  };
}

function costOf(uses: ReadonlyArray<Use>): LocalUsageHistoryCostTotals {
  const priced = uses.filter((use) => use.model.usd !== undefined);
  const count = (list: ReadonlyArray<Use>) => list.reduce((sum, use) => sum + use.sessions * 14, 0);
  const estimate = priced.reduce(
    (sum, use) => sum + (use.tokens / 1_000_000) * (use.model.usd ?? 0),
    0,
  );
  // Only one of the sample providers writes down what it charged.
  const recorded = priced.filter((use) => use.model.provider === "claude-code");
  return {
    ...(priced.length === 0 ? {} : { apiEstimateUsd: estimate }),
    ...(recorded.length === 0
      ? {}
      : {
          providerRecordedUsd: recorded.reduce(
            (sum, use) => sum + (use.tokens / 1_000_000) * (use.model.usd ?? 0) * 0.94,
            0,
          ),
        }),
    pricedRecordCount: count(priced),
    unpricedRecordCount: count(uses) - count(priced),
    apiEstimateRecordCount: count(priced),
    providerRecordedRecordCount: count(recorded),
    cacheSavingsUsd: estimate * 3.1,
    cacheSavingsRecordCount: count(priced),
    pricingReferences: [{ revision: "2026-12-01", source: "https://prices.example.com/models" }],
  };
}

/** The sample computer's provider history for the period asked for. */
export function sampleUsageHistory(
  request: { readonly from: string; readonly to: string; readonly timeZone: string },
  read: { readonly fromLastRead: boolean; readonly hasMore: boolean; readonly at: string },
): unknown {
  const byDay = usageCalendarDays(request).map((day) => ({
    day,
    uses: MODELS.flatMap((model, index): ReadonlyArray<Use> => {
      const part = share(day, index);
      return part === 0
        ? []
        : [
            {
              model,
              tokens: Math.round(model.tokens * part),
              sessions: Math.max(1, Math.round(model.sessions * part)),
            },
          ];
    }),
  }));
  const uses = byDay.flatMap((day) => day.uses);
  const group = (key: string, providerKey: string, own: ReadonlyArray<Use>) => ({
    key,
    label: key,
    providerKey,
    totals: totalsOf(own),
    cost: costOf(own),
  });
  const providers = [...new Set(MODELS.map((model) => model.provider))];
  const coverage = providers.map((sourceKind) => ({
    sourceKind,
    sourceInstallationId: `${sourceKind}-sample`,
    status: sourceKind === "opencode" ? "partial" : "ready",
    scannedFileCount: 42,
    acceptedRecordCount: 900,
    omittedRecordCount: sourceKind === "opencode" ? 6 : 0,
    truncated: false,
    hasMore: read.hasMore && sourceKind === "claude-code",
    detail:
      sourceKind === "opencode"
        ? "6 records had no readable time and were left out."
        : "The whole period was read.",
  }));
  return {
    source: "local-provider-history",
    from: request.from,
    to: request.to,
    timeZone: request.timeZone,
    queryAt: read.at,
    ...(read.fromLastRead ? { fromLastRead: true } : {}),
    totals: totalsOf(uses),
    cost: costOf(uses),
    providers: providers
      .map((key) =>
        group(
          key,
          key,
          uses.filter((use) => use.model.provider === key),
        ),
      )
      .filter((entry) => entry.totals.requestCount > 0),
    models: MODELS.map((model) =>
      group(
        model.id,
        model.provider,
        uses.filter((use) => use.model.id === model.id),
      ),
    ).filter((entry) => entry.totals.requestCount > 0),
    days: byDay.flatMap(({ day, uses: own }) =>
      providers.flatMap((providerKey) => {
        const part = own.filter((use) => use.model.provider === providerKey);
        return part.length === 0
          ? []
          : [{ day, providerKey, totals: totalsOf(part), cost: costOf(part) }];
      }),
    ),
    dailyTotals: byDay
      .filter(({ uses: own }) => own.length > 0)
      .map(({ day, uses: own }) => ({
        day,
        providerKey: "all",
        totals: totalsOf(own),
        cost: costOf(own),
      })),
    coverage,
  } satisfies Record<keyof Omit<LocalUsageHistoryResponse, "fromLastRead">, unknown> & {
    readonly providers: ReadonlyArray<LocalUsageHistoryGroup>;
    readonly models: ReadonlyArray<LocalUsageHistoryGroup>;
    readonly days: ReadonlyArray<LocalUsageHistoryDay>;
  };
}

/**
 * The sample computer answers as a real one does on opening: its last reading
 * first, then an import that takes a few steps, then the finished period.
 */
export function createMockUsageHistory(now: () => string) {
  let step = 0;
  return (body: string): unknown => {
    const request = JSON.parse(body) as {
      readonly from: string;
      readonly to: string;
      readonly timeZone: string;
      readonly preferLastRead?: boolean;
    };
    step = request.preferLastRead === true ? 0 : step + 1;
    return sampleUsageHistory(request, {
      fromLastRead: step === 0,
      hasMore: step > 0 && step < 3,
      at: now(),
    });
  };
}
