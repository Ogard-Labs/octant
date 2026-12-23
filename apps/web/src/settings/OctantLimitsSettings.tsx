import {
  CODE_PROJECT_PULL_REQUEST_AUTO_FIX_MAX_ATTEMPTS,
  CODE_PROJECT_PULL_REQUEST_WATCH_LIFETIME_DAYS,
  CODE_PROJECT_PULL_REQUEST_WATCH_MAX_WAKES,
  DEFAULT_COORDINATOR_ROUNDS,
  DEFAULT_COORDINATOR_WAKES_PER_HOUR,
  DEFAULT_THREAD_WAKEUPS_WAITING,
  MAX_CODE_PROJECT_PULL_REQUEST_AUTO_FIX_ATTEMPTS_SETTING,
  MAX_CODE_PROJECT_PULL_REQUEST_WATCH_DAYS_SETTING,
  MAX_CODE_PROJECT_PULL_REQUEST_WATCH_WAKES_SETTING,
  MAX_COORDINATOR_ROUNDS,
  MAX_COORDINATOR_WAKES_PER_HOUR,
  MAX_COORDINATORS_PER_PROJECT,
  MAX_COORDINATORS_PER_PROJECT_SETTING,
  MAX_THREAD_WAKEUPS_WAITING_SETTING,
} from "@octant/contracts";
import {
  DEFAULT_BROWSER_RECORDING_FRAME_RATE,
  DEFAULT_BROWSER_RECORDING_SIZE_LIMIT_MEGABYTES,
  DEFAULT_BROWSER_WAIT_LIMIT_MINUTES,
  MAX_BROWSER_WAIT_LIMIT_MINUTES_SETTING,
} from "@octant/contracts/browser-automation";
import {
  DEFAULT_CHILD_RUN_WAIT_LIMIT_SECONDS,
  DEFAULT_SIBLING_THREAD_WAIT_LIMIT_SECONDS,
  DEFAULT_FOLLOW_UP_LATENESS_LIMIT_HOURS,
  DEFAULT_SHIELD_DENIALS_IN_A_ROW,
  DEFAULT_SHIELD_DENIALS_PER_THREAD,
  DEFAULT_TOOLING_COMMAND_CONFIRM_MINUTES,
  MAX_FOLLOW_UP_LATENESS_LIMIT_HOURS_SETTING,
  MAX_SHIELD_DENIALS_IN_A_ROW_SETTING,
  MAX_SHIELD_DENIALS_PER_THREAD_SETTING,
  MAX_TOOLING_COMMAND_CONFIRM_MINUTES_SETTING,
  DEFAULT_SIBLING_THREAD_READS_PER_TURN,
  DEFAULT_SIBLING_THREAD_WAITS_PER_TURN,
  DEFAULT_THREAD_MESSAGES_PER_TURN,
  MAX_CHILD_RUN_WAIT_LIMIT_SECONDS_SETTING,
  MAX_SIBLING_THREAD_WAIT_LIMIT_SECONDS_SETTING,
  MAX_SIBLING_THREAD_READS_PER_TURN_SETTING,
  MAX_SIBLING_THREAD_WAITS_PER_TURN_SETTING,
  MAX_THREAD_MESSAGES_PER_TURN_SETTING,
  DEFAULT_WORKFLOW_AGENT_TURNS_PER_RUN,
  DEFAULT_WORKFLOW_RUNS_ACTIVE,
  DEFAULT_WORKFLOW_SCRIPT_SECONDS,
  DEFAULT_WORKFLOW_STEPS_PER_RUN,
  MAX_WORKFLOW_AGENT_TURNS_PER_RUN_SETTING,
  MAX_WORKFLOW_RUNS_ACTIVE_SETTING,
  MAX_WORKFLOW_SCRIPT_SECONDS_SETTING,
  MAX_WORKFLOW_STEPS_PER_RUN_SETTING,
  MIN_WORKFLOW_STEPS_PER_RUN_SETTING,
  type ShellSettings,
} from "@octant/contracts/shell";
import {
  DEFAULT_PICK_COMPONENT_DEPTH,
  DEFAULT_PICK_COMPONENT_PROPERTY_READS,
  MAX_PICK_COMPONENT_DEPTH_SETTING,
  MAX_PICK_COMPONENT_PROPERTY_READS_SETTING,
} from "@octant/contracts/product-feedback";
import { OctantNumberStepper } from "../ui/base/OctantNumberStepper";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { SettingRow, SettingsSection } from "./primitives";
import { settingId } from "./registry";

