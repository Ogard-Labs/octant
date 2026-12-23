import {
  USAGE_HISTORY_DRIVERS,
  type SettingsSettingId,
  type ShellSettings,
} from "@octant/contracts";
import { effectiveThreadSettleRules } from "@octant/domain/thread-completion-policy";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { ProviderCredentialPassThroughSettings } from "./ProviderCredentialPassThroughSettings";
import { driverLabel } from "../providers/providerSettingsPresentation";
import { SettingRow, SettingsCompactRow, SettingsFold, SettingsSection } from "./primitives";
import { settingId } from "./registry";

interface ComputerPreferencesProps {
  readonly focusedSetting?: SettingsSettingId | undefined;
  readonly settings: ShellSettings;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => unknown;
}

export function ThreadLifecycleSettings(props: ComputerPreferencesProps) {
  const { focusedSetting } = props;
  // The rules as the host reads them while the main switch is on, so each
  // switch shows its own choice even while the main switch is off.
  const settleRules = effectiveThreadSettleRules({
    putAwayThreadsWhenDone: true,
    ...(props.settings.threadSettleRules === undefined
      ? {}
      : { threadSettleRules: props.settings.threadSettleRules }),
  });
  return (
    <SettingsSection title="Threads">
      <div className="setgroup">
        <SettingRow
          description="Moves a thread to Settled by the rules below."
          more="Turning this off settles nothing on its own, whatever the rules say. You can still settle a thread yourself, and set a single thread to Never from its menu. Un-settle brings a thread back."
          focused={focusedSetting === settingId("put-away-when-done")}
          label="Settle threads automatically"
          scope="host"
          settingId="put-away-when-done"
        >
          <OctantSwitch
            checked={props.settings.putAwayThreadsWhenDone}
            label="Settle threads automatically"
            onCheckedChange={(checked) =>
              props.onSettingsChange({ putAwayThreadsWhenDone: checked })
            }
          />
        </SettingRow>
        {SETTLE_RULE_ROWS.map((rule) => (
          <SettingRow
            dependent={props.settings.putAwayThreadsWhenDone ? "active" : "inactive"}
            description={rule.description}
            {...("more" in rule ? { more: rule.more } : {})}
            focused={focusedSetting === settingId(rule.settingId)}
            key={rule.settingId}
            label={rule.label}
            scope="host"
            settingId={rule.settingId}
          >
            <OctantSwitch
              checked={settleRules[rule.field]}
              disabled={!props.settings.putAwayThreadsWhenDone}
              label={rule.label}
              onCheckedChange={(checked) =>
                props.onSettingsChange({
                  threadSettleRules: {
                    ...props.settings.threadSettleRules,
                    [rule.key]: checked,
                  },
                })
              }
            />
          </SettingRow>
        ))}
        <SettingRow
          dependent={props.settings.putAwayThreadsWhenDone ? "active" : "inactive"}
          description="Settles a thread that has had no activity for this long."
          more="A queued follow-up, a wake-up or an automation that waits on the thread keeps it open. Settled threads are archived by the setting below."
          focused={focusedSetting === settingId("put-away-when-inactive")}
          label="Settle after no activity"
          scope="host"
          settingId="put-away-when-inactive"
        >
          <InactiveSettleSelect
            afterDays={props.settings.threadSettleRules?.afterInactiveDays}
            disabled={!props.settings.putAwayThreadsWhenDone}
            onChange={(afterInactiveDays) => {
              const { afterInactiveDays: _previous, ...others } =
                props.settings.threadSettleRules ?? {};
              props.onSettingsChange({
                threadSettleRules:
                  afterInactiveDays === undefined ? others : { ...others, afterInactiveDays },
              });
            }}
          />
        </SettingRow>
        <SettingRow
          description="A settled thread rests under Settled, then moves to the archive."
          more="Archiving keeps everything."
          focused={focusedSetting === settingId("completed-thread-archive")}
          label="Archive settled threads"
          scope="host"
          settingId="completed-thread-archive"
        >
          <CompletedThreadArchiveSelect
            afterDays={props.settings.completedThreadArchiveAfterDays}
            onChange={(afterDays) =>
              props.onSettingsChange({ completedThreadArchiveAfterDays: afterDays })
            }
          />
        </SettingRow>
      </div>
    </SettingsSection>
  );
}

