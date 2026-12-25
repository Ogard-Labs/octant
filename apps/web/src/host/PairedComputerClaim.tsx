import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createRemotePairingClient, type RemotePairingClient } from "@octant/client-runtime";
import { useSettingsDisplay } from "../privacy/displayMask";
import { useRemotePairing, REMOTE_WEB_BUILD_VERSION } from "../remote/useRemotePairing";
import { SettingsFactList, SettingsState } from "../settings/primitives";
import type { PairedComputer, PairedComputersBridge } from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantField, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { createPairedComputerFetch } from "./pairedComputerFetch";
import type { HostFederationStack } from "./useHostFederationLifecycle";

export interface PairedComputerPairing {
  readonly computer: PairedComputer;
  readonly ticket: { readonly ticketId: string; readonly ticketProof: string };
  readonly pin: string;
}

const NO_REPLACEMENT = (): void => {};

/**
 * Claims the pairing ticket main handed back, with a device key made and kept
 * in this window. The claim travels through the desktop's main process, which
 * holds it to the pin the code carried; the person compares the code shown
 * here with the one on the other computer and approves there. Once approved,
 * the computer is in this window's registry and the federation lifecycle
 * connects it like any other host.
 */
export function PairedComputerClaim(props: {
  readonly bridge: Pick<PairedComputersBridge, "requestPairedComputer" | "settlePairedComputer">;
  readonly federation: HostFederationStack;
  readonly pairing: PairedComputerPairing;
  /** What its row calls the computer; the name the code gave it without one. */
  readonly name?: string;
  /** Replaces the transport-backed client; only tests do. */
  readonly client?: RemotePairingClient;
  /** Said once the computer is connected, or when the person leaves without pairing it. */
  readonly onFinished: (outcome: "paired" | "left") => void;
}) {
  const { bridge, federation, pairing } = props;
  const name = props.name ?? pairing.computer.displayName;
  const display = useSettingsDisplay();
  const labelId = useId();
  const [deviceLabel, setDeviceLabel] = useState("Octant desktop");
  const client = useMemo(
    () =>
      props.client ??
      createRemotePairingClient({
        baseUrl: pairing.computer.origin,
        fetch: createPairedComputerFetch(bridge),
        webBuildVersion: REMOTE_WEB_BUILD_VERSION,
        deviceKeyStore: federation.deviceKeyStore,
        listenerTrust: { kind: "pinned", pin: pairing.pin },
      }),
    [bridge, federation.deviceKeyStore, pairing.computer.origin, pairing.pin, props.client],
  );
  const [connecting, setConnecting] = useState<"idle" | "connecting" | "missing">("idle");
  const { settlePairedComputer } = bridge;
  // Once the host approved, or the person left, the pin is no longer this
  // component's to drop.
  const settledRef = useRef(false);
  const flow = useRemotePairing({
    baseUrl: pairing.computer.origin,
    ticket: pairing.ticket,
    client,
    hostRegistry: federation.registry,
    deviceKeyStore: federation.deviceKeyStore,
    replaceFragment: NO_REPLACEMENT,
    onApproved: () => {
      settledRef.current = true;
      // The desktop keeps its pin only now; until then it held the code's pin
      // for the claim alone.
      void settlePairedComputer(pairing.computer.origin, "approved").then(
        (settled) => setConnecting(settled.status === "settled" ? "connecting" : "missing"),
        () => setConnecting("missing"),
      );
    },
  });
  // Main staged the code's pin when it verified the code. Closing Settings, or
  // moving to another section, before the host approves abandons that pairing:
  // main drops only what it staged, so a computer already paired is untouched.
  // The abandon waits a tick so a development double mount, which unmounts and
  // remounts at once, cancels it.
  const forgetTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pairedOrigin = pairing.computer.origin;
  useEffect(() => {
    if (forgetTimer.current !== undefined) {
      clearTimeout(forgetTimer.current);
      forgetTimer.current = undefined;
    }
    return () => {
      forgetTimer.current = setTimeout(() => {
        forgetTimer.current = undefined;
        if (settledRef.current) return;
        settledRef.current = true;
        void settlePairedComputer(pairedOrigin, "abandoned").catch(() => undefined);
      }, 0);
    };
  }, [settlePairedComputer, pairedOrigin]);
  const { lifecycle } = federation;
  const { onFinished: finish } = props;
  const onFinished = useCallback(
    (outcome: "paired" | "left"): void => {
      settledRef.current = true;
      finish(outcome);
    },
    [finish],
  );
  useEffect(() => {
    if (connecting !== "connecting") return;
    let cancelled = false;
    void lifecycle.sync().then(() => {
      if (cancelled) return;
      const known = lifecycle.list().some((host) => host.origin === pairing.computer.origin);
      if (known) onFinished("paired");
      else setConnecting("missing");
    });
    return () => {
      cancelled = true;
    };
  }, [connecting, lifecycle, onFinished, pairing.computer.origin]);

  const { screen } = flow;
  // `entry` is where the flow lands after Cancel or Close; it is also the
  // screen before the ticket is read, which is not leaving.
  const started = useRef(false);
  useEffect(() => {
    if (screen.kind !== "entry") started.current = true;
    else if (started.current) onFinished("left");
  }, [screen.kind, onFinished]);

  if (connecting === "missing") {
    return (
      <SettingsState kind="error">
        {name} approved this computer, but Octant couldn't finish saving it. Forget it and pair
        again.
      </SettingsState>
    );
  }
  switch (screen.kind) {
    case "requesting-hello":
    case "claiming":
    case "approved":
    case "resuming":
    case "resumed":
    case "entry":
      return <SettingsState kind="loading">Contacting {name}…</SettingsState>;
    case "confirm":
      return (
        <div className="settings-panel__stack">
          <SettingsFactList
            facts={[
              { label: "Computer", value: display.text(screen.hostHello.displayName, "host") },
              {
                label: "Key fingerprint",
                value: (
                  <span className="oct-meta--mono">{screen.hostHello.hostKeyFingerprint}</span>
                ),
              },
            ]}
          />
          <OctantField>
            <OctantFieldLabel htmlFor={labelId}>Name for this computer</OctantFieldLabel>
            <OctantInput id={labelId} {...display.field(deviceLabel, setDeviceLabel, "host")} />
          </OctantField>
          <div className="host-settings__controls">
            <OctantButton
              onClick={() => flow.confirmPairing(deviceLabel.trim() || "Octant desktop")}
              size="sm"
              type="button"
              variant="default"
            >
              Ask {name} to approve
            </OctantButton>
            <OctantButton onClick={flow.reset} size="sm" type="button" variant="secondary">
              Cancel
            </OctantButton>
          </div>
        </div>
      );
    case "waiting":
      return (
        <div className="settings-panel__stack">
          <SettingsFactList
            facts={[
              {
                label: "Comparison code",
                value: <span className="oct-meta--mono">{screen.claim.comparisonCode}</span>,
              },
              {
                label: "Your key fingerprint",
                value: <span className="oct-meta--mono">{screen.claim.deviceKeyFingerprint}</span>,
              },
            ]}
          />
          <SettingsState kind="loading">
            Waiting for {name}. Approve there only if it shows the same comparison code.
          </SettingsState>
          <div className="host-settings__controls">
            <OctantButton onClick={flow.reset} size="sm" type="button" variant="secondary">
              Cancel
            </OctantButton>
          </div>
        </div>
      );
    case "failed":
      return (
        <div className="settings-panel__stack">
          <SettingsState kind="error">{display.text(screen.message)}</SettingsState>
          <div className="host-settings__controls">
            {screen.category === "unavailable" || screen.category === "rate-limited" ? (
              <OctantButton onClick={flow.retry} size="sm" type="button" variant="secondary">
                Try again
              </OctantButton>
            ) : null}
            <OctantButton onClick={flow.reset} size="sm" type="button" variant="secondary">
              Close
            </OctantButton>
          </div>
        </div>
      );
  }
}
