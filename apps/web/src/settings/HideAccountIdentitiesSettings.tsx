import {
  useHideAccountIdentities,
  writeHideAccountIdentities,
} from "../privacy/hideAccountIdentities";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { SettingRow } from "./primitives";

/**
 * Hide emails, usernames and signed-in names on this device. Off by default.
 * Click a hidden value to show it; it hides again when that control loses
 * focus, so a closed popover or a Tab away never leaves it on screen.
 */
export function HideAccountIdentitiesSettings(props: { readonly focused: boolean }) {
  const hiding = useHideAccountIdentities();
  return (
    <SettingRow
      description="Hides your account emails and usernames in this window until you click one."
      more="A placeholder stands in for each one, signed-in names too. Stored accounts, what agents see and other computers stay as they are. Copying or a screen reader cannot read a hidden value."
      focused={props.focused}
      label="Hide account emails and usernames"
      scope="app"
      settingId="hide-account-identities"
    >
      <OctantSwitch
        checked={hiding}
        label="Hide account emails and usernames"
        onCheckedChange={writeHideAccountIdentities}
      />
    </SettingRow>
  );
}