export function ProviderRuntimeSettings(props: ComputerPreferencesProps) {
  const { focusedSetting } = props;
  const excluded = props.settings.disabledUsageHistoryDrivers ?? [];
  return (
    <div className="settings-section-stack">
      <div id="settings-stalled-turns">
        <SettingsSection title="Stalled turns">
          <div className="setgroup">
            <SettingRow
              description="Notices a turn when its provider sends nothing for this long, and ends it under Strict."
              more="A tool call the provider reports as running is not silence, up to the tool-call pause limit. Changes to this limit and the two below apply from the next turn."
              focused={focusedSetting === settingId("stalled-turn-limit")}
              label="Stalled-turn limit"
              scope="host"
              settingId="stalled-turn-limit"
            >
              <StalledTurnLimitSelect
                minutes={props.settings.stalledTurnLimitMinutes}
                onChange={(minutes) => props.onSettingsChange({ stalledTurnLimitMinutes: minutes })}
              />
            </SettingRow>
            {/* The other three limits are rarely changed; in a closed fold
                        row they no longer stand between the providers and
                        their channels. */}
            <SettingsFold title="More limits">
              <SettingRow
                description="How long a turn can stall at Full access."
                atDefault={props.settings.fullAccessStalledTurnLimitMinutes === null}
                defaultValue="Off"
                more="Off by default, since Full access adds no limit of Octant's own; a thread under Strict keeps the stalled-turn limit above at every level."
                focused={focusedSetting === settingId("full-access-stalled-turn-limit")}
                label="Stalled-turn limit at Full access"
                scope="host"
                settingId="full-access-stalled-turn-limit"
              >
                <StalledTurnLimitSelect
                  id="full-access-stalled-turn-limit"
                  label="Stalled-turn limit at Full access"
                  minutes={props.settings.fullAccessStalledTurnLimitMinutes}
                  onChange={(minutes) =>
                    props.onSettingsChange({ fullAccessStalledTurnLimitMinutes: minutes })
                  }
                />
              </SettingRow>
              <SettingRow
                description="Pauses the stalled-turn limit for up to this long while a running tool call has not finished."
                focused={focusedSetting === settingId("provider-tool-call-pause-limit")}
                label="Tool-call pause limit"
                scope="host"
                settingId="provider-tool-call-pause-limit"
              >
                <ProviderToolCallPauseLimitSelect
                  minutes={props.settings.providerToolCallPauseLimitMinutes}
                  onChange={(minutes) =>
                    props.onSettingsChange({ providerToolCallPauseLimitMinutes: minutes })
                  }
                />
              </SettingRow>
              <SettingRow
                description="Stops a provider session that only runs background work once its thread has had no turn for this long."
                more="Background work is something like a dev server. Its tasks stop with it."
                focused={focusedSetting === settingId("background-session-idle-limit")}
                label="Background work limit"
                scope="host"
                settingId="background-session-idle-limit"
              >
                <ProviderToolCallPauseLimitSelect
                  id="background-session-idle-limit"
                  label="Background work limit"
                  minutes={props.settings.backgroundSessionIdleLimitMinutes}
                  onChange={(minutes) =>
                    props.onSettingsChange({ backgroundSessionIdleLimitMinutes: minutes })
                  }
                />
              </SettingRow>
            </SettingsFold>
          </div>
        </SettingsSection>
      </div>
      <div id="settings-claude-code">
        <SettingsSection title="Claude Code">
          <div className="setgroup">
            <SettingRow
              description="Lets Claude Code use your signed-in browser through its installed extension."
              more="Applies to subscription accounts on the selected computer for general and older folder threads with native MCP enabled, outside Strict, Plan and sandboxed sessions. Claude handles the connection and site permissions. Changes apply to new sessions."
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
      </div>
      <div id="settings-provider-channels">
        <SettingsSection title="Provider channels">
          <div className="setgroup">
            <SettingRow
              description="Leaves each provider's own usage metrics, error reports and feedback uploads to its own settings."
              more="Off by default: Octant turns them off at launch. Strict turns them off whatever this says. This switch and the one below apply from the next turn."
              focused={focusedSetting === settingId("provider-own-telemetry")}
              label="Let providers send their own telemetry"
              scope="host"
              settingId="provider-own-telemetry"
            >
              <OctantSwitch
                label="Let providers send their own telemetry"
                checked={props.settings.providerTelemetry}
                onCheckedChange={(checked) =>
                  props.onSettingsChange({ providerTelemetry: checked })
                }
              />
            </SettingRow>
            <SettingRow
              description="Lets each provider check for and install a newer version of itself."
              more="Off by default, since Octant installs and updates provider CLIs; Update CLI is unaffected. Strict keeps it off."
              focused={focusedSetting === settingId("provider-self-update")}
              label="Let providers update themselves"
              scope="host"
              settingId="provider-self-update"
            >
              <OctantSwitch
                label="Let providers update themselves"
                checked={props.settings.providerSelfUpdate}
                onCheckedChange={(checked) =>
                  props.onSettingsChange({ providerSelfUpdate: checked })
                }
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
                Choose which local session files Octant can read for Spending. Each switch covers
                all accounts for that provider on the selected computer. Request counts and plan
                limits are separate.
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
        <ProviderCredentialPassThroughSettings
          focusedSetting={focusedSetting}
          onChange={(next) => props.onSettingsChange({ providerCredentialPassThrough: next })}
          value={props.settings.providerCredentialPassThrough}
        />
      </div>
    </div>
  );
}

