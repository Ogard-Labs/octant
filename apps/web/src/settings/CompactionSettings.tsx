import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import { isOutsideDriverProviderInstance } from "@octant/contracts/providers";
import type {
  AccountCompactionRules,
  ClaudeQuietCompaction,
  ProviderInstance,
  ProviderInstanceId,
  ProviderObservedState,
  SettingsSettingId,
  ShellSettings,
} from "@octant/contracts";
import { resolveClaudeQuietCompaction } from "@octant/domain/context-compaction";
import {
  isMediaProfileDriverKind,
  providerKeepsConversation,
} from "@octant/domain/provider-policy";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { SettingRow, SettingsFold, SettingsSection } from "./primitives";
import { settingId } from "./registry";
import {
  runtimeCompactionDefaultsText,
  useRuntimeCompactionDefaults,
} from "./runtimeCompactionDefaults";

export interface CompactionSettingsProps {
  readonly focusedSetting: SettingsSettingId | undefined;
  readonly settings: ShellSettings;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => unknown;
  readonly extensionClient: ExtensionClient | undefined;
  /** The provider accounts this host has; an account that can compact gets its own choices. */
  readonly instances: ReadonlyArray<ProviderInstance>;
  readonly observedByInstance: ReadonlyMap<ProviderInstanceId, ProviderObservedState>;
  readonly onOpenExperimental?: () => void;
}

const WINDOW_CHOICES: ReadonlyArray<number> = [50, 60, 70, 75, 80, 85, 90, 95];
const IDLE_CHOICES: ReadonlyArray<number> = [15, 30, 60, 120, 240];
const LIMIT_CHOICES: ReadonlyArray<number> = [75, 80, 85, 90, 95];

const RUNTIME_COMPACTION_MORE =
  "Claude Code, Codex and the other providers compact by themselves. A share you pick here is used instead, except that Claude Code keeps its own point near a full window and on a small one.";

interface Choice {
  readonly id: string;
  readonly label: string;
}

/** A saved value outside the offered steps stays visible as its own choice. */
function withSaved(choices: ReadonlyArray<number>, saved: number | null): ReadonlyArray<number> {
  return saved === null || choices.includes(saved)
    ? choices
    : [...choices, saved].sort((left, right) => left - right);
}

function idleLabel(minutes: number): string {
  return minutes < 60
    ? `After ${String(minutes)} minutes`
    : minutes === 60
      ? "After 1 hour"
      : `After ${String(minutes / 60)} hours`;
}

function windowChoices(offLabel: string, saved: number | null): ReadonlyArray<Choice> {
  return [
    { id: "off", label: offLabel },
    ...withSaved(WINDOW_CHOICES, saved).map((percent) => ({
      id: String(percent),
      label: `At ${String(percent)}% full`,
    })),
  ];
}

function idleChoices(saved: number | null): ReadonlyArray<Choice> {
  return [
    { id: "off", label: "Never" },
    ...withSaved(IDLE_CHOICES, saved).map((minutes) => ({
      id: String(minutes),
      label: idleLabel(minutes),
    })),
  ];
}

function limitChoices(saved: number | null): ReadonlyArray<Choice> {
  return [
    { id: "off", label: "Never" },
    ...withSaved(LIMIT_CHOICES, saved).map((percent) => ({
      id: String(percent),
      label: `At ${String(percent)}% used`,
    })),
  ];
}

const QUIET_CHOICES: ReadonlyArray<Choice & { readonly id: ClaudeQuietCompaction }> = [
  { id: "when-you-return", label: "When you return" },
  { id: "before-cache-expiry", label: "Before it costs more" },
  { id: "never", label: "Never" },
];

const SWITCH_CHOICES: ReadonlyArray<Choice> = [
  { id: "off", label: "Off" },
  { id: "on", label: "On" },
];

const idOf = (value: number | null): string => (value === null ? "off" : String(value));
const numberOf = (id: string): number | null => (id === "off" ? null : Number(id));
const labelOf = (choices: ReadonlyArray<Choice>, id: string): string =>
  choices.find((choice) => choice.id === id)?.label ?? id;

