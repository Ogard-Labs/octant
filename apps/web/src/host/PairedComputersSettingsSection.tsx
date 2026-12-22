import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
} from "react";
import type { RemotePairingClient } from "@octant/client-runtime";
import { carriedByRelay } from "@octant/client-runtime/host-connection-failure";
import { classifyMachineConnectionPath, machineConnectionPathLabel } from "@octant/domain";
import { failureMessage } from "../lib/failureMessage";
import {
  SettingRow,
  SettingsAddField,
  SettingsSection,
  SettingsState,
} from "../settings/primitives";
import { decodeConnectHostStatus } from "@octant/contracts/octant-connect";
import type {
  HubAdministrationBridge,
  PairedComputer,
  PairedComputersBridge,
  PairedHostAwayRoute,
} from "../shell/hostBridge";
import { FoundComputers, useComputerSearch } from "./FoundComputers";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { ArrowDown, ArrowUp } from "../ui/icons";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantDialogFooter } from "../ui/base/OctantDialogParts";
import { OctantField, OctantFieldError, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { PairedComputerClaim, type PairedComputerPairing } from "./PairedComputerClaim";
import { useHostFederationStack } from "./useHostFederationLifecycle";
import { DisconnectComputer, hostConnectionGuidance } from "./FederatedHostsLifecyclePanel";

function LocalEnvironmentChoice({
  change,
}: {
  readonly change: (enabled?: boolean) => Promise<boolean>;
}) {
  const [enabled, setEnabled] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let closed = false;
    void change().then(
      (value) => {
        if (!closed) setEnabled(value);
      },
      () => {
        if (!closed) setFailed(true);
      },
    );
    return () => {
      closed = true;
    };
  }, [change]);
  async function save(next: boolean) {
    setBusy(true);
    try {
      setEnabled(await change(next));
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <SettingRow
      settingId="desktop-local-environment"
      scope="app"
      label="Local environment"
      description="Turn off to use only paired computers next time you open Octant, leaving any running services alone."
    >
      {enabled !== undefined && (
        <OctantSwitch
          checked={enabled}
          disabled={busy}
          label="Local environment"
          onCheckedChange={(value) => void save(value)}
        />
      )}
      {failed && (
        <SettingsState kind="error">
          Couldn’t read or save the local environment choice.
        </SettingsState>
      )}
    </SettingRow>
  );
}

