import { useMemo, useState, type ReactNode } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import type { LocalUsageHistoryGroup, LocalUsageHistoryResponse } from "@octant/contracts";
import { readableModelId } from "@octant/domain/readable-model-id";
import {
  availableCostBasis,
  compactTokenCount,
  formatUsageDay,
  hasUsageHistorySource,
  inputCacheHitRate,
  rankedUsageModels,
  usageDayStacks,
  usageDollars,
  usageHistoryProviderName,
  usageHistoryReadState,
  usageMetricValue,
  usageShareOf,
  USAGE_HISTORY_RANGES,
  type UsageHistoryCostBasis,
  type UsageHistoryMetric,
  type UsageHistoryRange,
} from "@octant/domain/usage-history-presentation";
import { radii, space, typography, useTheme } from "../../design-system";
import { STAGE_COLUMN_WIDTH } from "../navigation/columns";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { useMobileSession } from "../session/MobileSessionContext";
import { EmptyPlace } from "../ui/EmptyPlace";
import { ChoicePill } from "../ui/ChoicePill";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { SegmentedControl } from "../ui/SegmentedControl";
import { Text } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { UsageHistoryChart } from "./UsageHistoryChart";
import { USAGE_HISTORY_COPY as COPY } from "./usageHistoryCopy";
import { usageSeriesColors, usageSeriesOrder } from "./usageSeries";
import { useUsageHistory } from "./useUsageHistory";
import { spokenLanguage, spokenLocale, tShared } from "../language/translate";

/** The rows a breakdown opens with; the rest wait behind Show all. */
const FIRST_ROWS = 8;

const PERIODS = USAGE_HISTORY_RANGES.map(({ value }) => ({
  id: value,
  label: COPY.periods[value],
}));

function percent(share: number): string {
  return new Intl.NumberFormat(spokenLanguage(), {
    style: "percent",
    maximumFractionDigits: 1,
  }).format(share);
}

/** One computer's cost or tokens over a period, from its providers' own local history. */
export function UsageHistory(props: {
  readonly metric: UsageHistoryMetric;
  /** Reads again when it changes: the page's pull to refresh. */
  readonly refreshes: number;
}) {
  const { hosts, health, placementHostId, transportForHost } = useMobileSession();
  const [range, setRange] = useState<UsageHistoryRange>("30d");
  const [chosenHostId, setChosenHostId] = useState<string>();
  const [again, setAgain] = useState(0);
  const { colors } = useTheme();
  // The person's choice, then where new threads go, then a computer that answers.
  const host =
    hosts.find((entry) => entry.hostId === chosenHostId) ??
    hosts.find((entry) => entry.hostId === placementHostId) ??
    hosts.find(
      (entry) => health.find((state) => state.hostId === entry.hostId)?.kind === "ready",
    ) ??
    hosts[0];
  const { reading, failure } = useUsageHistory({
    transport: host === undefined ? undefined : transportForHost(host.hostId),
    range,
    revision: props.refreshes + again,
  });
  if (host === undefined) {
    return (
      <View testID="mobile-usage-history-no-computer">
        <EmptyPlace icon="speedometer-outline" text={COPY.noComputer} />
      </View>
    );
  }
  const state = usageHistoryReadState(reading);
  const busy = reading === undefined || reading.busy;
  const data = reading?.data;
  const status = COPY.readStates[state];
  return (
    <View testID="mobile-usage-history">
      <View style={styles.pills}>
        {hosts.length < 2 ? null : (
          <ChoicePill
            onSelect={setChosenHostId}
            options={hosts.map((entry) => ({ id: entry.hostId, label: entry.label }))}
            selected={host.hostId}
            testID="mobile-usage-history-computer"
            title={COPY.computer}
          />
        )}
        <ChoicePill
          onSelect={setRange}
          options={PERIODS}
          selected={range}
          testID="mobile-usage-history-period"
          title={COPY.period}
        />
      </View>
      {status === "" ? null : (
        <View style={styles.status}>
          {busy ? <ActivityIndicator color={colors.textSecondary} size="small" /> : null}
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.statusText, { color: colors.textSecondary }]}
            testID="mobile-usage-history-status"
          >
            {status}
          </Text>
        </View>
      )}
      {state === "paused" ? (
        <View style={styles.statusAction}>
          <ToolButton
            label={COPY.keepReading}
            onPress={() => setAgain((value) => value + 1)}
            testID="mobile-usage-history-keep-reading"
          />
        </View>
      ) : null}
      {data === undefined ? (
        state === "unreadable" ? (
          <ListSection testID="mobile-usage-history-failed">
            <ListNote last text={COPY.failures[failure ?? "failed"]} />
            {failure === "refused" || failure === "outdated" ? null : (
              <View style={styles.sectionAction}>
                <ToolButton
                  label={COPY.tryAgain}
                  onPress={() => setAgain((value) => value + 1)}
                  testID="mobile-usage-history-try-again"
                />
              </View>
            )}
          </ListSection>
        ) : null
      ) : (
        <HistoryFigures
          busy={busy}
          computer={host.label}
          data={data}
          // A day chosen in one view of the history is not a day of the next.
          key={`${host.hostId}/${range}`}
          metric={props.metric}
        />
      )}
    </View>
  );
}

