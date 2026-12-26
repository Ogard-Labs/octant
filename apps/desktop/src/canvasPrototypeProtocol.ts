import { CanvasFrameTheme } from "@octant/contracts/canvas";
import { Option, Schema } from "effect";
import {
  canvasNetworkAddressRefusal,
  type CanvasNetworkReserved,
} from "@octant/domain/canvas-network-policy";
import { isPublicNetworkAddress } from "@octant/domain/network-address-policy";
import { parseNetworkAddress } from "@octant/domain/safe-network-policy";

import {
  CANVAS_PROTOTYPE_ROUTES_SWITCH,
  canvasPrototypeRoutesArgument,
} from "./canvasPrototypeSwitches";

export {
  admittedConnectorAppHosts,
  CANVAS_PROTOTYPE_HOST_SWITCH,
  CANVAS_PROTOTYPE_ROUTES_SWITCH,
  MAX_CONNECTOR_APP_HOSTS,
} from "./canvasPrototypeSwitches";

const decodeTheme = Schema.decodeUnknownOption(CanvasFrameTheme, { onExcessProperty: "error" });

/** The only workspace data the prototype's theme channel accepts. */
export function prototypeTheme(value: unknown): CanvasFrameTheme | undefined {
  return Option.getOrUndefined(decodeTheme(value));
}

/**
 * A declared host and the one address the app judged it to lead to. The
 * prototype host resolves the name to that address and to nothing else, so a
 * later answer from the name's DNS cannot move the page's route.
 */
export interface CanvasPrototypeRoute {
  readonly host: string;
  readonly address: string;
}

export type CanvasPrototypeHostPinning =
  | { readonly kind: "pinned"; readonly routes: ReadonlyArray<CanvasPrototypeRoute> }
  | {
      readonly kind: "refused";
      readonly host: string;
      readonly reason:
        | "unresolvable"
        | "private-address"
        | "octant-address"
        | "server-unresolvable";
    };

/** How long one declared host has to resolve before the app is refused. */
export const CONNECTOR_APP_HOST_LOOKUP_MS = 5_000;
/** How long the remote Octant server's name has to resolve before every app with declared hosts is refused. */
export const CONNECTOR_APP_SERVER_LOOKUP_MS = 3_000;

/**
 * Judges where a connector app's declared hosts lead, before any prototype
 * host is started for them, under the same address rule the Allow network
 * proxy applies (`canvasNetworkAddressRefusal`). Every answer of every name is
 * judged: one that leads to this machine, the local network, or any other
 * address the internet does not route refuses the whole set, as does a name
 * that does not resolve in time. A declared name such as
 * `127.0.0.1.nip.io`, or one whose DNS answers a private address, would
 * otherwise go direct to that address from the page. Each admitted host is
 * pinned to one judged address, an IPv4 one when the name has one.
 *
 * A remote Octant server the desktop reaches is reserved by its name and by
 * every address that name answers. When that name does not resolve in time
 * the judgement fails closed: with the server's addresses unknown, a declared
 * host leading to one of them could not be told apart.
 */
