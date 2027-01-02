import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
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
import { routineScopeLabel, type ThreadRoutineScope } from "./threadRoutineScope";
import { spokenLabels, t } from "../language/translate";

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
interface ThreadRoutinesProps {
  readonly scope?: ThreadRoutineScope | undefined;
  readonly threadId: string;
  readonly mode: ThreadRoute;
  readonly projectId?: string | undefined;
  /** Opens the automation's own page. */
  readonly onOpen?: ((target: AutomationTarget) => void) | undefined;
}
export function ThreadRoutinesPanel(
  props: ThreadRoutinesProps & {
    readonly transport: MobileRemoteTransport | undefined;
  },
) {
  const { scope, transport, mode, projectId, threadId } = props;
  const { colors } = useTheme();
  const missingProject = mode !== THREAD_ROUTE.text && projectId === undefined;
  if (!transport || scope?.connected === false || missingProject) {
    if (!scope) return null;
    return (
      <View style={{ gap: mobileSpacing.xs }} testID="mobile-thread-routines-unavailable">
        <Text style={{ color: colors.textSecondary, ...mobileTypography.caption }}>
          {routineScopeLabel(scope)}
        </Text>
        <Text style={{ color: colors.textPrimary }}>
          {missingProject && scope.connected
            ? t("Refresh this thread to find its project and automations.")
            : t("Reconnect to see this thread’s automations.")}
        </Text>
        <ToolButton label={t("Try again")} onPress={scope.onRefresh} />
      </View>
    );
  }
  return (
    <ThreadRoutines
      key={JSON.stringify([transport.hostId, mode, projectId, threadId])}
      {...props}
      transport={transport}
    />
  );
}

function ThreadRoutines(
  props: ThreadRoutinesProps & { readonly transport: MobileRemoteTransport },
) {
  const { colors } = useTheme();
  const { transport, threadId, mode, projectId, scope } = props;
  const [lastRead, setRead] = useState<{
    readonly transport: MobileRemoteTransport;
    readonly status: "loaded" | "truncated" | "failed" | "refused";
    readonly routines: ReadonlyArray<MobileThreadRoutine>;
  }>();
  const read = lastRead?.transport === transport ? lastRead : undefined;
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
        setRead((last) => {
          const previous = last?.transport === transport ? last : undefined;
          // Only a failed read may retain what we just showed. A refusal removes it.
          const routines =
            result.status === "failed"
              ? (previous?.routines ?? [])
              : result.status === "refused"
                ? []
                : result.routines;
          return previous?.status === result.status && samePolledValue(previous.routines, routines)
            ? previous
            : { transport, status: result.status, routines };
        });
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
  const routines = read?.routines ?? [];
  const stale = read?.status === "failed" || read?.status === "refused";
  const viewOnly = scope?.watchingOnly === true || scope?.actsAsHostPerson === false;
  const hint =
    read?.status === "refused"
      ? AUTOMATIONS_COPY.notRead.refused
      : read?.status === "failed"
        ? t("Refresh to check this thread’s automations before making changes.")
        : read?.status === "truncated"
          ? AUTOMATIONS_COPY.truncated
          : viewOnly && routines.length > 0
            ? t("This session can view automations. Make changes on the computer.")
            : undefined;
  if (!hint && routines.length === 0 && !scope?.onCoordinator) return null;
  return (
    <View style={{ gap: mobileSpacing.sm }} testID="mobile-thread-routines">
      {scope === undefined ? null : (
        <Text style={{ color: colors.textSecondary, ...mobileTypography.caption }}>
          {routineScopeLabel(scope)}
        </Text>
      )}
      {scope?.onCoordinator === undefined ? null : (
        <View style={{ gap: mobileSpacing.xs }}>
          <Text style={{ color: colors.textSecondary }}>
            {mode === THREAD_ROUTE.checkout
              ? t("Open the coordinator to see worker proposals and playbooks.")
              : t("Open the coordinator to see worker proposals.")}
          </Text>
          <ToolButton
            label={t("Open coordinator")}
            onPress={scope.onCoordinator}
            testID="mobile-thread-routines-coordinator"
          />
        </View>
      )}
      {hint ? (
        <Text
          accessibilityLiveRegion="polite"
          style={{ color: stale ? colors.warning : colors.textSecondary }}
        >
          {hint}
        </Text>
      ) : null}
      {stale ? (
        <ToolButton
          label={t("Refresh")}
          onPress={() => void reload.current?.()}
          testID="mobile-thread-routines-refresh"
        />
      ) : null}
      {read === undefined || read.status === "refused" ? null : <OutcomeNote outcome={outcome} />}
      {routines.map((routine) => (
        <View
          key={routine.id}
          style={{
            gap: mobileSpacing.xs,
            padding: mobileSpacing.md,
            borderWidth: 1,
            borderColor: colors.edge,
            backgroundColor: colors.control,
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
            {stale || viewOnly ? null : (
              <>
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
                  accessibilityLabel={AUTOMATIONS_COPY.actionOn(
                    AUTOMATIONS_COPY.runNow,
                    routine.name,
                  )}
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
              </>
            )}
          </View>
        </View>
      ))}
    </View>
  );
}
