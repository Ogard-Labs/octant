import type { ExpoSecureStringStorage, RemoteDeviceKeyStore } from "@octant/client-runtime";
import { ConnectComputers } from "@octant/client-runtime/connect-computers";
import type { ConnectDevice } from "@octant/client-runtime/connect-device";
import type { MobileHostRegistry } from "../hosts/HostRegistry";
import type { MobileHostSessionHub } from "../session/MobileHostSessionHub";

export interface PhoneComputersOptions {
  readonly connect: Pick<ConnectDevice, "status" | "computers" | "add">;
  readonly storage: ExpoSecureStringStorage;
  readonly deviceKeyStore: RemoteDeviceKeyStore;
  readonly registry: Pick<MobileHostRegistry, "list" | "upsert" | "rememberRoutes">;
  readonly hub: Pick<MobileHostSessionHub, "slots" | "health" | "supervisorForOrigin">;
  /** Reads the list of computers again and connects to a new one. */
  readonly refreshHosts: () => Promise<void>;
  /** Called after a computer is saved to the host registry (e.g. fresh pairing). */
  readonly onHostSaved?: ((hostId: string) => void) | undefined;
  /** Takes one off the phone with its key and what it was sent to. */
  readonly removeHost: (hostId: string) => Promise<void>;
}

// Unlocking the phone opens the app's session anew, while a step begun before may still run.
let turn: Promise<unknown> = Promise.resolve();
const alone = <A>(run: () => Promise<A>): Promise<A> => {
  const result = turn.then(run);
  turn = result.catch(() => undefined);
  return result;
};

/** The person's computers on this phone, kept beside the ones it paired with a code. */
export function createPhoneComputers(options: PhoneComputersOptions): ConnectComputers {
  const { connect, deviceKeyStore, hub, registry } = options;
  const listed = async (hostId: string) => {
    const read = await registry.list();
    // Taken for empty, every computer would be added a second time.
    if (read.kind === "unreadable") throw new Error(read.reason);
    return read.hosts.find((host) => host.hostId === hostId);
  };
  const healthOf = (origin: string) => hub.health().find((each) => each.origin === origin)?.kind;
  return new ConnectComputers({
    storage: options.storage,
    keys: deviceKeyStore,
    alone,
    list: async () => {
      const { problem, signedIn } = await connect.status();
      if (problem !== undefined || signedIn?.ended === true) return undefined;
      if (signedIn === undefined) return [];
      const reply = await connect.computers();
      return reply.status === "ok" ? reply.value : undefined;
    },
    add: (request) => connect.add(request),
    held: async (hostId) => {
      const host = await listed(hostId);
      if (host === undefined) return undefined;
      const { keyId, origin } = host;
      const state = hub.slots().find(({ registration }) => registration.keyId === keyId)?.state;
      return {
        origin,
        keyId,
        // Paused remote access is no refusal of this phone, and carries no reason.
        refused: state?.kind === "unauthorized" && state.reasonCode !== undefined,
        // A session outlives the way to its computer; its health says when that is gone.
        connected: healthOf(origin) === "ready",
      };
    },
    save: async (computer, keyId) => {
      await registry.upsert({
        hostId: computer.hostId,
        origin: computer.origin,
        label: computer.name,
        keyId,
        credentialGeneration: 1,
        hostKeyFingerprint: computer.identityFingerprint,
        ...(computer.routes.length === 0
          ? {}
          : { routes: [...new Set([computer.origin, ...computer.routes])] }),
      });
      options.onHostSaved?.(computer.hostId);
      await options.refreshHosts();
    },
    rememberRoutes: async ({ origin, routes }) => {
      await registry.rememberRoutes(origin, [origin, ...routes]);
      if (healthOf(origin) !== "unavailable") return;
      const supervisor = hub.supervisorForOrigin(origin);
      if (supervisor && supervisor.status().kind !== "blocked") supervisor.retryNow();
    },
    remove: async (hostId) => {
      if ((await listed(hostId)) === undefined) return;
      await options.removeHost(hostId);
      await options.refreshHosts();
    },
  });
}

/** A computer accepts the phone within seconds, and the person has both in front of them. */
const WAITING_MS = 3_000;
const NOBODY_THERE_MS = 15_000;
const IN_MS = 60_000;

/**
 * Follows Octant Connect while the app is open: this phone's part in being
 * accepted, and then the person's computers. Closed or locked, it does nothing.
 */
export function followConnectOnPhone(options: {
  readonly connect: Pick<ConnectDevice, "status" | "follow" | "subscribe">;
  readonly computers: Pick<ConnectComputers, "sync">;
  readonly foreground: {
    readonly isActive: () => boolean;
    readonly subscribe: (listener: () => void) => () => void;
  };
}): () => void {
  const { computers, connect, foreground } = options;
  let stopped = false;
  let running = false;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** Answers how long to wait, or undefined when only the person can change anything. */
  const step = async (): Promise<number | undefined> => {
    const { signedIn } = await connect.status();
    const isIn = signedIn?.standing.kind === "in";
    if (signedIn === undefined || signedIn.ended || isIn) {
      // Signed out, this takes off what came through Connect.
      await computers.sync();
      return isIn && !signedIn.ended ? IN_MS : undefined;
    }
    await connect.follow();
    switch ((await connect.status()).signedIn?.standing.kind) {
      case "in":
        return 0;
      case "waiting":
        return WAITING_MS;
      case "unknown":
      case "no-computer":
        return NOBODY_THERE_MS;
      // It goes on by itself once half an hour has passed.
      case "stopped":
      case "confirm":
      case "service-older":
        return IN_MS;
      case undefined:
        return undefined;
    }
  };

  const run = (): void => {
    if (stopped || !foreground.isActive()) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    clearTimeout(timer);
    void step()
      .catch(() => IN_MS)
      .then((wait) => {
        running = false;
        const now = again;
        again = false;
        if (now) run();
        else if (wait !== undefined && !stopped) timer = setTimeout(run, wait);
      });
  };

  run();
  const leaveForeground = foreground.subscribe(run);
  const unsubscribe = connect.subscribe(run);
  return () => {
    stopped = true;
    clearTimeout(timer);
    leaveForeground();
    unsubscribe();
  };
}
