import {
  FLEET_OFFER_WINDOWS_MEDIA_TYPE,
  FLEET_WAIT_KIND_HEADER,
  decodeFleetActivity,
  type FleetActivity,
} from "@octant/contracts/fleet-activity";

export const FLEET_ACTIVITY_PATH = "/api/fleet-activity";
const DEFAULT_FLEET_READ_TIMEOUT_MS = 5_000;

export interface MenuBarFleetHost {
  readonly url: string;
  readonly instanceId: string;
}

export interface MenuBarFleetAuthority {
  readonly capability: string;
  readonly revoke: () => Promise<void>;
}

export interface MenuBarFleetReaderOptions {
  /**
   * Registers a window authority for the menu bar with the desktop bridge
   * secret, the same way a Project window gets its own.
   */
  readonly register: (host: MenuBarFleetHost) => Promise<MenuBarFleetAuthority>;
  readonly fetch: (input: string, init: RequestInit) => Promise<Response>;
  readonly timeoutMs?: number;
}

/**
 * Reads the host's fleet roster for the menu bar while every window may be
 * closed. The menu bar holds its own local-window authority, registered with
 * the bridge secret the shell already holds, so it reads exactly what any
 * local window could and nothing a window could not. The authority is
 * replaced when the host instance changes and revoked when the menu bar goes.
 *
 * A read that fails returns `undefined`, never an empty roster: an empty list
 * would read as every running thread having finished.
 */
export function createMenuBarFleetReader(options: MenuBarFleetReaderOptions) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_FLEET_READ_TIMEOUT_MS;
  let authority: (MenuBarFleetAuthority & { readonly instanceId: string }) | undefined;
  let inFlight:
    | {
        readonly instanceId: string;
        readonly controller: AbortController;
        readonly read: Promise<FleetActivity | undefined>;
      }
    | undefined;

  const drop = async (): Promise<void> => {
    const current = authority;
    authority = undefined;
    await current?.revoke().catch(() => undefined);
  };

  const readOnce = async (
    host: MenuBarFleetHost,
    controller: AbortController,
  ): Promise<FleetActivity | undefined> => {
    if (controller.signal.aborted) return undefined;
    if (authority !== undefined && authority.instanceId !== host.instanceId) await drop();
    if (controller.signal.aborted) return undefined;
    if (authority === undefined) {
      try {
        authority = { ...(await options.register(host)), instanceId: host.instanceId };
      } catch {
        return undefined;
      }
    }
    if (controller.signal.aborted) return undefined;
    let response: Response;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    try {
      response = await options.fetch(new URL(FLEET_ACTIVITY_PATH, host.url).toString(), {
        method: "GET",
        headers: {
          accept: FLEET_OFFER_WINDOWS_MEDIA_TYPE,
          [FLEET_WAIT_KIND_HEADER]: "1",
          "x-octant-window-capability": authority.capability,
        },
        signal: controller.signal,
      });
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
    }
    if (response.status === 401) {
      // The host forgot this authority (it restarted under the same instance or
      // revoked it); the next read registers a fresh one.
      await drop();
      return undefined;
    }
    if (response.status !== 200) return undefined;
    try {
      return decodeFleetActivity(await response.json());
    } catch {
      return undefined;
    }
  };

  return {
    read(host: MenuBarFleetHost): Promise<FleetActivity | undefined> {
      // Only a read for the same host instance is shared. A read for a
      // replaced instance aborts the stale read and finishes cleanup first, so
      // a hung socket on a dead host can never permanently wedge fleet reads.
      if (inFlight?.instanceId === host.instanceId) return inFlight.read;
      inFlight?.controller.abort();
      const previous = inFlight?.read.catch(() => undefined) ?? Promise.resolve(undefined);
      const controller = new AbortController();
      const read: Promise<FleetActivity | undefined> = previous
        .then(() => readOnce(host, controller))
        .finally(() => {
          if (inFlight?.read === read) inFlight = undefined;
        });
      inFlight = { instanceId: host.instanceId, controller, read };
      return read;
    },
    revoke: async () => {
      inFlight?.controller.abort();
      await drop();
    },
  };
}