/** What one account knows about itself, to choose which rules it is offered. */
interface AccountFacts {
  readonly keepsConversation: boolean;
  readonly claude: boolean;
  /** Octant prepares its summaries, or its runtime does when the switch is on. */
  readonly preparesInBackground: boolean;
}

/**
 * One rule an account can choose for itself. `read` gives the account's own
 * choice, or undefined for "Use default"; `write` sets or clears it. Each is
 * written out per setting, so a cleared choice leaves no key behind.
 */
interface AccountRule {
  readonly key: string;
  readonly label: string;
  readonly applies: (account: AccountFacts) => boolean;
  readonly choices: (settings: ShellSettings, own: AccountCompactionRules) => ReadonlyArray<Choice>;
  readonly defaultId: (settings: ShellSettings) => string;
  readonly read: (own: AccountCompactionRules) => string | undefined;
  readonly write: (own: AccountCompactionRules, id: string | undefined) => AccountCompactionRules;
}

const ACCOUNT_RULES: ReadonlyArray<AccountRule> = [
  {
    key: "octant-window",
    label: "When the window fills",
    applies: (account) => !account.keepsConversation,
    choices: (settings, own) =>
      windowChoices(
        "Never",
        own.autoCompactOctantWindowPercent ?? settings.autoCompactOctantWindowPercent,
      ),
    defaultId: (settings) => idOf(settings.autoCompactOctantWindowPercent),
    read: (own) =>
      own.autoCompactOctantWindowPercent === undefined
        ? undefined
        : idOf(own.autoCompactOctantWindowPercent),
    write: ({ autoCompactOctantWindowPercent: _, ...rest }, id) =>
      id === undefined ? rest : { ...rest, autoCompactOctantWindowPercent: numberOf(id) },
  },
  {
    key: "runtime-window",
    label: "When the window fills",
    applies: (account) => account.keepsConversation,
    choices: (settings, own) =>
      windowChoices(
        "Provider decides",
        own.autoCompactRuntimeWindowPercent ?? settings.autoCompactRuntimeWindowPercent,
      ),
    defaultId: (settings) => idOf(settings.autoCompactRuntimeWindowPercent),
    read: (own) =>
      own.autoCompactRuntimeWindowPercent === undefined
        ? undefined
        : idOf(own.autoCompactRuntimeWindowPercent),
    write: ({ autoCompactRuntimeWindowPercent: _, ...rest }, id) =>
      id === undefined ? rest : { ...rest, autoCompactRuntimeWindowPercent: numberOf(id) },
  },
  {
    key: "idle",
    label: "When a thread goes quiet",
    applies: () => true,
    choices: (settings, own) =>
      idleChoices(own.autoCompactIdleMinutes ?? settings.autoCompactIdleMinutes),
    defaultId: (settings) => idOf(settings.autoCompactIdleMinutes),
    read: (own) =>
      own.autoCompactIdleMinutes === undefined ? undefined : idOf(own.autoCompactIdleMinutes),
    write: ({ autoCompactIdleMinutes: _, ...rest }, id) =>
      id === undefined ? rest : { ...rest, autoCompactIdleMinutes: numberOf(id) },
  },
  {
    key: "claude-quiet",
    label: "After a break",
    applies: (account) => account.claude,
    choices: () => QUIET_CHOICES,
    defaultId: (settings) => resolveClaudeQuietCompaction(settings),
    read: (own) => own.claudeQuietCompaction,
    write: ({ claudeQuietCompaction: _, ...rest }, id) => {
      const choice = QUIET_CHOICES.find((candidate) => candidate.id === id);
      return choice === undefined ? rest : { ...rest, claudeQuietCompaction: choice.id };
    },
  },
  {
    key: "claude-schedule",
    label: "Between scheduled runs",
    applies: (account) => account.claude,
    choices: () => SWITCH_CHOICES,
    defaultId: (settings) => (settings.claudeScheduleCompaction === true ? "on" : "off"),
    read: (own) =>
      own.claudeScheduleCompaction === undefined
        ? undefined
        : own.claudeScheduleCompaction
          ? "on"
          : "off",
    write: ({ claudeScheduleCompaction: _, ...rest }, id) =>
      id === undefined ? rest : { ...rest, claudeScheduleCompaction: id === "on" },
  },
  {
    key: "limit",
    label: "Near a usage limit",
    applies: () => true,
    choices: (settings, own) =>
      limitChoices(own.autoCompactLimitPercent ?? settings.autoCompactLimitPercent),
    defaultId: (settings) => idOf(settings.autoCompactLimitPercent),
    read: (own) =>
      own.autoCompactLimitPercent === undefined ? undefined : idOf(own.autoCompactLimitPercent),
    write: ({ autoCompactLimitPercent: _, ...rest }, id) =>
      id === undefined ? rest : { ...rest, autoCompactLimitPercent: numberOf(id) },
  },
  {
    key: "background",
    label: "Background compaction",
    applies: (account) => account.preparesInBackground,
    choices: () => SWITCH_CHOICES,
    defaultId: (settings) => (settings.backgroundCompaction === true ? "on" : "off"),
    read: (own) =>
      own.backgroundCompaction === undefined ? undefined : own.backgroundCompaction ? "on" : "off",
    write: ({ backgroundCompaction: _, ...rest }, id) =>
      id === undefined ? rest : { ...rest, backgroundCompaction: id === "on" },
  },
];