type LimitKey =
  | "threadWakeupsWaitingLimit"
  | "messageWakesPerHour"
  | "messageWakeRounds"
  | "coordinatorsPerProject"
  | "pullRequestWatchWakeLimit"
  | "pullRequestWatchDays"
  | "autoFixAttemptsPerFailure"
  | "threadMessagesPerTurn"
  | "siblingThreadReadsPerTurn"
  | "siblingThreadWaitsPerTurn"
  | "browserWaitLimitMinutes"
  | "pickComponentPropertyReads"
  | "pickComponentDepth"
  | "childRunWaitLimitSeconds"
  | "siblingThreadWaitLimitSeconds"
  | "shieldDenialsInARow"
  | "shieldDenialsPerThread"
  | "followUpLatenessLimitHours"
  | "toolingCommandConfirmMinutes"
  | "workflowRunsActiveLimit"
  | "workflowStepsPerRunLimit"
  | "workflowAgentTurnsPerRunLimit"
  | "workflowScriptSeconds";

interface LimitRow {
  readonly key: LimitKey;
  readonly id: string;
  readonly label: string;
  /** One sentence: what the number counts. */
  readonly description: string;
  /** What else a person may need before changing it, behind the row's More. */
  readonly more?: string;
  /** The unit shown after the field; the title does not repeat it. */
  readonly suffix?: string;
  /** The unit in words, for the field's spoken name ("in minutes"). */
  readonly unit?: string;
  readonly defaultValue: number;
  readonly min?: number;
  readonly max: number;
}

/** What a Strict-only limit's More says: the row's sentence already names Strict. */
const STRICT_ONLY = "Outside Strict there is no limit.";

/**
 * Octant's own limits that protect no hard line, each a host setting the
 * person may change (docs/design/approvals.md, Octant's own limits become
 * settings). The server reads each one where it applies; the rows only show
 * and replace them through the ordinary journaled settings write. Settings ›
 * Limits holds these sections; the coordinators', agents' and Browser's own
 * numbers sit on their pages.
 */
