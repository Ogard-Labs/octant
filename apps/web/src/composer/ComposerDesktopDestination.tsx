import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { DesktopPaneClient } from "@octant/client-runtime/desktop-pane-client";
import type {
  ComputerUseDestinationSelection,
  DesktopLease,
  DesktopLeaseId,
  DesktopLeaseMode,
  LeasableDesktopProvider,
} from "@octant/contracts";
import { decodeDesktopLeaseId } from "@octant/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { desktopWhere, providerName } from "../desktop/desktopPaneModel";
import type { OctantSelectOption } from "../ui/base/OctantSelect";
import { Monitor } from "../ui/icons";
import { useRegisterComposerMenuAction } from "./ComposerMenuActions";
import { ComposerMark } from "./ComposerMark";

/** Custom window event fired by DesktopPane when a lease starts or ends. */
export const DESKTOP_LEASES_CHANGED_EVENT = "octant-desktop-leases-changed";

const REFRESH_INTERVAL_MS = 3_000;
const DEFAULT_CHOICE = "default";

export function notifyDesktopLeasesChanged(threadId: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(DESKTOP_LEASES_CHANGED_EVENT, { detail: { threadId } }));
}

export interface ReadyDesktopChoice {
  readonly leaseId: DesktopLeaseId;
  readonly label: string;
}

export interface ThreadDesktopDestinationState {
  readonly visible: boolean;
  readonly value: string;
  readonly options: ReadonlyArray<OctantSelectOption>;
  readonly stale: boolean;
  /** The explicit `computerUseDestination` to send, or `undefined` to preserve the host default. */
  readonly selectionForSend: ComputerUseDestinationSelection | undefined;
  readonly onChange: (value: string) => void;
}

function readyLeaseChoices(
  leases: ReadonlyArray<DesktopLease>,
  providers: ReadonlyArray<LeasableDesktopProvider>,
): ReadonlyArray<ReadyDesktopChoice> {
  const ready = leases.filter((lease) => lease.state === "ready");
  return ready.map((lease, index) => {
    const base = providerName(providers, lease.providerId);
    const where = desktopWhere(providers, lease);
    const detail = where === undefined ? base : `${base} · ${where}`;
    const prefix = ready.length > 1 ? `Desktop ${index + 1}` : "Desktop";
    return {
      leaseId: lease.leaseId,
      label: `${prefix} · ${detail}`,
    };
  });
}

/**
 * Tracks a thread's ready disposable desktops and per-send destination choice.
 *
 * - On a Mac with its own screen, the default (`undefined`) targets this Mac,
 *   while any ready disposable desktop lease can be explicitly chosen.
 * - On a headless host with exactly one ready lease, the default (`undefined`)
 *   preserves the server's single-lease automatic binding.
 * - On a headless host with two or more ready leases, the server refuses to
 *   guess between them, so choosing a lease sends its explicit `leaseId`.
 * - If an explicitly chosen lease is released before send, it stays selected
 *   as `(ended)` and still sends its `leaseId` so the server returns a visible
 *   refusal instead of silently switching destinations.
 */
