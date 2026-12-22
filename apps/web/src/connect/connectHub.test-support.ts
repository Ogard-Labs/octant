import type { ConnectHostCommand, ConnectHostStatus } from "@octant/contracts/octant-connect";
import type { HubAdministrationBridge } from "../shell/hostBridge";

export const CONNECT_ADDRESS = "https://octant.example.com";
export const THIS_ENTRY = "11111111-1111-4111-8111-111111111111";

type SignedIn = NonNullable<ConnectHostStatus["signedIn"]>;

export function signedInAs(change: Partial<SignedIn> = {}): SignedIn {
  return {
    address: CONNECT_ADDRESS,
    email: "ada@example.com",
    entryId: THIS_ENTRY,
    name: "Laptop",
    role: "desktop",
    contact: "idle",
    ...change,
  } as SignedIn;
}

export function connectStatus(change: Partial<ConnectHostStatus> = {}): ConnectHostStatus {
  return {
    listed: false,
    reachable: false,
    remoteAccess: "on",
    devices: [],
    profile: { kind: "off" },
    ...change,
  };
}

/**
 * This computer's host as the window's channel reaches it. `answer` decides
 * what a command leaves behind; the host's own rules have their own tests.
 */
export function connectHub(options: {
  readonly status: ConnectHostStatus;
  readonly answer?: (command: ConnectHostCommand, status: ConnectHostStatus) => unknown;
  readonly about?: Readonly<Record<string, unknown>>;
  readonly account?: () => unknown;
}) {
  let status = options.status;
  const commands: ConnectHostCommand[] = [];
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
        default:
          return { status: 404, body: undefined };
      }
    },
  };
  return { hub, commands, operations };
}
