import type { ExpoSecureStringStorage, MobileRemoteTransport } from "@octant/client-runtime";
import {
  hubSpokeLabel,
  readPairedComputerUsage,
  type ComputerUsage,
  type PairedComputerUsageRead,
} from "./usageReads";
import { buildUsageWidgetSnapshot, type UsageWidgetComputerRead } from "./usageWidgetSnapshot";

/**
 * The native side of the usage widget, in the push module. Every answer crosses
 * as `unknown`: a missing or older module reads as unsupported, never as a
 * write that happened.
 */
export interface UsageWidgetNativeModule {
  readonly isUsageWidgetSupported?: () => unknown;
  readonly writeUsageWidgetSnapshot?: (snapshotJson: string) => Promise<unknown>;
  readonly clearUsageWidgetSnapshot?: () => Promise<unknown>;
}

export interface UsageWidgetPort {
  /** Only builds that can write and clear usage snapshots. */
  readonly supported: boolean;
  readonly write: (snapshotJson: string) => Promise<boolean>;
  /** Deletes the snapshot and reloads the widget's timelines. */
  readonly clear: () => Promise<boolean>;
}

export const UNSUPPORTED_USAGE_WIDGET_PORT: UsageWidgetPort = {
  supported: false,
  write: async () => false,
  clear: async () => false,
};

export function createNativeUsageWidgetPort(
  native: UsageWidgetNativeModule | null,
  platform: string,
): UsageWidgetPort {
  if (native === null || (platform !== "ios" && platform !== "android"))
    return UNSUPPORTED_USAGE_WIDGET_PORT;
  let supported = false;
  try {
    supported =
      native.isUsageWidgetSupported?.() === true &&
      typeof native.writeUsageWidgetSnapshot === "function" &&
      typeof native.clearUsageWidgetSnapshot === "function";
  } catch {
    supported = false;
  }
  if (!supported) return UNSUPPORTED_USAGE_WIDGET_PORT;
  return {
    supported,
    async write(snapshotJson) {
      try {
        return (await native.writeUsageWidgetSnapshot?.(snapshotJson)) === true;
      } catch {
        return false;
      }
    },
    async clear() {
      try {
        return (await native.clearUsageWidgetSnapshot?.()) === true;
      } catch {
        return false;
      }
    },
  };
}

/** "Show usage in the Home Screen widget": per phone, off by default. */
export interface UsageWidgetPreference {
  readonly read: () => Promise<boolean>;
  readonly write: (on: boolean) => Promise<void>;
  readonly subscribe: (listener: () => void) => () => void;
}

const PREFERENCE_KEY = "octant.mobile.usage-widget.v1";

