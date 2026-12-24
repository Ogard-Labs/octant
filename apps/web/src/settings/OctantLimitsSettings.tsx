import type { ReactNode } from "react";
import {
  CODE_PROJECT_PULL_REQUEST_AUTO_FIX_MAX_ATTEMPTS,
  CODE_PROJECT_PULL_REQUEST_WATCH_LIFETIME_DAYS,
  CODE_PROJECT_PULL_REQUEST_WATCH_MAX_WAKES,
  DEFAULT_COORDINATOR_ROUNDS,
  DEFAULT_COORDINATOR_WAKES_PER_HOUR,
  DEFAULT_RUNTIME_TURNS_PER_TURN,
  DEFAULT_THREAD_TOOL_STEPS_PER_TURN,
  DEFAULT_THREAD_WAKEUPS_WAITING,
  MAX_CODE_PROJECT_PULL_REQUEST_AUTO_FIX_ATTEMPTS_SETTING,
  MAX_CODE_PROJECT_PULL_REQUEST_WATCH_DAYS_SETTING,
  MAX_CODE_PROJECT_PULL_REQUEST_WATCH_WAKES_SETTING,
  MAX_COORDINATOR_ROUNDS,
  MAX_COORDINATOR_WAKES_PER_HOUR,
  MAX_COORDINATORS_PER_PROJECT,
  MAX_COORDINATORS_PER_PROJECT_SETTING,
  MAX_RUNTIME_TURNS_PER_TURN_SETTING,
  MAX_THREAD_TOOL_STEPS_SETTING,
  MAX_THREAD_WAKEUPS_WAITING_SETTING,
  RUNTIME_EVENTS_PER_TOOL_STEP,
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
import { SettingRow, SettingsCompactRow, SettingsSection } from "./primitives";
import { settingId } from "./registry";

type LimitKey =
  | "toolStepsPerTurn"
  | "fullAccessToolStepsPerTurn"
  | "runtimeTurnsPerTurn"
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
  /** What a value of 0 means, for a limit that 0 lifts. */
  readonly zeroMeans?: string;
  /** Said on the closed row: the limit holds only under Strict. */
  readonly strictOnly?: true;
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
      title: "Tool steps",
      rows: [
        {
          key: "toolStepsPerTurn",
          id: "tool-steps-per-turn",
          label: "Tool steps kept per turn",
          description: "How many tool calls Octant shows and records per turn below Full access.",
          more: `A turn that calls more still runs; its later calls have no row. A turn stops after ${String(RUNTIME_EVENTS_PER_TOOL_STEP)} runtime events for each step kept.`,
          defaultValue: DEFAULT_THREAD_TOOL_STEPS_PER_TURN,
          max: MAX_THREAD_TOOL_STEPS_SETTING,
        },
        {
          key: "fullAccessToolStepsPerTurn",
          id: "tool-steps-per-turn-full-access",
          label: "Tool steps kept per turn at Full access",
          description:
            "At Full access, 0 means no limit on the tool calls Octant shows and records per turn.",
          more: "With no limit every call is kept, no event count stops the turn, and the spend ceiling is what bounds it.",
          defaultValue: 0,
          zeroMeans: "no limit",
          min: 0,
          max: MAX_THREAD_TOOL_STEPS_SETTING,
        },
        {
          key: "runtimeTurnsPerTurn",
          id: "runtime-turns-per-turn",
          label: "Turns a runtime starts by itself",
          description:
            "How many turns a runtime may start by itself inside one of your turns below Full access.",
          more: "A runtime starts one when a background command ends or a watch reports. Past the limit your turn completes and its session stops. Full access has no such count, and a message you send meanwhile goes into the turn.",
          defaultValue: DEFAULT_RUNTIME_TURNS_PER_TURN,
          max: MAX_RUNTIME_TURNS_PER_TURN_SETTING,
        },
      ],
    },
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
          strictOnly: true,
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
          strictOnly: true,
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
          strictOnly: true,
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
          strictOnly: true,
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
    "Counts the one that surveys the board, and lowering it stops none that already exist.",
  defaultValue: MAX_COORDINATORS_PER_PROJECT,
  max: MAX_COORDINATORS_PER_PROJECT_SETTING,
};

