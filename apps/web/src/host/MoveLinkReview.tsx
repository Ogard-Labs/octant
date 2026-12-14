import { useMemo, useState, useSyncExternalStore } from "react";
import {
  getInjectedHostBridge,
  hubAdministrationOf,
  type HubAdministrationBridge,
} from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { ComputerLinkReview } from "./ComputerLinkReview";
import { useHostFederationStack } from "./useHostFederationLifecycle";
import "../styles/machine-connections-map.css";

export function MoveLinkReview({
  available,
  onReady,
  hub,
}: {
  readonly available: ReadonlyArray<string>;
  readonly onReady: () => void;
  readonly hub?: HubAdministrationBridge;
}) {
  const stack = useHostFederationStack();
  const local = useMemo(() => hub ?? hubAdministrationOf(getInjectedHostBridge()), [hub]);
  const [selected, setSelected] = useState<string>();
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
  if (!candidates.length) return null;
  return (
    <div className="connections-map__list-copy">
      {target ? (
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
          <OctantButton
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setSelected(undefined)}
          >
            Back to computers
          </OctantButton>
        </>
      ) : (
        candidates.map((item) => (
          <OctantButton
            type="button"
            variant="secondary"
            size="sm"
            key={item.hostId}
            className="connections-map__move-target"
            title={item.displayName}
            onClick={() => setSelected(item.hostId)}
          >
            <span>Allow moves to {item.displayName}…</span>
          </OctantButton>
        ))
      )}
    </div>
  );
}
