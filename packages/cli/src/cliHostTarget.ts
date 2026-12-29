import { isAbsolute, join, resolve } from "node:path";
import {
  DESKTOP_DATA_CHOICE_FILE,
  decodeDesktopDataChoice,
  desktopWindowStorageDirectory,
  nightlyOwnHostPlatform,
  readStoredDesktopDataChoice,
  resolveDesktopHostRole,
  type DesktopDataChoice,
  type DesktopIdentity,
} from "@octant/host-runtime";

/**
 * Which host this command-line tool talks to, decided once at startup.
 *
 * `octant` owns its host and may start it. `octant-nightly` attaches to the
 * host Nightly's Data choice names: Nightly's own host on its folder and port
 * (the default on macOS and Linux), or Octant's host on Octant's data, where
 * it never starts, stops or migrates a host.
 */
export type CliHostTarget =
  | {
      readonly kind: "own-host";
      readonly environment: Readonly<Record<string, string | undefined>>;
    }
  | {
      readonly kind: "octant-host";
      readonly environment: Readonly<Record<string, string | undefined>>;
    }
  | {
      readonly kind: "test-host";
      readonly environment: Readonly<Record<string, string | undefined>>;
      readonly serverPort: number;
    }
  | { readonly kind: "refused"; readonly message: string };

export interface CliHostLocation {
  readonly platform: NodeJS.Platform;
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Reads the stored Data choice; tests replace the file read. */
  readonly readDataChoice?: (
    windowStorageDirectory: string,
    platform: NodeJS.Platform,
  ) => DesktopDataChoice;
}

export function resolveCliHostTarget(
  identity: DesktopIdentity,
  location: CliHostLocation,
): CliHostTarget {
  if (identity.mayStartHost) return { kind: "own-host", environment: location.env };
  // An explicit data folder is the developer's own choice, as for `octant`;
  // the stored choice is not read and nothing about the folder is assumed.
  if (location.env.OCTANT_DATA_DIR !== undefined && location.env.OCTANT_DATA_DIR !== "")
    return { kind: "octant-host", environment: location.env };
  const readChoice = location.readDataChoice ?? readStoredDesktopDataChoice;
  const storage = desktopWindowStorageDirectory(identity, "", desktopAppDataDirectory(location));
  let choice: DesktopDataChoice;
  try {
    choice = readChoice(storage, location.platform);
  } catch {
    choice = decodeDesktopDataChoice(undefined, location.platform);
  }
  if (choice !== "test-data") return { kind: "octant-host", environment: location.env };
  // Settings shows the choice only where Nightly can run a host of its own, so
  // here the stored choice itself is what there is to change.
  if (!nightlyOwnHostPlatform(location.platform))
    return {
      kind: "refused",
      message: `${identity.productName}'s own data is available on macOS and Linux only. To use ${identity.commandName} with Octant, delete ${join(storage, DESKTOP_DATA_CHOICE_FILE)}.`,
    };
  const role = resolveDesktopHostRole(identity, choice, location);
  if (role.kind !== "test-host") return { kind: "octant-host", environment: location.env };
  const explicitPort = location.env.OCTANT_SERVER_PORT;
  const serverPort =
    explicitPort !== undefined && /^\d+$/.test(explicitPort)
      ? Number(explicitPort)
      : role.serverPort;
  return {
    kind: "test-host",
    serverPort,
    environment: {
      ...location.env,
      OCTANT_DATA_DIR: role.dataDirectory,
      OCTANT_SERVER_PORT: String(serverPort),
      // The desktop gives its own host this log folder, so reads find its log.
      OCTANT_LOGS_DIR: location.env.OCTANT_LOGS_DIR ?? ownHostLogsDirectory(identity, location),
    },
  };
}

/** The log folder the desktop gives Nightly's own host (`resolveHostOwningStartup`). */
function ownHostLogsDirectory(identity: DesktopIdentity, location: CliHostLocation): string {
  if (location.platform === "darwin")
    return join(location.home, "Library", "Logs", identity.productName);
  const xdg = location.env.XDG_STATE_HOME;
  const state =
    xdg !== undefined && xdg !== "" && xdg.trim() === xdg && isAbsolute(xdg)
      ? resolve(xdg)
      : join(location.home, ".local", "state");
  return join(state, "octant-nightly", "logs");
}

/** Electron's appData folder, where each desktop app keeps its window storage. */
export function desktopAppDataDirectory(location: {
  readonly platform: NodeJS.Platform;
  readonly home: string;
  readonly env: Readonly<Record<string, string | undefined>>;
}): string {
  if (location.platform === "darwin") return join(location.home, "Library", "Application Support");
  const xdg = location.env.XDG_CONFIG_HOME;
  return xdg !== undefined && xdg !== "" && isAbsolute(xdg)
    ? resolve(xdg)
    : join(location.home, ".config");
}

/** Why a command found no host, in the words of the host this tool attaches to. */
export function hostNotRunningMessage(identity: DesktopIdentity, target: CliHostTarget): string {
  if (target.kind === "test-host")
    return `${identity.productName}'s own host is not running. Open ${identity.productName} to start it; ${identity.commandName} never starts a host.`;
  return `Octant is not running on this host. Open Octant, or start its host with \`octant server start\`; ${identity.commandName} never starts a host on Octant's data.`;
}