export function useThreadDesktopDestination(input: {
  readonly client: Pick<DesktopPaneClient, "request"> | undefined;
  readonly threadId: string;
  readonly mode?: DesktopLeaseMode;
  readonly enabled: boolean;
}): ThreadDesktopDestinationState {
  const { client, threadId, mode, enabled } = input;
  const [hostScreen, setHostScreen] = useState(false);
  const [readyLeases, setReadyLeases] = useState<ReadonlyArray<ReadyDesktopChoice>>([]);
  const [selected, setSelected] = useState<string>(DEFAULT_CHOICE);
  const rememberedLabels = useRef<Map<string, string>>(new Map());
  const activeThreadRef = useRef(threadId);

  // Reset selection when switching threads so one thread's lease never carries into another.
  if (activeThreadRef.current !== threadId) {
    activeThreadRef.current = threadId;
    setSelected(DEFAULT_CHOICE);
    setReadyLeases([]);
    setHostScreen(false);
    rememberedLabels.current.clear();
  }

  const refresh = useCallback(async () => {
    if (!enabled || client === undefined) return;
    try {
      const answer = await client.request({
        kind: "overview",
        threadId,
        ...(mode === THREAD_ROUTE.folder ? { mode: THREAD_ROUTE.folder } : {}),
      });
      if (activeThreadRef.current !== threadId) return;
      if (answer.status !== "overview") {
        setReadyLeases([]);
        return;
      }
      const next = readyLeaseChoices(answer.leases, answer.providers);
      for (const entry of next) {
        rememberedLabels.current.set(String(entry.leaseId), entry.label);
      }
      setHostScreen(answer.hostScreen === true);
      setReadyLeases(next);
    } catch {
      // Keep the last observed lease state on transient read errors.
    }
  }, [client, enabled, mode, threadId]);

  useEffect(() => {
    if (!enabled || client === undefined) {
      setReadyLeases([]);
      setHostScreen(false);
      return undefined;
    }
    void refresh();
    const timer = setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        void refresh();
      }
    }, REFRESH_INTERVAL_MS);
    const onChanged = (event: Event) => {
      const detail = (event as CustomEvent<{ readonly threadId?: string }>).detail;
      if (detail?.threadId === undefined || detail.threadId === threadId) {
        void refresh();
      }
    };
    if (typeof window !== "undefined") {
      window.addEventListener(DESKTOP_LEASES_CHANGED_EVENT, onChanged);
    }
    return () => {
      clearInterval(timer);
      if (typeof window !== "undefined") {
        window.removeEventListener(DESKTOP_LEASES_CHANGED_EVENT, onChanged);
      }
    };
  }, [client, enabled, refresh, threadId]);

  const hasExplicitSelection = selected !== DEFAULT_CHOICE;
  const selectedIsReady =
    hasExplicitSelection && readyLeases.some((entry) => String(entry.leaseId) === selected);
  const stale = hasExplicitSelection && !selectedIsReady;
  const visible =
    enabled && client !== undefined && (readyLeases.length > 0 || hasExplicitSelection);

  const options: Array<OctantSelectOption> = [];
  if (hostScreen) {
    options.push({ id: DEFAULT_CHOICE, label: "This Mac" });
  } else if (readyLeases.length === 1 && readyLeases[0] !== undefined) {
    options.push({ id: DEFAULT_CHOICE, label: `Auto (${readyLeases[0].label})` });
  } else if (readyLeases.length >= 2) {
    options.push({ id: DEFAULT_CHOICE, label: "Choose desktop" });
  } else {
    options.push({ id: DEFAULT_CHOICE, label: "No desktop" });
  }

  for (const lease of readyLeases) {
    options.push({ id: String(lease.leaseId), label: lease.label });
  }
  if (stale) {
    const label = rememberedLabels.current.get(selected) ?? "Desktop";
    options.push({ id: selected, label: `${label} (ended)` });
  }

  const selectionForSend: ComputerUseDestinationSelection | undefined = hasExplicitSelection
    ? { kind: "desktop-lease", leaseId: decodeDesktopLeaseId(selected) }
    : undefined;

  return {
    visible,
    value: selected,
    options,
    stale,
    selectionForSend,
    onChange: setSelected,
  };
}

/**
 * The computer this thread's computer use works on. It is chosen in the +
 * menu; while the person has chosen one the strip names it, and a press there
 * goes back to the default.
 */
export function ComposerDesktopDestination(props: {
  readonly state: ThreadDesktopDestinationState;
  readonly disabled?: boolean;
}) {
  const { state } = props;
  const disabled = props.disabled === true;
  useRegisterComposerMenuAction(
    "computer-destination",
    state.visible
      ? {
          label: "Computer destination",
          icon: <Monitor aria-hidden="true" size={16} />,
          disabled,
          onSelect: () => undefined,
          choices: { value: state.value, options: state.options, onChange: state.onChange },
        }
      : undefined,
  );
  if (!state.visible || state.value === DEFAULT_CHOICE) return null;
  const name = state.options.find((option) => option.id === state.value)?.label ?? "Desktop";
  return (
    <ComposerMark
      disabled={disabled}
      failed={state.stale}
      icon={<Monitor aria-hidden="true" size={16} />}
      label={`Computer destination: ${name}. Go back to the default`}
      name={name}
      onPress={() => state.onChange(DEFAULT_CHOICE)}
    />
  );
}