/** One switch for each rule that settles a thread on its own. */
const SETTLE_RULE_ROWS = [
  {
    settingId: "put-away-on-done",
    key: "whenMarkedDone",
    field: "markedDone",
    label: "When you mark it Done",
    description: "Marking a thread Done also settles it.",
  },
  {
    settingId: "put-away-on-report",
    key: "whenFinishedReport",
    field: "finishedReport",
    label: "When its agent reports it finished",
    description: "Settles a thread when its agent files a finished report and that turn completes.",
  },
  {
    settingId: "put-away-on-merge",
    key: "whenPullRequestMerges",
    field: "merge",
    label: "When its pull request merges",
    description: "Settles a thread once a pull request it delivers merges.",
  },
  {
    settingId: "put-away-on-pr-closed",
    key: "whenPullRequestClosesUnmerged",
    field: "closed",
    label: "When its pull request closes without merging",
    description: "Settles a thread whose only pull request was closed.",
    more: "An agent that closes a pull request to open a replacement can be settled in the gap before the new one opens.",
  },
  {
    settingId: "keep-with-open-pr",
    key: "keepWithOpenPullRequest",
    field: "keepOpen",
    label: "Keep threads that have an open pull request",
    description: "Holds a finished report's settle while its pull request is open.",
    more: "Marking the thread Done or settling it yourself still works.",
  },
] as const;

const INACTIVE_SETTLE_CHOICES: ReadonlyArray<1 | 3 | 7 | 14 | 30> = [1, 3, 7, 14, 30];

/** Quiet days before a thread settles by itself, plus Off. */
function InactiveSettleSelect(props: {
  readonly afterDays: 1 | 3 | 7 | 14 | 30 | undefined;
  readonly disabled: boolean;
  readonly onChange: (afterDays: 1 | 3 | 7 | 14 | 30 | undefined) => void;
}) {
  return (
    <OctantSelectField
      aria-label="Settle after no activity"
      disabled={props.disabled}
      id="put-away-when-inactive"
      onValueChange={(value) => {
        const days = INACTIVE_SETTLE_CHOICES.find((count) => String(count) === value);
        props.onChange(days);
      }}
      options={[
        { id: "off", label: "Off" },
        ...INACTIVE_SETTLE_CHOICES.map((count) => ({
          id: String(count),
          label: count === 1 ? "After 1 day" : `After ${String(count)} days`,
        })),
      ]}
      value={props.afterDays === undefined ? "off" : String(props.afterDays)}
    />
  );
}

