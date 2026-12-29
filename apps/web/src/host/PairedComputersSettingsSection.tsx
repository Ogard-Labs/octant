import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type ReactNode,
} from "react";
import type { RemotePairingClient } from "@octant/client-runtime";
import { carriedByRelay, hostRelayOf } from "@octant/client-runtime/host-connection-failure";
import type { FederatedHostLifecycleSnapshot } from "@octant/client-runtime/host-federation-lifecycle";
import { classifyMachineConnectionPath, machineConnectionPathLabel } from "@octant/domain";
import { failureMessage } from "../lib/failureMessage";
import { useNumberedNames, useSettingsDisplay } from "../privacy/displayMask";
import {
  SettingRow,
  SettingsAddField,
  SettingsSection,
  SettingsState,
} from "../settings/primitives";
import type { PairedComputer, PairedComputersBridge } from "../shell/hostBridge";
import { FoundComputers, useComputerSearch } from "./FoundComputers";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { ArrowDown, ArrowUp } from "../ui/icons";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { RotateKeyConfirm } from "./deviceConfirms";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantDialogFooter } from "../ui/base/OctantDialogParts";
import { OctantField, OctantFieldError, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { PairedComputerClaim, type PairedComputerPairing } from "./PairedComputerClaim";
import { useHostFederationStack } from "./useHostFederationLifecycle";
import { ConnectionDiagnosisNote } from "./ConnectionDiagnosisNote";
import {
  DisconnectComputer,
  hostConnectionGuidance,
  HostStateWord,
  hubFacts,
} from "./FederatedHostsLifecyclePanel";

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
      description="Lets Octant work on this computer, not only on your paired computers."
      more="Off, Octant opens only paired computers. It changes the next time Octant opens, and services that already run here keep running."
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
  name,
  order,
  active,
  save,
}: {
  readonly computer: PairedComputer;
  /** The computer as its row names it. */
  readonly name: string;
  readonly order: ReadonlyArray<string>;
  readonly active: string | undefined;
  readonly save: (order: ReadonlyArray<string> | "automatic") => Promise<void>;
}) {
  const routeName = useNumberedNames(order, (number) => `Route ${number}`);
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
            aria-label={"Use automatic order for " + name}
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
                {routeName(origin, origin)}
              </span>
              <div className="host-settings__controls">
                <OctantIconButton
                  label={"Move " + routeName(origin, origin) + " up"}
                  disabled={busy || index === 0}
                  onClick={() => move(origin, index - 1)}
                >
                  <ArrowUp size={16} />
                </OctantIconButton>
                <OctantIconButton
                  label={"Move " + routeName(origin, origin) + " down"}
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

interface PairedComputersOptions {
  readonly bridge: PairedComputersBridge;
  /** Replaces the transport-backed pairing client; only tests do. */
  readonly pairingClient?: RemotePairingClient;
  /** Computer chosen from the connections map to pair directly with. */
  readonly pairingTargetName?: string;
  /** Counts how often Add computer was pressed; each press looks once on Tailscale. */
  readonly searchRequests?: number;
}

const relayWords = (relay: ReturnType<typeof hostRelayOf>): string => {
  switch (relay) {
    case "connect":
      return "Through Octant Connect";
    case "entrance":
      return "Through its public entrance";
    case undefined:
      return "Through a relay";
  }
};

/** What a computer's row says and offers on top of its pairing, where it is on Octant Connect too. */
export interface PairedComputerOnConnect {
  readonly note: string;
  /** Where and when it was accepted, once it was. */
  readonly more: string | undefined;
  readonly controls: ReactNode;
}

/** The pieces of pairing with other computers, for the page that lays them out. */
export interface PairedComputerParts {
  /** How many computers this app is paired with; undefined until they were read. */
  readonly count: number | undefined;
  /** What the list calls a paired computer, as far as this window has met it. */
  readonly nameOfHost: (hostId: string) => string | undefined;
  /** The paired computer with that address, and the other addresses it has. */
  readonly pairedAt: (origin: string) => PairedComputer | undefined;
  /** One row for each paired computer. */
  readonly rows: (onConnect: (hostId: string) => PairedComputerOnConnect | undefined) => ReactNode;
  /** The rows that pair another one, and what came of it. */
  readonly pairing: ReactNode;
  readonly pairingFeedback: ReactNode;
  /** What the last action came to, and what it asks first. */
  readonly feedback: ReactNode;
}

type PairedComputersPlace =
  /** In a destination picker show just the pairing flow, then return to its computer list. */
  | {
      readonly kind: "picker";
      readonly onPaired: (name: string) => void;
      readonly onCancel?: (() => void) | undefined;
    }
  /** The app without a host of its own, which opens a computer from its row. */
  | { readonly kind: "open"; readonly onOpenComputer: (hostId: string) => void }
  /** The one list of computers and devices, where each connection is looked after. */
  | { readonly kind: "list" };

const LIST: PairedComputersPlace = { kind: "list" };

export function PairedComputersParts(
  props: PairedComputersOptions & {
    readonly children: (parts: PairedComputerParts) => ReactNode;
  },
) {
  return <PairedComputers {...props} place={LIST} />;
}

/** The paired computers and the way to another one, as a section of their own. */
export function PairedComputersSettingsSection({
  onOpenComputer,
  onPaired,
  onCancel,
  ...options
}: PairedComputersOptions &
  (
    | {
        readonly onOpenComputer: (hostId: string) => void;
        readonly onPaired?: undefined;
        readonly onCancel?: undefined;
      }
    | {
        readonly onOpenComputer?: undefined;
        readonly onPaired: (name: string) => void;
        readonly onCancel?: () => void;
      }
  )) {
  return (
    <PairedComputers
      {...options}
      place={
        onPaired === undefined
          ? { kind: "open", onOpenComputer }
          : { kind: "picker", onPaired, onCancel }
      }
    >
      {({ feedback, pairing, pairingFeedback, rows }) => (
        <SettingsSection title="Other computers">
          <div className="setgroup">
            {pairing}
            {rows(() => undefined)}
          </div>
          {feedback}
          {pairingFeedback}
        </SettingsSection>
      )}
    </PairedComputers>
  );
}

/**
 * Pairing this desktop app with another computer from the app pairing code
 * that computer shows. The pasted text goes to the main process as it is;
 * main reads it, checks that computer's key against the code's pin, and
 * hands back the ticket. This window claims it with its own device key, the
 * person compares the codes and approves on the other computer, and the
 * computer joins the Computer filter like any other host.
 */
function PairedComputers({
  bridge,
  pairingClient,
  pairingTargetName: mapTargetName,
  searchRequests = 0,
  place,
  children,
}: PairedComputersOptions & {
  readonly place: PairedComputersPlace;
  readonly children: (parts: PairedComputerParts) => ReactNode;
}) {
  const onOpenComputer = place.kind === "open" ? place.onOpenComputer : undefined;
  const onPaired = place.kind === "picker" ? place.onPaired : undefined;
  const onCancel = place.kind === "picker" ? place.onCancel : undefined;
  const listed = place.kind === "list";
  const federation = useHostFederationStack();
  const codeId = useId();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  // What was wrong with the pasted code, under its field until it is edited.
  const [codeProblem, setCodeProblem] = useState<string>();
  const display = useSettingsDisplay();
  const [message, setMessage] = useState<{
    readonly kind: "success" | "error";
    /** Said as it is, or with the name its computer's row has. */
    readonly text: string | ((name: string) => string);
    readonly computer?: PairedComputer;
    /** Said beside the pairing rows; anything else is about a row of the list. */
    readonly about?: "pairing";
  }>();
  const [forgetting, setForgetting] = useState<PairedComputer>();
  const [rotating, setRotating] = useState<{
    readonly computer: PairedComputer;
    readonly hostId: string;
  }>();
  const [rotatingOrigin, setRotatingOrigin] = useState<string>();
  const [revoking, setRevoking] = useState<{
    readonly computer: PairedComputer;
    readonly hostId: string;
  }>();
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
  const pairingTargetName =
    chosen !== undefined
      ? search.nameOf(chosen)
      : mapTargetName === undefined
        ? undefined
        : display.text(mapTargetName, "host");
  const forgetOpener = useRef<HTMLElement | null>(null);
  const rotateOpener = useRef<HTMLElement | null>(null);
  const revokeOpener = useRef<HTMLElement | null>(null);
  const [read, setRead] = useState<ReadonlyArray<PairedComputer>>();
  // The app also keeps computers it holds no pin for, such as the ones a hub
  // introduced; the list names every computer it can reach.
  const introduced = !listed
    ? []
    : (connected ?? []).flatMap((host) =>
        host.kind !== "remote" ||
        host.origin === undefined ||
        read?.some(({ origin }) => origin === host.origin) === true
          ? []
          : [{ origin: host.origin, displayName: host.displayName }],
      );
  const computers: ReadonlyArray<PairedComputer> = [...(read ?? []), ...introduced];
  // The connections map numbers its own computers on the same page, so these say which they are.
  const hostName = useNumberedNames(
    [...computers, ...(claiming === undefined ? [] : [claiming.computer])].map(
      ({ origin }) => origin,
    ),
    (number) => `Paired computer ${number}`,
  );
  const nameOf = ({ displayName, origin }: PairedComputer) => hostName(origin, displayName);
  const saidText =
    message === undefined
      ? undefined
      : display.text(
          typeof message.text === "string"
            ? message.text
            : message.text(message.computer === undefined ? "" : nameOf(message.computer)),
        );

  const refresh = useCallback(async () => {
    if (onPaired) return;
    try {
      setRead(await bridge.listPairedComputers());
    } catch (error) {
      setMessage({
        kind: "error",
        text: failureMessage(error, "Octant couldn't list paired computers."),
      });
    }
  }, [bridge, onPaired]);

  const connectionStates = connected?.map((host) => host.hostId + ":" + host.state).join(",");
  useEffect(() => {
    void refresh();
  }, [refresh, connectionStates]);
  // Another window may have paired, renamed or lost a computer since.
  useEffect(() => {
    if (!listed) return;
    void federation?.lifecycle.sync().catch((error: unknown) => {
      setMessage({
        kind: "error",
        text: failureMessage(error, "Octant couldn't check the computers' connections."),
      });
    });
  }, [federation, listed]);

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
        setMessage({
          kind: "success",
          text: (name) => `Paired ${name}.`,
          computer: finished.computer,
          about: "pairing",
        });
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
          ? { kind: "success", text: (name) => `Forgot ${name}.`, computer }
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
          text: outcome.reason ?? ((name) => `Octant couldn't rotate the device key for ${name}.`),
          computer: entry.computer,
        });
        return;
      }
      setMessage(
        outcome.warning === undefined
          ? {
              kind: "success",
              text: (name) => `Rotated the device key for ${name} and reconnected.`,
              computer: entry.computer,
            }
          : { kind: "error", text: outcome.warning },
      );
    } catch (error) {
      setMessage({
        kind: "error",
        text: (name) => failureMessage(error, `Octant couldn't rotate the device key for ${name}.`),
        computer: entry.computer,
      });
    } finally {
      setRotatingOrigin(undefined);
      await refresh();
    }
  };

  const revoke = async (entry: { readonly computer: PairedComputer; readonly hostId: string }) => {
    setRevoking(undefined);
    setMessage(undefined);
    const { computer } = entry;
    try {
      const outcome = await federation?.lifecycle.revoke(entry.hostId);
      if (outcome === undefined) {
        setMessage({
          kind: "error",
          text: (name) => `Octant couldn't revoke access to ${name}.`,
          computer,
        });
        return;
      }
      setMessage(
        outcome.warning === undefined && outcome.localCredentialRemoved
          ? {
              kind: "success",
              text: (name) => `Revoked this app's access to ${name}.`,
              computer,
            }
          : {
              kind: "error",
              text:
                outcome.warning ??
                ((name) =>
                  `Revoked this app's access to ${name}, but its saved key is still here.`),
              computer,
            },
      );
    } catch (error) {
      setMessage({
        kind: "error",
        text: (name) => failureMessage(error, `Octant couldn't revoke access to ${name}.`),
        computer,
      });
    } finally {
      await refresh();
    }
  };

  /** What the state word beside the row does not say: how it got here, and what is wrong. */
  const connectionFacts = (
    host: FederatedHostLifecycleSnapshot | undefined,
  ): ReadonlyArray<string> => {
    if (connected === undefined) return ["Checking connection…"];
    if (host === undefined) return ["Not connected in this window. Forget it and pair again."];
    const reason = hostConnectionGuidance(host) ?? host.reason;
    return [...hubFacts(host), ...(reason === undefined ? [] : [display.text(reason)])];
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
    // Settings kept out of sight with typed text still in it empties this field.
    "data-secret": "",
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
        name={nameOf(claiming.computer)}
        {...(pairingClient === undefined ? {} : { client: pairingClient })}
        onFinished={finishClaim}
        pairing={claiming}
      />
    );
  if (place.kind === "picker") {
    return (
      <div className={onCancel ? "grid gap-3" : "settings-panel__stack"}>
        {claim ?? (
          <>
            <p className={onCancel ? "octant-confirmation__description" : undefined}>
              Paste the pairing code from Settings › Computers & devices on your other computer.
              {onCancel ? null : " You’ll review move access separately."}
            </p>
            {entry}
          </>
        )}
        {message && <SettingsState kind={message.kind}>{saidText}</SettingsState>}
      </div>
    );
  }

  const pairingRows = (
    <>
      {bridge.localEnvironment && <LocalEnvironmentChoice change={bridge.localEnvironment} />}
      <SettingRow
        description={
          pairingTargetName === undefined
            ? "Paste the pairing code made on the other computer in Settings › Computers & devices."
            : `Paste the pairing code made on ${pairingTargetName} in Settings › Computers & devices.`
        }
        more={
          <>
            From a terminal on that computer, <code>octant pair</code> makes one too. Octant checks
            that computer&apos;s own certificate key against the code before it sends anything.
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
          label={`Pairing ${nameOf(claiming.computer)}`}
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
    </>
  );
  const rows: PairedComputerParts["rows"] = (onConnect) =>
    computers.map((computer) => {
      const name = nameOf(computer);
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
        ? [relayWords(hostRelayOf(session))]
        : active && paths && changeOrder
          ? [machineConnectionPathLabel(classifyMachineConnectionPath(active)) + " in use"]
          : [];
      const canRotate =
        snapshot !== undefined &&
        snapshot.state === "ready" &&
        federation?.lifecycle.rotateKey !== undefined;
      const connect = snapshot === undefined ? undefined : onConnect(snapshot.hostId);
      const description = [
        ...(listed ? ["Paired"] : []),
        ...(connect === undefined ? [] : [connect.note]),
        display.text(computer.origin, "host"),
        ...connectionFacts(snapshot),
        ...(paths && changeOrder ? [`${paths.length} routes`] : []),
        ...inUse,
      ].join(" · ");
      const routes =
        paths && changeOrder ? (
          <ComputerRoutes
            computer={computer}
            name={name}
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
        ) : undefined;
      const row = (
        <SettingRow
          description={description}
          more={
            connect?.more === undefined ? (
              routes
            ) : (
              <>
                <p>{connect.more}</p>
                {routes}
              </>
            )
          }
          key={computer.origin}
          label={name}
          scope="app"
          settingId={`paired-computer-${computer.origin}`}
        >
          <div className="host-settings__controls">
            {snapshot === undefined ? null : <HostStateWord state={snapshot.state} />}
            {onOpenComputer && snapshot?.state === "ready" && (
              <OctantButton
                type="button"
                size="sm"
                variant="secondary"
                aria-label={"Open " + name}
                onClick={() => onOpenComputer(snapshot.hostId)}
              >
                Open
              </OctantButton>
            )}
            {onOpenComputer && snapshot && <DisconnectComputer host={snapshot} label={name} />}
            {(listed || onOpenComputer) &&
              snapshot?.actions.canReconnect &&
              snapshot.state !== "connecting" && (
                <OctantButton
                  type="button"
                  size="sm"
                  variant="secondary"
                  aria-label={"Reconnect to " + name}
                  onClick={() => void reconnect(snapshot.hostId)}
                >
                  Reconnect
                </OctantButton>
              )}
            {canRotate ? (
              <OctantButton
                aria-haspopup="dialog"
                aria-label={`Rotate key for ${name}`}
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
            {connect?.controls}
            {/* On Octant Connect its own switch takes the computer out of this app
                and Sign out ends it for every app, so neither of these does. */}
            {connect !== undefined || !listed || snapshot?.actions.canRevoke !== true ? null : (
              <OctantButton
                aria-haspopup="dialog"
                aria-label={`Revoke access to ${name}`}
                onClick={(event) => {
                  revokeOpener.current = event.currentTarget;
                  setRevoking({ computer, hostId: snapshot.hostId });
                }}
                size="sm"
                type="button"
                variant="destructive"
              >
                Revoke…
              </OctantButton>
            )}
            {connect !== undefined ? null : (
              <OctantButton
                aria-haspopup="dialog"
                aria-label={`Forget ${name}`}
                onClick={(event) => {
                  forgetOpener.current = event.currentTarget;
                  setForgetting(computer);
                }}
                size="sm"
                type="button"
                variant="destructive"
              >
                Forget…
              </OctantButton>
            )}
          </div>
        </SettingRow>
      );
      const failed = listed ? failedConnectionOf(snapshot) : undefined;
      return failed === undefined ? (
        row
      ) : (
        <Fragment key={computer.origin}>
          {row}
          <div className="paired-computer-diagnosis">
            <ConnectionDiagnosisNote failedConnection={failed} />
          </div>
        </Fragment>
      );
    });
  return children({
    count: read === undefined ? undefined : computers.length,
    pairedAt: (origin) => read?.find((computer) => computer.origin === origin),
    nameOfHost: (hostId) => {
      const origin = connected?.find((host) => String(host.hostId) === hostId)?.origin;
      const computer = computers.find((each) => each.origin === origin);
      return computer === undefined ? undefined : nameOf(computer);
    },
    rows,
    pairing: pairingRows,
    pairingFeedback:
      message?.about !== "pairing" ? null : (
        <SettingsState kind={message.kind}>{saidText}</SettingsState>
      ),
    feedback: (
      <>
        <OctantDialogPresence>
          {rotating === undefined ? null : (
            <RotateKeyConfirm
              computer={nameOf(rotating.computer)}
              onCancel={() => setRotating(undefined)}
              onConfirm={() => void rotateKey(rotating)}
              restoreFocus={rotateOpener}
            />
          )}
        </OctantDialogPresence>
        <OctantDialogPresence>
          {revoking === undefined ? null : (
            <OctantConfirmDialog
              confirmLabel="Revoke access"
              destructive
              onCancel={() => setRevoking(undefined)}
              onConfirm={() => void revoke(revoking)}
              restoreFocus={revokeOpener}
              title={`Revoke access to ${nameOf(revoking.computer)}?`}
            >
              This app loses access to {nameOf(revoking.computer)} immediately and must pair again
              to return. Other devices paired with {nameOf(revoking.computer)} keep their access.
            </OctantConfirmDialog>
          )}
        </OctantDialogPresence>
        <OctantDialogPresence>
          {forgetting === undefined ? null : (
            <OctantConfirmDialog
              confirmLabel="Forget computer"
              destructive
              onCancel={() => setForgetting(undefined)}
              onConfirm={() => void forget(forgetting)}
              restoreFocus={forgetOpener}
              title={`Forget ${nameOf(forgetting)}?`}
            >
              Octant removes this app's saved key for it, closes the pages of its servers opened
              here, and stops reaching it. To pair again, make a new pairing code on that computer.
              That computer keeps listing this device until you revoke it there.
            </OctantConfirmDialog>
          )}
        </OctantDialogPresence>
        {message === undefined || message.about === "pairing" ? null : (
          <SettingsState kind={message.kind}>{saidText}</SettingsState>
        )}
      </>
    ),
  });
}

/** Why a computer could not be reached, where the row can say more than its state. */
function failedConnectionOf(host: FederatedHostLifecycleSnapshot | undefined) {
  return host?.state === "incompatible" ||
    host?.state === "unauthorized" ||
    host?.state === "unavailable"
    ? host.failedConnection
    : undefined;
}
