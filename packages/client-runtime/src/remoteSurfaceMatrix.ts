import { THREAD_REMOTE_ACTION, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  RemoteOwnDeviceMetadataV1,
  decodeHostAnswer,
  type DeviceAccessLevel,
} from "@octant/contracts";
import { authorizePrincipalAction } from "@octant/domain";
import { THREAD_SCOPE_LABELS } from "@octant/domain/thread-scope-labels";

/**
 * What the host says an authenticated session is. A session that acts as the
 * host's own person (a device that person paired) is let through every route
 * the host forwards; every other session is held to the remote action
 * catalogue. Read it from the host's own-device answer and never assume it:
 * the host decides each request from its own record whatever a client holds.
 */
export interface RemoteSessionStanding {
  readonly actsAsHostPerson: boolean;
  /**
   * The level the host's person chose for this device, when the host says;
   * it explains why a control is missing and grants nothing.
   */
  readonly accessLevel?: DeviceAccessLevel;
}

/**
 * A session the host has not said acts as its person, and one whose host
 * does not say. Failing closed narrows it to read-only reach: an unread or
 * unreachable answer never falls back to an editable level. An older host
 * that answers without a level is a different case — its session is
 * reported, not restricted.
 */
export const RESTRICTED_REMOTE_SESSION: RemoteSessionStanding = {
  actsAsHostPerson: false,
  accessLevel: "read-only",
};

/**
 * Ask the host what this session is. Anything but a plain yes reads as
 * restricted: an older host that does not say, a refusal, an answer that does
 * not decode, and a host that cannot be reached. A client then hides what a
 * person-paired device could have done, which the next read puts back.
 */
export async function readRemoteSessionStanding(transport: {
  readonly authenticatedFetch: (input: {
    readonly method: string;
    readonly path: string;
  }) => Promise<Response>;
}): Promise<RemoteSessionStanding> {
  return (await askRemoteSessionStanding(transport)).standing;
}

/**
 * The same, with whether the host answered at all. A host that could not be
 * reached is restricted like any other, and has said nothing of the session.
 */
export async function askRemoteSessionStanding(
  transport: Parameters<typeof readRemoteSessionStanding>[0],
): Promise<{ readonly answered: boolean; readonly standing: RemoteSessionStanding }> {
  let answered = false;
  try {
    const response = await transport.authenticatedFetch({
      method: "GET",
      path: "/api/remote/auth/device",
    });
    answered = response.status < 500;
    if (!response.ok) return { answered, standing: RESTRICTED_REMOTE_SESSION };
    const device = decodeHostAnswer(RemoteOwnDeviceMetadataV1)(await response.json());
    return {
      answered,
      standing: {
        actsAsHostPerson: device.actsAsHostPerson === true,
        ...(device.accessLevel === undefined ? {} : { accessLevel: device.accessLevel }),
      },
    };
  } catch {
    return { answered, standing: RESTRICTED_REMOTE_SESSION };
  }
}

export type RemoteShellSurfaceKind =
  | ThreadRoute
  | "preview"
  | "provider-models"
  | "settings-read"
  | "agent-revoke"
  | "shell-settings"
  | "design-systems"
  | "usage-ledger"
  | "file-event-routines"
  | "provider-discovery"
  | "server-projects"
  | "approvals"
  | "extension-install"
  | "provider-setup"
  | "provider-credentials"
  | "device-management"
  | "agent-access"
  | "diagnostics"
  | "listener-controls"
  | "host-controls";

export type RemoteShellSurfaceAvailability = "remote" | "local-host-only";

export interface RemoteShellSurfaceDescriptor {
  readonly id: RemoteShellSurfaceKind;
  readonly label: string;
  readonly description: string;
  readonly availability: RemoteShellSurfaceAvailability;
  readonly catalogAction: string;
  /**
   * Set where the host forwards none of the surface's routes to any device, a
   * person-paired one included: the desktop bridge and the secret stores sit
   * behind the private listener's local-only prefixes. Such a surface stays
   * unavailable to every session.
   */
  readonly keptOnHost?: true;
}