const USE_DEFAULT = "default";

/**
 * Host defaults and the accounts that follow or override them. Codex's
 * background override opens Experimental and uses the same account record.
 */
export function CompactionSettings(props: CompactionSettingsProps) {
  const runtimeDefaults = useRuntimeCompactionDefaults(props.extensionClient);
  const { focusedSetting, settings, onSettingsChange } = props;
  return (
    <section aria-label="Compaction" className="settings-section-stack" id="settings-compaction">
      <SettingsSection
        description="Compacting gives the agent a summary of the older part of a thread. Your messages are all kept."
        title="When the window fills"
      >
        <div className="setgroup">
          <SettingRow
            description="When a thread that runs on Octant's own agent is summarized."
            more="These are threads on a provider listed under Model endpoints, whether it uses a key, a plan or a cloud sign-in, or runs on your own computer."
            focused={focusedSetting === settingId("auto-compact-octant")}
            label="Compact threads on Octant's agent"
            scope="host"
            settingId="auto-compact-octant"
          >
            <ChoiceSelect
              choices={windowChoices("Never", settings.autoCompactOctantWindowPercent)}
              id="auto-compact-octant"
              label="Compact threads on Octant's agent"
              onChange={(id) => onSettingsChange({ autoCompactOctantWindowPercent: numberOf(id) })}
              value={idOf(settings.autoCompactOctantWindowPercent)}
            />
          </SettingRow>
          <SettingRow
            description="When threads in Claude Code, Codex and similar are summarized."
            more={
              runtimeDefaults === undefined
                ? RUNTIME_COMPACTION_MORE
                : `${RUNTIME_COMPACTION_MORE} ${runtimeCompactionDefaultsText(runtimeDefaults)}`
            }
            focused={focusedSetting === settingId("auto-compact-runtime")}
            label="Compact threads on a provider's agent"
            scope="host"
            settingId="auto-compact-runtime"
          >
            <ChoiceSelect
              choices={windowChoices("Provider decides", settings.autoCompactRuntimeWindowPercent)}
              id="auto-compact-runtime"
              label="Compact threads on a provider's agent"
              onChange={(id) => onSettingsChange({ autoCompactRuntimeWindowPercent: numberOf(id) })}
              value={idOf(settings.autoCompactRuntimeWindowPercent)}
            />
          </SettingRow>
        </div>
      </SettingsSection>
      <SettingsSection title="When a thread goes quiet">
        <div className="setgroup">
          <SettingRow
            description="How long a thread is quiet before it is summarized."
            more="It happens once each time a thread goes quiet. Short threads are left alone."
            focused={focusedSetting === settingId("auto-compact-idle")}
            label="Compact quiet threads"
            scope="host"
            settingId="auto-compact-idle"
          >
            <ChoiceSelect
              choices={idleChoices(settings.autoCompactIdleMinutes)}
              id="auto-compact-idle"
              label="Compact quiet threads"
              onChange={(id) => onSettingsChange({ autoCompactIdleMinutes: numberOf(id) })}
              value={idOf(settings.autoCompactIdleMinutes)}
            />
          </SettingRow>
          <SettingRow
            description="After a break your next message costs more, unless the thread is summarized first."
            more="Claude Code remembers a thread for a limited time, which Octant estimates at one hour on a subscription and five minutes on other accounts. After that everything is read again at full price. When you return offers to summarize before your message goes. Before it costs more does it shortly before that time, whether or not you come back."
            focused={focusedSetting === settingId("claude-quiet-compaction")}
            label="Compact Claude threads after a break"
            scope="host"
            settingId="claude-quiet-compaction"
          >
            <ChoiceSelect
              choices={QUIET_CHOICES}
              id="claude-quiet-compaction"
              label="Compact Claude threads after a break"
              onChange={(id) => {
                const choice = QUIET_CHOICES.find((candidate) => candidate.id === id);
                if (choice !== undefined) onSettingsChange({ claudeQuietCompaction: choice.id });
              }}
              value={resolveClaudeQuietCompaction(settings)}
            />
          </SettingRow>
          <SettingRow
            description="Summarizes the thread before the next scheduled run, which costs one model request."
            more="Only when that run comes too late for Claude Code to still remember the thread."
            focused={focusedSetting === settingId("claude-cache-compaction")}
            label="Claude threads between scheduled runs"
            scope="host"
            settingId="claude-cache-compaction"
          >
            <OctantSwitch
              checked={settings.claudeScheduleCompaction === true}
              label="Claude threads between scheduled runs"
              onCheckedChange={(checked) => onSettingsChange({ claudeScheduleCompaction: checked })}
            />
          </SettingRow>
        </div>
      </SettingsSection>
      {/* Two single-row sections each repeated its row's name as its heading;
          one section holds both rules. */}
      <SettingsSection title="Other rules">
        <div className="setgroup">
          <SettingRow
            description="When a thread near a usage limit is summarized, so another account can go on."
            focused={focusedSetting === settingId("auto-compact-limit")}
            label="Compact near a usage limit"
            more="It counts your provider's 5-hour and weekly limits. The summary itself uses a little of them."
            scope="host"
            settingId="auto-compact-limit"
          >
            <ChoiceSelect
              choices={limitChoices(settings.autoCompactLimitPercent)}
              id="auto-compact-limit"
              label="Compact near a usage limit"
              onChange={(id) => onSettingsChange({ autoCompactLimitPercent: numberOf(id) })}
              value={idOf(settings.autoCompactLimitPercent)}
            />
          </SettingRow>
          <SettingRow
            description="Prepares the summary early, which costs tokens even when it is not used."
            focused={focusedSetting === settingId("background-compaction")}
            label="Background compaction"
            scope="host"
            settingId="background-compaction"
          >
            <OctantSwitch
              checked={settings.backgroundCompaction === true}
              label="Background compaction"
              onCheckedChange={(checked) => onSettingsChange({ backgroundCompaction: checked })}
            />
          </SettingRow>
        </div>
      </SettingsSection>
      <AccountCompactionChoices {...props} />
    </section>
  );
}

