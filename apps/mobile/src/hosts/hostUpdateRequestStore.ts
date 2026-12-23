import { AggregateId, decodeHostAnswer } from "@octant/contracts";
import type { HostUpdateRing } from "@octant/contracts/host-update";
import type { MobileHostRegistryStorage } from "./HostRegistry";

const STORE_KEY = "octant.mobile.host-update-requests.v1";
const decodeId = decodeHostAnswer(AggregateId);

export interface ActiveHostUpdateRecord {
  readonly requestId: string;
  readonly hostId: string;
  readonly targetVersion: string;
  readonly startedAt: string;
  // Older phones only recorded the fields above.
  readonly hostKeyFingerprint?: string;
  readonly fromVersion?: string;
  readonly ring?: HostUpdateRing;
}

export interface HostUpdateRequestStore {
  readonly read: (hostId: string) => Promise<ActiveHostUpdateRecord | undefined>;
  readonly save: (record: ActiveHostUpdateRecord) => Promise<boolean>;
  readonly clear: (hostId: string, requestId: string) => Promise<void>;
}

function parseRecords(raw: string | null): Map<string, ActiveHostUpdateRecord> {
  const records = new Map<string, ActiveHostUpdateRecord>();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw ?? "{}");
  } catch {
    return records;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return records;
  for (const [hostId, value] of Object.entries(parsed)) {
    if (typeof value !== "object" || value === null) continue;
    const r = value as Record<string, unknown>;
    if (
      r.hostId !== hostId ||
      typeof r.targetVersion !== "string" ||
      !r.targetVersion ||
      typeof r.startedAt !== "string" ||
      !Number.isFinite(Date.parse(r.startedAt)) ||
      (r.hostKeyFingerprint !== undefined && typeof r.hostKeyFingerprint !== "string") ||
      (r.fromVersion !== undefined && typeof r.fromVersion !== "string") ||
      (r.ring !== undefined &&
        r.ring !== "stable" &&
        r.ring !== "candidate" &&
        r.ring !== "preview")
    )
      continue;
    try {
      records.set(hostId, {
        hostId,
        requestId: decodeId(r.requestId),
        targetVersion: r.targetVersion,
        startedAt: r.startedAt,
        ...(r.hostKeyFingerprint === undefined ? {} : { hostKeyFingerprint: r.hostKeyFingerprint }),
        ...(r.fromVersion === undefined ? {} : { fromVersion: r.fromVersion }),
        ...(r.ring === undefined ? {} : { ring: r.ring }),
      });
    } catch {
      // One malformed request must not erase another computer's record.
    }
  }
  return records;
}

// A fleet shares one stored map. Serialize the entire read/modify/write, including
// across screens, and never let a late response clear a newer request.
export function createHostUpdateRequestStore(
  storage: MobileHostRegistryStorage,
): HostUpdateRequestStore {
  let tail: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(run: (records: Map<string, ActiveHostUpdateRecord>) => Promise<T>) => {
    const next = tail.then(async () => run(parseRecords(await storage.getItem(STORE_KEY))));
    tail = next.catch(() => undefined);
    return next;
  };
  const write = (records: Map<string, ActiveHostUpdateRecord>) =>
    storage.setItem(STORE_KEY, JSON.stringify(Object.fromEntries(records)));
  return {
    read: (hostId) => inTurn(async (records) => records.get(hostId)),
    save: (record) =>
      inTurn(async (records) => {
        if (records.has(record.hostId)) return false;
        records.set(record.hostId, record);
        await write(records);
        return true;
      }),
    clear: (hostId, requestId) =>
      inTurn(async (records) => {
        if (records.get(hostId)?.requestId !== requestId) return;
        records.delete(hostId);
        await write(records);
      }),
  };
}