const REMOTE_SHELL_SURFACES: ReadonlyArray<RemoteShellSurfaceDescriptor> = [
  {
    id: THREAD_ROUTE.text,
    label: THREAD_SCOPE_LABELS[THREAD_ROUTE.text],
    description: "Send messages and read the Project overview remotely.",
    availability: "remote",
    catalogAction: THREAD_REMOTE_ACTION.sendText,
  },
  {
    id: THREAD_ROUTE.folder,
    label: THREAD_SCOPE_LABELS[THREAD_ROUTE.folder],
    description: "Use threads and the documents you have permission to edit remotely.",
    availability: "remote",
    catalogAction: THREAD_REMOTE_ACTION.updateDocument,
  },
  {
    id: THREAD_ROUTE.checkout,
    label: THREAD_SCOPE_LABELS[THREAD_ROUTE.checkout],
    description: "Plan turns and read thread details remotely.",
    availability: "remote",
    catalogAction: THREAD_REMOTE_ACTION.planCheckoutTurn,
  },
  {
    id: "preview",
    label: "Previews",
    description: "Open authorized previews from their Project or thread context.",
    availability: "remote",
    catalogAction: "preview.open-authorized",
  },
  {
    id: "provider-models",
    label: "Provider models",
    description: "List configured provider models without reading credentials.",
    availability: "remote",
    catalogAction: "provider.list-models",
  },
  {
    id: "settings-read",
    label: "Settings",
    description: "Read non-secret settings and tool configuration.",
    availability: "remote",
    catalogAction: "settings.read-non-secret",
  },
  {
    id: "agent-revoke",
    label: "Agent grants",
    description: "See outside agents' grants and revoke one, which only takes authority away.",
    availability: "remote",
    catalogAction: "agent-access.revoke",
  },
  {
    id: "shell-settings",
    label: "Shell settings",
    description: "Change the host's shell settings, a thread's Reply detail included.",
    availability: "local-host-only",
    // No catalogued action: the host opens the route only to a session that
    // acts as its person, so a restricted session reads it as unavailable.
    catalogAction: "shell.settings.replace",
  },
  {
    id: "design-systems",
    label: "Design systems",
    description: "List, read, create, and save a Project's design systems.",
    availability: "local-host-only",
    // No catalogued action, as for shell settings above.
    catalogAction: "project.design-system.write",
  },
  {
    id: "usage-ledger",
    label: "Usage history and reset",
    description: "Read the local provider usage history and reset or trim the usage ledger.",
    availability: "local-host-only",
    // No catalogued action, as for shell settings above.
    catalogAction: "usage.ledger.purge",
  },
  {
    id: "file-event-routines",
    label: "File and event routines",
    description:
      "Set up a routine that starts when a file arrives or a connected source reports an event.",
    availability: "local-host-only",
    // No catalogued action, as for shell settings above.
    catalogAction: "automation.source.configure",
  },
  {
    id: "provider-discovery",
    label: "Provider discovery",
    description: "Scan the host for installed provider commands and connect what the scan found.",
    availability: "local-host-only",
    // No catalogued action, as for shell settings above.
    catalogAction: "provider.discovery.scan",
  },
  {
    id: "server-projects",
    label: "Server Projects",
    description:
      "Bind, change, preview, and operate Projects on your registered servers and cloud machines.",
    availability: "local-host-only",
    // No catalogued action, as for shell settings above.
    catalogAction: "server.project.read",
  },
  {
    id: "approvals",
    label: "Approvals",
    description: "High-risk approvals require the local packaged host.",
    availability: "local-host-only",
    catalogAction: "desktop.issue-local-approval",
  },
  {
    id: "extension-install",
    label: "Extensions",
    description: "Install and trust extensions on the local host only.",
    availability: "local-host-only",
    catalogAction: "extension.install",
  },
  {
    id: "provider-setup",
    label: "Provider setup",
    description:
      "Add, change, and remove providers, install Claude Code, Codex or Google Antigravity, and start a provider sign-in.",
    availability: "local-host-only",
    catalogAction: "provider.oauth.begin",
  },
  {
    id: "provider-credentials",
    label: "Provider credentials",
    description: "Store, replace, and clear a provider key in the host's credential store.",
    availability: "local-host-only",
    catalogAction: "provider.credentials.write",
  },
  {
    id: "device-management",
    label: "Paired devices",
    description: "List, rename, and revoke paired devices, and approve a new device.",
    availability: "local-host-only",
    catalogAction: "desktop.approve-device",
  },
  {
    id: "agent-access",
    label: "Agent access",
    description: "Make and change outside agents' grants, issue connection codes and confirm keys.",
    availability: "local-host-only",
    catalogAction: "agent-access.manage",
  },
  {
    id: "diagnostics",
    label: "Diagnostics",
    description: "Save a diagnostics bundle, a failure report and read the journal's growth.",
    availability: "local-host-only",
    catalogAction: "diagnostics.export",
  },
  {
    id: "listener-controls",
    label: "Remote access",
    description: "Turn remote access on or off and choose its address and certificate.",
    availability: "local-host-only",
    catalogAction: "desktop.enable-listener",
    keptOnHost: true,
  },
  {
    id: "host-controls",
    label: "Host controls",
    description:
      "Stop and restart the host, its startup policy, backups, memory limits, and retention.",
    availability: "local-host-only",
    catalogAction: "host.service.stop",
  },
];