function ChoiceSelect(props: {
  readonly id: string;
  readonly label: string;
  readonly choices: ReadonlyArray<Choice>;
  readonly value: string;
  readonly onChange: (id: string) => void;
}) {
  return (
    <OctantSelectField
      aria-label={props.label}
      id={props.id}
      onValueChange={props.onChange}
      options={props.choices}
      value={props.value}
    />
  );
}

function accountFacts(
  instance: ProviderInstance,
  observed: ProviderObservedState | undefined,
): AccountFacts {
  const keepsConversation = providerKeepsConversation(instance.driverKind);
  return {
    keepsConversation,
    claude: instance.driverKind === "claude",
    // The capability says only whether a runtime prepares summaries itself.
    // Octant prepares them for every thread whose conversation it keeps.
    preparesInBackground:
      !keepsConversation || observed?.capabilities.backgroundCompaction === "supported",
  };
}

/** Editing one rule keeps the account's other rules and the other accounts' choices. */
export function accountCompactionPatch(
  settings: ShellSettings,
  instanceId: ProviderInstanceId,
  own: AccountCompactionRules,
): Pick<ShellSettings, "accountCompaction"> {
  const { [instanceId]: _, ...others } = settings.accountCompaction ?? {};
  return {
    accountCompaction: Object.keys(own).length === 0 ? others : { ...others, [instanceId]: own },
  };
}

