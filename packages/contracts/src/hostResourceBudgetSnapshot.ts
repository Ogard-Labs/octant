import { Schema } from "effect";
import { NonNegativeInt } from "./schemaPrimitives";
import { HostResourcePolicy } from "./hostResourcePolicy";

// Only the Settings page reads the resource figures, so these schemas live
// apart from the policy every window decodes and load with that page.

/**
 * Live status of the host's own keep-awake hold, answered with the resource
 * snapshot to the host's own person. Active summaries come from work counts
 * only — never thread titles or paths.
 */
export const HostKeepAwakeStatus = Schema.Union([
  Schema.Struct({ state: Schema.Literal("active"), summary: Schema.String }),
  Schema.Struct({
    state: Schema.Literal("idle"),
    reason: Schema.Literals(["disabled", "on-battery", "no-work"]),
  }),
  Schema.Struct({ state: Schema.Literal("unavailable") }),
]);
export type HostKeepAwakeStatus = typeof HostKeepAwakeStatus.Type;

const Count = NonNegativeInt;

export const HostResourceBudgetSnapshot = Schema.Struct({
  policy: HostResourcePolicy,
  cores: Count,
  totalMemoryBytes: Count,
  availableMemoryBytes: Schema.optional(Count),
  memoryPressure: Schema.optional(Schema.Literals(["normal", "warning", "critical", "unknown"])),
  cpuPercent: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
  commands: Count,
  workers: Count,
  agents: Count,
  activeCommands: Count,
  queuedCommands: Count,
  reason: Schema.Literals([
    "ready",
    "cpu-pressure",
    "memory-pressure",
    "paused",
    "unavailable",
    "recovering",
  ]),
  /** The host's own keep-awake hold; absent when the desktop app owns the host. */
  keepAwake: Schema.optional(HostKeepAwakeStatus),
});
export type HostResourceBudgetSnapshot = typeof HostResourceBudgetSnapshot.Type;
