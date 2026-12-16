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
      description="When on, this window draws a placeholder for account emails, usernames and signed-in names until you click one."
      more="Only what this window draws changes. Stored accounts, what agents see, and other computers stay as they are. Kept on this device only. A hidden value is not in the page until you reveal it, so copying or a screen reader cannot read it while it is masked."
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
