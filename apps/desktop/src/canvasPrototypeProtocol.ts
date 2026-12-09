/** The argument the desktop executable is started with to run as the prototype host. */
export const CANVAS_PROTOTYPE_HOST_SWITCH = "--octant-canvas-prototype-host";

/**
 * The argument that names the hosts a connector app's page may reach, given
 * only to a prototype host started for such a page:
 * `--octant-canvas-prototype-routes=api.example.com,cdn.example.com`. A host
 * started without it has no route at all.
 */
export const CANVAS_PROTOTYPE_ROUTES_SWITCH = "--octant-canvas-prototype-routes";

/** The most hosts one app's page may reach; the server keeps at most 32 domains a list. */
export const MAX_CONNECTOR_APP_HOSTS = 32;

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Whether a name is one the prototype host may open a route to: a plain
 * lowercase DNS name with at least two labels and no wildcard, port, scheme,
 * or IP literal. `localhost` and `.localhost` names would reach this machine,
 * and `.invalid` is the name the host reads back as having no route, so
 * neither is ever a route.
 */
function isRoutableHost(name: string): boolean {
  if (name.length === 0 || name.length > 253) return false;
  const labels = name.split(".");
  if (labels.length < 2 || !labels.every((label) => LABEL.test(label))) return false;
  const last = labels.at(-1) ?? "";
  // A last label of digits alone is an address, not a name.
  if (!/[a-z]/.test(last)) return false;
  return last !== "localhost" && last !== "invalid";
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

/** The routes argument for a host started for these hosts, or none for a host with no route. */
export function canvasPrototypeRoutesArguments(
  hosts: ReadonlyArray<string>,
): ReadonlyArray<string> {
  return hosts.length === 0 ? [] : [`${CANVAS_PROTOTYPE_ROUTES_SWITCH}=${hosts.join(",")}`];
}

/**
 * The hosts a prototype host was started to route, read from its arguments:
 * none without the routes argument, and `undefined` for a routes argument that
 * repeats, names nothing, or names a host Octant would not route, so the host
 * refuses to start rather than guess.
 */
export function canvasPrototypeRoutesFromArguments(
  argv: ReadonlyArray<string>,
): ReadonlyArray<string> | undefined {
  const prefix = `${CANVAS_PROTOTYPE_ROUTES_SWITCH}=`;
  const given = argv.filter(
    (entry) => entry === CANVAS_PROTOTYPE_ROUTES_SWITCH || entry.startsWith(prefix),
  );
  if (given.length === 0) return [];
  const [only] = given;
  if (given.length !== 1 || only === undefined || !only.startsWith(prefix)) return undefined;
  const hosts = admittedConnectorAppHosts(only.slice(prefix.length).split(","));
  return hosts === undefined || hosts.length === 0 ? undefined : hosts;
}
