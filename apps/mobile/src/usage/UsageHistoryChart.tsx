import { useMemo, useState } from "react";
import { StyleSheet, useWindowDimensions, View, type GestureResponderEvent } from "react-native";
import {
  formatUsageDay,
  usageAxisValue,
  usageChartTicks,
  type UsageHistoryDayStack,
  type UsageHistoryMetric,
} from "@octant/domain/usage-history-presentation";
import { radii, space, typography, useTheme } from "../../design-system";
import { Text } from "../ui/Text";
import { hapticSelect } from "../ui/haptics";
import { USAGE_HISTORY_COPY as COPY } from "./usageHistoryCopy";
import { spokenLocale } from "../language/translate";

const PLOT_HEIGHT = 168;
const MAX_BAR = 24;
const SEGMENT_GAP = 2;
/** The scale's own figures stop growing here, or they take the plot's room. */
const MAX_TICK_SCALE = 1.4;

/** The day under a touch, held inside the plot. */
export function dayAt(x: number, width: number, days: number): number | undefined {
  if (width <= 0 || days === 0) return undefined;
  return Math.max(0, Math.min(days - 1, Math.floor((x / width) * days)));
}

/** Up to three days to name under the plot: its ends, and its middle when there is room. */
function namedDays(days: ReadonlyArray<string>): ReadonlyArray<string> {
  const first = days[0];
  const last = days[days.length - 1];
  const middle = days.length < 5 ? undefined : days[Math.floor((days.length - 1) / 2)];
  return [...new Set([first, middle, last].filter((day) => day !== undefined))];
}

/**
 * Daily bars stacked by provider. Touching or dragging along the plot chooses a
 * day; a screen reader steps through the days as it does through a slider's
 * values, and hears each provider's figure.
 */
