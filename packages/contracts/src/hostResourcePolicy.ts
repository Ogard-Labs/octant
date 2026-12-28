import { THREAD_ROUTE } from "./threadProtocol";
import { Schema } from "effect";
import { NonNegativeInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { UtcTimestamp } from "./events";

const Ceiling = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 16 }));

/**
 * Whether the computer is kept from sleeping while agents work, by the desktop
 * app or by the host itself when no desktop app owns it. Never prevents
 * display sleep.
 */
export const KeepAwakePolicy = Schema.Literals(["on-power", "always", "never"]);
export type KeepAwakePolicy = typeof KeepAwakePolicy.Type;
export const DEFAULT_KEEP_AWAKE_POLICY: KeepAwakePolicy = "always";

export const HostResourcePolicy = Schema.Struct({
  mode: Schema.Literals(["automatic", "manual", "paused"]),
  cpuTargetPercent: Schema.Int.check(Schema.isBetween({ minimum: 20, maximum: 90 })),
  memoryReservePercent: Schema.Int.check(Schema.isBetween({ minimum: 10, maximum: 50 })),
  maxCommands: Ceiling,
  maxWorkers: Ceiling,
  maxAgents: Ceiling,
  /** Optional so settings journaled before keep-awake existed replay as `always`. */
  keepAwake: Schema.optional(KeepAwakePolicy),
});
export type HostResourcePolicy = typeof HostResourcePolicy.Type;
export const DEFAULT_HOST_RESOURCE_POLICY: HostResourcePolicy = {
  mode: "automatic",
  cpuTargetPercent: 60,
  memoryReservePercent: 20,
  maxCommands: 4,
  maxWorkers: 4,
  maxAgents: 4,
};

const Count = NonNegativeInt;

/**
 * Counts-only running-work signal polled by the local desktop app over
 * loopback (`GET /api/desktop/agent-work`) to decide whether to hold a
 * prevent-app-suspension assertion. Carries no thread titles or paths.
 */
export const DesktopAgentWorkTurns = Schema.Struct({
  [THREAD_ROUTE.text]: Count,
  [THREAD_ROUTE.folder]: Count,
  [THREAD_ROUTE.checkout]: Count,
});
export type DesktopAgentWorkTurns = typeof DesktopAgentWorkTurns.Type;

export const DesktopAgentWorkSnapshot = Schema.Struct({
  keepAwake: KeepAwakePolicy,
  turns: DesktopAgentWorkTurns,
  childRuns: Count,
  coordinatorWorkers: Count,
  nextRoutineDueAt: Schema.NullOr(UtcTimestamp),
  observedAt: UtcTimestamp,
});
export type DesktopAgentWorkSnapshot = typeof DesktopAgentWorkSnapshot.Type;
export const decodeDesktopAgentWorkSnapshot = Schema.decodeUnknownSync(
  DesktopAgentWorkSnapshot,
  STRICT_DECODE_OPTIONS,
);