const SECTIONS: ReadonlyArray<{ readonly title: string; readonly rows: ReadonlyArray<LimitRow> }> =
  [
    {
      title: "Wake-ups and messages",
      rows: [
        {
          key: "threadWakeupsWaitingLimit",
          id: "thread-wakeups-waiting",
          label: "Wake-ups waiting per thread",
          description:
            "How many wake-ups an agent may have waiting in one thread, missed ones included.",
          more: "A recurring wake-up may fire as often as every minute.",
          defaultValue: DEFAULT_THREAD_WAKEUPS_WAITING,
          max: MAX_THREAD_WAKEUPS_WAITING_SETTING,
        },
        {
          key: "messageWakesPerHour",
          id: "message-wakes-per-hour",
          label: "Message wakes per hour",
          description:
            "How many turns messages from other threads may start in one thread in an hour.",
          more: "A coordinator may set its own number for its threads, which applies instead.",
          defaultValue: DEFAULT_COORDINATOR_WAKES_PER_HOUR,
          max: MAX_COORDINATOR_WAKES_PER_HOUR,
        },
        {
          key: "messageWakeRounds",
          id: "message-wake-rounds",
          label: "Rounds of replies that wake",
          description:
            "How many times threads may answer each other before a message waits for the next turn instead of starting one.",
          defaultValue: DEFAULT_COORDINATOR_ROUNDS,
          max: MAX_COORDINATOR_ROUNDS,
        },
        {
          key: "threadMessagesPerTurn",
          id: "thread-messages-per-turn",
          label: "Thread messages per turn",
          description:
            "Under Strict, how many times one turn may ask another thread you mentioned.",
          more: STRICT_ONLY,
          defaultValue: DEFAULT_THREAD_MESSAGES_PER_TURN,
          max: MAX_THREAD_MESSAGES_PER_TURN_SETTING,
        },
        {
          key: "siblingThreadReadsPerTurn",
          id: "sibling-thread-reads-per-turn",
          label: "Sibling thread reads per turn",
          description:
            "Under Strict, how many times one turn may read another open thread in the same Project.",
          more: STRICT_ONLY,
          defaultValue: DEFAULT_SIBLING_THREAD_READS_PER_TURN,
          max: MAX_SIBLING_THREAD_READS_PER_TURN_SETTING,
        },
        {
          key: "siblingThreadWaitsPerTurn",
          id: "sibling-thread-waits-per-turn",
          label: "Sibling thread waits per turn",
          description:
            "Under Strict, how many times one turn may wait on another open thread in the same Project.",
          more: STRICT_ONLY,
          defaultValue: DEFAULT_SIBLING_THREAD_WAITS_PER_TURN,
          max: MAX_SIBLING_THREAD_WAITS_PER_TURN_SETTING,
        },
      ],
    },
    {
      title: "Octant Shield",
      rows: [
        {
          key: "shieldDenialsInARow",
          id: "shield-denials-in-a-row",
          label: "Denials in a row before you decide",
          description:
            "After Octant Shield denies this many calls in a row in one thread, the next call comes to you.",
          defaultValue: DEFAULT_SHIELD_DENIALS_IN_A_ROW,
          max: MAX_SHIELD_DENIALS_IN_A_ROW_SETTING,
        },
        {
          key: "shieldDenialsPerThread",
          id: "shield-denials-per-thread",
          label: "Denials per thread before you decide",
          description:
            "After Octant Shield denies this many calls in one thread, every later call there comes to you.",
          defaultValue: DEFAULT_SHIELD_DENIALS_PER_THREAD,
          max: MAX_SHIELD_DENIALS_PER_THREAD_SETTING,
        },
      ],
    },
    {
      title: "Pull requests",
      rows: [
        {
          key: "pullRequestWatchWakeLimit",
          id: "pull-request-watch-wakes",
          label: "Wakes per pull-request watch",
          description:
            "Limits turns started by a pull-request watch and feedback turns started by a babysitter.",
          defaultValue: CODE_PROJECT_PULL_REQUEST_WATCH_MAX_WAKES,
          max: MAX_CODE_PROJECT_PULL_REQUEST_WATCH_WAKES_SETTING,
        },
        {
          key: "pullRequestWatchDays",
          id: "pull-request-watch-days",
          label: "How long a pull-request watch lasts",
          description: "A watch ends this many days after it began.",
          suffix: "d",
          unit: "days",
          defaultValue: CODE_PROJECT_PULL_REQUEST_WATCH_LIFETIME_DAYS,
          max: MAX_CODE_PROJECT_PULL_REQUEST_WATCH_DAYS_SETTING,
        },
        {
          key: "autoFixAttemptsPerFailure",
          id: "auto-fix-attempts",
          label: "Auto-fix tries per failure",
          description:
            "Auto-fix hands a pull request back to you after this many tries on the same failure.",
          defaultValue: CODE_PROJECT_PULL_REQUEST_AUTO_FIX_MAX_ATTEMPTS,
          max: MAX_CODE_PROJECT_PULL_REQUEST_AUTO_FIX_ATTEMPTS_SETTING,
        },
      ],
    },
    {
      title: "Waiting",
      rows: [
        {
          key: "browserWaitLimitMinutes",
          id: "browser-wait-limit",
          label: "Longest Browser wait",
          description:
            "Under Strict, how long an agent's Browser may wait for a page to show something.",
          more: "Outside Strict there is no wait limit. A Claude Code thread still ends any one tool call after eleven minutes.",
          suffix: "min",
          unit: "minutes",
          defaultValue: DEFAULT_BROWSER_WAIT_LIMIT_MINUTES,
          max: MAX_BROWSER_WAIT_LIMIT_MINUTES_SETTING,
        },
        {
          key: "followUpLatenessLimitHours",
          id: "follow-up-lateness-limit",
          label: "Latest a follow-up still runs",
          description:
            "How many hours late a follow-up still runs when this computer was asleep or its thread was busy.",
          more: "A follow-up later than that is recorded as missed.",
          suffix: "hr",
          unit: "hours",
          defaultValue: DEFAULT_FOLLOW_UP_LATENESS_LIMIT_HOURS,
          max: MAX_FOLLOW_UP_LATENESS_LIMIT_HOURS_SETTING,
        },
        {
          key: "toolingCommandConfirmMinutes",
          id: "tooling-command-confirm",
          label: "Time to run a shown provider command",
          description:
            "How long Run this command once stays available after Skills & Extensions shows a Claude Code or Codex command.",
          more: "A secret held for the command is deleted when the time runs out.",
          suffix: "min",
          unit: "minutes",
          defaultValue: DEFAULT_TOOLING_COMMAND_CONFIRM_MINUTES,
          max: MAX_TOOLING_COMMAND_CONFIRM_MINUTES_SETTING,
        },
      ],
    },
    {
      title: "Workflows",
      rows: [
        {
          key: "workflowRunsActiveLimit",
          id: "workflow-runs-active",
          label: "Workflow runs at once",
          description: "A new workflow run waits in line until one of the running ones ends.",
          defaultValue: DEFAULT_WORKFLOW_RUNS_ACTIVE,
          max: MAX_WORKFLOW_RUNS_ACTIVE_SETTING,
        },
        {
          key: "workflowStepsPerRunLimit",
          id: "workflow-steps-per-run",
          label: "Steps per workflow run",
          description: "A run that reaches this many steps pauses until you continue it.",
          more: "Continue resumes a run paused at this limit once it is raised. At the top of the range only Stop run is left.",
          defaultValue: DEFAULT_WORKFLOW_STEPS_PER_RUN,
          min: MIN_WORKFLOW_STEPS_PER_RUN_SETTING,
          max: MAX_WORKFLOW_STEPS_PER_RUN_SETTING,
        },
        {
          key: "workflowAgentTurnsPerRunLimit",
          id: "workflow-agent-turns-per-run",
          label: "Agent turns per workflow run",
          description:
            "A run that has started this many agent turns, counting those of the runs it starts, pauses.",
          defaultValue: DEFAULT_WORKFLOW_AGENT_TURNS_PER_RUN,
          max: MAX_WORKFLOW_AGENT_TURNS_PER_RUN_SETTING,
        },
        {
          key: "workflowScriptSeconds",
          id: "workflow-script-seconds",
          label: "How long a workflow script may run",
          description:
            "A workflow script that takes longer than this is stopped, and its run fails.",
          suffix: "s",
          unit: "seconds",
          defaultValue: DEFAULT_WORKFLOW_SCRIPT_SECONDS,
          max: MAX_WORKFLOW_SCRIPT_SECONDS_SETTING,
        },
      ],
    },
  ];

