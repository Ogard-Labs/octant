import type { ConnectHostStatus } from "@octant/contracts/octant-connect";
import type { ShellSettings } from "@octant/contracts/shell";
import type { UserProfile } from "@octant/contracts/user-profile";
import { useState } from "react";
import { ConnectThreadSettingsRows } from "./ConnectThreadSettingsRows";
import { UserAvatar } from "../profile/UserAvatar";
import { SettingRow, SettingsState } from "../settings/primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import type { ConnectHost } from "./useConnectHost";

/**
 * What a signed-in computer lets Octant Connect do, as rows of one group:
 * whether the person's other computers and devices reach it when away, which
 * signing in turned on, and whether the profile follows.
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
        description={
          status.reachable || status.remoteAccess !== "on"
            ? REACH[status.remoteAccess]
            : DIRECT_ONLY
        }
        focused={focused("connect-reach")}
        label="Reach this computer through Connect"
        more="This computer calls out to Octant Connect, so nothing on it is opened to the internet. Your apps connect directly over your network, Tailscale or a VPN whenever they can, and Connect carries the connection only when they cannot, encrypted so that it cannot read it. With this off, Connect only lets your devices find this computer. A paired browser cannot connect this way."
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
      <SettingRow
        description="Your name, email, color and picture, the same on each computer where this is on."
        focused={focused("connect-profile")}
        label="Sync my profile"
        more="Connect keeps one profile copy, which whoever runs it can read. It only shows who you are, and gives no access."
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
      {status.threadSettings === undefined ? null : (
        <ConnectThreadSettingsRows
          sync={status.threadSettings}
          busy={connect.busy}
          accepted={status.standing.kind === "in"}
          focused={focused("connect-thread-settings")}
          change={(command) => void change(command)}
        />
      )}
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
  on: "Your other computers and devices can connect to it when away.",
  paused: "Remote access is paused, so nothing can connect until you resume it.",
  off: "Remote access is off, so nothing can connect. Turn it on in Settings › Remote access.",
};

const DIRECT_ONLY =
  "Connect only lets your devices find it. They connect over your network, Tailscale or a VPN.";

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
