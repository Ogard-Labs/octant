import { lazy, Suspense, useCallback, useMemo, useState, useSyncExternalStore } from "react";
import type { RemotePairingClient } from "@octant/client-runtime";
import {
  getInjectedHostBridge,
  hubAdministrationOf,
  pairedComputersOf,
  type HubAdministrationBridge,
  type PairedComputersBridge,
} from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { ComputerLinkReview } from "./ComputerLinkReview";
import { useHostFederationStack } from "./useHostFederationLifecycle";
import "../styles/machine-connections-map.css";

const PairComputer = lazy(async () => ({
  default: (await import("./PairedComputersSettingsSection")).PairedComputersSettingsSection,
}));

export function MoveLinkReview({
  available,
  onReady,
  hub,
  pairedComputers,
  pairingClient,
}: {
  readonly available: ReadonlyArray<string>;
  readonly onReady: () => void;
  readonly hub?: HubAdministrationBridge;
  readonly pairedComputers?: PairedComputersBridge;
  readonly pairingClient?: RemotePairingClient;
}) {
  const stack = useHostFederationStack();
  const local = useMemo(() => hub ?? hubAdministrationOf(getInjectedHostBridge()), [hub]);
  const bridge = pairedComputers ?? pairedComputersOf(getInjectedHostBridge());
  const [selected, setSelected] = useState<string>();
  const [pairing, setPairing] = useState(false);
  const [pairedName, setPairedName] = useState<string>();
  const paired = useCallback((name: string) => {
    setPairedName(name);
    setPairing(false);
  }, []);
  const hosts = useSyncExternalStore(
    (listener) => stack?.lifecycle.subscribe(listener) ?? (() => {}),
    () => stack?.lifecycle.list(),
    () => undefined,
  );
  if (!local || !hosts) return null;
  const candidates = hosts.filter(
    (item) =>
      item.kind === "remote" &&
      item.through !== "hub" &&
      item.state === "ready" &&
      !available.includes(String(item.hostId)),
  );
  const target = candidates.find((item) => String(item.hostId) === selected);
  if (!bridge && !candidates.length) return null;
  const back = (
    <OctantButton
      type="button"
      variant="secondary"
      size="sm"
      onClick={() => {
        setSelected(undefined);
        setPairing(false);
      }}
    >
      Back to computers
    </OctantButton>
  );
  return (
    <div className="connections-map__list-copy">
      {pairing && bridge ? (
        <>
          <Suspense fallback={<span role="status">Loading pairing…</span>}>
            <PairComputer
              bridge={bridge}
              {...(pairingClient === undefined ? {} : { pairingClient })}
              onPaired={paired}
            />
          </Suspense>
          {back}
        </>
      ) : target ? (
        <>
          <ComputerLinkReview
            key={target.hostId}
            hub={local}
            from={{ id: "local", kind: "this-computer", displayName: "This computer" }}
            to={{ id: target.hostId, kind: "remote", displayName: target.displayName }}
            onMovesEnabled={() => {
              setSelected(undefined);
              onReady();
            }}
          />
          {back}
        </>
      ) : (
        <>
          {pairedName && <span role="status">Paired {pairedName}.</span>}
          {candidates.map((item) => (
            <OctantButton
              type="button"
              variant="secondary"
              size="sm"
              key={item.hostId}
              className="connections-map__move-target"
              title={item.displayName}
              onClick={() => {
                setPairedName(undefined);
                setSelected(item.hostId);
              }}
            >
              <span>Allow moves to {item.displayName}…</span>
            </OctantButton>
          ))}
          {bridge && (
            <OctantButton
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                setPairedName(undefined);
                setSelected(undefined);
                setPairing(true);
              }}
            >
              Pair another computer…
            </OctantButton>
          )}
        </>
      )}
    </div>
  );
}
