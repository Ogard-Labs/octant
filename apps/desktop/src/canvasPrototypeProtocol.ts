import {
  canvasNetworkAddressRefusal,
  type CanvasNetworkReserved,
} from "@octant/domain/canvas-network-policy";
import { isPublicNetworkAddress } from "@octant/domain/network-address-policy";
import { parseNetworkAddress } from "@octant/domain/safe-network-policy";

import { CANVAS_PROTOTYPE_ROUTES_SWITCH } from "./canvasPrototypeSwitches";

export {
  CANVAS_PROTOTYPE_HOST_SWITCH,
  CANVAS_PROTOTYPE_ROUTES_SWITCH,
} from "./canvasPrototypeSwitches";

/** The most hosts one app's page may reach; the server refuses an app that declares more. */
export const MAX_CONNECTOR_APP_HOSTS = 32;

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Whether a name is one the prototype host may open a route to: a plain
 * lowercase DNS name with at least two labels and no wildcard, port, scheme,
 * or IP literal. `localhost` and `.localhost` names would reach this machine,
 * a `.local` name is answered by the local network's multicast DNS, and
 * `.invalid` is the name the host reads back as having no route, so none of
 * them is ever a route.
 */
function isRoutableHost(name: string): boolean {
  if (name.length === 0 || name.length > 253) return false;
  const labels = name.split(".");
  if (labels.length < 2 || !labels.every((label) => LABEL.test(label))) return false;
  const last = labels.at(-1) ?? "";
  // A last label of digits alone is an address, not a name.
  if (!/[a-z]/.test(last)) return false;
  return last !== "localhost" && last !== "local" && last !== "invalid";
}

/**
 * The hosts a connector app's page may reach, sorted and without repeats, or
 * `undefined` when the list is not one Octant would route: not a list of
 * strings, more than 32 hosts, or any name that is not a plain host name.
 * An empty list is a page with no route.
 */
export function admittedConnectorAppHosts(value: unknown): ReadonlyArray<string> | undefined {
  if (!Array.isArray(value)) return undefined;
  const hosts = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "string" || !isRoutableHost(entry)) return undefined;
    hosts.add(entry);
  }
  if (hosts.size > MAX_CONNECTOR_APP_HOSTS) return undefined;
  return [...hosts].sort();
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
      readonly reason: "unresolvable" | "private-address" | "octant-address";
    };

/** How long one declared host has to resolve before the app is refused. */
export const CONNECTOR_APP_HOST_LOOKUP_MS = 5_000;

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
 */
export async function pinConnectorAppHosts(
  hosts: ReadonlyArray<string>,
  port: {
    /** Every address the system resolver answers for a name. */
    readonly lookup: (host: string) => Promise<ReadonlyArray<string>>;
    readonly reserved: () => CanvasNetworkReserved;
    readonly timeoutMs?: number;
  },
): Promise<CanvasPrototypeHostPinning> {
  const timeoutMs = port.timeoutMs ?? CONNECTOR_APP_HOST_LOOKUP_MS;
  const answers = await Promise.all(
    hosts.map(async (host) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const expired = new Promise<ReadonlyArray<string>>((settle) => {
        timer = setTimeout(() => settle([]), timeoutMs);
      });
      try {
        return { host, addresses: await Promise.race([port.lookup(host), expired]) };
      } catch {
        return { host, addresses: [] };
      } finally {
        clearTimeout(timer);
      }
    }),
  );
  const reserved = port.reserved();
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

/** An address the host may be pinned to: a plain IPv4 or IPv6 literal the internet routes. */
function isPinnableAddress(address: string): boolean {
  return /^[0-9a-f:.]{2,45}$/.test(address) && isPublicNetworkAddress(address);
}

/**
 * The routes a prototype host was started with, read from its arguments: none
 * without the routes argument, and `undefined` for a routes argument that
 * repeats, names nothing, names a host Octant would not route or one twice,
 * or pins a host to an address that is not public, so the host refuses to
 * start rather than guess. The address was judged in the app; this process
 * judges it again without the app's knowledge of its own interfaces.
 */
export function canvasPrototypeRoutesFromArguments(
  argv: ReadonlyArray<string>,
): ReadonlyArray<CanvasPrototypeRoute> | undefined {
  const prefix = `${CANVAS_PROTOTYPE_ROUTES_SWITCH}=`;
  const given = argv.filter(
    (entry) => entry === CANVAS_PROTOTYPE_ROUTES_SWITCH || entry.startsWith(prefix),
  );
  if (given.length === 0) return [];
  const [only] = given;
  if (given.length !== 1 || only === undefined || !only.startsWith(prefix)) return undefined;
  const routes: Array<CanvasPrototypeRoute> = [];
  for (const entry of only.slice(prefix.length).split(",")) {
    const [host, address, ...rest] = entry.split("=");
    if (host === undefined || address === undefined || rest.length > 0) return undefined;
    if (!isPinnableAddress(address)) return undefined;
    routes.push({ host, address });
  }
  const hosts = admittedConnectorAppHosts(routes.map((route) => route.host));
  if (hosts === undefined || hosts.length === 0 || hosts.length !== routes.length) return undefined;
  return [...routes].sort((a, b) => (a.host < b.host ? -1 : a.host > b.host ? 1 : 0));
}
