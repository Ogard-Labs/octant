import { useEffect, useState } from "react";
import { AppState, View } from "react-native";
import { Text } from "../ui/Text";
import { samePolledValue } from "../runtime/usePolledResource";
import { loadMobileThreadRoutines } from "@octant/client-runtime";
import type { MobileRemoteTransport, MobileThreadRoutine } from "@octant/client-runtime";
import { routineScheduleLabel } from "@octant/domain";
import { useTheme } from "../../design-system/theme";
import {
  radii,
  space as mobileSpacing,
  typography as mobileTypography,
} from "../../design-system/tokens";
import { MOBILE_COPY } from "../copy";

const REFRESH_MS = 10_000;

/**
 * The routines a thread set up, read-only, so the phone shows that something
 * is scheduled and whether it waits for the person. A paired phone may read
 * routines but not change them: resuming or editing one is a window's job, so
 * the panel says where, and offers no button. It shows nothing when the thread
 * has no routine, and keeps the last answer when a read fails.
 */
export function ThreadRoutinesPanel(props: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly mode: "chat" | "work" | "code";
  readonly projectId?: string | undefined;
}) {
  const { colors } = useTheme();
  const { transport, threadId, mode, projectId } = props;
  const [read, setRead] = useState<{
    readonly threadId: string;
    readonly routines: ReadonlyArray<MobileThreadRoutine>;
  }>();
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
      {routines.map((routine) => (
        <View
          accessibilityLabel={`${MOBILE_COPY.threadRoutineLabel}: ${routine.name}`}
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
            {routineScheduleLabel(routine.trigger)}
            {routine.paused ? ` · ${MOBILE_COPY.threadRoutinePaused}` : ""}
          </Text>
          {routine.paused ? (
            <Text style={{ color: colors.textSecondary, ...mobileTypography.caption }}>
              {MOBILE_COPY.threadRoutineResumeAtWindow}
            </Text>
          ) : null}
        </View>
      ))}
    </View>
  );
}
