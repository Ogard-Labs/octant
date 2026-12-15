import {
  MAX_WORKFLOW_AGENT_TURNS_PER_RUN_SETTING,
  MAX_WORKFLOW_STEPS_PER_RUN_SETTING,
  type ShellSettings,
} from "@octant/contracts/shell";

/** The caps a workflow run answers to, read from the person's settings. */
export interface ScriptedWorkflowLimits {
  readonly activeRuns: number;
  readonly stepsPerRun: number;
  /** The highest value the step setting may take; at it, a `limit` pause offers Cancel. */
  readonly stepsMaximum: number;
  readonly agentTurnsPerRun: number;
  /** The highest value the agent-turn setting may take. */
  readonly agentTurnsMaximum: number;
  readonly scriptSeconds: number;
}

export interface ScriptedWorkflowSettings {
  readonly switchedOn: boolean;
  /** "Resume at reset by default" (Settings), which schedules a Continue for a valid reset. */
  readonly resumeAtResetByDefault: boolean;
  readonly limits: ScriptedWorkflowLimits;
}

/**
 * Reads the switch and limits at the moment of use, so a change in Settings
 * reaches the next claim without a restart. The caller supplies the stored
 * settings or the defaults; a store from before these fields decodes to off
 * and the defaults.
 */
export function readScriptedWorkflowSettings(read: () => ShellSettings): ScriptedWorkflowSettings {
  const settings = read();
  return {
    switchedOn: settings.workflowsEnabled,
    resumeAtResetByDefault: settings.usageLimitResumeAtResetByDefault === true,
    limits: {
      activeRuns: settings.workflowRunsActiveLimit,
      stepsPerRun: settings.workflowStepsPerRunLimit,
      stepsMaximum: MAX_WORKFLOW_STEPS_PER_RUN_SETTING,
      agentTurnsPerRun: settings.workflowAgentTurnsPerRunLimit,
      agentTurnsMaximum: MAX_WORKFLOW_AGENT_TURNS_PER_RUN_SETTING,
      scriptSeconds: settings.workflowScriptSeconds,
    },
  };
}