const AGENT_WAIT_ROWS: ReadonlyArray<LimitRow> = [
  {
    key: "childRunWaitLimitSeconds",
    id: "child-run-wait-limit",
    label: "Longest wait for an agent",
    description: "How long one call may wait before the thread hears the agent is still working.",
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
      "A provider may end the call sooner, as Claude Code does after about eleven minutes.",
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
      "How many of its objects the Browser may list to find the component before it adds the element alone.",
    defaultValue: DEFAULT_PICK_COMPONENT_PROPERTY_READS,
    max: MAX_PICK_COMPONENT_PROPERTY_READS_SETTING,
  },
  {
    key: "pickComponentDepth",
    id: "pick-component-depth",
    label: "Objects deep per picked element",
    description:
      "How far the Browser may follow them to find the component before it adds the element alone.",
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
          defaultValue={limitWords(row, row.defaultValue)}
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

/** A limit's value as its row and the reset name it: "8", "14 d", "0, no limit". */
function limitWords(row: LimitRow, value: number): string {
  if (value === 0 && row.zeroMeans !== undefined) return `0, ${row.zeroMeans}`;
  return row.suffix === undefined ? String(value) : `${String(value)} ${row.suffix}`;
}

function limitSections(settings: ShellSettings) {
  return settings.workflowsEnabled
    ? SECTIONS
    : SECTIONS.filter((section) => section.title !== "Workflows");
}

const MISSED_WAKEUPS = {
  id: "thread-wakeups-run-missed",
  label: "Run missed wake-ups on return",
  section: "Wake-ups and messages",
  atStart: true,
} as const;

/** One limit that no longer has the value Octant starts with, and how it goes back. */
export interface ChangedLimit {
  readonly id: string;
  readonly label: string;
  readonly now: string;
  readonly atStart: string;
}

/** Every limit of these sections a person has changed, in the page's order. */
export function changedLimits(settings: ShellSettings): ReadonlyArray<ChangedLimit> {
  return limitSections(settings).flatMap((section) => [
    ...section.rows
      .filter((row) => settings[row.key] !== row.defaultValue)
      .map((row) => ({
        id: row.id,
        label: row.label,
        now: limitWords(row, settings[row.key]),
        atStart: limitWords(row, row.defaultValue),
      })),
    ...(section.title === MISSED_WAKEUPS.section &&
    settings.threadWakeupsRunMissedOnReturn !== MISSED_WAKEUPS.atStart
      ? [{ id: MISSED_WAKEUPS.id, label: MISSED_WAKEUPS.label, now: "off", atStart: "on" }]
      : []),
  ]);
}

/** The write that puts every changed limit back, and touches no other setting. */
export function limitDefaultsPatch(settings: ShellSettings): Partial<ShellSettings> {
  const changed = new Set(changedLimits(settings).map((limit) => limit.id));
  const patch: Partial<Record<LimitKey, number>> = {};
  for (const row of limitSections(settings).flatMap((section) => section.rows)) {
    if (changed.has(row.id)) patch[row.key] = row.defaultValue;
  }
  return changed.has(MISSED_WAKEUPS.id)
    ? { ...patch, threadWakeupsRunMissedOnReturn: MISSED_WAKEUPS.atStart }
    : patch;
}

/**
 * One limit on one line: its name, which opens what it counts, and its value.
 * The value Octant starts with is named beside the field once it differs, so a
 * changed limit stands out while the rest read as a plain list.
 */
export function LimitLine(props: {
  readonly id: string;
  readonly label: string;
  readonly description: ReactNode;
  readonly more?: ReactNode;
  readonly meta?: string;
  /** What Octant starts with, given only while the value is another. */
  readonly startsAt?: string | undefined;
  readonly focusedSetting: string | undefined;
  readonly children: ReactNode;
}) {
  return (
    <SettingsCompactRow
      detail={
        <>
          <p>{props.description}</p>
          {props.more === undefined ? null : <p>{props.more}</p>}
        </>
      }
      focused={props.focusedSetting === settingId(props.id)}
      label={props.label}
      {...(props.meta === undefined ? {} : { meta: props.meta })}
      settingId={props.id}
    >
      {props.startsAt === undefined ? null : (
        <span className="limit-line__default">Default {props.startsAt}</span>
      )}
      {props.children}
    </SettingsCompactRow>
  );
}

/**
 * Settings › Limits, after what bounds agents and spending. `shown` narrows the
 * page to the limits it names, for Show changed.
 */
export function OctantLimitsSettings(
  props: LimitSettingsProps & { readonly shown?: ReadonlySet<string> | undefined },
) {
  const { settings, shown } = props;
  const visible = (id: string) => shown === undefined || shown.has(id);
  return (
    <>
      {limitSections(settings).map((section) => {
        const rows = section.rows.filter((row) => visible(row.id));
        const missed = section.title === MISSED_WAKEUPS.section && visible(MISSED_WAKEUPS.id);
        if (rows.length === 0 && !missed) return null;
        return (
          <SettingsSection key={section.title} title={section.title}>
            <div className="setgroup">
              {rows.map((row) => (
                <LimitLine
                  description={row.description}
                  focusedSetting={props.focusedSetting}
                  id={row.id}
                  key={row.key}
                  label={row.label}
                  {...(row.more === undefined ? {} : { more: row.more })}
                  {...(row.strictOnly === true
                    ? { meta: "Under Strict" }
                    : row.zeroMeans !== undefined && settings[row.key] === 0
                      ? { meta: `0 is ${row.zeroMeans}` }
                      : {})}
                  startsAt={
                    settings[row.key] === row.defaultValue
                      ? undefined
                      : limitWords(row, row.defaultValue)
                  }
                >
                  <OctantNumberStepper
                    field
                    label={row.unit === undefined ? row.label : `${row.label}, in ${row.unit}`}
                    max={row.max}
                    min={row.min ?? 1}
                    onChange={(value) => props.onSettingsChange(limitPatch(row.key, value))}
                    {...(row.suffix === undefined ? {} : { suffix: row.suffix })}
                    value={settings[row.key]}
                  />
                </LimitLine>
              ))}
              {missed ? (
                <LimitLine
                  description="Runs once when Octant is back. Off, it waits for you to run or cancel it."
                  focusedSetting={props.focusedSetting}
                  id="thread-wakeups-run-missed"
                  label={MISSED_WAKEUPS.label}
                  startsAt={
                    settings.threadWakeupsRunMissedOnReturn === MISSED_WAKEUPS.atStart
                      ? undefined
                      : "on"
                  }
                >
                  <OctantSwitch
                    checked={settings.threadWakeupsRunMissedOnReturn}
                    label={MISSED_WAKEUPS.label}
                    onCheckedChange={(checked) =>
                      props.onSettingsChange({ threadWakeupsRunMissedOnReturn: checked })
                    }
                  />
                </LimitLine>
              ) : null}
            </div>
          </SettingsSection>
        );
      })}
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
          description="Off, one an agent suggests waits for you to turn it on, while one you asked for starts enabled."
          more="Below Full access a suggested one starts paused, or asks with a card under Strict. Outside content does the same, unless the thread runs at Full access with this on."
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
          description="Off, it is created at once with the access of the turn that set it up, except under Strict, where it waits for you."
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
            description="60 makes the video about twice as large."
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
            description="A recording that reaches it stops and is kept up to there."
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