export function listRemoteShellSurfaces(): ReadonlyArray<RemoteShellSurfaceDescriptor> {
  return REMOTE_SHELL_SURFACES;
}

/**
 * A restricted session reaches what the catalogue calls remote work. A session
 * that acts as the host's person reaches every surface but the ones whose
 * routes the host forwards to no device: the host hands such a session each
 * forwarded route without asking the catalogue, so the catalogue's class says
 * nothing about it and the route boundary is the whole answer.
 */
export function remoteShellSurfaceAvailability(
  descriptor: RemoteShellSurfaceDescriptor,
  session: RemoteSessionStanding = RESTRICTED_REMOTE_SESSION,
): RemoteShellSurfaceAvailability {
  if (session.actsAsHostPerson) {
    return descriptor.keptOnHost === true ? "local-host-only" : "remote";
  }
  // The host's rule for a restricted session, narrowed to the catalogue's
  // reads for a device its person paired Read only.
  return authorizePrincipalAction({
    principalKind: "remote-device",
    action: descriptor.catalogAction,
    ...(session.accessLevel === undefined ? {} : { accessLevel: session.accessLevel }),
  }).kind === "allow"
    ? "remote"
    : "local-host-only";
}

export function listRemoteShellSurfacesByAvailability(
  availability: RemoteShellSurfaceAvailability,
  session: RemoteSessionStanding = RESTRICTED_REMOTE_SESSION,
): ReadonlyArray<RemoteShellSurfaceDescriptor> {
  return listRemoteShellSurfaces().filter(
    (surface) => remoteShellSurfaceAvailability(surface, session) === availability,
  );
}

/**
 * The surfaces one thread can be watched through from a companion client: the
 * conversation itself, and the running product behind it.
 */
export type RemoteThreadSurfaceKind =
  | "conversation"
  | "browser"
  | "terminal"
  | "simulator"
  | "android"
  | "desktop"
  | "canvas"
  | "preview";

/**
 * How far a paired device may go on a surface. `unavailable` is the answer
 * whenever the host would refuse even the read, so a client that trusts this
 * matrix never offers a view it cannot fill.
 */
export type RemoteThreadSurfaceReach = "unavailable" | "read-only" | "interactive";

