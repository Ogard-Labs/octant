import {
  createDefaultDeviceKeyStore,
  type OwnerDevicesHost,
  type OwnerSpoke,
  type RemoteDeviceKeyStore,
} from "@octant/client-runtime";
import { isPrivateListenerOrigin } from "@octant/client-runtime/host-routes";
import { useEffect, useId, useMemo, useState } from "react";
import { SettingRow, SettingsSection, SettingsState } from "../settings/primitives";
import type { HubAdministrationBridge } from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantInput } from "../ui/base/OctantInput";
import { createBrowserHostRegistryStorage } from "./browserHostRegistryStorage";
import {
  browserMemberLinks,
  browserOwnerComputerHere,
  browserOwnerSpokes,
  createBrowserGuestStore,
  type BrowserGuestState,
  type BrowserGuestStore,
} from "./browserHubGuest";
import { BrowserOwnerDevicesSection } from "./BrowserOwnerDevicesSection";
import { BrowserOwnerSection } from "./BrowserOwnerSection";
import { platformPasskeys, type PasskeyCredentials } from "./ownerPasskey";

export interface BrowserHubSectionProps {
  /** Present only in a desktop window, which administers its hub directly and gets no browser guest screen. */
  readonly hubAdministration: HubAdministrationBridge | undefined;
  /** Replace the browser's own pieces; only tests do. */
  readonly pageOrigin?: string;
  readonly deviceKeyStore?: RemoteDeviceKeyStore;
  readonly store?: BrowserGuestStore;
  readonly credentials?: PasskeyCredentials | null;
}

/** Pair at the selected origin. An older group stays available for review and removal. */
export function BrowserHubSection(props: BrowserHubSectionProps) {
  const addressId = useId();
  const addressProblemId = useId();
  // Said once the field is left or Enter is pressed: red while the address is
  // still being typed would be wrong for every letter of a good one.
  const [addressRead, setAddressRead] = useState(false);
  const pageOrigin = props.pageOrigin ?? globalThis.location.origin;
  const deviceKeyStore = useMemo(
    () => props.deviceKeyStore ?? createDefaultDeviceKeyStore(),
    [props.deviceKeyStore],
  );
  const store = useMemo(
    () => props.store ?? createBrowserGuestStore(createBrowserHostRegistryStorage()),
    [props.store],
  );
  const [passkeys, setPasskeys] = useState<PasskeyCredentials | undefined>();
  const [state, setState] = useState<BrowserGuestState | undefined>();
  const [address, setAddress] = useState("");
  const [spokes, setSpokes] = useState<ReadonlyArray<OwnerSpoke>>([]);
  const [computerHere, setComputerHere] = useState<OwnerDevicesHost>();
  useEffect(() => {
    if (props.hubAdministration || !state) return;
    if (props.credentials !== undefined) {
      setPasskeys(props.credentials ?? undefined);
      return;
    }
    let live = true;
    void platformPasskeys().then((found) => {
      if (live) setPasskeys(found);
    });
    return () => {
      live = false;
    };
  }, [props.credentials, props.hubAdministration, state]);

  useEffect(() => {
    let live = true;
    void store.load().then((held) => {
      if (live) setState(held);
    });
    return () => {
      live = false;
    };
  }, [store]);

  useEffect(() => {
    if (state === undefined || passkeys === undefined) {
      setSpokes([]);
      setComputerHere(undefined);
      return;
    }
    let live = true;
    const reach = { state, deviceKeyStore, credentials: passkeys, pageOrigin };
    void browserOwnerComputerHere(reach).then(
      (here) => {
        if (live) setComputerHere(here);
      },
      () => {
        if (live) setComputerHere(undefined);
      },
    );
    void browserOwnerSpokes({ state, deviceKeyStore, credentials: passkeys, pageOrigin }).then(
      (owned) => {
        if (live) setSpokes(owned);
      },
      () => {
        if (live) setSpokes([]);
      },
    );
    return () => {
      live = false;
    };
  }, [state, passkeys, deviceKeyStore, pageOrigin]);

  if (props.hubAdministration !== undefined) return null;

  const origin = address.trim().replace(/\/$/, "");
  const pairingHost = isPrivateListenerOrigin(origin) ? new URL(origin).host : undefined;
  const addressProblem = addressRead && address.trim() !== "" && pairingHost === undefined;
  const pairing = (
    <SettingsSection title="Pair another computer">
      <div className="setgroup">
        <SettingRow
          label="Computer address"
          scope="app"
          settingId="browser-computer-address"
          htmlFor={addressId}
          description="Open its private HTTPS address in a new tab and enter the pairing code there."
        >
          <div className="settings-panel__stack">
            <OctantInput
              aria-label="Computer address"
              id={addressId}
              type="url"
              spellCheck={false}
              autoComplete="off"
              placeholder="https://10.0.0.5:8443"
              value={address}
              aria-invalid={addressProblem ? true : undefined}
              aria-describedby={addressProblem ? addressProblemId : undefined}
              onChange={(event) => {
                setAddress(event.target.value);
                setAddressRead(false);
              }}
              onBlur={() => setAddressRead(true)}
              onKeyDown={(event) => {
                if (event.key === "Enter") setAddressRead(true);
              }}
            />
            {pairingHost ? (
              <a href={`https://${pairingHost}`} target="_blank" rel="noopener noreferrer">
                Open pairing page
              </a>
            ) : addressProblem ? (
              <OctantFieldError id={addressProblemId}>
                Use a private HTTPS address without a path, pairing link or code.
              </OctantFieldError>
            ) : null}
          </div>
        </SettingRow>
      </div>
    </SettingsSection>
  );
  if (!state) return pairing;

  const leave = async () => {
    await deviceKeyStore.remove(state.record.deviceKeyId).catch(() => undefined);
    await store.clear();
    setState(undefined);
    setSpokes([]);
    setComputerHere(undefined);
  };

  const members = browserMemberLinks(state.record, pageOrigin);
  return (
    <>
      {pairing}
      <SettingsSection title="Existing group">
        <div className="setgroup">
          <SettingRow
            description={
              state.ownerPasskey === undefined
                ? "Joined as a guest. Pair separately on each computer’s own page."
                : "Joined as an owner device, whose owner actions ask for your passkey."
            }
            label={`Joined ${state.record.hub.name}`}
            scope="app"
            settingId="browser-hub-joined"
          >
            <div className="host-settings__controls">
              <OctantButton
                onClick={() => void leave()}
                size="sm"
                type="button"
                variant="secondary"
              >
                Leave the hub
              </OctantButton>
            </div>
          </SettingRow>
          <SettingsState kind="empty">
            Remove this browser on the hub too, so the hub stops listing it.
          </SettingsState>
          <ul aria-label="Computers on the hub" className="setgroup">
            {members.map((entry) => (
              <li className="setrow" key={entry.memberId}>
                <span className="setrow-label">{entry.name}</span>
                <div className="setrow-control">
                  {entry.here ? (
                    <span>This page</span>
                  ) : entry.webOrigin === undefined ? (
                    <span>No web app to open. It needs a Tailscale name and certificate.</span>
                  ) : (
                    <a href={entry.webOrigin} rel="noopener noreferrer" target="_blank">
                      Open {entry.name}
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </SettingsSection>
      <BrowserOwnerDevicesSection
        computer={computerHere}
        selfMemberId={state.record.selfMemberId}
      />
      <BrowserOwnerSection
        credentials={passkeys}
        hubAdministration={props.hubAdministration}
        spokes={spokes}
      />
    </>
  );
}
