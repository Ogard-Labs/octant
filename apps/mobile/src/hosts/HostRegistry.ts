import { hostRoutesOf, isPrivateListenerOrigin } from "@octant/client-runtime/host-routes";

export interface MobileHostRegistration {
  readonly hostId: string;
  readonly origin: string;
  readonly label: string;
  readonly keyId: string;
  readonly credentialGeneration: number;
  readonly hostKeyFingerprint: string;
  /**
   * Every private address the host serves, primary first, as it last
   * answered. Absent on a host paired before hosts served several; its one
   * origin is then its only route.
   */
  readonly routes?: ReadonlyArray<string>;
}

export interface MobileHostRegistryStorage {
  readonly getItem: (key: string) => Promise<string | null>;
  readonly setItem: (key: string, value: string) => Promise<void>;
  readonly deleteItem: (key: string) => Promise<void>;
}

const REGISTRY_KEY = "octant.mobile.host-registry.v1";

/** Expected failure as a value: the stored list could not be trusted. */
export type MobileHostRegistryRead =
  | { readonly kind: "ok"; readonly hosts: ReadonlyArray<MobileHostRegistration> }
  | { readonly kind: "unreadable"; readonly reason: string };

export interface MobileHostRegistry {
  readonly list: () => Promise<MobileHostRegistryRead>;
  readonly upsert: (registration: MobileHostRegistration) => Promise<void>;
  /** A guest refresh may finish after the person has paired a computer directly. */
  readonly insertGuest: (registration: MobileHostRegistration) => Promise<boolean>;
  readonly remove: (hostId: string, expectedKeyId?: string) => Promise<void>;
  readonly get: (hostId: string) => Promise<MobileHostRegistration | undefined>;
  /** Keeps the routes a host named, in place of the ones kept before. */
  readonly rememberRoutes: (origin: string, routes: ReadonlyArray<string>) => Promise<void>;
  /** The host an origin belongs to, and its routes, primary first. */
  readonly routesFor: (
    origin: string,
  ) => Promise<{ readonly primary: string; readonly routes: ReadonlyArray<string> } | undefined>;
}

export function holdsGuestTarget(
  host: MobileHostRegistration,
  hostId: string,
  origin: string,
): boolean {
  return host.hostId === hostId || host.origin === origin || host.routes?.includes(origin) === true;
}

function isRegistration(value: unknown): value is MobileHostRegistration {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.hostId === "string" &&
    entry.hostId.length > 0 &&
    typeof entry.origin === "string" &&
    entry.origin.length > 0 &&
    typeof entry.label === "string" &&
    typeof entry.keyId === "string" &&
    typeof entry.credentialGeneration === "number" &&
    Number.isFinite(entry.credentialGeneration) &&
    typeof entry.hostKeyFingerprint === "string" &&
    (entry.routes === undefined ||
      (Array.isArray(entry.routes) &&
        entry.routes.every((route: unknown) => typeof route === "string")))
  );
}