export interface RemoteThreadSurfaceDescriptor {
  readonly id: RemoteThreadSurfaceKind;
  readonly label: string;
  /** What the surface shows, in the words the companion client puts on screen. */
  readonly description: string;
  /** The catalog action that reading this surface needs. */
  readonly observeAction: string;
  /**
   * The catalog action acting on this surface needs. Absent on a surface a
   * companion client only ever watches.
   */
  readonly interactAction?: string;
}

const REMOTE_THREAD_SURFACES: ReadonlyArray<RemoteThreadSurfaceDescriptor> = [
  {
    id: "conversation",
    label: "Conversation",
    description: "The thread's messages, and the composer that adds to them.",
    observeAction: "project.overview.read",
    interactAction: THREAD_REMOTE_ACTION.sendText,
  },
  {
    id: "browser",
    label: "Browser",
    description: "What the host's browser is showing, with taps landing in the page.",
    observeAction: "browser.observe",
    interactAction: "browser.interact",
  },
  {
    id: "terminal",
    label: "Terminal",
    description: "Output from the thread's terminals, read only.",
    observeAction: "terminal.read",
    interactAction: "terminal.write",
  },
  {
    id: "simulator",
    label: "Simulator",
    description: "View the Simulator and control it when the thread allows.",
    observeAction: "simulator.observe",
    interactAction: "simulator.operate",
  },
  {
    id: "android",
    label: "Android",
    description: "View the Android emulator and control it when the thread allows.",
    // Discovery and snapshot use POST /api/android/toolchain (simulator.operate),
    // so read-only devices cannot load the Android emulator view until a
    // read-only discovery path exists.
    observeAction: "simulator.operate",
    interactAction: "simulator.operate",
  },
  {
    id: "desktop",
    label: "Desktop",
    description: "The thread's disposable desktop: its live screen, lease controls, and input.",
    // Both overview and frame reads use code.desktop.operate on the host, so
    // read-only devices cannot open the Desktop view.
    observeAction: THREAD_REMOTE_ACTION.operateDesktop,
    interactAction: THREAD_REMOTE_ACTION.operateDesktop,
  },
  {
    id: "canvas",
    label: "Artifact",
    description: "The thread's artifacts as the host last rendered them.",
    observeAction: "project.overview.read",
  },
  {
    id: "preview",
    label: "Preview",
    description: "An authorized file preview from the thread's own context.",
    observeAction: "preview.open-authorized",
  },
];

export function listRemoteThreadSurfaces(): ReadonlyArray<RemoteThreadSurfaceDescriptor> {
  return REMOTE_THREAD_SURFACES;
}

/**
 * Reach is derived from the catalog rather than declared, so a surface whose
 * action is reclassified — or was never in the catalog at all — loses reach
 * here without anyone remembering to update this table.
 */
export function remoteThreadSurfaceReach(
  descriptor: RemoteThreadSurfaceDescriptor,
  session: RemoteSessionStanding = RESTRICTED_REMOTE_SESSION,
): RemoteThreadSurfaceReach {
  // The host's own rule for the two kinds of session: a person-paired device
  // also passes the actions the catalogue keeps for the host's person, and a
  // device its person paired Read only only watches.
  const allowed = (action: string) =>
    authorizePrincipalAction({
      principalKind: session.actsAsHostPerson ? "person-paired-device" : "remote-device",
      action,
      ...(session.accessLevel === undefined ? {} : { accessLevel: session.accessLevel }),
    }).kind === "allow";
  if (!allowed(descriptor.observeAction)) return "unavailable";
  if (descriptor.interactAction === undefined) return "read-only";
  return allowed(descriptor.interactAction) ? "interactive" : "read-only";
}

export function listRemoteThreadSurfacesByReach(
  reach: RemoteThreadSurfaceReach,
  session: RemoteSessionStanding = RESTRICTED_REMOTE_SESSION,
): ReadonlyArray<RemoteThreadSurfaceDescriptor> {
  return listRemoteThreadSurfaces().filter(
    (surface) => remoteThreadSurfaceReach(surface, session) === reach,
  );
}
