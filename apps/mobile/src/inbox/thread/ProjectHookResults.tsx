import { useEffect, useState } from "react";
import { AppState, Pressable, View } from "react-native";
import { readMobileProjectHookResults, type MobileRemoteTransport } from "@octant/client-runtime";
import type { ProjectHookRun, ProjectHookThread } from "@octant/contracts";
import { Text } from "../../ui/Text";

export function MobileProjectHookResults(
  props: ProjectHookThread & {
    readonly transport: MobileRemoteTransport | undefined;
  },
) {
  const { mode, threadId, transport } = props;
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
    <View accessibilityLabel="Project hook results">
      {newestFirst.map((run) => {
        const key = `${run.operationId}:${run.hookId}`;
        const followUp =
          run.followUp === "limit-reached"
            ? " · Follow-up limit reached"
            : run.followUp === "refused"
              ? " · Follow-up could not start"
              : run.followUp === "started"
                ? " · Follow-up started"
                : "";
        const exit =
          run.exitCode === undefined || run.exitCode === 0 ? "" : ` (exit ${run.exitCode})`;
        const title = `Hook ${run.name}: ${run.status.replace("-", " ")}${exit}${followUp}`;
        return run.output === "" ? (
          <Text key={key}>{title}</Text>
        ) : (
          <View key={key}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: open === key }}
              onPress={() => setOpen(open === key ? undefined : key)}
            >
              <Text>{title}</Text>
            </Pressable>
            {open === key ? <Text selectable>{run.output}</Text> : null}
          </View>
        );
      })}
    </View>
  );
}
