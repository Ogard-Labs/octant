import { OctantSwitch } from "../ui/base/OctantSwitch";
import { SettingsFold } from "./primitives";

export interface PackageDownloadSettingsProps {
  readonly enabled: boolean;
  readonly onEnabledChange: (enabled: boolean) => void;
}

export function PackageDownloadSettings(props: PackageDownloadSettingsProps) {
  return (
    <OctantSwitch
      checked={props.enabled}
      label="Allow package downloads"
      onCheckedChange={props.onEnabledChange}
    />
  );
}

export function PackageDownloadDisclosure() {
  return (
    <SettingsFold title="Network details">
      <p className="package-download-settings__disclosure">
        Checking provider versions sends package names to npm. Installing a provider CLI, an ACP
        agent or a Connector can download packages from the publisher or registry.
      </p>
      <p className="package-download-settings__disclosure">
        Local skills and extension folders never contact a registry.
      </p>
    </SettingsFold>
  );
}
