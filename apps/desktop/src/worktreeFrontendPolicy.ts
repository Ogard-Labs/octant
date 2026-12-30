import { DESKTOP_IPC_CHANNELS as channels } from "./ipcChannels";
import { nightlyClientChannelClass } from "./nightlyClientChannels";

export const WORKTREE_SCHEME = "octant-worktree";

export function allowsWorktreeFrontend(input: {
  readonly packaged: boolean;
  readonly flavor: string;
  readonly role: string;
  readonly platform: string;
  readonly pairedClient: boolean;
}): boolean {
  return (
    input.packaged &&
    input.flavor === "nightly" &&
    input.role === "test-host" &&
    !input.pairedClient &&
    (input.platform === "darwin" || input.platform === "linux")
  );
}

export function isWorktreeOrigin(value: string): boolean {
  return /^octant-worktree:\/\/[0-9a-f]{48}$/u.test(value);
}

// Node's URL.origin is "null" for custom schemes, even when Chromium treats
// the scheme as standard. Compare the whole authority, including the port.
export function isWorktreePage(origin: string, value: string): boolean {
  if (!isWorktreeOrigin(origin)) return false;
  const parsed = URL.parse(value);
  return (
    parsed !== null &&
    parsed.pathname === "/" &&
    parsed.username === "" &&
    parsed.password === "" &&
    parsed.protocol + "//" + parsed.host === origin
  );
}

// A workspace has at most the client's channels. The client also gets to
// change its own updates and data, which must stay in the bundled UI here.
const bundledOnly = new Set<string>([
  channels.appUpdateState,
  channels.appUpdateCheck,
  channels.appUpdateDownload,
  channels.appUpdateInstall,
  channels.appUpdateAutomatic,
  channels.appUpdateRing,
  channels.computerUseCheckUpdates,
  channels.managedToolsCheckUpdates,
  channels.managedToolsConfigure,
  channels.nightlyDataState,
  channels.nightlyDataChoose,
  channels.nightlyDataRemove,
  channels.nightlyDataRelaunch,
  channels.nightlyDataImportPreview,
  channels.nightlyDataImport,
]);

export function worktreeIpcAllowed(channel: string): boolean {
  return (
    channel === channels.worktreeFrontendReady ||
    (nightlyClientChannelClass(channel) !== "octant-only" && !bundledOnly.has(channel))
  );
}

/** Applied to every invoke, before any handler can do work. The origin comes
 * from the main process's binding, never from the page or its argv. */
export function authorizeWorktreeIpc(input: {
  readonly channel: string;
  readonly origin: string | undefined;
  readonly retired: boolean;
  readonly senderFrame: { readonly url: string } | null;
  readonly mainFrame: { readonly url: string };
}): void {
  const allowed =
    input.origin === undefined
      ? input.channel !== channels.worktreeFrontendReady
      : input.senderFrame === input.mainFrame &&
        isWorktreePage(input.origin, input.senderFrame.url) &&
        worktreeIpcAllowed(input.channel);
  if (input.retired || !allowed)
    throw new Error("Octant rejected an unauthorized frontend request.");
}

/** Hold from the first native check through the final restart or page reload.
 * A second request cannot free a hold that a different request now owns. */
export function createFrontendMaintenanceGate(occupied: () => boolean) {
  let owner: symbol | undefined;
  return {
    held: () => owner !== undefined,
    acquire: () => {
      if (owner !== undefined || occupied()) return undefined;
      const token = Symbol();
      owner = token;
      return () => {
        if (owner === token) owner = undefined;
      };
    },
  };
}