export function UsageHistoryChart(props: {
  readonly stacks: ReadonlyArray<UsageHistoryDayStack>;
  readonly metric: UsageHistoryMetric;
  readonly colors: ReadonlyMap<string, string>;
  readonly selectedDay: string | undefined;
  readonly onSelectDay: (day: string | undefined) => void;
  /** The chosen day's figures in words, or the whole period's. */
  readonly spoken: string;
}) {
  const { colors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const { stacks, selectedDay, onSelectDay } = props;
  const ticks = useMemo(
    () => usageChartTicks(Math.max(0, ...stacks.map((stack) => stack.total ?? 0))),
    [stacks],
  );
  const top = ticks[ticks.length - 1] ?? 1;
  const selected = stacks.findIndex((stack) => stack.day === selectedDay);
  const band = stacks.length === 0 ? 0 : width / stacks.length;
  // Adjacent bars keep air between them until a day is only a few points wide.
  const bar = Math.max(1.5, Math.min(MAX_BAR, band >= 6 ? band - SEGMENT_GAP : band * 0.72));
  const styles = useMemo(
    () =>
      StyleSheet.create({
        chart: { flexDirection: "row", gap: space.sm },
        // Half a figure's height above the plot, so the top one is not cut.
        plotColumn: { flex: 1, paddingTop: 8 },
        plot: { height: PLOT_HEIGHT },
        line: {
          position: "absolute",
          left: 0,
          right: 0,
          height: StyleSheet.hairlineWidth,
          backgroundColor: colors.hairline,
        },
        base: { backgroundColor: colors.hairlineStrong },
        bars: { ...StyleSheet.absoluteFill, flexDirection: "row", alignItems: "flex-end" },
        band: { flex: 1, alignItems: "center", justifyContent: "flex-end", height: PLOT_HEIGHT },
        missing: { height: 3, width: bar, backgroundColor: colors.textTertiary, opacity: 0.55 },
        chosen: { backgroundColor: colors.controlHover },
        days: { flexDirection: "row", justifyContent: "space-between", marginTop: space.xs },
        axis: { width: Math.round(44 * Math.min(fontScale, MAX_TICK_SCALE)), paddingTop: 8 },
        scale: { height: PLOT_HEIGHT },
        tick: {
          color: colors.textTertiary,
          fontSize: typography.meta.fontSize,
          fontVariant: ["tabular-nums"],
        },
        tickPlace: {
          position: "absolute",
          left: 0,
          right: 0,
          height: 20,
          justifyContent: "center",
        },
      }),
    [bar, colors, fontScale],
  );
  const choose = (event: GestureResponderEvent) => {
    const index = dayAt(event.nativeEvent.locationX, width, stacks.length);
    const day = index === undefined ? undefined : stacks[index]?.day;
    if (day === undefined || day === selectedDay) return;
    hapticSelect();
    onSelectDay(day);
  };
  const step = (by: number) => {
    const from = selected === -1 ? (by > 0 ? -1 : stacks.length) : selected;
    const day = stacks[Math.max(0, Math.min(stacks.length - 1, from + by))]?.day;
    if (day !== undefined) onSelectDay(day);
  };
  const bottomOf = (value: number) => (value / top) * PLOT_HEIGHT;
  return (
    <View style={styles.chart}>
      <View style={styles.plotColumn}>
        <View
          accessibilityActions={[
            { name: "increment", label: COPY.chartNextDay },
            { name: "decrement", label: COPY.chartPreviousDay },
          ]}
          accessibilityHint={COPY.chartHint}
          accessibilityLabel={props.metric === "tokens" ? COPY.chartTokens : COPY.chartCost}
          accessibilityRole="adjustable"
          accessibilityValue={{ text: props.spoken }}
          accessible
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === "increment") step(1);
            if (event.nativeEvent.actionName === "decrement") step(-1);
          }}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          onMoveShouldSetResponder={(event) => event.nativeEvent.touches.length === 1}
          onResponderGrant={choose}
          onResponderMove={choose}
          // The page still scrolls when the finger moves up or down.
          onResponderTerminationRequest={() => true}
          onStartShouldSetResponder={() => true}
          style={styles.plot}
          testID="mobile-usage-history-plot"
        >
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            {ticks.map((tick) => (
              <View
                key={tick}
                style={[styles.line, tick === 0 ? styles.base : null, { bottom: bottomOf(tick) }]}
              />
            ))}
            <View style={styles.bars}>
              {stacks.map((stack, index) => {
                const drawn = stack.parts.filter((part) => (part.value ?? 0) > 0);
                return (
                  <View
                    key={stack.day}
                    style={[styles.band, index === selected ? styles.chosen : null]}
                    testID={`mobile-usage-history-bar-${stack.day}`}
                  >
                    {stack.reported ? null : <View style={styles.missing} />}
                    {/* The first provider stands on the baseline, so the last is drawn first. */}
                    {[...drawn].reverse().map((part, place) => {
                      const height = bottomOf(part.value ?? 0);
                      const lowest = place === drawn.length - 1;
                      // The gap is cut from the segment, so the bar's height stays true.
                      const gap = lowest || height <= SEGMENT_GAP + 1 ? 0 : SEGMENT_GAP;
                      const round = place === 0 ? Math.min(radii.xs, bar / 2, height) : 0;
                      return (
                        <View
                          key={part.providerKey}
                          style={{
                            width: bar,
                            height: Math.max(1, height - gap),
                            marginBottom: gap,
                            borderTopLeftRadius: round,
                            borderTopRightRadius: round,
                            backgroundColor: props.colors.get(part.providerKey),
                            opacity: selected === -1 || index === selected ? 1 : 0.45,
                          }}
                        />
                      );
                    })}
                  </View>
                );
              })}
            </View>
          </View>
        </View>
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={styles.days}
        >
          {namedDays(stacks.map((stack) => stack.day)).map((day) => (
            <Text key={day} maxFontSizeMultiplier={MAX_TICK_SCALE} style={styles.tick}>
              {formatUsageDay(day, spokenLocale())}
            </Text>
          ))}
        </View>
      </View>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.axis}
      >
        <View style={styles.scale}>
          {ticks.map((tick) => (
            <View key={tick} style={[styles.tickPlace, { bottom: bottomOf(tick) - 10 }]}>
              <Text maxFontSizeMultiplier={MAX_TICK_SCALE} numberOfLines={1} style={styles.tick}>
                {usageAxisValue(tick, props.metric)}
              </Text>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}
