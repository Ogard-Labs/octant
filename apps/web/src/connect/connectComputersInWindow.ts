import { ConnectComputers, type ConnectComputer } from "@octant/client-runtime/connect-computers";
import type { ClientHostRegistry } from "@octant/client-runtime/host-federation-registry";
import { decodeHostId } from "@octant/contracts/host";
import { decodeConnectHostAddAnswer } from "@octant/contracts/octant-connect-circle";
import type { HostFederationStack } from "../host/useHostFederationLifecycle";
import type { ConnectComputersBridge } from "../shell/hostBridge";
import type { ConnectHostStore } from "./useConnectHost";

/** The computer answered, and it takes this pairing no longer. */
const REFUSED: ReadonlySet<string | undefined> = new Set([
  "expired",
  "revoked",
  "lost-key",
  "host-changed",
]);

export interface ConnectComputersInWindowInput {
  readonly connect: ConnectHostStore;
  readonly stack: Pick<
    HostFederationStack,
    "deviceKeyStore" | "lifecycle" | "registry" | "storage" | "transports"
  >;
  readonly bridge: ConnectComputersBridge;
}

const windows = new WeakMap<ClientHostRegistry, ConnectComputers>();

/** The person's computers in this window, kept beside the ones it paired with a code. */
export function connectComputersInWindow(input: ConnectComputersInWindowInput): ConnectComputers {
  const { registry } = input.stack;
  const computers = windows.get(registry) ?? make(input);
  windows.set(registry, computers);
  return computers;
}

function make({ bridge, connect, stack }: ConnectComputersInWindowInput): ConnectComputers {
  const { deviceKeyStore, lifecycle, registry, storage } = stack;
  return new ConnectComputers({
    storage,
    keys: deviceKeyStore,
    list: async () => {
      // Another window of this app may have added, replaced or taken off a computer.
      await lifecycle.sync();
      return await listComputers(connect);
    },
    add: async (request) =>
      decodeConnectHostAddAnswer(await bridge.addComputerThroughConnect(request)),
    held: async (hostId) => {
      const host = await registry.get(hostId);
      if (host?.origin === undefined || host.credential === undefined) return undefined;
      const now = lifecycle.get(host.hostId);
      return {
        origin: host.origin,
        keyId: host.credential.keyId,
        // One an old group introduced was let in as a guest, not as the person's own.
        refused:
          host.through === "hub" || (now?.state === "unauthorized" && REFUSED.has(now.reasonCode)),
        connected: now?.state === "ready",
      };
    },
    save: async (computer, keyId) => {
      const hostId = decodeHostId(computer.hostId);
      const before = await registry.get(hostId);
      await registry.upsertRemote({
        hostId,
        kind: "remote",
        displayName: computer.name,
        origin: computer.origin,
        enabled: before?.enabled ?? true,
        credential: {
          keyId,
          credentialGeneration: 1,
          hostKeyFingerprint: computer.identityFingerprint,
          deviceId: computer.deviceId,
          listenerTrust: { current: { kind: "pinned", pin: computer.pin } },
        },
      });
      await lifecycle.sync();
    },
    // The app's main process kept them, from the same answer.
    rememberRoutes: async ({ hostId }) => {
      if (lifecycle.get(hostId)?.state === "unavailable") await lifecycle.reconnect(hostId);
    },
    remove: async (hostId) => {
      if ((await registry.get(hostId)) !== undefined) await lifecycle.removeLocal(hostId);
    },
    // Two windows that both ask would replace each other's device there.
    ...(typeof navigator === "undefined" || navigator.locks === undefined
      ? {}
      : {
          alone: async <A>(run: () => Promise<A>) =>
            await navigator.locks.request("octant-connect-computers", run),
        }),
  });
}

async function listComputers(
  connect: ConnectHostStore,
): Promise<ReadonlyArray<ConnectComputer> | undefined> {
  const status = await connect.refresh();
  if (status === undefined) return undefined;
  if (status.signedIn === undefined) return [];
  // Until it is one of the person's own again, what it knew before still stands.
  if (status.signedIn.role === "computer" || status.standing.kind !== "in") return undefined;
  const account = await connect.current().readAccount();
  if (typeof account === "string") return undefined;
  const accepted = new Set(account.accepted.map(({ entryId }) => entryId));
  return account.entries.flatMap(({ computer, current, entryId, name, platform }) =>
    computer === undefined || current || !accepted.has(entryId)
      ? []
      : [{ ...computer, entryId, name, platform }],
  );
}