function HistoryFigures(props: {
  readonly data: LocalUsageHistoryResponse;
  readonly metric: UsageHistoryMetric;
  readonly busy: boolean;
  readonly computer: string;
}) {
  const { data, metric, busy } = props;
  const [chosenBasis, setChosenBasis] = useState<UsageHistoryCostBasis>("apiEstimateUsd");
  const basis = availableCostBasis(data.cost, chosenBasis);
  const empty = !busy && data.totals.requestCount === 0;
  const complete =
    data.coverage.length > 0 &&
    data.coverage.every((source) => source.status === "ready" && !source.hasMore);
  return (
    <>
      {empty ? (
        <ListSection testID="mobile-usage-history-empty" title={COPY.overview}>
          <ListNote
            last
            text={`${complete ? COPY.noUsage : COPY.noReports} ${data.coverage.length === 0 ? COPY.noUsageNoSource : COPY.noUsageLonger}`}
          />
        </ListSection>
      ) : (
        <>
          <Overview
            basis={basis}
            busy={busy}
            computer={props.computer}
            data={data}
            metric={metric}
            onBasis={setChosenBasis}
          />
          <Totals data={data} />
          <Breakdown basis={basis} data={data} metric={metric} />
        </>
      )}
      <Coverage data={data} />
    </>
  );
}

function figure(value: number | undefined, metric: UsageHistoryMetric): string {
  return value === undefined
    ? "—"
    : metric === "tokens"
      ? compactTokenCount(value)
      : usageDollars(value);
}