/** How many coordinators a Project may have, beside the coordinators' other defaults. */
const COORDINATORS_PER_PROJECT: LimitRow = {
  key: "coordinatorsPerProject",
  id: "coordinators-per-project",
  label: "Coordinators per Project",
  description:
    "How many coordinators a Project for general threads can have, including the one that surveys the board.",
  more: "Lowering it stops no coordinator that already exists.",
  defaultValue: MAX_COORDINATORS_PER_PROJECT,
  max: MAX_COORDINATORS_PER_PROJECT_SETTING,
};

const AGENT_WAIT_ROWS: ReadonlyArray<LimitRow> = [
  {
    key: "childRunWaitLimitSeconds",
    id: "child-run-wait-limit",
    label: "Longest wait for an agent",
    description:
      "How long a thread may wait for an agent in one call before it hears the agent is still working.",
    suffix: "s",
    unit: "seconds",
    defaultValue: DEFAULT_CHILD_RUN_WAIT_LIMIT_SECONDS,
    max: MAX_CHILD_RUN_WAIT_LIMIT_SECONDS_SETTING,
  },
  {
    key: "siblingThreadWaitLimitSeconds",
    id: "sibling-thread-wait-limit",
    label: "Longest wait for another thread",
    description:
      "How long a thread may wait for another thread in one call before it hears that thread is still working.",
    more: "The agent's own provider may end a tool call sooner; Claude Code, for one, ends a call after about eleven minutes whatever this says.",
    suffix: "s",
    unit: "seconds",
    defaultValue: DEFAULT_SIBLING_THREAD_WAIT_LIMIT_SECONDS,
    max: MAX_SIBLING_THREAD_WAIT_LIMIT_SECONDS_SETTING,
  },
];

const PICK_ELEMENT_ROWS: ReadonlyArray<LimitRow> = [
  {
    key: "pickComponentPropertyReads",
    id: "pick-component-property-reads",
    label: "Property reads per picked element",
    description:
      "How many of a picked element's objects the Browser may list to find its component and source.",
    more: "Past it, the pick still adds the element, without the component.",
    defaultValue: DEFAULT_PICK_COMPONENT_PROPERTY_READS,
    max: MAX_PICK_COMPONENT_PROPERTY_READS_SETTING,
  },
  {
    key: "pickComponentDepth",
    id: "pick-component-depth",
    label: "Objects deep per picked element",
    description:
      "How many objects deep the Browser may follow from a picked element to find its component.",
    more: "Past it, the pick still adds the element, without the component.",
    defaultValue: DEFAULT_PICK_COMPONENT_DEPTH,
    max: MAX_PICK_COMPONENT_DEPTH_SETTING,
  },
];

