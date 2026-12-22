import type { ConnectHostStatus } from "@octant/contracts/octant-connect";
import type { ShellSettings } from "@octant/contracts/shell";
import type { UserProfile } from "@octant/contracts/user-profile";
import { useState } from "react";
import { UserAvatar } from "../profile/UserAvatar";
import { SettingRow, SettingsEmptyRow, SettingsState } from "../settings/primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import type { ConnectHost } from "./useConnectHost";

/**
 * What a signed-in computer lets Octant Connect do, as rows of one group:
 * whether it is on the person's list, whether their paired devices may reach
 * it when away, and whether the profile follows. All off until chosen here.
 */
export function ConnectComputerChoices(props: {
  readonly connect: ConnectHost;
  readonly status: ConnectHostStatus;
  readonly profile: UserProfile;
  readonly onSettingsChange: (patch: Pick<ShellSettings, "userProfile">) => unknown;
  readonly focusedSetting?: string | undefined;
}) {
  const { connect, status } = props;
  const suggestedName =
    props.profile.displayName === undefined ? status.signedIn?.suggestedName : undefined;
  const [problem, setProblem] = useState<string>();
  const change = async (command: Parameters<ConnectHost["run"]>[0]) =>
    setProblem((await connect.run(command)).refused);
  const focused = (settingId: string) => props.focusedSetting === settingId;
  return (
    <>
      <SettingRow
        description="Your signed-in apps see this computer's name and whether it is online."
        focused={focused("connect-list")}
        label="Show this computer on your list"
        more="Octant Connect also keeps its platform and its public identity key, never its address, Projects or threads. Turning this off also stops devices from reaching it through Connect."
        scope="host"
        settingId="connect-list"
      >
        <OctantSwitch
          checked={status.listed}
          disabled={connect.busy}
          label="Show this computer on your list"
          onCheckedChange={(listed) => void change({ kind: "list-computer", listed })}
        />
      </SettingRow>
      <SettingRow
        description={REACH[status.remoteAccess]}
        focused={focused("connect-reach")}
        label="Reach this computer through Connect"
        more="This computer calls out to Octant Connect, so nothing on it is opened to the internet. Connect carries the connection encrypted and cannot read it. Each device chooses it for this computer too, and uses it only when it cannot connect directly. The desktop and phone apps can use it, a paired browser cannot."
        scope="host"
        settingId="connect-reach"
      >
        <OctantSwitch
          checked={status.reachable}
          disabled={connect.busy}
          label="Reach this computer through Connect"
          onCheckedChange={(reachable) => void change({ kind: "reach", reachable })}
        />
      </SettingRow>
      {!status.reachable ? null : status.devices.length === 0 ? (
        <SettingsEmptyRow>
          No device is paired with this computer. Pair one in Settings › Remote access, then allow
          it here.
        </SettingsEmptyRow>
      ) : (
        status.devices.map((device) => (
          <SettingRow
            dependent={status.remoteAccess === "on" ? "active" : "inactive"}
            description={
              device.allowed ? "May connect through Connect." : "Connects directly only."
            }
            key={device.deviceId}
            label={device.label}
            scope="host"
            settingId={`connect-device-${device.deviceId}`}
          >
            <OctantSwitch
              checked={device.allowed}
              disabled={connect.busy}
              label={`Let ${device.label} connect through Connect`}
              onCheckedChange={(allowed) =>
                void change({ kind: "allow-device", deviceId: device.deviceId, allowed })
              }
            />
          </SettingRow>
        ))
      )}
      <SettingRow
        description="Your name, email, color and picture, the same on each computer where this is on."
        focused={focused("connect-profile")}
        label="Sync my profile"
        more="Nothing else syncs. Connect keeps one copy, which whoever runs it can read. It only shows who you are, and gives no access."
        scope="host"
        settingId="connect-profile"
      >
        <OctantSwitch
          checked={status.profile.kind !== "off"}
          disabled={connect.busy}
          label="Sync my profile"
          onCheckedChange={(enabled) => void change({ kind: "sync-profile", enabled })}
        />
      </SettingRow>
      {suggestedName === undefined ? null : (
        <SettingRow
          description={`${status.signedIn?.provider?.name ?? "Your account"} has ${suggestedName}, and your profile here has no name yet.`}
          label="Your name"
          scope="host"
          settingId="connect-suggested-name"
        >
          <OctantButton
            onClick={() =>
              void props.onSettingsChange({
                userProfile: { ...props.profile, displayName: suggestedName },
              })
            }
            size="sm"
            type="button"
            variant="secondary"
          >
            Use this name
          </OctantButton>
        </SettingRow>
      )}
      {status.profile.kind !== "choose" ? null : (
        <SettingRow
          dependent="active"
          description="This computer and Octant Connect have different ones."
          label="Choose a profile"
          scope="host"
          settingId="connect-profile-choice"
        >
          <ProfileChoice
            busy={connect.busy}
            onChoose={() => void change({ kind: "choose-profile", keep: "this-computer" })}
            profile={props.profile}
            where="This computer"
          />
          <ProfileChoice
            busy={connect.busy}
            onChoose={() => void change({ kind: "choose-profile", keep: "connect" })}
            profile={status.profile.theirs}
            where="Octant Connect"
          />
        </SettingRow>
      )}
      {problem === undefined ? null : <SettingsState kind="error">{problem}</SettingsState>}
    </>
  );
}

const REACH: Readonly<Record<ConnectHostStatus["remoteAccess"], string>> = {
  on: "The paired devices you allow can connect when they are away.",
  paused: "Remote access is paused, so no device can connect until you resume it.",
  off: "Turn on the listener in Settings › Remote access first. Devices connect to that.",
};

/** One of the two profiles as it would look, on the button that keeps it. */
function ProfileChoice(props: {
  readonly where: string;
  readonly profile: UserProfile;
  readonly busy: boolean;
  readonly onChoose: () => void;
}) {
  const name = props.profile.displayName ?? "No name";
  return (
    <OctantButton
      aria-label={`Use the profile from ${props.where}, ${name}`}
      disabled={props.busy}
      onClick={props.onChoose}
      size="sm"
      type="button"
      variant="secondary"
    >
      <UserAvatar profile={props.profile} size={20} />
      {props.where}: {name}
    </OctantButton>
  );
}
