import type { WindowId } from "@octant/contracts";
import { HTML_VISUAL_TOOL_NAME, SUBMIT_OUTPUT_TOOL_NAME } from "@octant/plugin-host/platform-tools";
import { isRoutineHostScope } from "./routineHostScope";

export interface TurnScopeFacts {
  readonly registeredWindowIds: () => ReadonlyArray<WindowId>;
  readonly isPairedDeviceScope: (scopeId: WindowId) => boolean;
  readonly isRestrictedDeviceScope: (scopeId: WindowId) => boolean;
}

/**
 * Whether the scope a turn runs under still stands, so its platform tools may
 * act. A turn runs as a local window, as a paired device, or as the host
 * itself (a routine's run, a usage-limit resume, another computer's agent
 * acting here). Only local windows are registered with window authority, so
 * checking that alone refused every platform tool call in the other two: a
 * checkout turn under the host's scope could not even submit the structured output
 * its caller waited for. A device paired below Full is not the person
 * and gets none, as for folder turns. Each tool still applies its own checks.
 */
export function turnScopeCurrent(scopeId: WindowId, facts: TurnScopeFacts): boolean {
  if (isRoutineHostScope(scopeId)) return true;
  if (facts.isPairedDeviceScope(scopeId)) return !facts.isRestrictedDeviceScope(scopeId);
  return facts.registeredWindowIds().some((id) => String(id) === String(scopeId));
}

/**
 * The platform tools a turn the host runs as itself is offered: its structured
 * output, and inline HTML in its own thread (which folder turns under that scope
 * already get). The others change the host's Projects, settings, theme,
 * folders or Playbooks, or reach the person mid-turn, and that scope reaches
 * nothing past its own Project except the threads the person lets agents into
 * (`routineHostScope.ts`). Another hub member's agent acts here under it, in
 * Projects with Strict off, where those tools act with no card.
 */
const HOST_SCOPE_PLATFORM_TOOLS: ReadonlySet<string> = new Set([
  SUBMIT_OUTPUT_TOOL_NAME,
  HTML_VISUAL_TOOL_NAME,
]);

export function platformToolOfferedUnderScope(toolName: string, scopeId: WindowId): boolean {
  return !isRoutineHostScope(scopeId) || HOST_SCOPE_PLATFORM_TOOLS.has(toolName);
}
