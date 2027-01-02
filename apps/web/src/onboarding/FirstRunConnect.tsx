import { connectAddressName } from "@octant/client-runtime/connect-words";
import type { ShellSettings } from "@octant/contracts/shell";
import type { UserProfile } from "@octant/contracts/user-profile";
import { PUBLIC_OCTANT_CONNECT } from "@octant/domain/public-octant-connect";
import { useEffect, useRef, useState } from "react";
import { useConnectAcceptDialog } from "../connect/ConnectAcceptDialog";
import { ConnectComputerChoices } from "../connect/ConnectComputerChoices";
import { ConnectSignIn } from "../connect/ConnectSignIn";
import { ConnectStandingRows, connectStandingIsSettled } from "../connect/ConnectStandingRows";
import { useConnectPage } from "../connect/useConnectHost";
import { SettingRow, SettingsPageScope, SettingsState } from "../settings/primitives";
import {
  hubAdministrationOf,
  remoteAccessAdministrationOf,
  type HubAdministrationBridge,
  type OctantHostBridge,
} from "../shell/hostBridge";
import type { ExternalUrlHost } from "../shell/openExternalUrl";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";

export interface FirstRunConnectProps {
  readonly bridge: OctantHostBridge | undefined;
  readonly settings: Pick<ShellSettings, "userProfile"> | undefined;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => Promise<boolean>;
  /** First run waits for a save under way before it records its outcome. */
  readonly track: (write: Promise<boolean>) => void;
  /** The person asked for it on the page before, so its steps are open. */
  readonly startOpen?: boolean | undefined;
}

/** Whether this window may sign its computer in. */
export function firstRunConnectOffered(
  props: Pick<FirstRunConnectProps, "bridge" | "settings">,
): boolean {
  return (
    hubAdministrationOf(props.bridge) !== undefined &&
    props.settings !== undefined &&
    props.bridge?.managedInOctant !== true &&
    remoteAccessAdministrationOf(props.bridge) !== undefined
  );
}

/**
 * Your other devices: one row that opens the same sign-in and choices as
 * Settings › Computers & devices. It stands in view rather than among the folds,
 * since on a second computer it is the answer that brings the others here.
 * Leaving it is how to go without it, and nothing is read before it is opened.
 */
export function FirstRunConnect(props: FirstRunConnectProps) {
  const [open, setOpen] = useState(props.startOpen === true);
  const group = useRef<HTMLDivElement>(null);
  // The button that opened the steps is gone, so the keyboard goes on in their
  // group, and the group comes up to where the steps have room to be read.
  useEffect(() => {
    if (!open) return;
    group.current?.focus({ preventScroll: true });
    group.current?.scrollIntoView?.({ block: "start" });
  }, [open]);
  const { bridge, settings } = props;
  const hub = hubAdministrationOf(bridge);
  if (hub === undefined || settings === undefined || !firstRunConnectOffered(props)) return null;
  return (
    <section
      aria-label="Your other devices"
      className="settings-card-section settings-card-section--open"
    >
      <h2>Your other devices</h2>
      <div className="setgroup" ref={group} tabIndex={open ? -1 : undefined}>
        <div className="setrow">
          <span className="setrow-label">Octant Connect</span>
          <p className="setrow-hint">
            Sign in once and accept this computer, and your computers and phone reach each other at
            home and away.
            {open
              ? null
              : PUBLIC_OCTANT_CONNECT === undefined
                ? " It needs an Octant Connect of your own, or of someone you trust."
                : " Choose Octant Cloud or an Octant Connect of your own."}
          </p>
          {open ? null : (
            <div className="setrow-control">
              <OctantButton
                aria-label="Set up Octant Connect"
                onClick={() => setOpen(true)}
                type="button"
                variant="secondary"
              >
                Set up
              </OctantButton>
            </div>
          )}
        </div>
        {open ? (
          <ConnectSteps
            externalUrlHost={bridge}
            hub={hub}
            onSettingsChange={(patch) => props.track(props.onSettingsChange(patch))}
            profile={settings.userProfile}
          />
        ) : null}
      </div>
    </section>
  );
}

function ConnectSteps(props: {
  readonly hub: HubAdministrationBridge;
  readonly externalUrlHost: ExternalUrlHost | undefined;
  readonly profile: UserProfile;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => void;
}) {
  const connect = useConnectPage(props.hub);
  const accept = useConnectAcceptDialog(connect);
  const { status } = connect;
  const signedIn = status?.signedIn;
  return (
    <SettingsPageScope.Provider value="host">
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
          <ConnectStandingRows
            connect={connect}
            externalUrlHost={props.externalUrlHost}
            onEnterCode={accept.open}
            status={status}
          />
          {accept.dialog}
          {!connectStandingIsSettled(status) ? null : (
            <ConnectComputerChoices
              connect={connect}
              onSettingsChange={props.onSettingsChange}
              profile={props.profile}
              status={status}
            />
          )}
        </>
      )}
    </SettingsPageScope.Provider>
  );
}