function ComputerRoutes({
  computer,
  order,
  active,
  save,
}: {
  readonly computer: PairedComputer;
  readonly order: ReadonlyArray<string>;
  readonly active: string | undefined;
  readonly save: (order: ReadonlyArray<string> | "automatic") => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  async function choose(next: ReadonlyArray<string> | "automatic") {
    setBusy(true);
    try {
      await save(next);
    } finally {
      setBusy(false);
    }
  }
  function move(origin: string, index: number) {
    const next = order.filter((item) => item !== origin);
    next.splice(index, 0, origin);
    void choose(next);
  }
  return (
    <div className="settings-panel__stack">
      <div className="host-settings__controls">
        <strong>{computer.manualRouteOrder ? "Manual order" : "Automatic · LAN first"}</strong>
        {computer.manualRouteOrder && (
          <OctantButton
            type="button"
            variant="secondary"
            size="sm"
            aria-label={"Use automatic order for " + computer.displayName}
            disabled={busy}
            onClick={() => void choose("automatic")}
          >
            Use automatic order
          </OctantButton>
        )}
      </div>
      <p className="host-settings__note">
        Changes apply on the next connection. Offline routes failed the last check.
      </p>
      <ol className="host-settings__routes">
        {order.map((origin, index) => {
          const status =
            active === origin
              ? "In use"
              : computer.offlineRoutes?.includes(origin)
                ? "Offline"
                : "Standby";
          return (
            <li key={origin}>
              <span>
                {index + 1}. {machineConnectionPathLabel(classifyMachineConnectionPath(origin))} ·{" "}
                <span>{status}</span>
                <br />
                {origin}
              </span>
              <div className="host-settings__controls">
                <OctantIconButton
                  label={"Move " + origin + " up"}
                  disabled={busy || index === 0}
                  onClick={() => move(origin, index - 1)}
                >
                  <ArrowUp size={16} />
                </OctantIconButton>
                <OctantIconButton
                  label={"Move " + origin + " down"}
                  disabled={busy || index === order.length - 1}
                  onClick={() => move(origin, index + 1)}
                >
                  <ArrowDown size={16} />
                </OctantIconButton>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Whether this app's own computer is signed in to Octant Connect; undefined where it cannot be. */
function useSignedInToConnect(hub: HubAdministrationBridge | undefined): boolean | undefined {
  const [signedIn, setSignedIn] = useState<boolean>();
  const request = hub?.hubAdministrationRequest;
  useEffect(() => {
    let closed = false;
    void request?.("connect-status")
      .then(({ body, status }) => {
        if (closed || status !== 200) return;
        const now = decodeConnectHostStatus(body).signedIn;
        setSignedIn(now !== undefined && now.contact !== "ended" && now.role !== "computer");
      })
      .catch(() => undefined);
    return () => {
      closed = true;
    };
  }, [request]);
  return signedIn;
}

const AWAY_ROUTES: ReadonlyArray<{ readonly id: PairedHostAwayRoute; readonly label: string }> = [
  { id: "direct", label: "Private network only" },
  { id: "entrance", label: "Its public entrance" },
  { id: "connect", label: "Octant Connect" },
];

/**
 * Pairing this desktop app with another computer from the app pairing code
 * that computer shows. The pasted text goes to the main process as it is;
 * main reads it, checks that computer's key against the code's pin, and
 * hands back the ticket. This window claims it with its own device key, the
 * person compares the codes and approves on the other computer, and the
 * computer joins the Environments filter like any other host.
 */
export function PairedComputersSettingsSection({
  bridge,
  hub,
  pairingClient,
  pairingTargetName: mapTargetName,
  searchRequests = 0,
  onOpenComputer,
  onPaired,
  onCancel,
}: {
  readonly bridge: PairedComputersBridge;
  /** This computer's own host, which holds the Octant Connect sign-in; absent without one. */
  readonly hub?: HubAdministrationBridge | undefined;
  /** Replaces the transport-backed pairing client; only tests do. */
  readonly pairingClient?: RemotePairingClient;
  /** Computer chosen from the connections map to pair directly with. */
  readonly pairingTargetName?: string;
  /** Counts how often Add computer was pressed; each press looks once on Tailscale. */
  readonly searchRequests?: number;
  readonly onOpenComputer?: (hostId: string) => void;
  /** In a destination picker show just the pairing flow, then return to its computer list. */
  readonly onPaired?: (name: string) => void;
  readonly onCancel?: () => void;
}) {
  const federation = useHostFederationStack();
  const signedInToConnect = useSignedInToConnect(hub);
  const codeId = useId();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  // What was wrong with the pasted code, under its field until it is edited.
  const [codeProblem, setCodeProblem] = useState<string>();
  const [message, setMessage] = useState<{
    readonly kind: "success" | "error";
    readonly text: string;
  }>();
  const [forgetting, setForgetting] = useState<PairedComputer>();
  const [rotating, setRotating] = useState<{
    readonly computer: PairedComputer;
    readonly hostId: string;
  }>();
  const [rotatingOrigin, setRotatingOrigin] = useState<string>();
  const [claiming, setClaiming] = useState<PairedComputerPairing>();
  // Main can finish checking a code after the picker closes. Until the claim
  // mounts and owns cleanup, the form is responsible for that staged pin.
  const pending = useRef<{ origin?: string } | undefined>(undefined);
  useLayoutEffect(
    () => () => {
      const origin = pending.current?.origin;
      pending.current = undefined;
      if (origin) void bridge.settlePairedComputer(origin, "abandoned").catch(() => undefined);
    },
    [bridge],
  );
  useLayoutEffect(() => {
    if (claiming && federation) pending.current = undefined;
  }, [claiming, federation]);
  // The lifecycle changes in place; reading it through the store keeps each
  // row's connection note current without a poll.
  const connected = useSyncExternalStore(
    (listener) => federation?.lifecycle.subscribe(listener) ?? (() => {}),
    () => federation?.lifecycle.list(),
    () => federation?.lifecycle.list(),
  );
  const search = useComputerSearch(bridge.discoverComputers, searchRequests);
  // A found computer chosen here names the code field until the map names another.
  const [chosen, setChosen] = useState<PairedComputer>();
  useEffect(() => setChosen(undefined), [mapTargetName, searchRequests]);
  const pairingTargetName = chosen?.displayName ?? mapTargetName;
  const forgetOpener = useRef<HTMLElement | null>(null);
  const rotateOpener = useRef<HTMLElement | null>(null);
  const [computers, setComputers] = useState<ReadonlyArray<PairedComputer>>([]);

  const refresh = useCallback(async () => {
    if (onPaired) return;
    try {
      setComputers(await bridge.listPairedComputers());
    } catch (error) {
      setMessage({
        kind: "error",
        text: failureMessage(error, "Octant couldn't list paired computers."),
      });
    }
  }, [bridge, onPaired]);

  // Direct until chosen and kept by this app alone: the computer's own person
  // still decides whether this device may come through either way.
  const chooseAwayRoute = useCallback(
    async (computer: PairedComputer, route: PairedHostAwayRoute) => {
      const changed = await bridge.setPairedComputerAwayRoute?.(computer.origin, route);
      if (changed !== true) {
        setMessage({ kind: "error", text: "Octant couldn't change that choice." });
      }
      await refresh();
    },
    [bridge, refresh],
  );

  const connectionStates = connected?.map((host) => host.hostId + ":" + host.state).join(",");
  useEffect(() => {
    void refresh();
  }, [refresh, connectionStates]);

  const pair = async () => {
    const attempt: { origin?: string } = {};
    pending.current = attempt;
    setBusy(true);
    setMessage(undefined);
    setCodeProblem(undefined);
    try {
      const outcome = await bridge.pairWithPairingCode(code);
      if (pending.current !== attempt) {
        if (outcome.status === "verified") {
          await bridge
            .settlePairedComputer(outcome.computer.origin, "abandoned")
            .catch(() => undefined);
        }
        return;
      }
      if (outcome.status === "refused") {
        setCodeProblem(outcome.message);
        return;
      }
      attempt.origin = outcome.computer.origin;
      setCode("");
      setClaiming({ computer: outcome.computer, ticket: outcome.ticket, pin: outcome.pin });
      await refresh();
    } catch (error) {
      setCodeProblem(failureMessage(error, "Octant couldn't read that pairing code."));
    } finally {
      setBusy(false);
    }
  };

  const finishClaim = useCallback(
    (outcome: "paired" | "left") => {
      const finished = claiming;
      setClaiming(undefined);
      if (finished === undefined) return;
      if (outcome === "paired") {
        if (onPaired) {
          onPaired(finished.computer.displayName);
          return;
        }
        setMessage({ kind: "success", text: `Paired ${finished.computer.displayName}.` });
        setChosen(undefined);
        void refresh();
        return;
      }
      // Leaving before the host approved keeps nothing: main drops the pin it
      // staged for this code and leaves any earlier pairing of that computer alone.
      void bridge
        .settlePairedComputer(finished.computer.origin, "abandoned")
        .catch(() => undefined)
        .finally(() => void refresh());
    },
    [bridge, claiming, refresh, onPaired],
  );

  const forget = async (computer: PairedComputer) => {
    setForgetting(undefined);
    setMessage(undefined);
    try {
      // The record and device key this window holds go first, and that removal
      // asks main to drop the pin; a computer with a pin but no record here
      // (an interrupted pairing) is forgotten directly.
      const registered = (await federation?.registry.list())?.find(
        (host) => host.kind === "remote" && host.origin === computer.origin,
      );
      let warning: string | undefined;
      if (federation !== undefined && registered !== undefined) {
        warning = (await federation.lifecycle.removeLocal(registered.hostId)).warning;
      }
      const stillPinned = (await bridge.listPairedComputers()).some(
        (entry) => entry.origin === computer.origin,
      );
      if (stillPinned) {
        const outcome = await bridge.forgetPairedComputer(computer.origin);
        if (outcome.status === "refused") {
          setMessage({ kind: "error", text: outcome.message });
          return;
        }
        warning ??= outcome.warning;
      }
      setMessage(
        warning === undefined
          ? { kind: "success", text: `Forgot ${computer.displayName}.` }
          : { kind: "error", text: warning },
      );
    } catch (error) {
      setMessage({
        kind: "error",
        text: failureMessage(error, "Octant couldn't forget that computer."),
      });
    } finally {
      await refresh();
    }
  };

  const rotateKey = async (entry: {
    readonly computer: PairedComputer;
    readonly hostId: string;
  }) => {
    setRotating(undefined);
    setRotatingOrigin(entry.computer.origin);
    setMessage(undefined);
    try {
      const outcome = await federation?.lifecycle.rotateKey?.(entry.hostId);
      if (outcome === undefined) {
        setMessage({ kind: "error", text: "Octant couldn't rotate that device key." });
        return;
      }
      if (!outcome.ok) {
        setMessage({
          kind: "error",
          text:
            outcome.reason ??
            `Octant couldn't rotate the device key for ${entry.computer.displayName}.`,
        });
        return;
      }
      setMessage(
        outcome.warning === undefined
          ? {
              kind: "success",
              text: `Rotated the device key for ${entry.computer.displayName} and reconnected.`,
            }
          : { kind: "error", text: outcome.warning },
      );
    } catch (error) {
      setMessage({
        kind: "error",
        text: failureMessage(
          error,
          `Octant couldn't rotate the device key for ${entry.computer.displayName}.`,
        ),
      });
    } finally {
      setRotatingOrigin(undefined);
      await refresh();
    }
  };

  const connectionNote = (computer: PairedComputer): string => {
    const host = connected?.find((entry) => entry.origin === computer.origin);
    if (connected === undefined) return "Checking connection…";
    if (host === undefined) return "Not connected in this window. Forget it and pair again.";
    if (onOpenComputer)
      return (
        hostConnectionGuidance(host) ??
        (host.state === "ready"
          ? "Connected"
          : host.state === "connecting"
            ? "Connecting…"
            : "Offline")
      );
    return host.state === "ready" ? "Connected" : "Not connected right now";
  };

  async function reconnect(hostId: string) {
    if (!federation) return;
    setMessage(undefined);
    try {
      const result = await federation.lifecycle.reconnect(hostId);
      if (!result.ok) setMessage({ kind: "error", text: result.reason ?? "Couldn’t reconnect." });
    } catch (error) {
      setMessage({ kind: "error", text: failureMessage(error, "Couldn’t reconnect.") });
    }
  }

  // An app that cannot relay should offer no choice or setup instructions.
  const awayNote = (computer: PairedComputer): string => {
    if (bridge.setPairedComputerAwayRoute === undefined) return "";
    switch (computer.away?.route ?? "direct") {
      case "direct":
        return " · Away: private network only.";
      case "entrance":
        return computer.away?.entranceKnown === true
          ? " · When it is out of reach, Octant tries its public entrance."
          : " · Connect directly once to learn where its public entrance is.";
      case "connect":
        return signedInToConnect === false
          ? " · Sign in under Settings › Octant Connect to reach it when away."
          : " · When it is out of reach, Octant tries Octant Connect.";
    }
  };
  // Octant Connect is offered to an app that can sign in, and stays shown where it was chosen.
  const awayRoutes = (computer: PairedComputer) =>
    AWAY_ROUTES.filter(
      ({ id }) =>
        id !== "connect" || signedInToConnect !== undefined || computer.away?.route === "connect",
    );

  const pairDisabled =
    busy || claiming !== undefined || federation === undefined || code.trim().length === 0;
  const codeErrorId = `${codeId}-error`;
  const codeReasonId = `${codeId}-reason`;
  // In the picker's dialog, why Pair waits is its footer's one line.
  const codeMissing = !busy && claiming === undefined && code.trim().length === 0;
  const codeField = {
    ...(codeProblem === undefined
      ? {}
      : { "aria-describedby": codeErrorId, "aria-invalid": true as const }),
    autoComplete: "off",
    id: codeId,
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      setCode(event.target.value);
      setCodeProblem(undefined);
    },
    placeholder: "Paste the pairing code",
    spellCheck: false,
    value: code,
  };
  // A refused code is said under the field it is about, in red, as every
  // field's problem is; a red card under the group sat apart from it.
  const codeError =
    codeProblem === undefined ? null : (
      <OctantFieldError id={codeErrorId}>{codeProblem}</OctantFieldError>
    );
  // In a Settings row the code is one line with Pair beside it, the row's
  // title naming it; a three-line mono block was the heaviest field on the page.
  const entry = onCancel ? (
    <div className="grid gap-3">
      <OctantField>
        <OctantFieldLabel htmlFor={codeId}>Pairing code</OctantFieldLabel>
        <OctantInput {...codeField} />
        {codeError}
      </OctantField>
      <OctantDialogFooter
        {...(codeMissing ? { reason: "Paste a pairing code.", reasonId: codeReasonId } : {})}
      >
        <OctantButton type="button" variant="outline" onClick={onCancel}>
          Cancel
        </OctantButton>
        <OctantButton
          {...(codeMissing ? { "aria-describedby": codeReasonId } : {})}
          disabled={pairDisabled}
          onClick={() => void pair()}
          type="button"
          variant="default"
        >
          Pair
        </OctantButton>
      </OctantDialogFooter>
    </div>
  ) : (
    // The shared add form: the code at the controls' width with Pair beside
    // it, on one line at the row's end, so the row keeps its sentence.
    <SettingsAddField error={codeError}>
      <OctantInput
        {...codeField}
        aria-label="Pairing code"
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          if (!pairDisabled) void pair();
        }}
      />
      <OctantButton
        disabled={pairDisabled}
        onClick={() => void pair()}
        size="sm"
        type="button"
        variant="secondary"
      >
        Pair
      </OctantButton>
    </SettingsAddField>
  );
  const claim =
    claiming === undefined || federation === undefined ? null : (
      <PairedComputerClaim
        bridge={bridge}
        federation={federation}
        {...(pairingClient === undefined ? {} : { client: pairingClient })}
        onFinished={finishClaim}
        pairing={claiming}
      />
    );
  if (onPaired) {
    return (
      <div className={onCancel ? "grid gap-3" : "settings-panel__stack"}>
        {claim ?? (
          <>
            <p className={onCancel ? "octant-confirmation__description" : undefined}>
              Paste the pairing code from Settings › Remote access on your other computer.
              {onCancel ? null : " You’ll review move access separately."}
            </p>
            {entry}
          </>
        )}
        {message && <SettingsState kind={message.kind}>{message.text}</SettingsState>}
      </div>
    );
  }

  return (
    <SettingsSection title="Other computers">
      <div className="setgroup">
        {bridge.localEnvironment && <LocalEnvironmentChoice change={bridge.localEnvironment} />}
        <SettingRow
          description={
            pairingTargetName === undefined
              ? "Paste the pairing code made on the other computer in Settings › Remote access."
              : `Paste the pairing code made on ${pairingTargetName} in Settings › Remote access.`
          }
          more={
            <>
              From a terminal on that computer, <code>octant pair</code> makes one too. Octant
              checks that computer&apos;s own certificate key against the code before it sends
              anything.
            </>
          }
          label={
            pairingTargetName === undefined
              ? "Pair with another computer"
              : `Pair with ${pairingTargetName}`
          }
          scope="app"
          settingId="paired-computers-code"
        >
          {entry}
        </SettingRow>
        {claiming === undefined || federation === undefined ? null : (
          <SettingRow
            description="Compare this code with the one on that computer, then approve there."
            label={`Pairing ${claiming.computer.displayName}`}
            scope="app"
            settingId="paired-computers-claim"
          >
            {claim}
          </SettingRow>
        )}
        {bridge.discoverComputers === undefined ? null : (
          <FoundComputers
            disabled={busy || claiming !== undefined}
            onChoose={(computer) => {
              setChosen(computer);
              document.getElementById(codeId)?.focus();
            }}
            paired={computers}
            search={search}
          />
        )}
        {computers.map((computer) => {
          const snapshot = connected?.find((entry) => entry.origin === computer.origin);
          const session =
            snapshot?.state === "ready"
              ? federation?.transports.get(snapshot.hostId)?.connection?.session()
              : undefined;
          const relayed = carriedByRelay(session);
          const active = relayed ? undefined : session?.origin;
          const paths = computer.routeOrder;
          const changeOrder = bridge.setPairedComputerRouteOrder;
          const inUse = relayed
            ? computer.away?.route === "connect"
              ? " · Through Connect"
              : " · Through its public entrance"
            : active && paths && changeOrder
              ? " · " +
                machineConnectionPathLabel(classifyMachineConnectionPath(active)) +
                " in use"
              : "";
          const routeLabel = (paths && changeOrder ? " · " + paths.length + " routes" : "") + inUse;
          const canRotate =
            snapshot !== undefined &&
            snapshot.state === "ready" &&
            federation?.lifecycle.rotateKey !== undefined;
          return (
            <SettingRow
              description={`${computer.origin} · ${connectionNote(computer)}${routeLabel}${awayNote(computer)}`}
              more={
                paths && changeOrder ? (
                  <ComputerRoutes
                    computer={computer}
                    order={paths}
                    active={active}
                    save={async (order) => {
                      try {
                        const saved = await changeOrder(computer.origin, order);
                        setMessage(
                          saved
                            ? undefined
                            : { kind: "error", text: "The routes changed. Review them again." },
                        );
                      } catch (error) {
                        setMessage({
                          kind: "error",
                          text: failureMessage(error, "Couldn't change the route order."),
                        });
                      }
                      await refresh();
                    }}
                  />
                ) : undefined
              }
              key={computer.origin}
              label={computer.displayName}
              scope="app"
              settingId={`paired-computer-${computer.origin}`}
            >
              <div className="host-settings__controls">
                {onOpenComputer && snapshot?.state === "ready" && (
                  <OctantButton
                    type="button"
                    size="sm"
                    variant="secondary"
                    aria-label={"Open " + computer.displayName}
                    onClick={() => onOpenComputer(snapshot.hostId)}
                  >
                    Open
                  </OctantButton>
                )}
                {onOpenComputer && snapshot && <DisconnectComputer host={snapshot} />}
                {onOpenComputer &&
                  snapshot?.actions.canReconnect &&
                  snapshot.state !== "connecting" && (
                    <OctantButton
                      type="button"
                      size="sm"
                      variant="secondary"
                      aria-label={"Reconnect to " + computer.displayName}
                      onClick={() => void reconnect(snapshot.hostId)}
                    >
                      Reconnect
                    </OctantButton>
                  )}
                {bridge.setPairedComputerAwayRoute === undefined ? null : (
                  <OctantSelectField
                    aria-label={`How to reach ${computer.displayName} when away`}
                    onValueChange={(route) =>
                      void chooseAwayRoute(computer, route as PairedHostAwayRoute)
                    }
                    options={awayRoutes(computer)}
                    popupAlign="end"
                    value={computer.away?.route ?? "direct"}
                  />
                )}
                {canRotate ? (
                  <OctantButton
                    aria-haspopup="dialog"
                    aria-label={`Rotate key for ${computer.displayName}`}
                    disabled={rotatingOrigin === computer.origin}
                    onClick={(event) => {
                      rotateOpener.current = event.currentTarget;
                      setRotating({ computer, hostId: snapshot.hostId });
                    }}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    {rotatingOrigin === computer.origin ? "Rotating…" : "Rotate key…"}
                  </OctantButton>
                ) : null}
                <OctantButton
                  aria-haspopup="dialog"
                  aria-label={`Forget ${computer.displayName}`}
                  onClick={(event) => {
                    forgetOpener.current = event.currentTarget;
                    setForgetting(computer);
                  }}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Forget…
                </OctantButton>
              </div>
            </SettingRow>
          );
        })}
      </div>
      <OctantDialogPresence>
        {rotating === undefined ? null : (
          <OctantConfirmDialog
            cancelLabel="Keep current key"
            confirmLabel="Rotate key"
            destructive
            onCancel={() => setRotating(undefined)}
            onConfirm={() => void rotateKey(rotating)}
            restoreFocus={rotateOpener}
            title={`Rotate key for ${rotating.computer.displayName}?`}
          >
            Replace this app&apos;s saved device key for {rotating.computer.displayName}? The
            current key stops working immediately and cannot be restored. This computer stays paired
            and reconnects with the new key.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {forgetting === undefined ? null : (
          <OctantConfirmDialog
            cancelLabel="Keep it"
            confirmLabel="Forget computer"
            destructive
            onCancel={() => setForgetting(undefined)}
            onConfirm={() => void forget(forgetting)}
            restoreFocus={forgetOpener}
            title={`Forget ${forgetting.displayName}?`}
          >
            Octant removes this app's saved key for it, closes the pages of its servers opened here,
            and stops reaching it. To pair again, make a new pairing code on that computer. That
            computer keeps listing this device until you revoke it there.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
      {message === undefined ? null : (
        <SettingsState kind={message.kind}>{message.text}</SettingsState>
      )}
    </SettingsSection>
  );
}