function limitPatch(key: LimitKey, value: number): Partial<ShellSettings> {
  const patch: Partial<Record<LimitKey, number>> = {};
  patch[key] = value;
  return patch;
}

interface LimitSettingsProps {
  readonly settings: ShellSettings;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => void;
  readonly focusedSetting: string | undefined;
}

function LimitRows(props: LimitSettingsProps & { readonly rows: ReadonlyArray<LimitRow> }) {
  return (
    <>
      {props.rows.map((row) => (
        <SettingRow
          atDefault={props.settings[row.key] === row.defaultValue}
          defaultValue={
            row.suffix === undefined
              ? String(row.defaultValue)
              : `${String(row.defaultValue)} ${row.suffix}`
          }
          description={row.description}
          focused={props.focusedSetting === settingId(row.id)}
          key={row.key}
          label={row.label}
          {...(row.more === undefined ? {} : { more: row.more })}
          scope="host"
          settingId={row.id}
        >
          <OctantNumberStepper
            field
            label={row.unit === undefined ? row.label : `${row.label}, in ${row.unit}`}
            max={row.max}
            min={row.min ?? 1}
            onChange={(value) => props.onSettingsChange(limitPatch(row.key, value))}
            {...(row.suffix === undefined ? {} : { suffix: row.suffix })}
            value={props.settings[row.key]}
          />
        </SettingRow>
      ))}
    </>
  );
}

/** Settings › Limits, after its tool steps. */
export function OctantLimitsSettings(props: LimitSettingsProps) {
  const sections = props.settings.workflowsEnabled
    ? SECTIONS
    : SECTIONS.filter((section) => section.title !== "Workflows");
  return (
    <>
      {sections.map((section) => (
        <SettingsSection key={section.title} title={section.title}>
          <div className="setgroup">
            <LimitRows {...props} rows={section.rows} />
            {section.title === "Wake-ups and messages" ? (
              <SettingRow
                description="A wake-up that came due while this computer was off or asleep runs once when Octant is back."
                more="Off, it is shown as missed and waits for you to run or cancel it."
                focused={props.focusedSetting === settingId("thread-wakeups-run-missed")}
                label="Run missed wake-ups on return"
                scope="host"
                settingId="thread-wakeups-run-missed"
              >
                <OctantSwitch
                  checked={props.settings.threadWakeupsRunMissedOnReturn}
                  label="Run missed wake-ups on return"
                  onCheckedChange={(checked) =>
                    props.onSettingsChange({ threadWakeupsRunMissedOnReturn: checked })
                  }
                />
              </SettingRow>
            ) : null}
          </div>
        </SettingsSection>
      ))}
    </>
  );
}

/** Coordinators per Project, a row of Agents & coordinators' Coordinators group. */
export function CoordinatorsPerProjectSetting(props: LimitSettingsProps) {
  return <LimitRows {...props} rows={[COORDINATORS_PER_PROJECT]} />;
}

/** Settings › Agents & coordinators: how long one thread waits for another. */
export function AgentWaitSettings(props: LimitSettingsProps) {
  return (
    <SettingsSection title="Waiting for agents">
      <div className="setgroup">
        <LimitRows {...props} rows={AGENT_WAIT_ROWS} />
      </div>
    </SettingsSection>
  );
}

/** Settings › Agents & coordinators: how an automation an agent sets up begins. */
export function AgentAutomationSettings(props: LimitSettingsProps) {
  return (
    <SettingsSection title="Automations">
      <div className="setgroup">
        <SettingRow
          description="An automation an agent suggests while its thread runs at Full access starts enabled, with no card."
          more="Off, it is created paused and waits for you to turn it on. An automation you asked for starts enabled; under Strict or once its thread has read outside content, it starts paused unless its thread runs at Full access with this switch on. Outside Strict, one requested in a text conversation that has read outside content waits for your card. Below Full access a suggested one starts paused, or waits for your card under Strict."
          focused={props.focusedSetting === settingId("agent-routines-start-active")}
          label="Start agent-created automations active at Full access"
          scope="host"
          settingId="agent-routines-start-active"
        >
          <OctantSwitch
            checked={props.settings.agentRoutinesStartActiveAtFullAccess}
            label="Start agent-created automations active at Full access"
            onCheckedChange={(checked) =>
              props.onSettingsChange({ agentRoutinesStartActiveAtFullAccess: checked })
            }
          />
        </SettingRow>
        <SettingRow
          description="An agent that sets up a repeating automation in its own thread waits for you to confirm its card."
          more="Off, such an automation is created at once at the level of the turn that set it up. Plan never creates one, and under Strict it always waits for your card."
          focused={props.focusedSetting === settingId("agent-in-thread-routines-card")}
          label="Confirm automations an agent repeats in its own thread"
          scope="host"
          settingId="agent-in-thread-routines-card"
        >
          <OctantSwitch
            checked={props.settings.agentInThreadRoutinesWaitForCard}
            label="Confirm automations an agent repeats in its own thread"
            onCheckedChange={(checked) =>
              props.onSettingsChange({ agentInThreadRoutinesWaitForCard: checked })
            }
          />
        </SettingRow>
      </div>
    </SettingsSection>
  );
}

