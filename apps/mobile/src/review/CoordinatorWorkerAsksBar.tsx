import { useMemo, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { mobileWaitingAskLine, type MobileInboxRow } from "@octant/client-runtime";
import { WORKER_STATE_PRESENTATION } from "@octant/theme/work-presentation";
import { useTheme } from "../../design-system/theme";
import { radii, space, typography } from "../../design-system/tokens";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { Icon } from "../ui/Icon";
import { Text } from "../ui/Text";
import { t, tShared } from "../language/translate";

/**
 * Surfaces waiting child workers on a coordinator thread (with a jump button
 * to open each worker) and a "Worker of …" jump strip on a worker thread.
 */
export function CoordinatorWorkerAsksBar(props: {
  readonly selected: MobileInboxRow;
  readonly rows: ReadonlyArray<MobileInboxRow>;
  readonly onOpenThread: (row: MobileInboxRow) => void;
}) {
  const { colors } = useTheme();
  const [showAllWorkers, setShowAllWorkers] = useState(false);

  const parentCoordinator = useMemo(() => {
    if (props.selected.coordinatorThreadId === undefined) return undefined;
    return props.rows.find(
      (row) =>
        row.hostId === props.selected.hostId &&
        row.mode === props.selected.mode &&
        row.threadId === props.selected.coordinatorThreadId,
    );
  }, [props.rows, props.selected.coordinatorThreadId, props.selected.hostId, props.selected.mode]);

  const childWorkers = useMemo(() => {
    if (props.selected.coordinator !== true) return [];
    return props.rows.filter(
      (row) =>
        row.hostId === props.selected.hostId &&
        row.mode === props.selected.mode &&
        row.coordinatorThreadId === props.selected.threadId,
    );
  }, [
    props.rows,
    props.selected.coordinator,
    props.selected.hostId,
    props.selected.mode,
    props.selected.threadId,
  ]);

  const waitingWorkers = useMemo(
    () => childWorkers.filter((row) => row.waitingAsk !== undefined || row.live === "needs-input"),
    [childWorkers],
  );

  if (parentCoordinator !== undefined) {
    const parentTitle = formatScreenshotSafeLabel(parentCoordinator.title);
    return (
      <View
        style={[
          styles.strip,
          { backgroundColor: colors.surface, borderColor: colors.hairlineStrong },
        ]}
        testID="mobile-worker-of-strip"
      >
        <View style={styles.stripLead}>
          <Icon color={colors.textSecondary} name="layers-outline" size={14} />
          <Text numberOfLines={1} style={[styles.stripLabel, { color: colors.textSecondary }]}>
            {t`Worker of ${parentTitle}`}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => props.onOpenThread(parentCoordinator)}
          style={[styles.jumpButton, { borderColor: colors.hairlineStrong }]}
          testID="mobile-worker-open-coordinator"
        >
          <Text style={[styles.jumpLabel, { color: colors.textPrimary }]}>
            {t("Open coordinator")}
          </Text>
        </Pressable>
      </View>
    );
  }

  if (childWorkers.length === 0) return null;

  const shownWorkers = showAllWorkers ? childWorkers : waitingWorkers;

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.surfaceElevatedSolid, borderColor: colors.hairlineStrong },
      ]}
      testID="mobile-coordinator-workers-bar"
    >
      <View style={styles.header}>
        <View style={styles.stripLead}>
          <Icon color={colors.textSecondary} name="people-outline" size={14} />
          <Text style={[styles.headerText, { color: colors.textSecondary }]}>
            {waitingWorkers.length > 0
              ? waitingWorkers.length === 1
                ? t`${String(waitingWorkers.length)} worker waiting · ${String(childWorkers.length)} total`
                : t`${String(waitingWorkers.length)} workers waiting · ${String(childWorkers.length)} total`
              : `${String(childWorkers.length)} ${childWorkers.length === 1 ? "worker" : "workers"}`}
          </Text>
        </View>
        {childWorkers.length > waitingWorkers.length ? (
          <Pressable
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setShowAllWorkers((value) => !value)}
            testID="mobile-coordinator-workers-toggle"
          >
            <Text style={[styles.toggleText, { color: colors.accent }]}>
              {showAllWorkers
                ? waitingWorkers.length > 0
                  ? t("Waiting only")
                  : t("Hide")
                : t("Show all")}
            </Text>
          </Pressable>
        ) : null}
      </View>
      {shownWorkers.map((worker) => {
        const workerTitle = formatScreenshotSafeLabel(worker.title);
        const detail =
          worker.waitingAsk !== undefined
            ? tShared(mobileWaitingAskLine(worker.waitingAsk))
            : tShared(
                WORKER_STATE_PRESENTATION[
                  worker.live === "needs-input"
                    ? "needs-you"
                    : worker.live === "working"
                      ? "working"
                      : worker.completedAt !== undefined
                        ? "settled"
                        : "idle"
                ].label,
              );
        return (
          <View
            key={worker.threadId}
            style={[styles.workerRow, { borderTopColor: colors.hairline }]}
            testID={`mobile-coordinator-worker-row-${worker.threadId}`}
          >
            <View style={styles.workerBody}>
              <Text numberOfLines={1} style={[styles.workerTitle, { color: colors.textPrimary }]}>
                {workerTitle}
              </Text>
              <Text
                numberOfLines={2}
                style={[
                  styles.workerDetail,
                  {
                    color:
                      worker.waitingAsk !== undefined || worker.live === "needs-input"
                        ? colors.warning
                        : colors.textSecondary,
                  },
                ]}
              >
                {tShared(detail)}
              </Text>
            </View>
            <Pressable
              accessibilityLabel={t`Open worker ${workerTitle}`}
              accessibilityRole="button"
              onPress={() => props.onOpenThread(worker)}
              style={[styles.jumpButton, { borderColor: colors.hairlineStrong }]}
              testID={`mobile-coordinator-open-worker-${worker.threadId}`}
            >
              <Text style={[styles.jumpLabel, { color: colors.textPrimary }]}>
                {t("Open worker")}
              </Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
  },
  stripLead: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  stripLabel: {
    flexShrink: 1,
    fontSize: typography.caption.fontSize,
    fontWeight: "500",
  },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    gap: space.xs,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
  },
  headerText: {
    fontSize: typography.caption.fontSize,
    fontWeight: "600",
  },
  toggleText: {
    fontSize: typography.caption.fontSize,
    fontWeight: "500",
  },
  workerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.sm,
    paddingTop: space.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  workerBody: {
    flex: 1,
    gap: 2,
  },
  workerTitle: {
    fontSize: typography.rowLabel.fontSize,
    fontWeight: "500",
  },
  workerDetail: {
    fontSize: typography.caption.fontSize,
    lineHeight: 17,
  },
  jumpButton: {
    minHeight: 34,
    paddingHorizontal: space.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radii.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  jumpLabel: {
    fontSize: typography.caption.fontSize,
    fontWeight: "600",
  },
});
