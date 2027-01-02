import {
  DEFAULT_HARNESS_COMMAND_OUTPUT_KILOBYTES,
  DEFAULT_HARNESS_COMMAND_SECONDS,
  DEFAULT_HARNESS_MODEL_SILENCE_SECONDS,
  DEFAULT_HARNESS_REQUEST_TRIES,
  MAX_HARNESS_COMMAND_OUTPUT_KILOBYTES_SETTING,
  MAX_HARNESS_COMMAND_SECONDS_SETTING,
  MAX_HARNESS_MODEL_SILENCE_SECONDS_SETTING,
  MAX_HARNESS_REQUEST_TRIES_SETTING,
  MIN_HARNESS_COMMAND_OUTPUT_KILOBYTES_SETTING,
  MIN_HARNESS_COMMAND_SECONDS_SETTING,
  MIN_HARNESS_MODEL_SILENCE_SECONDS_SETTING,
  type OctantHarnessSettings,
} from "@octant/contracts/shell";
import type { ReactNode } from "react";
import { OctantNumberStepper } from "../../ui/base/OctantNumberStepper";
import { SettingRow, SettingsSection } from "../primitives";

interface HarnessLimit {
  readonly key: Exclude<keyof OctantHarnessSettings, "enabled">;
  readonly id: string;
  readonly label: string;
  /** What the label and the number don't say: what happens then, or how it is counted. */
  readonly description: string;
  readonly more: string;
  readonly suffix?: string;
  /** The unit in words, for the field's spoken name. */
  readonly unit?: string;
  readonly defaultValue: number;
  readonly min: number;
  readonly max: number;
}

const LIMITS: ReadonlyArray<HarnessLimit> = [
  {
    key: "modelSilenceSeconds",
    id: "harness-model-silence",
    label: "Wait for a silent model",
    description: "After this, Octant gives up on the request.",
    more: "Anything the model sends starts the wait again, so a long answer isn't cut short. A request given up before its answer began is sent again, as many times as you allow below. A model on your own computer may need longer to load.",
    suffix: "s",
    unit: "seconds",
    defaultValue: DEFAULT_HARNESS_MODEL_SILENCE_SECONDS,
    min: MIN_HARNESS_MODEL_SILENCE_SECONDS_SETTING,
    max: MAX_HARNESS_MODEL_SILENCE_SECONDS_SETTING,
  },
  {
    key: "requestTries",
    id: "harness-request-tries",
    label: "Tries when a service is busy",
    description: "The first time counts.",
    more: "Octant waits a little longer before each new try, or as long as the service asks for. After the last, the Builder's next model under Orchestration takes over. Without one, the turn ends.",
    defaultValue: DEFAULT_HARNESS_REQUEST_TRIES,
    min: 1,
    max: MAX_HARNESS_REQUEST_TRIES_SETTING,
  },
  {
    key: "commandSeconds",
    id: "harness-command-seconds",
    label: "Time for a command",
    description: "A command that takes longer is stopped.",
    more: "The model can name a time of its own for a command, up to ten minutes, which then counts instead. A goal's checks always have ten minutes.",
    suffix: "s",
    unit: "seconds",
    defaultValue: DEFAULT_HARNESS_COMMAND_SECONDS,
    min: MIN_HARNESS_COMMAND_SECONDS_SETTING,
    max: MAX_HARNESS_COMMAND_SECONDS_SETTING,
  },
  {
    key: "commandOutputKilobytes",
    id: "harness-command-output",
    label: "Command output the model reads",
    description: "Counted from the end of the output.",
    more: "More output takes more of the context window, and costs more where you pay for what you use.",
    suffix: "KB",
    unit: "kilobytes",
    defaultValue: DEFAULT_HARNESS_COMMAND_OUTPUT_KILOBYTES,
    min: MIN_HARNESS_COMMAND_OUTPUT_KILOBYTES_SETTING,
    max: MAX_HARNESS_COMMAND_OUTPUT_KILOBYTES_SETTING,
  },
];

/**
 * Octant Harness › Limits: what the harness waits for and how much it reads. A
 * limit counts for the next request, so a number is kept once the person leaves
 * it or presses Enter, and never as the 60 they type on the way to 600.
 */
export function HarnessLimits(props: {
  readonly settings: OctantHarnessSettings;
  /** A change is on its way, so a number shown may not be the computer's yet. */
  readonly saving: boolean;
  readonly onChange: (change: Partial<OctantHarnessSettings>) => void;
  /** Why a number went back to the one the computer holds, where this page says so. */
  readonly problemAt: (setting: keyof OctantHarnessSettings) => ReactNode;
}) {
  const { settings, onChange } = props;
  return (
    <SettingsSection title="Limits">
      <div className="setgroup">
        {LIMITS.map((limit) => (
          <SettingRow
            atDefault={settings[limit.key] === limit.defaultValue}
            defaultValue={
              limit.suffix === undefined
                ? String(limit.defaultValue)
                : `${String(limit.defaultValue)} ${limit.suffix}`
            }
            description={limit.description}
            key={limit.key}
            label={limit.label}
            more={limit.more}
            problem={props.problemAt(limit.key)}
            scope="host"
            settingId={limit.id}
          >
            <OctantNumberStepper
              commitOnly
              field
              label={limit.unit === undefined ? limit.label : `${limit.label}, in ${limit.unit}`}
              max={limit.max}
              min={limit.min}
              onChange={(value) => {
                if (value !== settings[limit.key]) onChange({ [limit.key]: value });
              }}
              saved={!props.saving}
              {...(limit.suffix === undefined ? {} : { suffix: limit.suffix })}
              value={settings[limit.key]}
            />
          </SettingRow>
        ))}
      </div>
    </SettingsSection>
  );
}
