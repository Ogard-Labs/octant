import type { ShellSettings } from "@octant/contracts/shell";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { SettingRow, SettingsFold, SettingsSection } from "./primitives";
import { settingId } from "./registry";

/**
 * Settings › Orchestration › Stalled turns: when Octant decides that a
 * turn, or a session that only runs background work, has gone quiet for good.
 */
export function StalledTurnSettings({
  focusedSetting,
  ...props
}: {
  readonly settings: ShellSettings;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => void;
  readonly focusedSetting: string | undefined;
}) {
  return (
    <SettingsSection
      description="A turn is stalled when its provider has gone quiet and may never answer."
      title="Stalled turns"
    >
      <div className="setgroup">
        <SettingRow
          description="How long a provider may be silent in the middle of its work before you are told."
          more="With Strict on, Octant also stops the turn."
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
        {/* The other three limits are rarely changed, so they stand folded. */}
        <SettingsFold title="More limits">
          <SettingRow
            description="The same limit for threads at Full access."
            more="A thread under Strict uses the limit above at every access level."
            atDefault={props.settings.fullAccessStalledTurnLimitMinutes === null}
            defaultValue="Off"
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
            description="How long a quiet command or tool gets before a stalled-turn limit starts."
            focused={focusedSetting === settingId("provider-tool-call-pause-limit")}
            label="Time allowed for a running tool"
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
            description="How long a quiet thread keeps its dev server and other background work."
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
      aria-label={props.label ?? "Time allowed for a running tool"}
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

/** A limit's choice in the units the page's number fields use, so time reads one way there. */
function durationChoiceLabel(minutes: number): string {
  return minutes < 60 ? `${String(minutes)} min` : `${String(minutes / 60)} hr`;
}
