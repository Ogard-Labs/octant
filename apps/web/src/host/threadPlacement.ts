import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { HostResourceSnapshot } from "@octant/contracts/host-resources";
import { Schema } from "effect";

export const PLACEMENT_KEY = "octant.create.placement.v1";
export const PLACEMENT_INTERVAL_MS = 30_000;
export const placements = [
  { id: "preferred", label: "Preferred", weight: 1.5 },
  { id: "normal", label: "Normal", weight: 1 },
  { id: "less-often", label: "Less often", weight: 0.5 },
  { id: "manual-only", label: "Manual only", weight: 0 },
] as const;

const PlacementPreferences = Schema.Struct({
  enabled: Schema.Boolean,
  computers: Schema.Record(
    Schema.String,
    Schema.Literals(["preferred", "normal", "less-often", "manual-only"]),
  ),
  links: Schema.Array(
    Schema.Struct({
      hostId: Schema.String,
      projectId: Schema.String,
      linkedProjectId: Schema.String,
    }),
  ),
});
export type PlacementPreferences = typeof PlacementPreferences.Type;

export function readPlacementPreferences(storage?: Pick<Storage, "getItem">): PlacementPreferences {
  try {
    const raw = (storage ?? globalThis.localStorage).getItem(PLACEMENT_KEY);
    if (raw !== null) return Schema.decodeUnknownSync(PlacementPreferences)(JSON.parse(raw));
  } catch {
    // Storage can be absent or inaccessible. An unreadable preference never opts in.
  }
  return { enabled: false, computers: {}, links: [] };
}

export interface PlacementTarget {
  readonly hostId: string;
  readonly projectId: string;
  readonly name: string;
  readonly availability: number | undefined;
  readonly snapshot?: HostResourceSnapshot | undefined;
}

// A few missed samples should count less than a laptop that is usually asleep.
export function learnAvailability(previous: number, ready: boolean) {
  return previous * 0.9 + (ready ? 0.1 : 0);
}

export function availabilityDescription(value: number | undefined) {
  return value === undefined
    ? "No recent connection history."
    : `${Math.round(value * 100)}% recent availability.`;
}

interface Placement {
  readonly target?: PlacementTarget;
  readonly detail: string;
}

/** Destination selection only. The destination's own Project still opens and
 * rechecks its binding and permissions before the person can send anything. */
export function chooseProjectPlacement(
  preferences: PlacementPreferences,
  projectId: string,
  targets: ReadonlyArray<PlacementTarget>,
  now: number,
  manualHostId?: string,
): Placement | undefined {
  if (!preferences.enabled) return undefined;
  const links = preferences.links.filter((link) => link.projectId === projectId);
  if (links.length === 0) return undefined;
  let best: Placement | undefined;
  let bestScore = -1;
  let mostCapacity: PlacementTarget | undefined;
  let bestCapacity = 0;
  for (const target of targets) {
    const { hostId, snapshot } = target;
    if (
      String(LOCAL_HOST_ID) === hostId
        ? target.projectId !== projectId
        : !links.some((link) => link.hostId === hostId && link.linkedProjectId === target.projectId)
    )
      continue;
    if (manualHostId !== undefined) {
      if (hostId === manualHostId) return { target, detail: "You selected this computer." };
      continue;
    }
    const preference = placements.find(
      (entry) => entry.id === (preferences.computers[hostId] ?? "normal"),
    );
    if (!preference || preference.weight === 0 || !snapshot) continue;
    const age = now - Date.parse(snapshot.sampledAt);
    if (!Number.isFinite(age) || age < -10_000 || age > 2 * PLACEMENT_INTERVAL_MS) continue;
    const cores = (snapshot.cores * (100 - snapshot.cpuPercent)) / 100;
    const memory = (snapshot.memory.totalBytes - snapshot.memory.usedBytes) / 2 ** 30;
    if (cores <= 0 || memory <= 0) continue;
    // Balance both resources. More free cores cannot compensate for no memory.
    const capacity = Math.sqrt(cores * memory) * preference.weight;
    if (capacity > bestCapacity) {
      bestCapacity = capacity;
      mostCapacity = target;
    }
    const score = capacity * (target.availability ?? 1);
    if (score <= bestScore) continue;
    bestScore = score;
    best = {
      target,
      detail: `${cores.toFixed(1)} CPU cores and ${memory.toFixed(1)} GB of memory free. ${availabilityDescription(target.availability)} ${preference.label} preference.`,
    };
  }
  if (best?.target?.availability !== undefined && mostCapacity && mostCapacity !== best.target)
    return { ...best, detail: `${best.detail} ${mostCapacity.name} was available less often.` };
  return (
    best ?? {
      detail:
        manualHostId === undefined
          ? "No linked computer has a current load reading and automatic placement enabled. Choose a computer manually."
          : "The selected computer or its linked Project is unavailable. Choose another computer.",
    }
  );
}