function Overview(props: {
  readonly data: LocalUsageHistoryResponse;
  readonly metric: UsageHistoryMetric;
  readonly basis: UsageHistoryCostBasis;
  readonly busy: boolean;
  readonly computer: string;
  readonly onBasis: (basis: UsageHistoryCostBasis) => void;
}) {
  const { data, metric, basis, busy } = props;
  const { accentStyle, colors, scheme } = useTheme();
  const [selectedDay, setSelectedDay] = useState<string>();
  const order = useMemo(
    () => usageSeriesOrder(data.providers.map((provider) => provider.key)),
    [data.providers],
  );
  const stacks = useMemo(
    () => usageDayStacks(data, metric, basis, order),
    [basis, data, metric, order],
  );
  const series = useMemo(
    () =>
      usageSeriesColors(order, {
        scheme,
        mono: accentStyle === "mono",
        ink: colors.textStrong,
        quiet: colors.textTertiary,
        surface: colors.surfaceElevatedSolid,
      }),
    [accentStyle, colors, order, scheme],
  );
  const day = stacks.find((stack) => stack.day === selectedDay);
  const total = hasUsageHistorySource(data)
    ? metric === "tokens"
      ? data.totals.totalTokens
      : data.cost[basis]
    : undefined;
  const reported = stacks.filter((stack) => stack.reported);
  const rows = order.flatMap((key) => {
    const provider = data.providers.find((entry) => entry.key === key);
    if (provider === undefined) return [];
    const name = formatScreenshotSafeLabel(usageHistoryProviderName(key, provider.label));
    const part = day?.parts.find((entry) => entry.providerKey === key);
    return [
      {
        key,
        name,
        value:
          day === undefined
            ? figure(usageMetricValue(provider, metric, basis), metric)
            : part?.reported !== true
              ? COPY.noReport
              : part.value === undefined
                ? COPY.noFigure
                : figure(part.value, metric),
        detail: providerDetail(provider, metric, basis, total),
      },
    ];
  });
  const headline =
    day === undefined
      ? total === undefined
        ? undefined
        : figure(total, metric)
      : !day.reported
        ? COPY.noReport
        : day.total === undefined
          ? COPY.noFigure
          : figure(day.total, metric);
  const measure =
    metric === "tokens"
      ? COPY.processedTokens
      : basis === "apiEstimateUsd"
        ? COPY.apiEstimate
        : COPY.recordedCost;
  const sessions =
    busy && data.fromLastRead !== true
      ? COPY.sessionsSoFar(data.totals.sessionCount)
      : COPY.sessions(data.totals.sessionCount);
  const known = stacks.some((stack) => stack.total !== undefined);
  const priced =
    data.cost[
      basis === "apiEstimateUsd" ? "apiEstimateRecordCount" : "providerRecordedRecordCount"
    ];
  const notes =
    metric === "tokens"
      ? [COPY.about(props.computer)]
      : [
          ...(priced === undefined ? [] : [COPY.priced(priced, data.totals.requestCount)]),
          ...(data.cost.unpricedRecordCount > 0
            ? [COPY.unpriced(data.cost.unpricedRecordCount)]
            : []),
          COPY.costNote,
          COPY.about(props.computer),
        ];
  const spoken =
    day === undefined
      ? `${COPY.chartWholePeriod}: ${headline ?? COPY.noFigure}`
      : `${formatUsageDay(day.day, spokenLocale())}: ${headline ?? COPY.noFigure}. ${rows
          .map((row) => `${row.name} ${row.value}`)
          .join(", ")}`;
  return (
    <ListSection
      footer={
        day === undefined || metric === "tokens"
          ? notes.join(" ")
          : `${COPY.chartWholePeriod} · ${notes.join(" ")}`
      }
      testID="mobile-usage-history-overview"
      title={COPY.overview}
    >
      <View style={styles.card}>
        <View style={styles.headRow}>
          <View style={styles.head}>
            {headline === undefined ? null : (
              <Text
                style={[styles.headline, { color: colors.textStrong }]}
                testID="mobile-usage-history-headline"
              >
                {headline}
              </Text>
            )}
            <Text style={[styles.detail, { color: colors.textSecondary }]}>
              {day === undefined
                ? `${sessions} · ${measure}`
                : `${formatUsageDay(day.day, spokenLocale())} · ${measure}`}
            </Text>
          </View>
          {day === undefined ? null : (
            <ToolButton
              label={COPY.chartWholePeriod}
              onPress={() => setSelectedDay(undefined)}
              testID="mobile-usage-history-whole-period"
              tonal
            />
          )}
        </View>
        <View style={styles.key} testID="mobile-usage-history-key">
          <Text
            style={[styles.caption, { color: colors.textSecondary }]}
            testID="mobile-usage-history-days"
          >
            {COPY.daysReported(reported.length, stacks.length)}
          </Text>
          {known
            ? rows.map((row) => (
                <View key={row.key} style={styles.keyItem}>
                  <View style={[styles.keySwatch, { backgroundColor: series.get(row.key) }]} />
                  <Text style={[styles.caption, { color: colors.textPrimary, flexShrink: 1 }]}>
                    {row.name}
                  </Text>
                </View>
              ))
            : null}
          {known && reported.length < stacks.length ? (
            <View style={styles.keyItem}>
              <View style={[styles.keyMissing, { backgroundColor: colors.textTertiary }]} />
              <Text style={[styles.caption, { color: colors.textSecondary }]}>{COPY.noReport}</Text>
            </View>
          ) : null}
        </View>
        {metric === "cost" &&
        data.cost.apiEstimateUsd !== undefined &&
        data.cost.providerRecordedUsd !== undefined ? (
          <View accessibilityLabel={COPY.costSource}>
            <SegmentedControl<UsageHistoryCostBasis>
              onSelect={props.onBasis}
              options={[
                { id: "apiEstimateUsd", label: COPY.costSourceEstimate },
                { id: "providerRecordedUsd", label: COPY.costSourceRecorded },
              ]}
              selected={basis}
              testID="mobile-usage-history-cost-source"
            />
          </View>
        ) : null}
        <View style={styles.chart}>
          <View style={styles.key}>
            <Text style={[styles.chartTitle, { color: colors.textPrimary }]}>
              {metric === "tokens" ? COPY.dailyTokens : COPY.dailyCost}
            </Text>
            {known ? (
              <Text style={[styles.caption, { color: colors.textSecondary }]}>
                {COPY.chartHint}
              </Text>
            ) : null}
          </View>
          {known ? (
            <UsageHistoryChart
              colors={series}
              metric={metric}
              onSelectDay={setSelectedDay}
              selectedDay={day?.day}
              spoken={spoken}
              stacks={stacks}
            />
          ) : (
            <Text style={[styles.detail, styles.noChart, { color: colors.textSecondary }]}>
              {metric === "cost" ? COPY.noPricedActivity : COPY.noRecordedActivity}
            </Text>
          )}
        </View>
      </View>
      {rows.map((row) => (
        <View
          accessible
          accessibilityLabel={
            day === undefined
              ? `${row.name}, ${row.value}, ${tShared(row.detail)}`
              : `${row.name}, ${row.value}`
          }
          key={row.key}
          style={[styles.provider, { borderTopColor: colors.hairline }]}
          testID={`mobile-usage-history-provider-${row.key}`}
        >
          <View style={[styles.swatch, { backgroundColor: series.get(row.key) }]} />
          <View style={styles.providerText}>
            <Text style={[styles.providerName, { color: colors.textPrimary }]}>{row.name}</Text>
            {/* Kept while a day is read, or the rows would jump under the finger. */}
            <Text style={[styles.caption, { color: colors.textSecondary }]}>
              {day === undefined ? tShared(row.detail) : formatUsageDay(day.day, spokenLocale())}
            </Text>
          </View>
          <Text style={[styles.providerValue, { color: colors.textPrimary }]}>{row.value}</Text>
        </View>
      ))}
    </ListSection>
  );
}

