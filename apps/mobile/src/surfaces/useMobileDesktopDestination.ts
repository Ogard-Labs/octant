import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { createMobileDesktopPaneClient } from "@octant/client-runtime/desktop-pane-client";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import {
  decodeDesktopLeaseId,
  type ComputerUseDestinationSelection,
  type DesktopLease,
  type DesktopLeaseMode,
  type LeasableDesktopProvider,
} from "@octant/contracts";
import { t } from "../language/translate";

const DEFAULT_CHOICE = "default";
const POLL_MS = 5_000;

export interface MobileDesktopDestinationOption {
  readonly id: string;
  readonly label: string;
}

export interface MobileDesktopDestinationState {
  readonly visible: boolean;
  readonly value: string;
  readonly options: ReadonlyArray<MobileDesktopDestinationOption>;
  readonly stale: boolean;
  readonly selectionForSend: ComputerUseDestinationSelection | undefined;
  readonly onChange: (value: string) => void;
}

function providerLabel(
  providers: ReadonlyArray<LeasableDesktopProvider>,
  providerId: string,
): string {
  return (
    providers.find((entry) => String(entry.providerId) === providerId)?.displayName ?? providerId
  );
}

function readyLeaseOptions(
  leases: ReadonlyArray<DesktopLease>,
  providers: ReadonlyArray<LeasableDesktopProvider>,
): ReadonlyArray<MobileDesktopDestinationOption> {
  const ready = leases.filter((lease) => lease.state === "ready");
  return ready.map((lease, index) => {
    const base = providerLabel(providers, String(lease.providerId));
    const where =
      lease.machine?.displayName ??
      (lease.placementId === undefined ? undefined : String(lease.placementId));
    const detail = where === undefined ? base : `${base} · ${where}`;
    const prefix = ready.length > 1 ? t`Desktop ${String(index + 1)}` : t("Desktop");
    return { id: String(lease.leaseId), label: `${prefix} · ${detail}` };
  });
}

/**
 * Tracks a folder or checkout thread's ready disposable desktop leases and per-turn
 * `computerUseDestination` selection on the phone, matching desktop semantics:
 * - On a Mac with its own screen, default (`undefined`) targets This Mac.
 * - On a headless host with 1 ready lease, default preserves auto-binding.
 * - If an explicitly chosen lease ends before send, it stays selected as
 *   `(ended)` so the host returns an explicit refusal rather than switching silently.
 */
export function useMobileDesktopDestination(input: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly mode: DesktopLeaseMode | undefined;
  readonly threadId: string | undefined;
  readonly enabled: boolean;
}): MobileDesktopDestinationState {
  const { transport, mode, threadId, enabled } = input;
  const client = useMemo(
    () => (transport === undefined ? undefined : createMobileDesktopPaneClient(transport)),
    [transport],
  );
  const [hostScreen, setHostScreen] = useState(false);
  const [readyLeases, setReadyLeases] = useState<ReadonlyArray<MobileDesktopDestinationOption>>([]);
  const [selected, setSelected] = useState<string>(DEFAULT_CHOICE);
  const remembered = useRef(new Map<string, string>());
  const threadKey = `${transport?.hostId ?? ""}:${mode ?? ""}:${threadId ?? ""}`;
  const activeKeyRef = useRef(threadKey);

  if (activeKeyRef.current !== threadKey) {
    activeKeyRef.current = threadKey;
    setSelected(DEFAULT_CHOICE);
    setReadyLeases([]);
    setHostScreen(false);
    remembered.current.clear();
  }

  const refresh = useCallback(async () => {
    if (!enabled || client === undefined || mode === undefined || threadId === undefined) return;
    const expectedKey = `${transport?.hostId ?? ""}:${mode}:${threadId}`;
    try {
      const answer = await client.request({
        kind: "overview",
        threadId,
        ...(mode === THREAD_ROUTE.folder ? { mode: THREAD_ROUTE.folder } : {}),
      });
      if (activeKeyRef.current !== expectedKey) return;
      if (answer.status !== "overview") {
        setReadyLeases([]);
        return;
      }
      const next = readyLeaseOptions(answer.leases, answer.providers);
      for (const entry of next) remembered.current.set(entry.id, entry.label);
      setHostScreen(answer.hostScreen === true);
      setReadyLeases(next);
    } catch {
      // Preserve last observed desktop choices on transient network errors.
    }
  }, [client, enabled, mode, threadId, transport?.hostId]);

  useEffect(() => {
    if (!enabled || client === undefined || mode === undefined || threadId === undefined) {
      setReadyLeases([]);
      setHostScreen(false);
      return;
    }
    void refresh();
    const timer = setInterval(() => {
      if (AppState.currentState === "active") void refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [client, enabled, mode, refresh, threadId]);

  const hasExplicitSelection = selected !== DEFAULT_CHOICE;
  const selectedIsReady =
    hasExplicitSelection && readyLeases.some((entry) => entry.id === selected);
  const stale = hasExplicitSelection && !selectedIsReady;
  const visible =
    enabled && client !== undefined && (readyLeases.length > 0 || hasExplicitSelection);

  const options: MobileDesktopDestinationOption[] = [];
  if (hostScreen) {
    options.push({ id: DEFAULT_CHOICE, label: t("This Mac") });
  } else if (readyLeases.length === 1 && readyLeases[0] !== undefined) {
    options.push({ id: DEFAULT_CHOICE, label: t`Auto (${readyLeases[0].label})` });
  } else if (readyLeases.length >= 2) {
    options.push({ id: DEFAULT_CHOICE, label: t("Choose desktop") });
  } else {
    options.push({ id: DEFAULT_CHOICE, label: t("No desktop") });
  }
  for (const lease of readyLeases) options.push(lease);
  if (stale) {
    options.push({
      id: selected,
      label: t`${remembered.current.get(selected) ?? t("Desktop")} (ended)`,
    });
  }

  let selectionForSend: ComputerUseDestinationSelection | undefined;
  if (hasExplicitSelection) {
    try {
      selectionForSend = { kind: "desktop-lease", leaseId: decodeDesktopLeaseId(selected) };
    } catch {
      selectionForSend = undefined;
    }
  }

  return {
    visible,
    value: selected,
    options,
    stale,
    selectionForSend,
    onChange: setSelected,
  };
}
