import type { ProviderInstanceId, SettingsSettingId, ShellSettings } from "@octant/contracts";
import { resolveAccountCompactionRules } from "@octant/domain/context-compaction";
import { useId, useState } from "react";
import {
  CLAUDE_CODE_MODE_WARNING,
  ClaudeCodeModeSetting,
} from "../providers/ClaudeCodeModeSetting";
import type { ProviderController } from "../providers/useProviderController";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { accountCompactionPatch } from "./CompactionSettings";
import { SettingRow, SettingsSection } from "./primitives";
import { settingId } from "./registry";

type Accounts = Pick<
  ProviderController,
  | "status"
  | "instances"
  | "observedByInstance"
  | "probingIds"
  | "updatingIds"
  | "busy"
  | "message"
  | "setClaudeCodeMode"
>;

/** Each switch writes the account's existing preference on this computer. */
export function ExperimentalProviderSettings(props: {
  readonly focusedSetting: SettingsSettingId | undefined;
  /** Opens Providers & Models, where the missing account is added. */
  readonly onOpenProviders: () => void;
  readonly providerController: Accounts | undefined;
  readonly settings: ShellSettings;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => unknown;
}) {
  const { providerController: accounts, settings } = props;
  const warningId = useId();
  const [failed, setFailed] = useState(false);
  const claude = accounts?.instances.filter((instance) => instance.driverKind === "claude");
  const codex = accounts?.instances.filter((instance) => instance.driverKind === "codex");
  const busy = (id: ProviderInstanceId) =>
    accounts?.status !== "ready" ||
    accounts.busy ||
    accounts.probingIds.has(id) ||
    accounts.updatingIds.has(id);
  const claudeFocused = props.focusedSetting === settingId("claude-code-mode");
  const codexFocused = props.focusedSetting === settingId("codex-background-compaction");
  const unavailable =
    accounts?.status === "loading"
      ? "Loading provider accounts…"
      : accounts?.status === "disconnected"
        ? "Reconnect to this computer to manage provider accounts."
        : undefined;

  return (
    <>
      <SettingsSection
        description="Lets Claude run several tools from one short script, instead of one by one."
        title="Claude Code Mode"
      >
        <div className="setgroup">
          {accounts === undefined || !claude?.length ? (
            <MissingAccount
              description={unavailable ?? "Add a Claude Code account in Providers & Models."}
              focused={claudeFocused}
              id="claude-code-mode"
              label="Claude Code Mode"
              onOpenProviders={unavailable === undefined ? props.onOpenProviders : undefined}
            />
          ) : (
            <>
              {claude.map((instance, index) => {
                const observed = accounts.observedByInstance.get(instance.id);
                return (
                  <ClaudeCodeModeSetting
                    disabled={busy(instance.id)}
                    focused={claudeFocused && index === 0}
                    instance={instance}
                    key={instance.id}
                    {...(observed === undefined ? {} : { observed })}
                    onChange={async (enabled) => {
                      setFailed(false);
                      const saved = await accounts.setClaudeCodeMode(instance.id, enabled);
                      setFailed(!saved);
                      return saved;
                    }}
                    sharedWarningId={warningId}
                  />
                );
              })}
              <OctantAlert id={warningId} role="status" tone="warning">
                {CLAUDE_CODE_MODE_WARNING}
              </OctantAlert>
              {failed ? (
                <OctantAlert tone="danger">
                  {accounts.message ?? "Could not save Claude Code Mode. Try again."}
                </OctantAlert>
              ) : null}
            </>
          )}
        </div>
      </SettingsSection>
      <SettingsSection
        description="Codex can prepare a summary before a thread fills up. Unused summaries still cost tokens."
        title="Codex background compaction"
      >
        <div className="setgroup">
          {accounts === undefined || !codex?.length ? (
            <MissingAccount
              description={unavailable ?? "Add a Codex account in Providers & Models."}
              focused={codexFocused}
              id="codex-background-compaction"
              label="Codex background compaction"
              onOpenProviders={unavailable === undefined ? props.onOpenProviders : undefined}
            />
          ) : (
            codex.map((instance, index) => {
              const { id, displayName } = instance;
              const support =
                accounts.observedByInstance.get(id)?.capabilities.backgroundCompaction;
              const reason = !instance.enabled
                ? "Enable this account in Providers & Models."
                : support === "supported"
                  ? undefined
                  : support === "unavailable"
                    ? "Requires Codex 0.177.4 or later."
                    : "Check this account in Providers & Models to confirm support.";
              const { backgroundCompaction: own, ...otherRules } =
                settings.accountCompaction?.[id] ?? {};
              const checked = resolveAccountCompactionRules(settings, id).backgroundCompaction;
              const defaultLabel = settings.backgroundCompaction === true ? "On" : "Off";
              const save = (enabled?: boolean) =>
                props.onSettingsChange(
                  accountCompactionPatch(
                    settings,
                    id,
                    enabled === undefined
                      ? otherRules
                      : { ...otherRules, backgroundCompaction: enabled },
                  ),
                );
              return (
                <SettingRow
                  description={
                    reason ??
                    (own === undefined
                      ? `Follows the Compaction default (${defaultLabel}).`
                      : `Overrides the Compaction default (${defaultLabel}).`)
                  }
                  focused={codexFocused && index === 0}
                  key={id}
                  label={`Account: ${displayName}`}
                  scope="host"
                  settingId={`provider-${id}-codex-background-compaction`}
                >
                  <div className="row">
                    {own === undefined ? null : (
                      <OctantButton
                        aria-label={`Use default for ${displayName}`}
                        disabled={busy(id)}
                        onClick={() => save()}
                        size="sm"
                        variant="ghost"
                      >
                        Use default
                      </OctantButton>
                    )}
                    <OctantSwitch
                      checked={checked}
                      disabled={busy(id) || (reason !== undefined && !checked)}
                      {...(reason === undefined ? {} : { disabledReason: reason })}
                      label={`Codex background compaction for ${displayName}`}
                      onCheckedChange={save}
                    />
                  </div>
                </SettingRow>
              );
            })
          )}
        </div>
      </SettingsSection>
    </>
  );
}

/**
 * No account to switch: the row says which one is missing and goes to the page
 * that adds it. While the accounts are loading or out of reach none is known to
 * be missing, so the switch waits there instead. The section's heading is the
 * row's printed name either way.
 */
function MissingAccount(props: {
  readonly description: string;
  readonly focused: boolean;
  readonly id: string;
  readonly label: string;
  readonly onOpenProviders: (() => void) | undefined;
}) {
  return (
    <SettingRow
      description={props.description}
      focused={props.focused}
      label={props.label}
      labelledBySection
      scope="host"
      settingId={props.id}
    >
      {props.onOpenProviders === undefined ? (
        <OctantSwitch
          checked={false}
          disabled
          disabledReason={props.description}
          label={props.label}
          onCheckedChange={() => {}}
        />
      ) : (
        <OctantButton onClick={props.onOpenProviders} size="sm" type="button" variant="secondary">
          Open Providers &amp; Models
        </OctantButton>
      )}
    </SettingRow>
  );
}
