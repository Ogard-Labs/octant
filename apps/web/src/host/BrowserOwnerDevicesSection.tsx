import {
  ownerActionNotice,
  ownerUnlockRequirementDone,
  readOwnerDevices,
  setOwnerUnlockRequirement,
  type OwnerActionNotice,
  type OwnerDevice,
  type OwnerDevicesHost,
  type OwnerDevicesReading,
} from "@octant/client-runtime";
import { useCallback, useEffect, useState } from "react";
import { SettingsSection, SettingsState } from "../settings/primitives";
import { OctantSwitch } from "../ui/base/OctantSwitch";

export interface BrowserOwnerDevicesSectionProps {
  /**
   * The computer whose own web app served this page, when this browser joined
   * the hub as an owner. A passkey belongs to one origin, so this is the only
   * computer the browser can unlock for; the others are changed on their pages.
   */
  readonly computer: OwnerDevicesHost | undefined;
  /** This browser's member id on the hub, so its own row says so. */
  readonly selfMemberId?: string;
}

/**
 * This computer's owner devices, with the one setting an owner device changes
 * about them: whether the computer asks a device to unlock for each action.
 * The computer takes the change only with a fresh passkey unlock, so each
 * switch shows what the computer last said, never what was clicked.
 */
export function BrowserOwnerDevicesSection(props: BrowserOwnerDevicesSectionProps) {
  const { computer } = props;
  const [reading, setReading] = useState<OwnerDevicesReading>();
  const [notice, setNotice] = useState<OwnerActionNotice>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setReading(computer === undefined ? undefined : await readOwnerDevices([computer]));
  }, [computer]);

  useEffect(() => {
    void load();
  }, [load]);

  if (computer === undefined) return null;

  const change = async (owner: OwnerDevice, required: boolean) => {
    setBusy(true);
    setNotice(undefined);
    setNotice(
      ownerActionNotice(
        await setOwnerUnlockRequirement(computer, owner, required),
        ownerUnlockRequirementDone({ owner: owner.name, computer: computer.name, required }),
      ),
    );
    await load();
    setBusy(false);
  };

  const owners = reading?.computers[0]?.owners ?? [];
  const refusal = reading?.refused[0];

  return (
    <SettingsSection title="Owner devices">
      {notice === undefined ? null : (
        <SettingsState kind={notice.tone === "done" ? "success" : "error"}>
          {notice.message}
        </SettingsState>
      )}
      {reading === undefined ? null : reading.unanswered.length > 0 ? (
        <SettingsState kind="empty">
          Couldn't read the owner devices of {computer.name}.
        </SettingsState>
      ) : refusal !== undefined ? (
        <SettingsState kind="empty">{refusal.message}</SettingsState>
      ) : owners.length === 0 ? (
        <SettingsState kind="empty">No device is an owner of {computer.name} yet.</SettingsState>
      ) : (
        <ul aria-label={`Owner devices of ${computer.name}`} className="setgroup">
          {owners.map((owner) => {
            const name =
              owner.memberId === props.selfMemberId ? `${owner.name} (this browser)` : owner.name;
            return (
              <li className="setrow" key={owner.memberId}>
                <span className="setrow-label">Require an unlock on {name}</span>
                <p className="setrow-hint">
                  {owner.requiresUnlock
                    ? `${owner.name} unlocks for each action on ${computer.name}, and works only where the hub grant allows.`
                    : `${owner.name} acts as you on ${computer.name}, with no unlock.${owner.windowActsAsPerson ? " So does its desktop window." : ""} Turn this on to ask for Face ID, Touch ID, a passcode or a passkey before each action.`}
                </p>
                <div className="setrow-control">
                  <OctantSwitch
                    checked={owner.requiresUnlock}
                    disabled={busy}
                    label={`Require an unlock on ${name}`}
                    onCheckedChange={(required) => void change(owner, required)}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="settings-section-line">
        Each change asks for your passkey first. To change another computer's owner devices, open
        that computer's own page.
      </p>
    </SettingsSection>
  );
}