export function createMobileHostRegistry(storage: MobileHostRegistryStorage): MobileHostRegistry {
  const readAll = async (): Promise<MobileHostRegistryRead> => {
    const raw = await storage.getItem(REGISTRY_KEY);
    if (raw === null || raw.length === 0) return { kind: "ok", hosts: [] };
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { kind: "unreadable", reason: "The stored host list is not valid JSON." };
    }
    if (!Array.isArray(parsed)) {
      return { kind: "unreadable", reason: "The stored host list is not a list." };
    }
    const hosts: MobileHostRegistration[] = [];
    for (const entry of parsed) {
      if (!isRegistration(entry)) {
        return { kind: "unreadable", reason: "A stored host entry is missing required fields." };
      }
      hosts.push(entry);
    }
    return { kind: "ok", hosts };
  };

  const writeAll = async (hosts: ReadonlyArray<MobileHostRegistration>): Promise<void> => {
    if (hosts.length === 0) {
      await storage.deleteItem(REGISTRY_KEY);
      return;
    }
    await storage.setItem(REGISTRY_KEY, JSON.stringify(hosts));
  };

  // Pairing and removal each read the whole list, change one entry and write it
  // back; two that overlap would each write from the old list and drop the
  // other's change. Writes therefore run one after another.
  let writes: Promise<unknown> = Promise.resolve();
  const serialised = <T>(task: () => Promise<T>): Promise<T> => {
    const run = writes.then(task);
    writes = run.catch(() => undefined);
    return run;
  };

  // An unreadable list is replaced rather than extended: pairing again is the
  // only way out of a corrupt store, and removing from it must still empty it.
  const hostsOrEmpty = (read: MobileHostRegistryRead): MobileHostRegistration[] =>
    read.kind === "ok" ? [...read.hosts] : [];

  return {
    async list() {
      return readAll();
    },
    async get(hostId) {
      const read = await readAll();
      return read.kind === "ok" ? read.hosts.find((host) => host.hostId === hostId) : undefined;
    },
    async routesFor(origin) {
      const read = await readAll();
      if (read.kind !== "ok") return undefined;
      // A route two hosts still name belongs to neither, so a request there
      // never carries one host's pin and pairing to another.
      const holders = read.hosts.filter((each) => each.routes?.includes(origin) === true);
      const host =
        read.hosts.find((each) => each.origin === origin) ??
        (holders.length === 1 ? holders[0] : undefined);
      return host === undefined ? undefined : { primary: host.origin, routes: hostRoutesOf(host) };
    },
    rememberRoutes(origin, routes) {
      return serialised(async () => {
        const read = await readAll();
        if (read.kind !== "ok") return;
        const index = read.hosts.findIndex((host) => host.origin === origin);
        const host = read.hosts[index];
        if (host === undefined) return;
        // Another host's own origin is never taken as a route, and an address
        // this host now answers on leaves any other host's routes: a private
        // address moves between machines when the network hands it out again.
        const next = hostRoutesOf({
          origin: host.origin,
          routes: routes.filter(
            (route) =>
              isPrivateListenerOrigin(route) &&
              !read.hosts.some((other) => other !== host && other.origin === route),
          ),
        });
        const hosts = read.hosts.map((each) => {
          const kept =
            each === host
              ? next
              : hostRoutesOf(each).filter((route, at) => at === 0 || !next.includes(route));
          return JSON.stringify(kept) === JSON.stringify(hostRoutesOf(each))
            ? each
            : { ...each, routes: kept };
        });
        if (hosts.every((each, at) => each === read.hosts[at])) return;
        await writeAll(hosts);
      });
    },
    upsert(registration) {
      return serialised(async () => {
        const hosts = hostsOrEmpty(await readAll());
        const index = hosts.findIndex((host) => host.hostId === registration.hostId);
        const held = hosts[index];
        if (index >= 0) {
          // A refreshed record of the same pairing keeps the routes learned for it.
          hosts[index] =
            registration.routes === undefined &&
            held?.routes !== undefined &&
            held.origin === registration.origin
              ? { ...registration, routes: held.routes }
              : registration;
        } else {
          hosts.push(registration);
        }
        await writeAll(hosts);
      });
    },
    insertGuest(registration) {
      return serialised(async () => {
        const read = await readAll();
        if (
          read.kind !== "ok" ||
          read.hosts.some((host) =>
            holdsGuestTarget(host, registration.hostId, registration.origin),
          )
        )
          return false;
        await writeAll([...read.hosts, registration]);
        return true;
      });
    },
    remove(hostId, expectedKeyId) {
      return serialised(async () => {
        const hosts = hostsOrEmpty(await readAll());
        const next = hosts.filter(
          (host) =>
            host.hostId !== hostId || (expectedKeyId !== undefined && host.keyId !== expectedKeyId),
        );
        if (expectedKeyId !== undefined && next.length === hosts.length) return;
        await writeAll(next);
      });
    },
  };
}

export function createInMemoryMobileHostRegistryStorage(): MobileHostRegistryStorage {
  const values = new Map<string, string>();
  return {
    async getItem(key) {
      return values.get(key) ?? null;
    },
    async setItem(key, value) {
      values.set(key, value);
    },
    async deleteItem(key) {
      values.delete(key);
    },
  };
}
