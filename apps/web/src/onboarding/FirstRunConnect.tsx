import { connectAddressName } from "@octant/client-runtime/connect-words";
import type { ShellSettings } from "@octant/contracts/shell";
import type { UserProfile } from "@octant/contracts/user-profile";
import { useState } from "react";
import { ConnectComputerChoices } from "../connect/ConnectComputerChoices";
import { ConnectSignIn } from "../connect/ConnectSignIn";
import { ConnectStandingRows } from "../connect/ConnectStandingRows";
import { useConnectPage } from "../connect/useConnectHost";
import { SettingRow, SettingsPageScope, SettingsState } from "../settings/primitives";
import {
  hubAdministrationOf,
  remoteAccessAdministrationOf,
  type HubAdministrationBridge,
  type OctantHostBridge,
} from "../shell/hostBridge";
import type { ExternalUrlHost } from "../shell/openExternalUrl";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import { FirstRunOption } from "./FirstRunOption";

export interface FirstRunConnectProps {
  readonly bridge: OctantHostBridge | undefined;
  readonly settings: Pick<ShellSettings, "userProfile"> | undefined;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => Promise<boolean>;
  /** First run waits for a save under way before it records its outcome. */
  readonly track: (write: Promise<boolean>) => void;
}

/**
 * Optional setup › Octant Connect: the same sign-in and choices as its
 * Settings page. Leaving it closed is how to go without it.
 */
export function FirstRunConnect(props: FirstRunConnectProps) {
  const [opened, setOpened] = useState(false);
  const [open, setOpen] = useState(false);
  const { bridge, settings } = props;
  const hub = hubAdministrationOf(bridge);
  if (
    hub === undefined ||
    settings === undefined ||
    bridge?.managedInOctant === true ||
    remoteAccessAdministrationOf(bridge) === undefined
  ) {
    return null;
  }
  return (
    <FirstRunOption
      label="Octant Connect"
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setOpened(true);
      }}
      open={open}
    >
      {opened ? (
        <ConnectSteps
          externalUrlHost={bridge}
          hub={hub}
          onSettingsChange={(patch) => props.track(props.onSettingsChange(patch))}
          profile={settings.userProfile}
        />
      ) : null}
    </FirstRunOption>
  );
}

function ConnectSteps(props: {
  readonly hub: HubAdministrationBridge;
  readonly externalUrlHost: ExternalUrlHost | undefined;
  readonly profile: UserProfile;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => void;
}) {
  const connect = useConnectPage(props.hub);
  const { status } = connect;
  const signedIn = status?.signedIn;
  return (
    <SettingsPageScope.Provider value="host">
      <p className="first-run__caveat" role="note">
        If you run an Octant Connect, sign in and accept this computer once, and all your computers
        connect wherever you are. You can also set one up later in Settings › Octant Connect.
      </p>
      {status === undefined ? (
        <SettingsState kind={connect.unread === undefined ? "loading" : "error"}>
          {connect.unread ?? "Reading Octant Connect…"}
        </SettingsState>
      ) : signedIn === undefined || signedIn.contact === "ended" ? (
        <ConnectSignIn
          connect={connect}
          externalUrlHost={props.externalUrlHost}
          startAddress={signedIn?.address}
        />
      ) : (
        <>
          <SettingRow
            description={connectAddressName(signedIn.address)}
            label={signedIn.email}
            scope="host"
            settingId="connect-address"
          >
            <OctantStatusChip glyph="check" tone="positive">
              Signed in
            </OctantStatusChip>
          </SettingRow>
          <ConnectStandingRows connect={connect} status={status} />
          <ConnectComputerChoices
            connect={connect}
            onSettingsChange={props.onSettingsChange}
            profile={props.profile}
            status={status}
          />
        </>
      )}
    </SettingsPageScope.Provider>
  );
}