/** "63% of cost · 5.2M tokens · 12 sessions": the share, then what the figure does not say. */
function providerDetail(
  row: LocalUsageHistoryGroup,
  metric: UsageHistoryMetric,
  basis: UsageHistoryCostBasis,
  total: number | undefined,
): string {
  const share = usageShareOf(usageMetricValue(row, metric, basis), total);
  const cost = row.cost[basis];
  return [
    share === undefined ? COPY.shareUnavailable : COPY.share(Math.round(share * 100), metric),
    ...(metric === "cost"
      ? [COPY.tokens(compactTokenCount(row.totals.totalTokens))]
      : cost === undefined
        ? []
        : [usageDollars(cost)]),
    COPY.sessions(row.totals.sessionCount),
  ].join(" · ");
}

function Totals(props: { readonly data: LocalUsageHistoryResponse }) {
  const { totals, cost } = props.data;
  const { colors } = useTheme();
  const { componentCoverage: measured } = totals;
  const hitRate = inputCacheHitRate(totals);
  const partly = (part: { readonly measured: number; readonly total: number }) =>
    part.measured < part.total ? COPY.measured(part.measured, part.total) : undefined;
  const savingsMeasured = partly({
    measured: cost.cacheSavingsRecordCount ?? 0,
    total: totals.requestCount,
  });
  const tokens = (value: number | undefined) =>
    value === undefined ? undefined : compactTokenCount(value);
  // A figure nobody measured is left out, not named as missing.
  const rows = [
    { label: COPY.totalProcessed, value: tokens(totals.totalTokens), detail: undefined },
    {
      label: COPY.totalCached,
      value: tokens(totals.cacheReadInputTokens),
      detail: partly(measured.cacheRead),
    },
    {
      label: COPY.totalUncached,
      value: tokens(totals.uncachedInputTokens),
      detail: partly(measured.uncachedInput),
    },
    { label: COPY.totalOutput, value: tokens(totals.outputTokens), detail: undefined },
    {
      label: COPY.totalHitRate,
      value: hitRate === undefined ? undefined : percent(hitRate),
      detail: COPY.totalHitRateDetail,
    },
    {
      label: COPY.totalSavings,
      value: cost.cacheSavingsUsd === undefined ? undefined : usageDollars(cost.cacheSavingsUsd),
      detail:
        savingsMeasured === undefined
          ? COPY.totalSavingsDetail
          : `${COPY.totalSavingsDetail} · ${savingsMeasured}`,
    },
  ].filter((row) => row.value !== undefined);
  return (
    <ListSection
      testID="mobile-usage-history-totals"
      title={`${COPY.totals} · ${COPY.chartWholePeriod}`}
    >
      {rows.map((row, index) => (
        <ListRow
          detail={tShared(row.detail)}
          detailLines={2}
          key={row.label}
          label={row.label}
          last={index === rows.length - 1}
          value={row.value}
          valueTone={colors.textPrimary}
        />
      ))}
    </ListSection>
  );
}

