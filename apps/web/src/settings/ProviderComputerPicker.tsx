import type {
  FederatedHostTransportSlot,
  FederatedTransportState,
  HostFederationTransports,
} from "@octant/client-runtime/host-federation-transports";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { useCallback, useEffect, useState } from "react";
import { useHostPlatform } from "../platform";
import { useHostNames, useSettingsDisplay } from "../privacy/displayMask";
import { OctantSelectField, type OctantSelectOption } from "../ui/base/OctantSelect";
import { SettingRow } from "./primitives";

export interface PairedProviderComputers {
  readonly localLabel: string;
  readonly remoteSlots: ReadonlyArray<FederatedHostTransportSlot>;
}

/**
 * Live snapshot of paired computers from the federation transports so Settings
 * can switch settings onto a connected computer.
 */
export function usePairedProviderComputers(
  transports: HostFederationTransports | undefined,
): PairedProviderComputers {
  const hostPlatform = useHostPlatform();
  const read = useCallback(() => {
    const slots = transports?.list() ?? [];
    const localSlot = slots.find((slot) => slot.kind === "local");
    const remoteSlots = slots.filter((slot) => slot.kind === "remote");
    return { localName: localSlot?.displayName, remoteSlots };
  }, [transports]);
  const [snapshot, setSnapshot] = useState(read);
  useEffect(() => {
    const sync = () => setSnapshot(read());
    sync();
    return transports?.subscribe(sync);
  }, [read, transports]);
  const fallbackLocal = hostPlatform === "darwin" ? "This Mac" : "This computer";
  const hostName = useHostNames(
    snapshot.remoteSlots.map((slot) => slot.hostId),
    "Computer",
  );
  if (useSettingsDisplay().enabled) {
    // Share one set of labels across the picker, page heading, access notices
    // and sign-in dialogs. Selection and commands still use the original IDs and bridges.
    return {
      localLabel: fallbackLocal,
      remoteSlots: snapshot.remoteSlots.map((slot) => ({
        ...slot,
        displayName: hostName(slot.hostId, slot.displayName),
      })),
    };
  }
  const localLabel =
    snapshot.localName !== undefined &&
    snapshot.localName.trim().length > 0 &&
    snapshot.localName !== "This computer"
      ? snapshot.localName
      : fallbackLocal;
  return { localLabel, remoteSlots: snapshot.remoteSlots };
}

function remoteStatusSuffix(state: FederatedTransportState): string {
  switch (state.kind) {
    case "local-ready":
    case "ready":
      return "";
    case "connecting":
    case "negotiating":
    case "authenticating":
    case "reconnecting":
      return " (connecting)";
    case "stale":
      return " (stale)";
    case "incompatible":
      return " (update needed)";
    case "unauthorized":
      return state.reasonCode === "revoked" ? " (revoked)" : " (not signed in)";
    case "idle":
    case "unavailable":
      return " (offline)";
  }
}

export interface ProviderComputerPickerProps {
  readonly settingId:
    | "providers-computer"
    | "harness-computer"
    | "orchestration-computer"
    | "navigator-computer"
    | "threads-computer"
    | "compaction-computer";
  readonly focused?: boolean;
  readonly localLabel: string;
  readonly remoteSlots: ReadonlyArray<FederatedHostTransportSlot>;
  readonly selectedHostId: string;
  readonly selectedRemote: FederatedHostTransportSlot | undefined;
  readonly subject:
    | "providers"
    | "Octant Harness"
    | "orchestration settings"
    | "Navigator and background task settings"
    | "thread rules"
    | "compaction settings";
  readonly onSelect: (hostId: string) => void;
}

export function ProviderComputerPicker(props: ProviderComputerPickerProps) {
  if (props.remoteSlots.length === 0) return null;
  const options: ReadonlyArray<OctantSelectOption> = [
    { id: String(LOCAL_HOST_ID), label: props.localLabel },
    ...props.remoteSlots.map((slot) => ({
      id: String(slot.hostId),
      label: `${slot.displayName}${remoteStatusSuffix(slot.state)}`,
    })),
  ];
  const description =
    props.selectedRemote === undefined
      ? `Choose which computer's ${props.subject} to view and set up.`
      : `Viewing and changing ${props.subject} on ${props.selectedRemote.displayName}.`;
  return (
    <div className="setgroup">
      <SettingRow
        description={description}
        more={
          props.subject === "thread rules" || props.subject === "compaction settings"
            ? "In Octant Connect on each computer, choose which rules to share and turn on Sync thread settings."
            : "Each computer keeps its own sign-ins, API keys, and linked password managers."
        }
        {...(props.focused === true ? { focused: true } : {})}
        label="Computer"
        scope="app"
        settingId={props.settingId}
      >
        <OctantSelectField
          aria-label="Computer"
          className="settings-view__select window-no-drag"
          onValueChange={props.onSelect}
          options={options}
          value={props.selectedHostId}
        />
      </SettingRow>
    </div>
  );
}
