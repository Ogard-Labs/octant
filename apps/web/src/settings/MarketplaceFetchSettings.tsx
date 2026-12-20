import { OctantSwitch } from "../ui/base/OctantSwitch";
import { SettingsFold } from "./primitives";

export interface MarketplaceFetchSettingsProps {
  readonly enabled: boolean;
  readonly onEnabledChange: (enabled: boolean) => void;
}

/**
 * Host preference for skills.sh / npm / GitHub catalog fetches.
 *
 * Mirrors Updates: off means no request leaves the host. Search, inspect, and
 * install honour the preference on the server; opening the Marketplace tab
 * never fetched on its own.
 */
export function MarketplaceFetchSettings(props: MarketplaceFetchSettingsProps) {
  return (
    <OctantSwitch
      checked={props.enabled}
      label="Allow marketplace fetches"
      onCheckedChange={props.onEnabledChange}
    />
  );
}

/** What a fetch sends, as the Marketplace group's last row: a fold row closed by default. */
export function MarketplaceFetchDisclosure() {
  return (
    <SettingsFold title="Network details">
      <p className="marketplace-fetch-settings__disclosure">
        A catalog search sends your query plus the agent-plugin keywords to npm, then downloads
        candidate metadata and tarballs; skill search contacts skills.sh and the npm registry with
        the text you typed. Inspecting or installing a curated package fetches its pinned GitHub
        tree. Opening Marketplace never fetches.
      </p>
      {/* Two more sentences, so two more lines on the paragraph's edge: as a
          list without its bullets they stood indented for no reason. */}
      <p className="marketplace-fetch-settings__disclosure">
        User-Agent is a fixed string with no app or runtime version.
      </p>
      <p className="marketplace-fetch-settings__disclosure">
        Local skills and plugin folders never contact a registry.
      </p>
    </SettingsFold>
  );
}