function Breakdown(props: {
  readonly data: LocalUsageHistoryResponse;
  readonly metric: UsageHistoryMetric;
  readonly basis: UsageHistoryCostBasis;
}) {
  const { data, metric, basis } = props;
  const { colors } = useTheme();
  const [by, setBy] = useState<"model" | "day">("model");
  const [all, setAll] = useState(false);
  const total = metric === "tokens" ? data.totals.totalTokens : data.cost[basis];
  const rows = useMemo(() => {
    const describe = (
      row: Pick<LocalUsageHistoryGroup, "totals" | "cost">,
      provider: string | undefined,
    ) => {
      const value = usageMetricValue(row, metric, basis);
      const share = usageShareOf(value, total);
      const cost = row.cost[basis];
      return {
        value: figure(value, metric),
        detail: [
          ...(provider === undefined ? [] : [provider]),
          ...(share === undefined ? [] : [percent(share)]),
          ...(metric === "cost"
            ? [COPY.tokens(compactTokenCount(row.totals.totalTokens))]
            : cost === undefined
              ? []
              : [usageDollars(cost)]),
        ].join(" · "),
      };
    };
    return by === "model"
      ? rankedUsageModels(data.models, metric, basis).map((row) => ({
          key: `${row.providerKey}/${row.key}`,
          label: formatScreenshotSafeLabel(readableModelId(row.label)),
          ...describe(row, usageHistoryProviderName(row.providerKey)),
        }))
      : // The newest day first: on a phone the last days are what a person opens this for.
        [...data.dailyTotals].reverse().map((row) => ({
          key: row.day,
          label: formatUsageDay(row.day, spokenLocale()),
          ...describe(row, undefined),
        }));
  }, [basis, by, data, metric, total]);
  const shown = all ? rows : rows.slice(0, FIRST_ROWS);
  const more = rows.length > FIRST_ROWS;
  return (
    <ListSection
      testID="mobile-usage-history-breakdown"
      title={`${COPY.breakdown} · ${COPY.chartWholePeriod}`}
    >
      <View style={styles.sectionHead}>
        <SegmentedControl<"model" | "day">
          onSelect={(next) => {
            setBy(next);
            setAll(false);
          }}
          options={[
            { id: "model", label: COPY.breakdownModel },
            { id: "day", label: COPY.breakdownDay },
          ]}
          selected={by}
          testID="mobile-usage-history-breakdown-by"
        />
      </View>
      {shown.map((row, index) => (
        <ListRow
          detail={tShared(row.detail)}
          key={row.key}
          label={row.label}
          last={!more && index === shown.length - 1}
          testID={`mobile-usage-history-row-${row.key}`}
          value={row.value}
          valueTone={colors.textPrimary}
        />
      ))}
      {more ? (
        <ListRow
          accessory="none"
          label={all ? COPY.showFewer : COPY.showAll(rows.length)}
          labelTone={colors.accent}
          last
          onPress={() => setAll((value) => !value)}
          testID="mobile-usage-history-show-all"
        />
      ) : null}
    </ListSection>
  );
}

