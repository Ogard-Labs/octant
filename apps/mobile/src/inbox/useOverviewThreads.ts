import { useMemo } from "react";
import { MOBILE_COPY, MOBILE_SCREEN_TITLES } from "../copy";
import { t } from "../language/translate";
import { useMobileSession } from "../session/MobileSessionContext";
import { useThreadViews } from "./useThreadViews";

/** Overview and the list under a count must always name the same set of threads. */
export function useOverviewThreads(actions?: {
  readonly onOpenSettings: () => void;
  readonly onScanToPair: () => void;
}) {
  const { rows } = useThreadViews().focus;
  const { hosts, inboxHostFilter, health, transports, environment, resumeHost } =
    useMobileSession();
  const selected = hosts.find((host) => host.hostId === inboxHostFilter);
  const healthKind = health.find((entry) => entry.hostId === selected?.hostId)?.kind;
  const status =
    healthKind === "ready" && !transports.some((transport) => transport.hostId === selected?.hostId)
      ? "unavailable"
      : healthKind;
  const away = selected !== undefined && status !== "ready";
  const recovery =
    !actions || !away || environment.kind !== "live" || status === "connecting"
      ? undefined
      : status === "unauthorized"
        ? { label: t("Pair again"), onPress: actions.onScanToPair }
        : status === "incompatible"
          ? { label: MOBILE_SCREEN_TITLES.settings, onPress: actions.onOpenSettings }
          : { label: MOBILE_COPY.settingsReconnect, onPress: () => resumeHost(selected.origin) };
  const scoped = useMemo(
    () => (selected === undefined ? rows : rows.filter((row) => row.hostId === selected.hostId)),
    [rows, selected],
  );
  return { selected, rows: scoped, status, away, recovery };
}
