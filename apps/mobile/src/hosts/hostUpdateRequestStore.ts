import type { MobileHostRegistryStorage } from "./HostRegistry";

const STORE_KEY = "octant.mobile.host-update-requests.v1";

export interface ActiveHostUpdateRecord {
  readonly requestId: string;
  readonly hostId: string;
  readonly targetVersion: string;
  readonly startedAt: string;
}

export interface HostUpdateRequestStore {
  readonly read: (hostId: string) => Promise<ActiveHostUpdateRecord | undefined>;
  readonly save: (record: ActiveHostUpdateRecord) => Promise<void>;
  readonly clear: (hostId: string) => Promise<void>;
}

/**
 * Persists the in-flight update request id per paired host so the phone resumes
 * status polling after backgrounding or reconnecting without starting a second
 * update. Holds no credentials or pairing material.
 */
export function createHostUpdateRequestStore(
  storage: MobileHostRegistryStorage,
): HostUpdateRequestStore {
  const readAll = async (): Promise<Record<string, ActiveHostUpdateRecord>> => {
    try {
      const parsed: unknown = JSON.parse((await storage.getItem(STORE_KEY)) ?? "{}");
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
      const out: Record<string, ActiveHostUpdateRecord> = {};
      for (const [hostId, value] of Object.entries(parsed)) {
        if (typeof value !== "object" || value === null) continue;
        const r = value as Record<string, unknown>;
        if (
          typeof r.requestId === "string" &&
          typeof r.hostId === "string" &&
          typeof r.targetVersion === "string" &&
          typeof r.startedAt === "string"
        ) {
          out[hostId] = {
            requestId: r.requestId,
            hostId: r.hostId,
            targetVersion: r.targetVersion,
            startedAt: r.startedAt,
          };
        }
      }
      return out;
    } catch {
      return {};
    }
  };

  return {
    read: async (hostId) => (await readAll())[hostId],
    save: async (record) => {
      const all = await readAll();
      await storage.setItem(STORE_KEY, JSON.stringify({ ...all, [record.hostId]: record }));
    },
    clear: async (hostId) => {
      const all = await readAll();
      const { [hostId]: _removed, ...rest } = all;
      await storage.setItem(STORE_KEY, JSON.stringify(rest));
    },
  };
}
