import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AppState, Pressable, ScrollView, StyleSheet, View } from "react-native";
import {
  executeMobileThreadWaitCommand,
  readMobileThreadWaits,
  type MobileRemoteTransport,
  type ThreadWaitCommand,
  type ThreadWaits,
} from "@octant/client-runtime";
import { decodeThreadId, type ThreadWakeupMode } from "@octant/contracts";
import { threadBackgroundSummary } from "@octant/domain";
import { radii, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { BottomSheet } from "../ui/BottomSheet";
import { Icon } from "../ui/Icon";
import type { MobileIconName } from "../ui/symbols";
import { Text } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { transcriptTarget } from "../ui/transcriptLayout";
import { spokenLocale, t, tShared } from "../language/translate";

export interface ThreadWaitsBarProps {
  readonly transport: MobileRemoteTransport | undefined;
  readonly mode: ThreadWakeupMode;
  readonly threadId: string;
  readonly turnLive: boolean;
  readonly canAct: boolean;
}

type PullRequestWait = ThreadWaits["pullRequests"][number];
type Wakeup = ThreadWaits["wakeups"][number];

interface WaitAction {
  readonly label: string;
  readonly testID: string;
  readonly command: ThreadWaitCommand;
}

/** One thing the thread waits on: a pull request it follows, or a wake-up. */
interface WaitEntry {
  readonly key: string;
  readonly icon: MobileIconName;
  readonly label: string;
  readonly detail: string;
  /** What ends it comes last; a missed wake-up can be run before that. */
  readonly actions: ReadonlyArray<WaitAction>;
  readonly missed: boolean;
}

const POLL_MS = 10_000;

function pausedReason(wait: PullRequestWait, noun: string): string {
  if (wait.pausedBy === "github-disconnected" || wait.pausedBy === "gitlab-disconnected") {
    return MOBILE_COPY.waitPausedBy[wait.pausedBy];
  }
  // Babysitting finds its way back by itself, so there is nothing to open.
  return wait.pausedBy === "unreachable" || wait.kind === "babysit"
    ? MOBILE_COPY.waitUnreachable(noun)
    : MOBILE_COPY.waitOpenToResume(noun);
}

function pullRequestEntry(wait: PullRequestWait, index: number, threadId: string): WaitEntry {
  const { target } = wait;
  const merge = target.forge === "gitlab";
  const noun = merge ? t("merge request") : t("pull request");
  const label = `${MOBILE_COPY.waitDoing[wait.kind]} ${noun} ${merge ? "!" : "#"}${String(target.number)}`;
  return {
    key: `pr:${String(target.number)}:${wait.kind}:${wait.since}`,
    icon: "git-pull-request-outline",
    label,
    detail: [
      `${target.repositoryOwner}/${target.repositoryName}`,
      wait.paused ? pausedReason(wait, noun) : undefined,
      wait.wakes === undefined || wait.wakeLimit === undefined
        ? undefined
        : MOBILE_COPY.waitWakesUsed(wait.wakes, wait.wakeLimit),
      wait.endsAt === undefined
        ? undefined
        : MOBILE_COPY.waitEnds(
            // It may run past a week, so a weekday alone could name the wrong day.
            new Date(wait.endsAt).toLocaleString(spokenLocale(), {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            }),
          ),
    ]
      .filter((part) => part !== undefined)
      .join(" · "),
    actions: [
      {
        label: MOBILE_COPY.waitStop,
        testID: `mobile-thread-wait-pr-stop-${String(index)}`,
        command: {
          kind: "stop-pull-request-wait",
          mode: THREAD_ROUTE.checkout,
          threadId: decodeThreadId(threadId),
          wait: wait.kind === "watch" ? "watch" : "auto-fix",
          target,
          since: wait.since,
        },
      },
    ],
    missed: false,
  };
}

function wakeupEntry(
  wakeup: Wakeup,
  index: number,
  mode: ThreadWakeupMode,
  threadId: string,
): WaitEntry {
  const missed = wakeup.status === "missed";
  const timed = wakeup.schedule.kind === "delay" || wakeup.schedule.kind === "cron";
  const time = new Date(wakeup.nextFireAt).toLocaleString(spokenLocale(), {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  });
  return {
    key: `wakeup:${String(wakeup.id)}`,
    icon: timed ? "alarm-outline" : "git-merge-outline",
    // One that waits on a merge says so in its own schedule's words.
    label: !timed
      ? wakeup.humanSchedule
      : missed
        ? MOBILE_COPY.waitMissed(time)
        : MOBILE_COPY.waitWakes(time),
    detail: wakeup.reason ?? wakeup.prompt,
    actions: [
      ...(missed
        ? [
            {
              label: MOBILE_COPY.waitRunNow,
              testID: `mobile-thread-wait-wakeup-run-${String(index)}`,
              command: { kind: "run-missed-wakeup", mode, threadId, wakeupId: wakeup.id },
            } as const,
          ]
        : []),
      {
        label: MOBILE_COPY.waitCancel,
        testID: `mobile-thread-wait-wakeup-cancel-${String(index)}`,
        command: { kind: "cancel-wakeup", mode, threadId, wakeupId: wakeup.id },
      },
    ],
    missed,
  };
}

/**
 * One line above the composer for the pull requests and wake-ups an idle Work
 * or checkout thread waits on; a tap opens each with what ends it. The one thing
 * waiting is ended from the line. Tasks and subagents are the agents pill's.
 */
export function ThreadWaitsBar(props: ThreadWaitsBarProps) {
  const { colors } = useTheme();
  const { transport, mode, threadId, turnLive, canAct } = props;
  const [waits, setWaits] = useState<ThreadWaits | undefined>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();
  const [open, setOpen] = useState(false);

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
    setOpen(false);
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

  const act = async (command: ThreadWaitCommand) => {
    if (transport === undefined || !canAct || busy) return;
    setBusy(true);
    setNotice(undefined);
    try {
      const result = await executeMobileThreadWaitCommand(transport, command);
      if (result.kind === "thread-wait-refused") setNotice(result.message);
      else await load();
    } catch {
      setNotice(MOBILE_COPY.waitFailed);
    } finally {
      setBusy(false);
    }
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        // Opaque, since the transcript passes behind it while the keyboard is up.
        bar: {
          flexDirection: "row",
          alignItems: "center",
          marginHorizontal: mobileSpacing.md,
          marginBottom: mobileSpacing.sm,
          paddingHorizontal: 12,
          borderRadius: radii.md,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          backgroundColor: colors.surfaceElevatedSolid,
        },
        line: {
          flex: 1,
          minHeight: transcriptTarget,
          flexDirection: "row",
          alignItems: "center",
          gap: mobileSpacing.sm,
        },
        summary: { ...mobileTypography.caption, flex: 1, color: colors.textSecondary },
        notice: {
          ...mobileTypography.caption,
          color: colors.danger,
          marginHorizontal: mobileSpacing.md,
          marginBottom: mobileSpacing.sm,
        },
        rows: { paddingHorizontal: mobileSpacing.md, paddingBottom: mobileSpacing.lg },
        row: {
          minHeight: transcriptTarget,
          paddingVertical: mobileSpacing.sm,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.hairline,
        },
        first: { borderTopWidth: 0 },
        rowHead: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
        copy: { flex: 1, gap: 2 },
        label: { ...mobileTypography.rowLabel, color: colors.textPrimary },
        detail: { ...mobileTypography.caption, color: colors.textSecondary },
        actions: {
          flexDirection: "row",
          flexWrap: "wrap",
          justifyContent: "flex-end",
          gap: mobileSpacing.sm,
        },
        over: {
          ...mobileTypography.detail,
          color: colors.textSecondary,
          paddingVertical: mobileSpacing.md,
        },
      }),
    [colors],
  );

  const shown = turnLive || waits === undefined || waits.turnRunning ? undefined : waits;
  const wakeups = (shown?.wakeups ?? []).filter(
    (wakeup) => wakeup.status === "pending" || wakeup.status === "missed",
  );
  const pullRequests = shown?.pullRequests ?? [];
  const entries: ReadonlyArray<WaitEntry> = [
    ...pullRequests.map((wait, index) => pullRequestEntry(wait, index, threadId)),
    ...wakeups.map((wakeup, index) => wakeupEntry(wakeup, index, mode, threadId)),
  ];
  const button = (action: WaitAction, entry: WaitEntry, testID = action.testID) => (
    <ToolButton
      accessibilityLabel={`${action.label}: ${entry.label}`}
      disabled={busy}
      key={action.testID}
      label={action.label}
      onPress={() => void act(action.command)}
      testID={testID}
      tonal
    />
  );
  const only = entries.length === 1 ? entries[0] : undefined;
  // A missed wake-up can be run or cancelled, so its answer is in the sheet.
  const ends = only === undefined || only.missed || !canAct ? undefined : only.actions.at(-1);
  const summary =
    entries.length === 0
      ? ""
      : [
          threadBackgroundSummary({ tasks: 0, pullRequests, wakeups, agents: 0 }, t),
          only?.missed === true ? only.detail : only?.label,
        ]
          .filter((part) => part !== undefined)
          .join(" · ");
  const failure =
    notice === undefined ? null : (
      <Text accessibilityLiveRegion="polite" style={styles.notice}>
        {tShared(notice)}
      </Text>
    );

  return (
    <>
      {entries.length === 0 ? null : (
        <>
          <View style={styles.bar} testID="mobile-thread-waits">
            <Pressable
              accessibilityHint={MOBILE_COPY.waitsHint}
              accessibilityLabel={tShared(summary)}
              accessibilityRole="button"
              onPress={() => setOpen(true)}
              style={styles.line}
              testID="mobile-thread-waits-open"
            >
              <Icon color={colors.textSecondary} name="terminal-outline" size={14} />
              <Text numberOfLines={1} style={styles.summary}>
                {tShared(summary)}
              </Text>
              <Icon color={colors.textSecondary} name="chevron-forward" size={14} />
            </Pressable>
            {only === undefined || ends === undefined
              ? null
              : button(ends, only, "mobile-thread-waits-end")}
          </View>
          {open ? null : failure}
        </>
      )}
      <BottomSheet
        onClose={() => setOpen(false)}
        testID="mobile-thread-waits-sheet"
        title={MOBILE_COPY.waitsTitle}
        visible={open}
      >
        <ScrollView contentContainerStyle={styles.rows}>
          {entries.length === 0 ? (
            <Text accessibilityLiveRegion="polite" style={styles.over}>
              {MOBILE_COPY.waitsOver}
            </Text>
          ) : (
            entries.map((entry, index) => (
              <View key={entry.key} style={[styles.row, index === 0 ? styles.first : null]}>
                <View style={styles.rowHead}>
                  <Icon color={colors.textSecondary} name={entry.icon} size={20} />
                  <View style={styles.copy}>
                    <Text style={styles.label}>{entry.label}</Text>
                    <Text style={styles.detail}>{tShared(entry.detail)}</Text>
                  </View>
                </View>
                {canAct ? (
                  <View style={styles.actions}>
                    {entry.actions.map((action) => button(action, entry))}
                  </View>
                ) : null}
              </View>
            ))
          )}
          {failure}
        </ScrollView>
      </BottomSheet>
    </>
  );
}
