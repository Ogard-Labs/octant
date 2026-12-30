import {
  USAGE_HISTORY_DRIVERS,
  type SettingsSettingId,
  type ShellSettings,
} from "@octant/contracts";
import { driverLabel } from "../providers/providerSettingsPresentation";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { ProviderCredentialPassThroughSettings } from "./ProviderCredentialPassThroughSettings";
import { SettingRow, SettingsCompactRow, SettingsFold, SettingsSection } from "./primitives";
import { settingId } from "./registry";

/**
 * What a computer lets its providers do beside their turns: the last sections
 * of Advanced on Providers & Models, for this computer and for a paired one.
 */
export function ProviderRuntimeSettings(props: {
  readonly focusedSetting?: SettingsSettingId | undefined;
  readonly worktreePreview?: boolean;
  readonly settings: ShellSettings;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => unknown;
}) {
  const { focusedSetting } = props;
  const excluded = props.settings.disabledUsageHistoryDrivers ?? [];
  return (
    <>
      <SettingsSection title="Claude Code">
        <div className="setgroup">
          <SettingRow
            description="Lets Claude Code use the browser you are signed in to, through its own extension."
            more="Works from the next session in general and folder threads on a Claude subscription, where Claude Code runs as itself. At Full access, or in a Project that trusts Claude Code, it does so even with Run Claude Code as itself off. Strict, Plan access, a sandbox and a Project on a server keep it off. Claude handles the connection and which sites it may use."
            focused={focusedSetting === settingId("claude-in-chrome")}
            label="Claude in Chrome"
            scope="host"
            settingId="claude-in-chrome"
          >
            <OctantSwitch
              checked={props.settings.claudeChrome === true}
              label="Claude in Chrome"
              onCheckedChange={(checked) => props.onSettingsChange({ claudeChrome: checked })}
            />
          </SettingRow>
        </div>
      </SettingsSection>
      <SettingsSection title="Provider channels">
        <div className="setgroup">
          <SettingRow
            description="Lets providers collect usage numbers, error reports and feedback."
            more="Off, Octant turns it off in every provider that has a way to. Some have none. A change applies the next time a provider starts in a thread. It stays off with Strict on, and in a thread with Legacy sandbox."
            focused={focusedSetting === settingId("provider-own-telemetry")}
            label="Let providers send their own telemetry"
            scope="host"
            settingId="provider-own-telemetry"
          >
            <OctantSwitch
              label="Let providers send their own telemetry"
              checked={props.settings.providerTelemetry}
              onCheckedChange={(checked) => props.onSettingsChange({ providerTelemetry: checked })}
            />
          </SettingRow>
          <SettingRow
            description="Lets providers replace their own programs with newer ones."
            more="Seldom needed. A change applies the next time a provider starts in a thread. It stays off with Strict on, and in a thread with Legacy sandbox."
            focused={focusedSetting === settingId("provider-self-update")}
            label="Let providers update themselves"
            scope="host"
            settingId="provider-self-update"
          >
            <OctantSwitch
              label="Let providers update themselves"
              checked={props.settings.providerSelfUpdate}
              onCheckedChange={(checked) => props.onSettingsChange({ providerSelfUpdate: checked })}
            />
          </SettingRow>
          <SettingsFold
            title="Usage access"
            state={
              excluded.length === 0
                ? "All supported providers"
                : `${USAGE_HISTORY_DRIVERS.length - excluded.length} of ${USAGE_HISTORY_DRIVERS.length} allowed`
            }
            focused={focusedSetting === settingId("provider-usage-access")}
            settingId="provider-usage-access"
          >
            <p className="setgroup-note">
              The local session files Octant may read for Spending, for every account of a provider
              on the selected computer. Request counts and plan limits are separate.
            </p>
            {USAGE_HISTORY_DRIVERS.map((kind) => {
              const name = kind === "claude" ? "Claude Code" : driverLabel(kind);
              return (
                <SettingsCompactRow key={kind} label={name}>
                  <OctantSwitch
                    label={`Read ${name} usage history`}
                    checked={!excluded.includes(kind)}
                    onCheckedChange={(enabled) =>
                      props.onSettingsChange({
                        disabledUsageHistoryDrivers: enabled
                          ? excluded.filter((value) => value !== kind)
                          : [...excluded, kind],
                      })
                    }
                  />
                </SettingsCompactRow>
              );
            })}
          </SettingsFold>
        </div>
      </SettingsSection>
      {props.worktreePreview ? (
        <SettingsSection title="Let through under Strict">
          <div className="setgroup">
            <SettingRow
              label="Provider access"
              description="Choose View → Restore Bundled UI to change which credentials providers can use."
              focused={
                focusedSetting === "provider-credential-pass-through-add" ||
                focusedSetting === "provider-credential-pass-through"
              }
              scope="host"
              settingId="provider-credential-pass-through"
            >
              {null}
            </SettingRow>
          </div>
        </SettingsSection>
      ) : (
        <ProviderCredentialPassThroughSettings
          focusedSetting={focusedSetting}
          onChange={(next) => props.onSettingsChange({ providerCredentialPassThrough: next })}
          value={props.settings.providerCredentialPassThrough}
        />
      )}
    </>
  );
}
