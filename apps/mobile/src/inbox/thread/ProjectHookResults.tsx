import { useEffect, useState } from "react";
import { AppState, Pressable, StyleSheet, View } from "react-native";
import { readMobileProjectHookResults, type MobileRemoteTransport } from "@octant/client-runtime";
import type { ProjectHookRun, ProjectHookThread } from "@octant/contracts";
import { space, typography, useTheme } from "../../../design-system";
import { AskWell } from "../../surfaces/AskCard";
import { Icon } from "../../ui/Icon";
import { Text } from "../../ui/Text";
import { transcriptTarget } from "../../ui/transcriptLayout";
import { t } from "../../language/translate";

/** How a run ended, as its row says it: "failed (exit 2) · Follow-up started". */
function outcome(run: ProjectHookRun): string {
  const exit = run.exitCode === undefined || run.exitCode === 0 ? "" : t` (exit ${run.exitCode})`;
  const followUp =
    run.followUp === "limit-reached"
      ? t(" · Follow-up limit reached")
      : run.followUp === "refused"
        ? t(" · Follow-up could not start")
        : run.followUp === "started"
          ? t(" · Follow-up started")
          : "";
  return `${run.status.replace("-", " ")}${exit}${followUp}`;
}

/**
 * What the Project's own hooks did after a turn, one quiet row each. A row
 * whose run wrote something opens to that output.
 */
export function MobileProjectHookResults(
  props: ProjectHookThread & {
    readonly transport: MobileRemoteTransport | undefined;
  },
) {
  const { mode, threadId, transport } = props;
  const { colors } = useTheme();
  const [results, setResults] = useState<ReadonlyArray<ProjectHookRun>>([]);
  const [open, setOpen] = useState<string>();
  useEffect(() => {
    if (transport === undefined) return;
    const controller = new AbortController();
    let pending: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      if (AppState.currentState === "active") {
        try {
          const result = await readMobileProjectHookResults(
            transport,
            { mode, threadId },
            controller.signal,
          );
          if (!controller.signal.aborted) setResults(result.runs);
        } catch {
          // The next connected read restores the results.
        }
      }
      if (!controller.signal.aborted) pending = setTimeout(() => void refresh(), 5_000);
    };
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(pending);
    };
  }, [mode, threadId, transport]);

  if (results.length === 0) return null;
  const newestFirst = [...results].reverse();
  return (
    <View accessibilityLabel={t("Project hook results")} style={styles.list}>
      {newestFirst.map((run) => {
        const key = `${run.operationId}:${run.hookId}`;
        const failed = run.status === "failed" || run.status === "timed-out";
        const title = (
          <Text
            style={[
              typography.caption,
              styles.title,
              { color: failed ? colors.danger : colors.textSecondary },
            ]}
          >
            {t`Hook ${run.name}: ${outcome(run)}`}
          </Text>
        );
        if (run.output === "") return <View key={key}>{title}</View>;
        const expanded = open === key;
        return (
          <View key={key}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              onPress={() => setOpen(expanded ? undefined : key)}
              style={styles.row}
            >
              {title}
              <Icon
                color={colors.textSecondary}
                name={expanded ? "chevron-down" : "chevron-forward"}
                size={14}
              />
            </Pressable>
            {expanded ? <AskWell copyable scrollable value={run.output} /> : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: space.xs },
  row: {
    minHeight: transcriptTarget,
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  title: { flexShrink: 1 },
});
