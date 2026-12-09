// The launch bootstrap (`entry.ts`) reads the host switch and its routes
// argument before Electron is ready and must stay under the packaged bootstrap
// size cap, so these names and the routes argument's parser live in a module
// that imports nothing. `canvasPrototypeProtocol` pulls the network policy
// and, through it, the contracts package.

/** The argument the desktop executable is started with to run as the prototype host. */
export const CANVAS_PROTOTYPE_HOST_SWITCH = "--octant-canvas-prototype-host";

/**
 * The argument that names the hosts a connector app's page may reach, each
 * with the one address the app judged it to lead to, given only to a
 * prototype host started for such a page:
 * `--octant-canvas-prototype-routes=api.example.com=93.184.215.14,cdn.example.com=2606:4700::6810:84e5`.
 * A host started without it has no route at all.
 */
export const CANVAS_PROTOTYPE_ROUTES_SWITCH = "--octant-canvas-prototype-routes";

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

/** One declared host and the address the app pinned it to. */
export interface CanvasPrototypeRouteArgument {
  readonly host: string;
  readonly address: string;
}

/**
 * The routes named in a prototype host's arguments, by shape alone: none
 * without the routes argument, and `undefined` for a routes argument that
 * repeats, names nothing, names a host Octant would not route or one twice,
 * or pins a host to something that is not an IP literal. Whether each address
 * is public is judged by the host process, which can load the network policy;
 * the launch bootstrap cannot.
 */
export function canvasPrototypeRoutesArgument(
  argv: ReadonlyArray<string>,
): ReadonlyArray<CanvasPrototypeRouteArgument> | undefined {
  const prefix = `${CANVAS_PROTOTYPE_ROUTES_SWITCH}=`;
  const given = argv.filter(
    (entry) => entry === CANVAS_PROTOTYPE_ROUTES_SWITCH || entry.startsWith(prefix),
  );
  if (given.length === 0) return [];
  const [only] = given;
  if (given.length !== 1 || only === undefined || !only.startsWith(prefix)) return undefined;
  const routes: Array<CanvasPrototypeRouteArgument> = [];
  for (const entry of only.slice(prefix.length).split(",")) {
    const [host, address, ...rest] = entry.split("=");
    if (host === undefined || address === undefined || rest.length > 0) return undefined;
    if (!/^[0-9a-f:.]{2,45}$/.test(address)) return undefined;
    routes.push({ host, address });
  }
  const hosts = admittedConnectorAppHosts(routes.map((route) => route.host));
  if (hosts === undefined || hosts.length === 0 || hosts.length !== routes.length) return undefined;
  return [...routes].sort((a, b) => (a.host < b.host ? -1 : a.host > b.host ? 1 : 0));
}