export function createUsageWidgetPreference(
  storage: ExpoSecureStringStorage,
): UsageWidgetPreference {
  const listeners = new Set<() => void>();
  return {
    async read() {
      try {
        return (await storage.getItem(PREFERENCE_KEY)) === "on";
      } catch {
        return false;
      }
    },
    async write(on) {
      if (on) await storage.setItem(PREFERENCE_KEY, "on");
      else await storage.deleteItem(PREFERENCE_KEY);
      for (const listener of listeners) {
        try {
          listener();
        } catch {
          // A listener's failure never undoes the choice.
        }
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** One paired computer's answer, or undefined when it could not be read this time. */
export type UsageWidgetHostRead = ReadonlyArray<UsageWidgetComputerRead> | undefined;

/** The computers a paired computer's answer names: itself, then the hub members it reported. */
export function usageWidgetHostRead(
  hostLabel: string,
  read: Pick<PairedComputerUsageRead, "usage" | "spokes">,
): UsageWidgetHostRead {
  // A computer that no longer shares usage with this phone keeps no rows; one
  // out of reach keeps the rows last read from it.
  if (read.usage.status === "refused") return [];
  if (read.usage.status !== "read") return undefined;
  const computers: UsageWidgetComputerRead[] = [computerRead(hostLabel, read.usage)];
  for (const spoke of read.spokes ?? []) {
    const usage: ComputerUsage = spoke.usage;
    if (usage.status !== "read") continue;
    computers.push(computerRead(hubSpokeLabel(spoke), usage));
  }
  return computers;
}

function computerRead(
  label: string,
  usage: Extract<ComputerUsage, { readonly status: "read" }>,
): UsageWidgetComputerRead {
  return {
    label,
    accounts: usage.accounts,
    names: usage.names,
    ...(usage.refreshedAt === undefined ? {} : { refreshedAt: usage.refreshedAt }),
  };
}

/** The oldest of `at` and the times the computers say they read their figures. */
function readTime(at: Date, computers: ReadonlyArray<UsageWidgetComputerRead>): Date {
  let oldest = at;
  for (const computer of computers) {
    if (computer.refreshedAt === undefined) continue;
    const refreshed = new Date(computer.refreshedAt);
    if (!Number.isNaN(refreshed.getTime()) && refreshed < oldest) oldest = refreshed;
  }
  return oldest;
}

export interface UsageWidgetPublisher {
  readonly supported: boolean;
  readonly isOn: () => Promise<boolean>;
  /** Turning it off deletes the snapshot and forgets what was read. */
  readonly setOn: (on: boolean) => Promise<void>;
  /**
   * Writes the snapshot from the latest reads, in `hosts` order. A computer
   * that could not be read keeps its last rows, and the snapshot's time is the
   * oldest read it holds. Writes nothing while the setting is off.
   */
  readonly publish: (input: {
    readonly hostIds: ReadonlyArray<string>;
    readonly reads: ReadonlyMap<string, UsageWidgetHostRead>;
  }) => Promise<void>;
  /** Drops the rows of computers removed from the phone. */
  readonly dropHosts: (hostIds: ReadonlyArray<string>) => Promise<void>;
}

export function createUsageWidgetPublisher(input: {
  readonly port: UsageWidgetPort;
  readonly preference: UsageWidgetPreference;
  readonly now?: () => Date;
}): UsageWidgetPublisher {
  const { port, preference } = input;
  const now = input.now ?? (() => new Date());
  // Only what this session read: a cold start knows nothing until a read.
  const held = new Map<
    string,
    { readonly readAt: Date; readonly computers: UsageWidgetHostRead }
  >();
  let order: ReadonlyArray<string> = [];
  let queue: Promise<unknown> = Promise.resolve();
  const serialized = (work: () => Promise<void>): Promise<void> => {
    const run = queue.then(work);
    queue = run.catch(() => undefined);
    return run;
  };

  const writeHeld = async (): Promise<void> => {
    const entries = order.flatMap((hostId) => {
      const entry = held.get(hostId);
      return entry === undefined ? [] : [entry];
    });
    if (entries.length === 0) {
      await port.clear();
      return;
    }
    const oldest = entries.reduce(
      (min, entry) => (entry.readAt < min ? entry.readAt : min),
      entries[0]?.readAt ?? now(),
    );
    const snapshot = buildUsageWidgetSnapshot({
      computers: entries.flatMap((entry) => entry.computers ?? []),
      updatedAt: oldest,
    });
    await port.write(JSON.stringify(snapshot));
  };

  return {
    supported: port.supported,
    isOn: async () => port.supported && (await preference.read()),
    setOn: (on) =>
      serialized(async () => {
        await preference.write(on);
        if (!on) {
          held.clear();
          order = [];
          await port.clear();
        }
      }),
    publish: (reads) =>
      serialized(async () => {
        if (!port.supported || !(await preference.read())) return;
        const at = now();
        const current = new Set(reads.hostIds);
        for (const hostId of held.keys()) if (!current.has(hostId)) held.delete(hostId);
        for (const hostId of reads.hostIds) {
          const computers = reads.reads.get(hostId);
          if (computers !== undefined) {
            held.set(hostId, { readAt: readTime(at, computers), computers });
          }
        }
        order = reads.hostIds;
        // Nothing read yet this session: leave the last snapshot as it is.
        if (held.size === 0) return;
        await writeHeld();
      }),
    dropHosts: (hostIds) =>
      serialized(async () => {
        if (hostIds.length === 0 || !port.supported || !(await preference.read())) return;
        for (const hostId of hostIds) held.delete(hostId);
        order = order.filter((hostId) => !hostIds.includes(hostId));
        // With nothing held for the others, the file may still carry the
        // removed computer from an earlier session, so it goes.
        await writeHeld();
      }),
  };
}

/**
 * Reads every paired computer the way the Usage screen opens: plain reads,
 * never `/api/provider-usage-limits/refresh`, which would start provider
 * processes on the computer.
 */
export async function readUsageForWidget(input: {
  readonly hosts: ReadonlyArray<{ readonly hostId: string; readonly label: string }>;
  readonly transportForHost: (hostId: string) => MobileRemoteTransport | undefined;
}): Promise<ReadonlyMap<string, UsageWidgetHostRead>> {
  const directIds = new Set(input.hosts.map((host) => host.hostId));
  const answers = await Promise.all(
    input.hosts.map(async (host) => {
      const read = await readPairedComputerUsage({
        transport: input.transportForHost(host.hostId),
        hostLabel: host.label,
        refresh: false,
        skipMemberIds: directIds,
      });
      return [host.hostId, read] as const;
    }),
  );
  const seenSpokes = new Set<string>();
  const reads = new Map<string, UsageWidgetHostRead>();
  for (const [hostId, read] of answers) {
    const label = input.hosts.find((host) => host.hostId === hostId)?.label ?? "";
    const spokes = (read.spokes ?? []).filter((spoke) => {
      if (seenSpokes.has(spoke.memberId)) return false;
      seenSpokes.add(spoke.memberId);
      return true;
    });
    reads.set(hostId, usageWidgetHostRead(label, { usage: read.usage, spokes }));
  }
  return reads;
}
