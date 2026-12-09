// The launch bootstrap (`entry.ts`) reads the host switch before Electron is
// ready and must stay under the packaged bootstrap size cap, so these names
// live in a module that imports nothing. `canvasPrototypeProtocol` pulls the
// network policy and, through it, the contracts package.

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
