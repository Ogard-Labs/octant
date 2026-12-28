import type { ThreadRoute } from "@octant/contracts/thread-route";
import { useEffect, useRef, useState } from "react";
import { AppState, View } from "react-native";
import { Text } from "../ui/Text";
import { samePolledValue } from "../runtime/usePolledResource";
import { loadMobileThreadRoutines } from "@octant/client-runtime";
import type {
  AutomationClientCommand,
  MobileRemoteTransport,
  MobileThreadRoutine,
} from "@octant/client-runtime";
import {
  decodeAggregateVersion,
  decodeAutomationId,
  decodeAutomationRunNowRequestId,
} from "@octant/contracts";
import { routineScheduleLabel } from "@octant/domain";
import { useTheme } from "../../design-system/theme";
import {
  radii,
  space as mobileSpacing,
  typography as mobileTypography,
} from "../../design-system/tokens";
import { OutcomeNote } from "../automations/AutomationFields";
import { AUTOMATIONS_COPY } from "../automations/automationsCopy";
import type { AutomationTarget } from "../automations/automationsPresentation";
import { useAutomationChange } from "../automations/useAutomationChange";
import { MOBILE_COPY } from "../copy";
import { mobileId } from "../runtime/mobileId";
import { ToolButton } from "../ui/ToolButton";
import { spokenLabels } from "../language/translate";

const REFRESH_MS = 10_000;

const commandBase = (routine: MobileThreadRoutine) => ({
  automationId: decodeAutomationId(routine.id),
  expectedVersion: decodeAggregateVersion(routine.version),
});

/**
 * The automations a thread set up: what is scheduled, whether it waits for the
 * person, and the few things to do about it without leaving the thread. The
 * computer decides each change. The panel shows nothing when the thread has no
 * automation, and keeps the last answer when a read fails.
 */
export function ThreadRoutinesPanel(props: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly mode: ThreadRoute;
  readonly projectId?: string | undefined;
  /** Opens the automation's own page. */
  readonly onOpen?: ((target: AutomationTarget) => void) | undefined;
}) {
  const { colors } = useTheme();
  const { transport, threadId, mode, projectId } = props;
  const [read, setRead] = useState<{
    readonly threadId: string;
    readonly routines: ReadonlyArray<MobileThreadRoutine>;
  }>();
  const { busy, change, outcome } = useAutomationChange(transport.hostId);
  const reload = useRef<() => Promise<void>>(undefined);
  const send = async (command: AutomationClientCommand, done: string) => {
    if ((await change(command, done)) !== undefined) await reload.current?.();
  };
  useEffect(() => {
    let disposed = false;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const isActive = () =>
      AppState?.currentState === undefined || AppState.currentState === "active";
    const load = async () => {
      if (disposed || !isActive()) return;
      const run = ++generation;
      clearTimeout(timer);
      timer = undefined;
      const result = await loadMobileThreadRoutines(transport, {
        threadId,
        mode,
        ...(projectId === undefined ? {} : { projectId }),
      });
      if (!disposed && run === generation) {
        switch (result.status) {
          // A list cut short still says what it read; it is true, if not whole.
          case "loaded":
          case "truncated":
            setRead((previous) =>
              previous?.threadId === threadId && samePolledValue(previous.routines, result.routines)
                ? previous
                : { threadId, routines: result.routines },
            );
            break;
          // The host does not let this phone read routines, so none are shown.
          case "refused":
            setRead((previous) =>
              previous?.threadId === threadId && previous.routines.length === 0
                ? previous
                : { threadId, routines: [] },
            );
            break;
          // A failed read keeps the last answer; the next poll tries again.
          case "failed":
            break;
        }
        if (isActive()) timer = setTimeout(() => void load(), REFRESH_MS);
      }
    };
    reload.current = load;
    void load();
    const subscription =
      typeof AppState?.addEventListener === "function"
        ? AppState.addEventListener("change", (next) => {
            generation += 1;
            clearTimeout(timer);
            timer = undefined;
            if (next === "active") void load();
          })
        : undefined;
    return () => {
      disposed = true;
      generation += 1;
      clearTimeout(timer);
      subscription?.remove();
    };
  }, [transport, threadId, mode, projectId]);
  const routines = read?.threadId === threadId ? read.routines : [];
  if (routines.length === 0) return null;
  return (
    <View style={{ gap: mobileSpacing.sm }} testID="mobile-thread-routines">
      <OutcomeNote outcome={outcome} />
      {routines.map((routine) => (
        <View
          key={routine.id}
          style={{
            gap: mobileSpacing.xs,
            padding: mobileSpacing.md,
            borderWidth: 1,
            borderColor: colors.border,
            borderRadius: radii.sm,
          }}
          testID={`mobile-thread-routine-${routine.id}`}
        >
          <Text style={{ color: colors.textSecondary, ...mobileTypography.caption }}>
            {routine.followUp ? MOBILE_COPY.threadRoutineFollowUp : MOBILE_COPY.threadRoutineLabel}
          </Text>
          <Text numberOfLines={1} style={{ color: colors.textPrimary, fontWeight: "600" }}>
            {routine.name}
          </Text>
          <Text style={{ color: colors.textSecondary }}>
            {routineScheduleLabel(routine.trigger, spokenLabels())}
            {routine.paused ? ` · ${MOBILE_COPY.threadRoutinePaused}` : ""}
          </Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: mobileSpacing.sm }}>
            {props.onOpen === undefined ? null : (
              <ToolButton
                accessibilityLabel={AUTOMATIONS_COPY.actionOn(AUTOMATIONS_COPY.open, routine.name)}
                label={AUTOMATIONS_COPY.open}
                onPress={() =>
                  props.onOpen?.({ hostId: transport.hostId, automationId: routine.id })
                }
                testID={`mobile-thread-routine-open-${routine.id}`}
              />
            )}
            <ToolButton
              accessibilityLabel={AUTOMATIONS_COPY.actionOn(
                routine.paused ? AUTOMATIONS_COPY.resume : AUTOMATIONS_COPY.pause,
                routine.name,
              )}
              disabled={busy}
              label={routine.paused ? AUTOMATIONS_COPY.resume : AUTOMATIONS_COPY.pause}
              onPress={() =>
                void send(
                  {
                    kind: routine.paused ? "resume-automation" : "pause-automation",
                    ...commandBase(routine),
                  } as AutomationClientCommand,
                  routine.paused ? AUTOMATIONS_COPY.done.resumed : AUTOMATIONS_COPY.done.paused,
                )
              }
              testID={`mobile-thread-routine-toggle-${routine.id}`}
            />
            <ToolButton
              accessibilityLabel={AUTOMATIONS_COPY.actionOn(AUTOMATIONS_COPY.runNow, routine.name)}
              disabled={busy}
              label={AUTOMATIONS_COPY.runNow}
              onPress={() =>
                void send(
                  {
                    kind: "run-now-automation",
                    ...commandBase(routine),
                    runNowRequestId: decodeAutomationRunNowRequestId(mobileId()),
                  },
                  AUTOMATIONS_COPY.done.runRequested,
                )
              }
              testID={`mobile-thread-routine-run-${routine.id}`}
            />
          </View>
        </View>
      ))}
    </View>
  );
}
