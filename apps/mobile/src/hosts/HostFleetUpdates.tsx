import { planFleetUpdate, type FleetUpdateHostInventory } from "@octant/domain";
import { useCallback, useLayoutEffect, useState } from "react";
import { View } from "react-native";
import { space, typography, useTheme } from "../../design-system";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { Text } from "../ui/Text";
import type { HostUpdatesPanelProps } from "./HostUpdatesPanel";
import { updateBlock } from "./mobileHostUpdate";
import { useUpdateAnnouncement, useHostUpdates, type UpdateView } from "./useHostUpdates";
import { t, tShared } from "../language/translate";

type Register = (hostId: string, view?: UpdateView) => void;

function ComputerUpdate({
  computer,
  register,
}: {
  readonly computer: HostUpdatesPanelProps;
  readonly register: Register;
}) {
  const { colors } = useTheme();
  const view = useHostUpdates(computer);
  const { snapshot, message, error, target, prepared, apply } = view;
  useLayoutEffect(() => {
    register(computer.hostId, view);
    return () => register(computer.hostId);
  }, [computer.hostId, register, view]);
  const eligible = prepared && apply && target && snapshot;
  const summary = eligible
    ? eligible.pendingApprovalCount === 1
      ? t`Octant ${eligible.runningVersion} → ${target} · ${eligible.workInFlightCount} active · ${eligible.pendingApprovalCount} pending approval`
      : t`Octant ${eligible.runningVersion} → ${target} · ${eligible.workInFlightCount} active · ${eligible.pendingApprovalCount} pending approvals`
    : (error ??
      message ??
      (snapshot ? t("Check for updates before including this computer.") : t("Checking access…")));
  useUpdateAnnouncement(computer.hostLabel, summary);
  return (
    <View style={{ paddingHorizontal: space.md, paddingVertical: space.sm, gap: space.xs }}>
      <Text accessibilityRole="header" style={{ ...typography.body, color: colors.textStrong }}>
        {computer.hostLabel}
      </Text>
      <Text
        accessibilityLiveRegion="polite"
        accessibilityLabel={`${computer.hostLabel}. ${tShared(summary)}`}
        style={{ ...typography.body, color: error ? colors.danger : colors.textSecondary }}
      >
        {tShared(summary)}
      </Text>
    </View>
  );
}

// Only prepared releases with a host-issued answer are eligible for the
// shared confirmation. A timed-out request is retried on its own computer.
function inventory(
  computer: HostUpdatesPanelProps,
  view: UpdateView | undefined,
): FleetUpdateHostInventory {
  const { hostId, hostLabel, connectionState } = computer;
  const snapshot = view?.snapshot;
  const target = view?.target;
  const requestId = view?.prepared;
  const eligible = snapshot && view?.apply && target && requestId;
  return {
    hostId,
    displayName: hostLabel,
    kind: "remote",
    providers: [],
    connectionState: connectionState === "idle" ? "unavailable" : connectionState,
    actsAsHostPerson: snapshot !== undefined,
    octant:
      !eligible || snapshot.capabilities.hostKind !== "headless"
        ? { kind: "none" }
        : {
            kind: "standalone-headless",
            state: "update-available",
            currentVersion: snapshot.runningVersion,
            toVersion: target,
            requestId,
          },
  };
}

export function HostFleetUpdates({
  computers,
}: {
  readonly computers: ReadonlyArray<HostUpdatesPanelProps>;
}) {
  const { colors } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const [views, setViews] = useState<ReadonlyMap<string, UpdateView>>(new Map());
  const register = useCallback<Register>((hostId, view) => {
    setViews((previous) => {
      const next = new Map(previous);
      if (view) next.set(hostId, view);
      else next.delete(hostId);
      return next;
    });
  }, []);
  const plan = planFleetUpdate(
    computers.map((computer) => inventory(computer, views.get(computer.hostId))),
  );
  const checks = [...views.values()].flatMap((view) => {
    if (view.retry) return [view.retry];
    return view.check && view.snapshot && !updateBlock(view.snapshot, undefined)
      ? [view.check]
      : [];
  });
  const count = plan.steps.length;
  const confirm = count === 1 ? t`Update ${count} computer` : t`Update ${count} computers`;
  const warning = t(
    "Each selected computer waits up to 10 minutes before restarting. Unfinished work may be interrupted. Other computers are skipped.",
  );
  return (
    <ListSection footer={expanded && count > 0 ? warning : undefined}>
      <ListRow
        icon="refresh-outline"
        iconTone={colors.paletteBlue}
        label={expanded ? t("Hide computer updates") : t("Updates across computers")}
        testID="mobile-fleet-updates"
        accessory="none"
        last={!expanded}
        onPress={() => setExpanded((value) => !value)}
      />
      {expanded ? (
        <>
          {computers.map((computer) => (
            <ComputerUpdate key={computer.hostId} computer={computer} register={register} />
          ))}
          <ListRow
            label={t("Check eligible computers")}
            testID="mobile-fleet-check"
            labelTone={colors.accent}
            disabled={!checks.length}
            accessory="none"
            onPress={() => {
              for (const check of checks) check();
            }}
          />
          <ListRow
            label={confirm}
            accessibilityLabel={count ? `${confirm}. ${tShared(warning)}` : confirm}
            testID="mobile-fleet-apply"
            labelTone={colors.accent}
            disabled={!count}
            accessory="none"
            last
            onPress={() => {
              for (const step of plan.steps) views.get(step.hostId)?.apply?.();
            }}
          />
        </>
      ) : null}
    </ListSection>
  );
}