/**
 * The accounts that can compact, each one line saying whether it keeps its
 * own choices, opening onto the rules that apply to its runtime.
 */
function AccountCompactionChoices(props: CompactionSettingsProps) {
  const accounts = props.instances.filter(
    (instance) =>
      instance.enabled &&
      !isMediaProfileDriverKind(instance.driverKind) &&
      !isOutsideDriverProviderInstance(instance),
  );
  if (accounts.length === 0) return null;
  const chosen = props.settings.accountCompaction ?? {};
  const save = (instance: ProviderInstance, own: AccountCompactionRules) =>
    props.onSettingsChange(accountCompactionPatch(props.settings, instance.id, own));
  return (
    <SettingsSection
      className="compaction-accounts"
      description="An account can keep its own choice for any rule; the rest follow the choices above."
      title="Each account"
    >
      <div className="setgroup">
        {accounts.map((instance, index) => {
          const own = chosen[instance.id] ?? {};
          const facts = accountFacts(instance, props.observedByInstance.get(instance.id));
          const rules = ACCOUNT_RULES.filter((rule) => rule.applies(facts));
          const ownCount = rules.filter((rule) => rule.read(own) !== undefined).length;
          return (
            // Each account is a fold row of the group, its state at the row's
            // end; opened, its rules follow at the group's inset.
            <SettingsFold
              focused={props.focusedSetting === settingId("account-compaction") && index === 0}
              key={String(instance.id)}
              settingId="account-compaction"
              state={
                ownCount === 0
                  ? "Uses the defaults"
                  : ownCount === 1
                    ? "1 own choice"
                    : `${String(ownCount)} own choices`
              }
              title={instance.displayName}
            >
              {rules.map((rule) => {
                const choices = rule.choices(props.settings, own);
                const defaultLabel = labelOf(choices, rule.defaultId(props.settings));
                const options = [{ id: USE_DEFAULT, label: "Use default" }, ...choices];
                const value = rule.read(own) ?? USE_DEFAULT;
                const openExperimental =
                  instance.driverKind === "codex" && rule.key === "background"
                    ? props.onOpenExperimental
                    : undefined;
                // The fold's rows are the group's rows, one step in under the
                // account's name, with the select at the page's 180px; the
                // default each follows is said in the row, so the choice
                // fits the select whole.
                return (
                  <SettingRow
                    description={
                      openExperimental === undefined
                        ? `Default: ${defaultLabel}.`
                        : value === USE_DEFAULT
                          ? `Follows the default (${defaultLabel}).`
                          : `${labelOf(choices, value)} for this account.`
                    }
                    key={rule.key}
                    label={rule.label}
                    scope="host"
                    settingId={`account-compaction-${String(instance.id)}-${rule.key}`}
                  >
                    {openExperimental === undefined ? (
                      <OctantSelectField
                        aria-label={`${rule.label} for ${instance.displayName}`}
                        onValueChange={(id) =>
                          save(instance, rule.write(own, id === USE_DEFAULT ? undefined : id))
                        }
                        options={options}
                        value={value}
                      />
                    ) : (
                      <OctantButton onClick={openExperimental} size="sm" variant="secondary">
                        Open Experimental
                      </OctantButton>
                    )}
                  </SettingRow>
                );
              })}
            </SettingsFold>
          );
        })}
      </div>
    </SettingsSection>
  );
}
