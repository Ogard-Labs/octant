import { decodeWindowId, type WindowId } from "@octant/contracts";
import type { CoordinatorScopeOrigin } from "@octant/contracts/code-operation-events";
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
 * The origin a turn started under this scope is recorded with, or nothing when
 * it does not hold the scope a person gave its coordinator. A device paired
 * below Full, an unproved or revoked one and an outside agent on a grant, whose
 * scope is no device's, never hold it. The host's own scope says nothing about
 * who a turn is for, so whoever starts one there names its origin.
 */
export function coordinatorScopeOriginOf(
  scopeId: WindowId,
  facts: TurnScopeFacts,
): CoordinatorScopeOrigin | undefined {
  if (isRoutineHostScope(scopeId) || !turnScopeCurrent(scopeId, facts)) return undefined;
  return facts.isPairedDeviceScope(scopeId) ? { deviceId: String(scopeId) } : {};
}

/**
 * The origin of a turn that carries on what several others started, or that a
 * scope repeats what another turn named. It holds no more than the least of
 * them: nothing when one holds nothing, and a device's when one is a device's.
 */
export function sharedScopeOrigin(
  origins: ReadonlyArray<CoordinatorScopeOrigin | undefined>,
): CoordinatorScopeOrigin | undefined {
  let shared: CoordinatorScopeOrigin | undefined;
  for (const origin of origins) {
    if (origin === undefined) return undefined;
    if (shared?.deviceId === undefined) shared = origin;
    else if (origin.deviceId !== undefined && origin.deviceId !== shared.deviceId) return undefined;
  }
  return shared;
}

/**
 * Whether one origin holds at least as much as another, so words that came with
 * the first may act as part of what the second started.
 */
export function scopeOriginCovers(
  own: CoordinatorScopeOrigin | undefined,
  other: CoordinatorScopeOrigin | undefined,
): boolean {
  if (other === undefined) return true;
  return own !== undefined && (own.deviceId === undefined || own.deviceId === other.deviceId);
}

/**
 * The origin of what is done under a scope, where the host names whose doing it
 * is. Its own scope says nothing without a name, and another scope lends what
 * it names no more than it holds itself.
 */
export function scopeOriginUnder(
  scopeId: WindowId,
  named: { readonly origin: CoordinatorScopeOrigin | undefined } | undefined,
  originOf: (scopeId: WindowId) => CoordinatorScopeOrigin | undefined,
): CoordinatorScopeOrigin | undefined {
  if (isRoutineHostScope(scopeId)) return named?.origin;
  const own = originOf(scopeId);
  return named === undefined ? own : sharedScopeOrigin([own, named.origin]);
}

/**
 * Whether a turn acts with the scope a person gave its coordinator, by where it
 * came from and never by the id it runs under. A turn started in a window keeps
 * it when that window closes. A device's turn keeps it while the device stays
 * paired at Full, also when the host runs that turn again.
 */
export function turnHoldsCoordinatorScope(
  origin: CoordinatorScopeOrigin | undefined,
  facts: TurnScopeFacts,
): boolean {
  if (origin === undefined) return false;
  if (origin.deviceId === undefined) return true;
  const device = decodeWindowId(origin.deviceId);
  return facts.isPairedDeviceScope(device) && !facts.isRestrictedDeviceScope(device);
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
