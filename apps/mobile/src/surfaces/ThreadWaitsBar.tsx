import { useCallback, useEffect, useMemo, useState } from "react";
import { AppState, Pressable, StyleSheet, View } from "react-native";
import {
  executeMobileThreadWaitCommand,
  readMobileThreadWaits,
  type MobileRemoteTransport,
  type ThreadWaitCommand,
  type ThreadWaits,
} from "@octant/client-runtime";
import { decodeCodeThreadId, type ThreadWakeupMode } from "@octant/contracts";
import { radii, useTheme } from "../../design-system";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { Icon } from "../ui/Icon";
import { Text } from "../ui/Text";

export interface ThreadWaitsBarProps {
  readonly transport: MobileRemoteTransport | undefined;
  readonly mode: ThreadWakeupMode;
  readonly threadId: string;
  readonly turnLive: boolean;
  readonly canAct: boolean;
}

const POLL_MS = 10_000;

/**
 * Compact strip above the composer showing what an idle Work or Code thread is
 * still waiting on: PR watches / auto-fix / babysit, scheduled or missed
 * wake-ups (including `pull-request-merged`), and background live tasks — each
 * with an explicit Stop / Cancel / Run action.
 */
export function ThreadWaitsBar(props: ThreadWaitsBarProps) {
  const { colors } = useTheme();
  const { transport, mode, threadId, turnLive, canAct } = props;
  const [waits, setWaits] = useState<ThreadWaits | undefined>();
  const [busyKey, setBusyKey] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (transport === undefined || turnLive) return;
      const next = await readMobileThreadWaits({ transport, mode, threadId, signal });
      if (signal?.aborted === true) return;
      setWaits(next);
    },
    [mode, threadId, transport, turnLive],
  );

  useEffect(() => {
    setWaits(undefined);
    setNotice(undefined);
    if (transport === undefined || turnLive) return;
    const controller = new AbortController();
    void load(controller.signal);
    const timer = setInterval(() => {
      if (AppState.currentState === "active") void load(controller.signal);
    }, POLL_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [load, transport, turnLive]);

  const act = async (key: string, command: ThreadWaitCommand) => {
    if (transport === undefined || !canAct || busyKey !== undefined) return;
    setBusyKey(key);
    setNotice(undefined);
    try {
      const result = await executeMobileThreadWaitCommand(transport, command);
      if (result.kind === "thread-wait-refused") {
        setNotice(result.message);
      } else {
        await load();
      }
    } finally {
      setBusyKey(undefined);
    }
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        stack: {
          marginHorizontal: mobileSpacing.md,
          marginBottom: mobileSpacing.xs,
          gap: mobileSpacing.xs,
        },
        row: {
          flexDirection: "row",
          alignItems: "center",
          gap: mobileSpacing.sm,
          paddingHorizontal: mobileSpacing.sm,
          paddingVertical: mobileSpacing.xs,
          borderRadius: radii.md,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          backgroundColor: colors.surfaceSolid,
        },
        copy: { flex: 1, gap: 2 },
        label: {
          ...mobileTypography.caption,
          color: colors.textPrimary,
          fontWeight: "500",
        },
        detail: {
          ...mobileTypography.caption,
          color: colors.textSecondary,
        },
        actions: { flexDirection: "row", alignItems: "center", gap: mobileSpacing.xs },
        button: {
          minHeight: 28,
          paddingHorizontal: mobileSpacing.sm,
          borderRadius: radii.sm,
          backgroundColor: colors.control,
          alignItems: "center",
          justifyContent: "center",
        },
        buttonLabel: {
          ...mobileTypography.caption,
          color: colors.textPrimary,
          fontWeight: "600",
        },
        notice: {
          ...mobileTypography.caption,
          color: colors.danger,
        },
      }),
    [colors],
  );

  if (turnLive || waits === undefined || waits.turnRunning) return null;
  const activeWakeups = waits.wakeups.filter(
    (wakeup) => wakeup.status === "pending" || wakeup.status === "missed",
  );
  if (waits.pullRequests.length === 0 && activeWakeups.length === 0 && waits.tasks.length === 0) {
    return null;
  }

  return (
    <View style={styles.stack} testID="mobile-thread-waits">
      {waits.pullRequests.map((wait, index) => {
        const key = `pr:${String(wait.target.number)}:${wait.kind}:${wait.since}`;
        const label =
          wait.kind === "watch"
            ? `Watching PR #${String(wait.target.number)}`
            : wait.kind === "babysit"
              ? `Babysitting PR #${String(wait.target.number)}`
              : `Auto-fixing PR #${String(wait.target.number)}`;
        const detail = wait.paused
          ? "Paused until the host reconnects"
          : `${wait.target.repositoryOwner}/${wait.target.repositoryName}`;
        return (
          <View key={key} style={styles.row} testID={`mobile-thread-wait-pr-${String(index)}`}>
            <Icon color={colors.textSecondary} name="git-pull-request-outline" size={15} />
            <View style={styles.copy}>
              <Text numberOfLines={1} style={styles.label}>
                {label}
              </Text>
              <Text numberOfLines={1} style={styles.detail}>
                {detail}
              </Text>
            </View>
            {canAct ? (
              <Pressable
                accessibilityRole="button"
                disabled={busyKey !== undefined}
                onPress={() =>
                  void act(key, {
                    kind: "stop-pull-request-wait",
                    mode: "code",
                    threadId: decodeCodeThreadId(threadId),
                    wait: wait.kind === "watch" ? "watch" : "auto-fix",
                    target: wait.target,
                    since: wait.since,
                  })
                }
                style={styles.button}
                testID={`mobile-thread-wait-pr-stop-${String(index)}`}
              >
                <Text style={styles.buttonLabel}>Stop</Text>
              </Pressable>
            ) : null}
          </View>
        );
      })}
      {activeWakeups.map((wakeup, index) => {
        const key = `wakeup:${String(wakeup.id)}`;
        const missed = wakeup.status === "missed";
        const heading =
          wakeup.schedule.kind === "pull-request-merged"
            ? `Waiting for ${wakeup.schedule.repository}#${String(wakeup.schedule.number)} to merge`
            : missed
              ? `Missed wake-up · ${wakeup.humanSchedule}`
              : `Wake-up · ${wakeup.humanSchedule}`;
        return (
          <View key={key} style={styles.row} testID={`mobile-thread-wait-wakeup-${String(index)}`}>
            <Icon
              color={missed ? colors.warning : colors.textSecondary}
              name={
                wakeup.schedule.kind === "pull-request-merged"
                  ? "git-merge-outline"
                  : "alarm-outline"
              }
              size={15}
            />
            <View style={styles.copy}>
              <Text numberOfLines={1} style={styles.label}>
                {heading}
              </Text>
              <Text numberOfLines={1} style={styles.detail}>
                {wakeup.reason ?? wakeup.prompt}
              </Text>
            </View>
            {canAct ? (
              <View style={styles.actions}>
                {missed ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={busyKey !== undefined}
                    onPress={() =>
                      void act(`${key}:run`, {
                        kind: "run-missed-wakeup",
                        mode,
                        threadId,
                        wakeupId: wakeup.id,
                      })
                    }
                    style={styles.button}
                    testID={`mobile-thread-wait-wakeup-run-${String(index)}`}
                  >
                    <Text style={styles.buttonLabel}>Run now</Text>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  disabled={busyKey !== undefined}
                  onPress={() =>
                    void act(key, {
                      kind: "cancel-wakeup",
                      mode,
                      threadId,
                      wakeupId: wakeup.id,
                    })
                  }
                  style={styles.button}
                  testID={`mobile-thread-wait-wakeup-cancel-${String(index)}`}
                >
                  <Text style={styles.buttonLabel}>Stop</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        );
      })}
      {notice === undefined ? null : <Text style={styles.notice}>{notice}</Text>}
    </View>
  );
}