const COMPLETED_THREAD_ARCHIVE_CHOICES: ReadonlyArray<number> = [1, 3, 7, 14, 30, 90];

/**
 * The window before a settled thread is archived, as a short list of
 * choices plus Never. A value chosen elsewhere that the list lacks is still
 * shown as itself rather than snapping to the nearest choice.
 */
function CompletedThreadArchiveSelect(props: {
  readonly afterDays: number | null;
  readonly onChange: (afterDays: number | null) => void;
}) {
  const days =
    props.afterDays === null || COMPLETED_THREAD_ARCHIVE_CHOICES.includes(props.afterDays)
      ? COMPLETED_THREAD_ARCHIVE_CHOICES
      : [...COMPLETED_THREAD_ARCHIVE_CHOICES, props.afterDays].sort((left, right) => left - right);
  return (
    <OctantSelectField
      aria-label="Archive settled threads"
      id="completed-thread-archive"
      onValueChange={(value) => props.onChange(value === "never" ? null : Number(value))}
      options={[
        { id: "never", label: "Never" },
        ...days.map((count) => ({
          id: String(count),
          label: count === 1 ? "After 1 day" : `After ${String(count)} days`,
        })),
      ]}
      value={props.afterDays === null ? "never" : String(props.afterDays)}
    />
  );
}

const STALLED_TURN_LIMIT_CHOICES: ReadonlyArray<number> = [5, 15, 30, 60, 120, 240, 480];

/** How long a turn may go without a provider event before it is cut off, plus Off. */
function StalledTurnLimitSelect(props: {
  readonly minutes: number | null;
  readonly onChange: (minutes: number | null) => void;
  readonly label?: string;
  readonly id?: string;
}) {
  const choices =
    props.minutes === null || STALLED_TURN_LIMIT_CHOICES.includes(props.minutes)
      ? STALLED_TURN_LIMIT_CHOICES
      : [...STALLED_TURN_LIMIT_CHOICES, props.minutes].sort((left, right) => left - right);
  return (
    <OctantSelectField
      aria-label={props.label ?? "Stalled-turn limit"}
      id={props.id ?? "stalled-turn-limit"}
      onValueChange={(value) => props.onChange(value === "off" ? null : Number(value))}
      options={[
        ...choices.map((minutes) => ({ id: String(minutes), label: durationChoiceLabel(minutes) })),
        { id: "off", label: "Off" },
      ]}
      value={props.minutes === null ? "off" : String(props.minutes)}
    />
  );
}

const PROVIDER_TOOL_CALL_PAUSE_LIMIT_CHOICES: ReadonlyArray<number> = [30, 60, 120, 240, 480, 1440];

/**
 * How long one provider tool call may pause the stalled-turn limit, plus Off.
 * The background work limit offers the same lengths under its own name.
 */
function ProviderToolCallPauseLimitSelect(props: {
  readonly id?: string;
  readonly label?: string;
  readonly minutes: number | null;
  readonly onChange: (minutes: number | null) => void;
}) {
  const choices =
    props.minutes === null || PROVIDER_TOOL_CALL_PAUSE_LIMIT_CHOICES.includes(props.minutes)
      ? PROVIDER_TOOL_CALL_PAUSE_LIMIT_CHOICES
      : [...PROVIDER_TOOL_CALL_PAUSE_LIMIT_CHOICES, props.minutes].sort(
          (left, right) => left - right,
        );
  return (
    <OctantSelectField
      aria-label={props.label ?? "Tool-call pause limit"}
      id={props.id ?? "provider-tool-call-pause-limit"}
      onValueChange={(value) => props.onChange(value === "off" ? null : Number(value))}
      options={[
        ...choices.map((minutes) => ({ id: String(minutes), label: durationChoiceLabel(minutes) })),
        { id: "off", label: "Off" },
      ]}
      value={props.minutes === null ? "off" : String(props.minutes)}
    />
  );
}

/** A turn limit's choice, read as the length it allows; both turn limits share it. */
function durationChoiceLabel(minutes: number): string {
  return minutes < 60
    ? `${String(minutes)} minutes`
    : minutes === 60
      ? "1 hour"
      : `${String(minutes / 60)} hours`;
}