/** Where the period's numbers come from, and the rates behind its estimates. */
function Coverage(props: { readonly data: LocalUsageHistoryResponse }) {
  const { data } = props;
  const { colors } = useTheme();
  const readAt = new Date(data.queryAt).toLocaleString(spokenLocale(), {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const rates = (data.cost.pricingReferences ?? []).map((reference) =>
    COPY.rates(
      reference.source.replace(/^https:\/\//, "").split("/")[0] ?? reference.source,
      reference.revision,
    ),
  );
  const row = (key: string, name: string, status: string, detail: string): ReactNode => (
    <View key={key} style={[styles.source, { borderBottomColor: colors.hairline }]}>
      <View style={styles.sourceHead}>
        <Text style={[styles.providerName, { color: colors.textPrimary }]}>{name}</Text>
        <Text style={[styles.detail, { color: colors.textSecondary }]}>{status}</Text>
      </View>
      <Text style={[styles.caption, { color: colors.textSecondary }]}>{tShared(detail)}</Text>
    </View>
  );
  return (
    <ListSection
      footer={[...rates, COPY.coverageNote].join(". ")}
      testID="mobile-usage-history-coverage"
      title={COPY.coverage}
    >
      {data.coverage.map((source) =>
        row(
          `${source.sourceKind}/${source.sourceInstallationId}`,
          usageHistoryProviderName(source.sourceKind),
          COPY.coverageStatus[source.status],
          formatScreenshotSafeLabel(source.detail, 512),
        ),
      )}
      <ListNote last text={COPY.readAt(readAt)} tone={colors.textSecondary} />
    </ListSection>
  );
}

const styles = StyleSheet.create({
  pills: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.sm,
    width: "100%",
    maxWidth: STAGE_COLUMN_WIDTH,
    alignSelf: "center",
    paddingHorizontal: space.md,
    paddingBottom: space.md,
  },
  status: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    width: "100%",
    maxWidth: STAGE_COLUMN_WIDTH,
    alignSelf: "center",
    paddingHorizontal: space.xl,
    paddingBottom: space.md,
  },
  statusText: { ...typography.detail, flexShrink: 1 },
  statusAction: {
    width: "100%",
    maxWidth: STAGE_COLUMN_WIDTH,
    alignSelf: "center",
    alignItems: "flex-start",
    paddingHorizontal: space.md,
    paddingBottom: space.md,
  },
  sectionAction: {
    alignItems: "flex-start",
    paddingHorizontal: space.md,
    paddingBottom: space.sm,
  },
  sectionHead: { padding: space.md, paddingBottom: space.sm },
  card: { padding: space.md, gap: space.md },
  // As tall as its button, so choosing a day moves nothing under the finger.
  headRow: { flexDirection: "row", alignItems: "center", gap: space.sm, minHeight: 52 },
  head: { flex: 1 },
  headline: typography.large,
  detail: typography.detail,
  caption: typography.caption,
  key: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    columnGap: space.sm,
    rowGap: space.xs,
  },
  keyItem: { flexDirection: "row", alignItems: "center", gap: space.xs, maxWidth: "100%" },
  keySwatch: { width: 8, height: 8, borderRadius: radii.xs },
  keyMissing: { width: 12, height: 3, opacity: 0.55 },
  chart: { gap: space.sm },
  chartTitle: { ...typography.detail, fontWeight: "600" },
  noChart: { paddingVertical: space.lg, textAlign: "center" },
  provider: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 52,
    marginLeft: space.md,
    paddingRight: space.md,
    paddingVertical: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  swatch: { width: 12, height: 12, borderRadius: radii.xs },
  providerText: { flex: 1, gap: 1 },
  providerName: typography.rowLabel,
  providerValue: { ...typography.rowLabel, fontVariant: ["tabular-nums"] },
  source: {
    marginLeft: space.md,
    paddingRight: space.md,
    paddingVertical: 12,
    gap: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  sourceHead: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "baseline",
    columnGap: space.sm,
  },
});