export async function pinConnectorAppHosts(
  hosts: ReadonlyArray<string>,
  port: {
    /** Every address the system resolver answers for a name. */
    readonly lookup: (host: string) => Promise<ReadonlyArray<string>>;
    readonly reserved: () => CanvasNetworkReserved;
    /** The remote Octant server's host (`remoteOctantServerHost`), when the desktop reaches one. */
    readonly server?: string | undefined;
    readonly timeoutMs?: number;
  },
): Promise<CanvasPrototypeHostPinning> {
  const timeoutMs = port.timeoutMs ?? CONNECTOR_APP_HOST_LOOKUP_MS;
  // Every answer a name gives within the bound, or none when it fails or runs out.
  const resolve = async (host: string, bound: number): Promise<ReadonlyArray<string>> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<ReadonlyArray<string>>((settle) => {
      timer = setTimeout(() => settle([]), bound);
    });
    try {
      return await Promise.race([port.lookup(host), expired]);
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  };
  const server = port.server;
  const [serverAddresses, answers] = await Promise.all([
    server === undefined
      ? Promise.resolve<ReadonlyArray<string>>([])
      : resolve(server, Math.min(timeoutMs, CONNECTOR_APP_SERVER_LOOKUP_MS)),
    Promise.all(hosts.map(async (host) => ({ host, addresses: await resolve(host, timeoutMs) }))),
  ]);
  if (server !== undefined && serverAddresses.length === 0) {
    return { kind: "refused", host: server, reason: "server-unresolvable" };
  }
  const machine = port.reserved();
  const reserved: CanvasNetworkReserved =
    server === undefined
      ? machine
      : {
          ...machine,
          addresses: [...machine.addresses, ...serverAddresses],
          hosts: [...machine.hosts, server],
        };
  const routes: Array<CanvasPrototypeRoute> = [];
  for (const { host, addresses } of answers) {
    if (reserved.hosts.some((name) => name.toLowerCase().replace(/\.$/, "") === host)) {
      return { kind: "refused", host, reason: "octant-address" };
    }
    if (addresses.length === 0) return { kind: "refused", host, reason: "unresolvable" };
    for (const address of addresses) {
      const reason = canvasNetworkAddressRefusal(address, reserved);
      if (reason !== undefined) return { kind: "refused", host, reason };
    }
    const parsed = addresses.map((address) => ({ address, parsed: parseNetworkAddress(address) }));
    const chosen = parsed.find((entry) => entry.parsed?.family === 4) ?? parsed[0];
    if (chosen?.parsed === undefined) return { kind: "refused", host, reason: "private-address" };
    routes.push({
      host,
      address:
        chosen.parsed.family === 4 ? chosen.parsed.bytes.join(".") : chosen.address.toLowerCase(),
    });
  }
  return { kind: "pinned", routes };
}

/**
 * The host of the Octant server the desktop reaches, when that server is not
 * on this machine: a name or public address the declared-host judgement
 * reserves, so an app's page never gets a direct route to it. A server on
 * this machine or the local network is already refused by its address.
 */
export function remoteOctantServerHost(serverUrl: string | undefined): string | undefined {
  if (serverUrl === undefined) return undefined;
  let hostname: string;
  try {
    hostname = new URL(serverUrl).hostname;
  } catch {
    return undefined;
  }
  const host = hostname
    .replace(/^\[|\]$/g, "")
    .toLowerCase()
    .replace(/\.$/, "");
  if (host === "" || host === "localhost" || host.endsWith(".localhost")) return undefined;
  if (parseNetworkAddress(host) !== undefined && !isPublicNetworkAddress(host)) return undefined;
  return host;
}

/** The routes argument for a host started for these routes, or none for a host with no route. */
export function canvasPrototypeRoutesArguments(
  routes: ReadonlyArray<CanvasPrototypeRoute>,
): ReadonlyArray<string> {
  return routes.length === 0
    ? []
    : [
        `${CANVAS_PROTOTYPE_ROUTES_SWITCH}=${routes.map((route) => `${route.host}=${route.address}`).join(",")}`,
      ];
}

/**
 * The routes a prototype host was started with, read from its arguments by
 * the same parser the launch bootstrap applies, and `undefined` when that
 * parser refuses them or any host is pinned to an address that is not public,
 * so the host refuses to start rather than guess. The address was judged in
 * the app; this process judges it again without the app's knowledge of its
 * own interfaces.
 */
export function canvasPrototypeRoutesFromArguments(
  argv: ReadonlyArray<string>,
): ReadonlyArray<CanvasPrototypeRoute> | undefined {
  const routes = canvasPrototypeRoutesArgument(argv);
  if (routes === undefined) return undefined;
  return routes.every((route) => isPublicNetworkAddress(route.address)) ? routes : undefined;
}
