import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  listRemoteThreadSurfaces,
  remoteThreadSurfaceReach,
  type MobileInboxMode,
  type RemoteSessionStanding,
  type RemoteThreadSurfaceKind,
  type RemoteThreadSurfaceReach,
} from "@octant/client-runtime";
import { t } from "../language/translate";

/**
 * The surfaces this device can actually fill. A surface the host would allow but
 * the phone has no view for is not offered: an empty tab reads as a broken
 * feature, not as an honest boundary.
 */
const RENDERABLE_SURFACES: ReadonlyArray<RemoteThreadSurfaceKind> = [
  "conversation",
  "browser",
  "simulator",
  "android",
  "desktop",
];

/**
 * Surfaces restricted to certain modes. Simulator and Android emulator belong
 * to checkout threads; Disposable Desktops belong to folder and checkout threads (Chat
 * never leases one).
 */
const SURFACE_MODES: Readonly<
  Partial<Record<RemoteThreadSurfaceKind, ReadonlyArray<MobileInboxMode>>>
> = {
  simulator: [THREAD_ROUTE.checkout],
  android: [THREAD_ROUTE.checkout],
  desktop: [THREAD_ROUTE.folder, THREAD_ROUTE.checkout],
};

export interface MobileThreadSurfaceOption {
  readonly id: RemoteThreadSurfaceKind;
  readonly label: string;
  readonly reach: RemoteThreadSurfaceReach;
}

/**
 * Which surfaces a thread offers on the phone, in the order they are shown.
 *
 * Reach comes from the shared remote surface matrix, which derives it from the
 * host's own least-authority catalog. A surface the catalog would refuse is
 * dropped here rather than shown and then denied, and a surface the catalog
 * allows only reading is still offered — watching is the point.
 */
export function listMobileThreadSurfaces(input: {
  readonly mode: MobileInboxMode;
  /** What the host said of this session; absent reads as restricted. */
  readonly session?: RemoteSessionStanding;
}): ReadonlyArray<MobileThreadSurfaceOption> {
  return listRemoteThreadSurfaces()
    .filter((surface) => RENDERABLE_SURFACES.includes(surface.id))
    .filter((surface) => {
      const allowed = SURFACE_MODES[surface.id];
      return allowed === undefined || allowed.includes(input.mode);
    })
    .map((surface) => ({
      id: surface.id,
      label: surface.id === "conversation" ? t("Thread") : surface.label,
      reach: remoteThreadSurfaceReach(surface, input.session),
    }))
    .filter((surface) => surface.reach !== "unavailable");
}

/**
 * What the user may do on the browser surface, said plainly. A companion client
 * that can tap must also say what it cannot do, so nobody waits for a keyboard
 * that is never coming.
 */
export function browserSurfaceReachNote(reach: RemoteThreadSurfaceReach): string {
  if (reach === "interactive") {
    return t("Tap to click in this page. Typing and opening new pages stay on the computer.");
  }
  if (reach === "read-only") return t("Watching only. Acting in this page stays on the computer.");
  return t("This host does not share its browser with paired devices.");
}

/** The line under a browser view, describing the picture rather than guessing at it. */
export function browserSurfaceStatusNote(input: {
  readonly status: "showing" | "waiting" | "idle" | "unavailable";
  readonly stale: boolean;
  readonly url?: string;
}): string {
  if (input.status === "unavailable") {
    return t("This host does not share its browser with paired devices.");
  }
  if (input.status === "idle") return t("No browser is running for this thread.");
  if (input.status === "waiting") return t("Waiting for the computer to capture this page.");
  const where = input.url ?? t("this page");
  return input.stale ? t`${where} · the computer has moved on since this picture` : where;
}

/**
 * Whether the phone's composer may add to the conversation. A device paired
 * Read only watches: the thread lists, but nothing it sends would land, so
 * the composer says so rather than taking a reply the host then refuses.
 */
export function conversationComposerAccess(surfaces: ReadonlyArray<MobileThreadSurfaceOption>): {
  readonly editable: boolean;
  readonly reason?: string;
} {
  const reach = surfaces.find((surface) => surface.id === "conversation")?.reach ?? "unavailable";
  if (reach === "interactive") return { editable: true };
  return {
    editable: false,
    reason: t("Watching only. Replying to this thread stays on the computer."),
  };
}