/** Settings › Browser: what a recording and a picked element may hold. */
export function BrowserCaptureLimitSettings(props: LimitSettingsProps) {
  return (
    <>
      <SettingsSection title="Browser recording">
        <div className="setgroup">
          <SettingRow
            atDefault={
              props.settings.browserRecordingFrameRate === DEFAULT_BROWSER_RECORDING_FRAME_RATE
            }
            defaultValue={`${String(DEFAULT_BROWSER_RECORDING_FRAME_RATE)} fps`}
            description="How many frames a second a Browser recording keeps."
            more="60 shows quick movement more smoothly and makes the video about twice as large."
            focused={props.focusedSetting === settingId("browser-recording-frame-rate")}
            label="Browser recording, frames a second"
            scope="host"
            settingId="browser-recording-frame-rate"
          >
            {/* The recording takes these rates and sizes only, so they are
                choices on view rather than number fields; as selects among
                the page's number fields they read as numbers held back. */}
            <OctantToggleGroup<"30" | "60">
              aria-label="Browser recording, frames a second"
              onValueChange={(value) => {
                const chosen = value[0];
                if (chosen === undefined) return;
                props.onSettingsChange({ browserRecordingFrameRate: chosen === "60" ? 60 : 30 });
              }}
              value={[props.settings.browserRecordingFrameRate === 60 ? "60" : "30"]}
            >
              <OctantToggleGroupItem value="30">30 fps</OctantToggleGroupItem>
              <OctantToggleGroupItem value="60">60 fps</OctantToggleGroupItem>
            </OctantToggleGroup>
          </SettingRow>
          <SettingRow
            atDefault={
              props.settings.browserRecordingSizeLimitMegabytes ===
              DEFAULT_BROWSER_RECORDING_SIZE_LIMIT_MEGABYTES
            }
            defaultValue={`${DEFAULT_BROWSER_RECORDING_SIZE_LIMIT_MEGABYTES} MiB`}
            description="How large a Browser recording may grow before it stops on its own."
            more="A recording that reaches it stops taking frames and is kept up to there. 200 MiB is the most a recording can hold: it travels as one piece of text, and larger would not fit."
            focused={props.focusedSetting === settingId("browser-recording-size-limit")}
            label="Browser recording, size limit"
            scope="host"
            settingId="browser-recording-size-limit"
          >
            <OctantToggleGroup<"50" | "100" | "200">
              aria-label="Browser recording, size limit"
              onValueChange={(value) => {
                const chosen = value[0];
                if (chosen === undefined) return;
                props.onSettingsChange({
                  browserRecordingSizeLimitMegabytes:
                    chosen === "200" ? 200 : chosen === "100" ? 100 : 50,
                });
              }}
              value={[
                props.settings.browserRecordingSizeLimitMegabytes === 200
                  ? "200"
                  : props.settings.browserRecordingSizeLimitMegabytes === 100
                    ? "100"
                    : "50",
              ]}
            >
              <OctantToggleGroupItem value="50">50 MiB</OctantToggleGroupItem>
              <OctantToggleGroupItem value="100">100 MiB</OctantToggleGroupItem>
              <OctantToggleGroupItem value="200">200 MiB</OctantToggleGroupItem>
            </OctantToggleGroup>
          </SettingRow>
        </div>
      </SettingsSection>
      <SettingsSection title="Pick element">
        <div className="setgroup">
          <LimitRows {...props} rows={PICK_ELEMENT_ROWS} />
        </div>
      </SettingsSection>
    </>
  );
}
