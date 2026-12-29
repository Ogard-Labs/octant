import type { ConnectSharedHostStatus } from "@octant/contracts/connect-shared-host";
import type {
  ConnectLibraryHostCommand,
  ConnectLibraryHostStatus,
} from "@octant/contracts/connect-library-host";
import type {
  ConnectHostCommand,
  ConnectHostStatus,
  ConnectTerms,
} from "@octant/contracts/octant-connect";
import { createHostFederationLifecycle } from "@octant/client-runtime/host-federation-lifecycle";
import {
  createClientHostRegistry,
  createInMemoryClientHostRegistryStorage,
} from "@octant/client-runtime/host-federation-registry";
import { createHostFederationTransports } from "@octant/client-runtime/host-federation-transports";
import { createHostReadModelCache } from "@octant/client-runtime/host-federation-merged-reads";
import { createInMemoryDeviceKeyStore } from "@octant/client-runtime/remote-pairing-client";
import type { ConnectHostAddRequest } from "@octant/contracts/octant-connect-circle";
import type { HostFederationStack } from "../host/useHostFederationLifecycle";
import type { HubAdministrationBridge } from "../shell/hostBridge";

export const CONNECT_ADDRESS = "https://octant.example.com";
export const THIS_ENTRY = "11111111-1111-4111-8111-111111111111";
export const JOIN = "77777777-7777-4777-8777-777777777777";
export const PHONE = "33333333-3333-4333-8333-333333333333";

type SignedIn = NonNullable<ConnectHostStatus["signedIn"]>;

export function signedInAs(change: Partial<SignedIn> = {}): SignedIn {
  return {
    address: CONNECT_ADDRESS,
    email: "ada@example.com",
    entryId: THIS_ENTRY,
    name: "Laptop",
    role: "desktop",
    contact: "connected",
    ...change,
  } as SignedIn;
}

export function connectStatus(change: Partial<ConnectHostStatus> = {}): ConnectHostStatus {
  return {
    standing: { kind: "in" },
    asking: [],
    reachable: true,
    remoteAccess: "on",
    profile: { kind: "off" },
    ...change,
  };
}

/** A computer whose Octant Connect keeps artifacts, with nothing there and nothing on. */
export function libraryStatus(
  change: Partial<ConnectLibraryHostStatus> = {},
): ConnectLibraryHostStatus {
  return {
    standing: "off",
    offered: true,
    address: CONNECT_ADDRESS,
    waiting: 0,
    space: { bytes: 0, mostBytes: 1024 ** 3 },
    computers: [],
    code: { kind: "none" },
    earlier: 0,
    ...change,
  };
}

/** What a host calls every phone of that kind until it is accepted, whatever name it has. */
export const PHONE_KIND = "iPhone or iPad";

/** A phone that asks to be let in. Its code is on its own screen, so no host has it to tell. */
export const phoneAsks = (askedAt: string): ConnectHostStatus["asking"][number] =>
  ({
    joinId: JOIN,
    entryId: PHONE,
    name: PHONE_KIND,
    platform: "ios",
    computer: false,
    askedAt,
  }) as never;

type LibraryAnswer = Readonly<Record<string, unknown>> | undefined;

/**
 * This computer's host as the window's channel reaches it. `answer` decides
 * what a command leaves behind; the host's own rules have their own tests.
 */
export function connectHub(options: {
  readonly status: ConnectHostStatus;
  readonly answer?: (command: ConnectHostCommand, status: ConnectHostStatus) => unknown;
  readonly about?: Readonly<Record<string, unknown>>;
  /** Signing in with a passkey can work at every address. */
  readonly passkeys?: true;
  /** What signing in accepts at every address. */
  readonly terms?: ConnectTerms;
  readonly account?: () => unknown;
  readonly library?: ReturnType<typeof libraryStatus>;
  readonly shares?: ConnectSharedHostStatus;
  /** The library says how it stands only after this. */
  readonly whenLibrary?: Promise<void>;
  /** What the library answers a command, now or later, besides how it stands after. */
  readonly libraryAnswer?: (
    command: ConnectLibraryHostCommand,
    library: ConnectLibraryHostStatus,
  ) => LibraryAnswer | Promise<LibraryAnswer>;
}) {
  let status = options.status;
  let library = options.library;
  const commands: ConnectHostCommand[] = [];
  const libraryCommands: ConnectLibraryHostCommand[] = [];
  const operations: string[] = [];
  const hub: HubAdministrationBridge = {
    hubAdministrationRequest: async (operation, body) => {
      operations.push(operation);
      const reply = (value: unknown) => ({ status: 200, body: value });
      switch (operation) {
        case "connect-status":
          return reply(status);
        case "connect-look":
          return reply({
            status: "ok",
            about: {
              service: "octant-connect",
              wireVersion: 1,
              address: (body as { readonly address: string }).address,
              email: true,
              ...options.about,
            },
            ...(options.passkeys === undefined ? {} : { passkeys: options.passkeys }),
            ...(options.terms === undefined ? {} : { terms: options.terms }),
          });
        case "connect-account":
          return reply(options.account?.() ?? { status: "refused", kind: "unreachable" });
        case "connect-command": {
          const command = body as ConnectHostCommand;
          commands.push(command);
          const answer = options.answer?.(command, status) ?? { status: "ok", connect: status };
          status = (answer as { readonly connect: ConnectHostStatus }).connect;
          return reply(answer);
        }
        case "connect-library":
          await options.whenLibrary;
          return library === undefined ? { status: 404, body: undefined } : reply(library);
        case "connect-library-command": {
          if (library === undefined) return { status: 404, body: undefined };
          const command = body as ConnectLibraryHostCommand;
          libraryCommands.push(command);
          const given = await options.libraryAnswer?.(command, library);
          const answer = { status: "ok", library, ...given };
          library = answer.library;
          return reply(answer);
        }
        case "connect-shares":
          return options.shares === undefined
            ? { status: 404, body: undefined }
            : reply(options.shares);
        default:
          return { status: 404, body: undefined };
      }
    },
  };
  return {
    hub,
    commands,
    libraryCommands,
    operations,
    /** What changed on the host without a command from here; read at the next look. */
    change: (next: ConnectHostStatus) => void (status = next),
    changeLibrary: (next: ConnectLibraryHostStatus) => void (library = next),
  };
}

/** A window's own list of computers, which reaches none of them. */
export function connectStack(): HostFederationStack {
  const storage = createInMemoryClientHostRegistryStorage();
  const registry = createClientHostRegistry(storage);
  const deviceKeyStore = createInMemoryDeviceKeyStore();
  const transports = createHostFederationTransports({
    registry,
    deviceKeyStore,
    fetch: async () => await new Promise<never>(() => {}),
  });
  const cache = createHostReadModelCache();
  const lifecycle = createHostFederationLifecycle({ registry, transports, deviceKeyStore, cache });
  return { lifecycle, transports, registry, storage, deviceKeyStore, cache };
}

/** Another of the person's computers, answering a window that asks it to add this app. */
export const connectAdds =
  (named: { readonly name: string; readonly identityFingerprint: string }) =>
  async (request: ConnectHostAddRequest): Promise<unknown> => ({
    status: "added",
    computer: {
      ...named,
      hostId: request.hostId,
      origin: "https://100.64.0.5:8443",
      routes: [],
      pin: `sha256-${"A".repeat(43)}`,
      deviceId: "66666666-6666-4666-8666-666666666666",
    },
  });
