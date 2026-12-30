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
const STRICT_ONLY = "With Strict off there is no limit.";

/**
 * Octant's own limits that protect no hard line, each a host setting the
 * person may change (docs/design/approvals.md, Octant's own limits become
 * settings). The server reads each one where it applies; the rows only show
 * and replace them through the ordinary journaled settings write. Settings ›
 * Limits holds these sections; the coordinators', agents' and Browser's own
 * numbers sit on their pages.
 */
const SECTIONS: ReadonlyArray<{
  readonly title: string;
  /** What the section's limits have in common, since their own sentences wait behind their names. */
  readonly note: string;
  readonly rows: ReadonlyArray<LimitRow>;
}> = [
  {
    title: "Tool steps",
    note: "How much of an agent's work Octant keeps, and how far it goes on by itself.",
    rows: [
      {
        key: "toolStepsPerTurn",
        id: "tool-steps-per-turn",
        label: "Tool steps kept per turn",
        description: "How many tool steps Octant shows and saves for each turn, below Full access.",
        more: `A turn that takes more steps still runs, but the later ones are not shown. With Strict on, and in text conversations, a turn stops once its provider has sent more than ${String(RUNTIME_EVENTS_PER_TOOL_STEP)} updates for each step kept.`,
        defaultValue: DEFAULT_THREAD_TOOL_STEPS_PER_TURN,
        max: MAX_THREAD_TOOL_STEPS_SETTING,
      },
      {
        key: "fullAccessToolStepsPerTurn",
        id: "tool-steps-per-turn-full-access",
        label: "Tool steps kept per turn at Full access",
        description: "The same number for threads at Full access, where 0 keeps every step.",
        more: "With no limit, the number of steps never stops the turn. A spend ceiling, if you set one, refuses the next turn once it is used up.",
        defaultValue: 0,
        zeroMeans: "no limit",
        min: 0,
        max: MAX_THREAD_TOOL_STEPS_SETTING,
      },
      {
        key: "runtimeTurnsPerTurn",
        id: "runtime-turns-per-turn",
        label: "Extra turns an agent may start by itself",
        description:
          "How many times an agent may start again by itself after one message from you, below Full access.",
        more: "An agent does this when a background command ends or something it watches has news. Past the limit your turn ends and its session stops. Full access has no such limit, and a message you send meanwhile goes into the turn.",
        defaultValue: DEFAULT_RUNTIME_TURNS_PER_TURN,
        max: MAX_RUNTIME_TURNS_PER_TURN_SETTING,
      },
    ],
  },
  {
    title: "Wake-ups and messages",
    note: "How often a thread may start again by itself, or because another thread wrote to it.",
    rows: [
      {
        key: "threadWakeupsWaitingLimit",
        id: "thread-wakeups-waiting",
        label: "Wake-ups an agent may set in one thread",
        description:
          "A wake-up starts the thread again at a set time. This is how many may wait, missed ones included.",
        more: "One that repeats may run as often as every minute.",
        defaultValue: DEFAULT_THREAD_WAKEUPS_WAITING,
        max: MAX_THREAD_WAKEUPS_WAITING_SETTING,
      },
      {
        key: "messageWakesPerHour",
        id: "message-wakes-per-hour",
        label: "Times messages may start a thread in an hour",
        description:
          "How many turns messages from other threads may start in one thread in an hour.",
        more: "A coordinator may set its own number for its threads, which applies instead.",
        defaultValue: DEFAULT_COORDINATOR_WAKES_PER_HOUR,
        max: MAX_COORDINATOR_WAKES_PER_HOUR,
      },
      {
        key: "messageWakeRounds",
        id: "message-wake-rounds",
        label: "Replies back and forth before threads pause",
        description:
          "After this many, a message between two threads waits for the next turn instead of starting one.",
        defaultValue: DEFAULT_COORDINATOR_ROUNDS,
        max: MAX_COORDINATOR_ROUNDS,
      },
      {
        key: "threadMessagesPerTurn",
        id: "thread-messages-per-turn",
        label: "Questions to other threads per turn",
        description:
          "With Strict on, how many times one turn may ask another thread you mentioned.",
        more: STRICT_ONLY,
        strictOnly: true,
        defaultValue: DEFAULT_THREAD_MESSAGES_PER_TURN,
        max: MAX_THREAD_MESSAGES_PER_TURN_SETTING,
      },
      {
        key: "siblingThreadReadsPerTurn",
        id: "sibling-thread-reads-per-turn",
        label: "Reads of other threads per turn",
        description:
          "With Strict on, how many times one turn may read another open thread in the same Project.",
        more: STRICT_ONLY,
        strictOnly: true,
        defaultValue: DEFAULT_SIBLING_THREAD_READS_PER_TURN,
        max: MAX_SIBLING_THREAD_READS_PER_TURN_SETTING,
      },
      {
        key: "siblingThreadWaitsPerTurn",
        id: "sibling-thread-waits-per-turn",
        label: "Waits for other threads per turn",
        description:
          "With Strict on, how many times one turn may wait for another open thread in the same Project.",
        more: STRICT_ONLY,
        strictOnly: true,
        defaultValue: DEFAULT_SIBLING_THREAD_WAITS_PER_TURN,
        max: MAX_SIBLING_THREAD_WAITS_PER_TURN_SETTING,
      },
    ],
  },
  {
    title: "Octant Shield",
    note: "Shield answers approvals for you in threads set to Auto. This is when it hands them back.",
    rows: [
      {
        key: "shieldDenialsInARow",
        id: "shield-denials-in-a-row",
        label: "Denials in a row before you decide",
        description:
          "After Octant Shield refuses this many actions in a row in one thread, the next one comes to you.",
        defaultValue: DEFAULT_SHIELD_DENIALS_IN_A_ROW,
        max: MAX_SHIELD_DENIALS_IN_A_ROW_SETTING,
      },
      {
        key: "shieldDenialsPerThread",
        id: "shield-denials-per-thread",
        label: "Denials per thread before you decide",
        description:
          "After Octant Shield refuses this many actions in one thread, every later one there comes to you.",
        defaultValue: DEFAULT_SHIELD_DENIALS_PER_THREAD,
        max: MAX_SHIELD_DENIALS_PER_THREAD_SETTING,
      },
    ],
  },
  {
    title: "Pull requests",
    note: "How long an agent keeps following a pull request and fixing what fails.",
    rows: [
      {
        key: "pullRequestWatchWakeLimit",
        id: "pull-request-watch-wakes",
        label: "Turns per pull-request watch",
        description: "How many turns a watch may start in its thread.",
        more: "Babysitting a pull request counts the turns that answer review feedback by themselves, against the same number.",
        defaultValue: CODE_PROJECT_PULL_REQUEST_WATCH_MAX_WAKES,
        max: MAX_CODE_PROJECT_PULL_REQUEST_WATCH_WAKES_SETTING,
      },
      {
        key: "pullRequestWatchDays",
        id: "pull-request-watch-days",
        label: "How long a pull-request watch lasts",
        description: "An agent stops watching a pull request this many days after it began.",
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
    note: "How long something may wait before Octant gives it up.",
    rows: [
      {
        key: "browserWaitLimitMinutes",
        id: "browser-wait-limit",
        label: "Longest Browser wait",
        description:
          "With Strict on, how long an agent's Browser may wait for a page to show something.",
        more: "With Strict off there is no wait limit, but Claude Code ends any one tool step after eleven minutes.",
        strictOnly: true,
        suffix: "min",
        unit: "minutes",
        defaultValue: DEFAULT_BROWSER_WAIT_LIMIT_MINUTES,
        max: MAX_BROWSER_WAIT_LIMIT_MINUTES_SETTING,
      },
      {
        key: "followUpLatenessLimitHours",
        id: "follow-up-lateness-limit",
        label: "How late a follow-up may run",
        description:
          "A follow-up held up by sleep or a busy thread still runs if it is no later than this.",
        more: "After that it is marked as missed.",
        suffix: "hr",
        unit: "hours",
        defaultValue: DEFAULT_FOLLOW_UP_LATENESS_LIMIT_HOURS,
        max: MAX_FOLLOW_UP_LATENESS_LIMIT_HOURS_SETTING,
      },
      {
        key: "toolingCommandConfirmMinutes",
        id: "tooling-command-confirm",
        label: "How long a provider command waits for you",
        description: "How long you can press Run this command once after Octant shows it.",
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
    note: "How much a Project's saved steps may do in one run.",
    rows: [
      {
        key: "workflowRunsActiveLimit",
        id: "workflow-runs-active",
        label: "Workflow runs at once",
        description: "Past this many, a new workflow run waits in line until one ends.",
        defaultValue: DEFAULT_WORKFLOW_RUNS_ACTIVE,
        max: MAX_WORKFLOW_RUNS_ACTIVE_SETTING,
      },
      {
        key: "workflowStepsPerRunLimit",
        id: "workflow-steps-per-run",
        label: "Steps per workflow run",
        description: "A run that reaches this many steps pauses until you continue it.",
        more: "Raise the limit and press Continue to go on. At the highest number you can only stop the run.",
        defaultValue: DEFAULT_WORKFLOW_STEPS_PER_RUN,
        min: MIN_WORKFLOW_STEPS_PER_RUN_SETTING,
        max: MAX_WORKFLOW_STEPS_PER_RUN_SETTING,
      },
      {
        key: "workflowAgentTurnsPerRunLimit",
        id: "workflow-agent-turns-per-run",
        label: "Agent turns per workflow run",
        description:
          "A run pauses after starting this many agent turns, those of runs it starts included.",
        defaultValue: DEFAULT_WORKFLOW_AGENT_TURNS_PER_RUN,
        max: MAX_WORKFLOW_AGENT_TURNS_PER_RUN_SETTING,
      },
      {
        key: "workflowScriptSeconds",
        id: "workflow-script-seconds",
        label: "How long a workflow script may run",
        description: "A workflow script that takes longer than this is stopped, and its run fails.",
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
  description: "How many coordinators one Project may have at a time.",
  more: "The one that goes over the board counts too. Lowering this stops none that are already working.",
  defaultValue: MAX_COORDINATORS_PER_PROJECT,
  max: MAX_COORDINATORS_PER_PROJECT_SETTING,
};

const AGENT_WAIT_ROWS: ReadonlyArray<LimitRow> = [
  {
    key: "childRunWaitLimitSeconds",
    id: "child-run-wait-limit",
    label: "Longest wait for an agent",
    description: "How long a thread waits for one of its agents before it goes on.",
    more: "It is then told that the agent is still working.",
    suffix: "s",
    unit: "seconds",
    defaultValue: DEFAULT_CHILD_RUN_WAIT_LIMIT_SECONDS,
    max: MAX_CHILD_RUN_WAIT_LIMIT_SECONDS_SETTING,
  },
  {
    key: "siblingThreadWaitLimitSeconds",
    id: "sibling-thread-wait-limit",
    label: "Longest wait for another thread",
    description: "How long a thread waits for another thread before it goes on.",
    more: "A provider may end the wait sooner, as Claude Code does after 11 minutes.",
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
    label: "Properties to look through",
    description: "Past this many, Octant adds the element without naming its component.",
    defaultValue: DEFAULT_PICK_COMPONENT_PROPERTY_READS,
    max: MAX_PICK_COMPONENT_PROPERTY_READS_SETTING,
  },
  {
    key: "pickComponentDepth",
    id: "pick-component-depth",
    label: "Levels to look through",
    description: "Past this depth, Octant adds the element without naming its component.",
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
          <SettingsSection description={section.note} key={section.title} title={section.title}>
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
                  description="Runs a wake-up that was due while Octant was closed, once, when it opens again."
                  focusedSetting={props.focusedSetting}
                  more="Off, it waits for you to run or cancel it."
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

/** Coordinators per Project, a row of Orchestration's Coordinators group. */
export function CoordinatorsPerProjectSetting(props: LimitSettingsProps) {
  return <LimitRows {...props} rows={[COORDINATORS_PER_PROJECT]} />;
}

/** Settings › Orchestration: how long one thread waits for another. */
export function AgentWaitSettings(props: LimitSettingsProps) {
  return (
    <SettingsSection title="Waiting for agents">
      <div className="setgroup">
        <LimitRows {...props} rows={AGENT_WAIT_ROWS} />
      </div>
    </SettingsSection>
  );
}

/** Settings › Orchestration: how an automation an agent sets up begins. */
export function AgentAutomationSettings(props: LimitSettingsProps) {
  return (
    <SettingsSection title="Automations">
      <div className="setgroup">
        <SettingRow
          description="Lets an automation an agent sets up by itself at Full access start right away."
          more="Off, it waits until you turn it on. Below Full access, one on a schedule or a webhook waits either way, and one that follows new issues, pull requests or merge requests starts at once. One on a schedule or a webhook that you asked for starts at once, unless its thread has read outside content. A follow-up and a wait for another thread can start at once too. With Plan access or Strict on, none of these starts without you, except a schedule or a webhook at Full access with this switch on. One that repeats in the agent's own thread has its own rule, in the switch below."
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
          description="Makes agents ask you before they repeat something in their own thread."
          more="Off, the automation starts at once with the access of the turn that made it, and at Full access the switch above decides that. With Strict on, agents ask either way. With Plan access they cannot set one up."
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
            description="60 looks smoother and makes the video about twice as large."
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
            defaultValue={`${DEFAULT_BROWSER_RECORDING_SIZE_LIMIT_MEGABYTES} MB`}
            description="A recording stops when it reaches this size, and you keep what was recorded."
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
              <OctantToggleGroupItem value="50">50 MB</OctantToggleGroupItem>
              <OctantToggleGroupItem value="100">100 MB</OctantToggleGroupItem>
              <OctantToggleGroupItem value="200">200 MB</OctantToggleGroupItem>
            </OctantToggleGroup>
          </SettingRow>
        </div>
      </SettingsSection>
      <SettingsSection
        description="When you pick an element on a page, Octant looks for the part of the code that drew it."
        title="Pick element"
      >
        <div className="setgroup">
          <LimitRows {...props} rows={PICK_ELEMENT_ROWS} />
        </div>
      </SettingsSection>
    </>
  );
}
