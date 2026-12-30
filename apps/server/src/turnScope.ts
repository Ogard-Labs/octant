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
 * Whether a turn's scope lets it use a platform tool now, asked for each call.
 * A turn a local window started goes on when that window closes, as one started
 * from the command line and left running does at once. It then runs as the
 * host's own turns do, with their two tools and no others. A paired device is
 * never that window, so a revoked one keeps nothing.
 */
export function turnScopeTools(
  scopeId: WindowId,
  facts: TurnScopeFacts,
): (toolName?: string) => boolean {
  const startedInWindow = facts.registeredWindowIds().some((id) => String(id) === String(scopeId));
  return (toolName) =>
    turnScopeCurrent(scopeId, facts) ||
    (startedInWindow && toolName !== undefined && HOST_SCOPE_PLATFORM_TOOLS.has(toolName));
}

/**
 * Whether a turn acts with the scope a person gave its coordinator. A turn the
 * person started in a window keeps it when that window closes, and so do the
 * host's own turns. A device paired below Full, an unproved or revoked one and
 * an outside agent on a grant, whose scope is no device's, never hold it: the
 * ordinary rule between Projects decides for them.
 */
export function turnHoldsCoordinatorScope(scopeId: WindowId, facts: TurnScopeFacts): () => boolean {
  const startedInWindow = facts.registeredWindowIds().some((id) => String(id) === String(scopeId));
  return () => startedInWindow || turnScopeCurrent(scopeId, facts);
}

/**
 * The platform tools a turn the host runs as itself is offered: its structured
 * output, and inline HTML in its own thread (which folder turns under that scope
 * already get). The others change the host's Projects, settings, theme,
 * folders or Playbooks, or reach the person mid-turn, and that scope reaches
 * nothing past its own Project except the threads the person lets agents into
 * (`routineHostScope.ts`). A linked computer's agent acts here under it, in
 * Projects with Strict off, where those tools act with no card.
 */
const HOST_SCOPE_PLATFORM_TOOLS: ReadonlySet<string> = new Set([
  SUBMIT_OUTPUT_TOOL_NAME,
  HTML_VISUAL_TOOL_NAME,
]);

export function platformToolOfferedUnderScope(toolName: string, scopeId: WindowId): boolean {
  return !isRoutineHostScope(scopeId) || HOST_SCOPE_PLATFORM_TOOLS.has(toolName);
}
