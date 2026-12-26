import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { customSnoozeTime, defaultCustomSnooze } from "@octant/domain/custom-snooze-time";
import { localInputFromUtcInstant } from "@octant/domain/local-date-time";
import { snoozeClockOptions } from "@octant/domain/thread-completion-policy";
import { space, typography, useTheme } from "../../design-system";
import { BottomSheet } from "../ui/BottomSheet";
import { DateTimeField } from "../ui/DateTimeField";
import { Icon } from "../ui/Icon";
import { ListSection } from "../ui/NativeChrome";
import { Text } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { SNOOZE_COPY } from "./snoozeCopy";
import { spokenLocale, tShared } from "../language/translate";

const MINUTE_MS = 60_000;

/**
 * The clock time alone, for a field that shows no day. It stands on a day in
 * January, when no clock changes, so a skipped hour is not moved before the
 * person is told about it.
 */
function clockTime(time: string): Date {
  const [hours = "0", minutes = "0"] = time.split(":");
  return new Date(2001, 0, 15, Number(hours), Number(minutes));
}

/** The local day and time a snooze ends, checked as the person chooses and again as they press. */
export function CustomSnoozeTime(props: {
  /** The thread, or how many are selected. */
  readonly subject: string;
  readonly busy: boolean;
  /** What the computer said when it refused. */
  readonly message?: string | undefined;
  readonly onLeave: { readonly label: string; readonly onPress: () => void };
  readonly onSnooze: (until: string) => void;
}) {
  const { colors } = useTheme();
  const [now, setNow] = useState(() => new Date());
  const [draft, setDraft] = useState(() => defaultCustomSnooze(now));
  // A time can pass while the sheet stands open, so it is checked every minute.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const current = new Date();
      setNow(current);
      timer = setTimeout(tick, MINUTE_MS - (current.getTime() % MINUTE_MS));
    };
    timer = setTimeout(tick, MINUTE_MS - (Date.now() % MINUTE_MS));
    return () => clearTimeout(timer);
  }, []);
  const chosen = customSnoozeTime(draft, now.getTime());
  const summary =
    chosen.status === "ok"
      ? SNOOZE_COPY.wakes(
          new Date(chosen.until).toLocaleString(spokenLocale(), {
            weekday: "long",
            day: "numeric",
            month: "short",
            year: "numeric",
            ...snoozeClockOptions(),
            timeZoneName: "short",
          }),
        )
      : chosen.reason === "not-in-future"
        ? SNOOZE_COPY.notInFuture
        : SNOOZE_COPY.notATime;
  const change = (next: Partial<typeof draft>) => {
    setDraft((current) => ({ ...current, ...next }));
    setNow(new Date());
  };
  const day = new Date(`${draft.date}T12:00`);
  return (
    <View style={styles.body} testID="mobile-snooze-custom">
      <Text numberOfLines={2} style={[styles.subject, { color: colors.textSecondary }]}>
        {props.subject}
      </Text>
      <ListSection>
        <DateTimeField
          disabled={props.busy}
          label={SNOOZE_COPY.date}
          minimum={new Date(now.getFullYear(), now.getMonth(), now.getDate())}
          mode="date"
          onChange={(next) =>
            change({ date: localInputFromUtcInstant(next.toISOString()).slice(0, 10) })
          }
          value={Number.isNaN(day.getTime()) ? now : day}
        />
        <View style={[styles.rule, { backgroundColor: colors.hairline }]} />
        <DateTimeField
          disabled={props.busy}
          label={SNOOZE_COPY.time}
          mode="time"
          onChange={(next) =>
            change({ time: localInputFromUtcInstant(next.toISOString()).slice(11) })
          }
          value={clockTime(draft.time)}
        />
      </ListSection>
      <View accessibilityLiveRegion="polite" style={styles.summary}>
        {chosen.status === "ok" ? (
          <Icon color={colors.textSecondary} name="time-outline" size={16} style={styles.clock} />
        ) : null}
        <Text
          style={[
            styles.summaryText,
            { color: chosen.status === "ok" ? colors.textSecondary : colors.danger },
          ]}
          testID="mobile-snooze-custom-summary"
        >
          {tShared(summary)}
        </Text>
      </View>
      {props.message === undefined ? null : (
        <Text style={[styles.message, { color: colors.danger }]}>{tShared(props.message)}</Text>
      )}
      <View style={styles.actions}>
        <View>
          <ToolButton
            disabled={props.busy}
            label={props.onLeave.label}
            onPress={props.onLeave.onPress}
            testID="mobile-snooze-custom-leave"
          />
        </View>
        <View>
          <ToolButton
            busy={props.busy}
            disabled={chosen.status !== "ok"}
            label={SNOOZE_COPY.snooze}
            onPress={() => {
              // The minute may have turned since it was last checked.
              const pressed = new Date();
              const checked = customSnoozeTime(draft, pressed.getTime());
              setNow(pressed);
              if (checked.status === "ok") props.onSnooze(checked.until);
            }}
            primary
            testID="mobile-snooze-custom-save"
          />
        </View>
      </View>
    </View>
  );
}

/** The same choice in a sheet of its own, for the threads selected in a list. */
export function CustomSnoozeSheet(props: {
  readonly subject: string;
  readonly onSnooze: (until: string) => void;
  readonly onClose: () => void;
}) {
  const [visible, setVisible] = useState(true);
  return (
    <BottomSheet
      onClose={() => setVisible(false)}
      onGone={props.onClose}
      size="fitted"
      testID="mobile-snooze-custom-sheet"
      title={SNOOZE_COPY.until}
      visible={visible}
    >
      <CustomSnoozeTime
        busy={false}
        onLeave={{ label: SNOOZE_COPY.cancel, onPress: () => setVisible(false) }}
        onSnooze={(until) => {
          setVisible(false);
          props.onSnooze(until);
        }}
        subject={props.subject}
      />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { paddingBottom: space.lg },
  subject: {
    ...typography.detail,
    paddingHorizontal: space.md,
    paddingBottom: space.md,
    textAlign: "center",
  },
  rule: { height: StyleSheet.hairlineWidth, marginLeft: space.md },
  summary: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.xs,
    marginTop: -space.sm,
    paddingHorizontal: space.xl,
    paddingBottom: space.md,
  },
  clock: { marginTop: 2 },
  summaryText: { ...typography.detail, flexShrink: 1 },
  message: { ...typography.detail, paddingHorizontal: space.xl, paddingBottom: space.md },
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
  },
});
