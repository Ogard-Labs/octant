import { homedir } from "node:os";
import { HostRuntimePathError } from "@octant/host-runtime/paths";

/** Only suggest a command distributed for this product and platform. */
export function startupTriageHint(
  command: "octant" | "octant-nightly" | undefined,
  platform: NodeJS.Platform = process.platform,
): string {
  if (!command || (platform !== "darwin" && !(platform === "linux" && command === "octant")))
    return "";
  return (
    "For a read-only brief, run " +
    command +
    " diagnostics triage in a terminal with the Octant CLI. Nothing is sent."
  );
}

/**
 * Where a path stands under the home folder ("" for the home folder itself),
 * or undefined where it is elsewhere or the platform has no `~`.
 */
function homeRelative(path: string, platform: NodeJS.Platform, home: string): string | undefined {
  if (platform === "win32" || home === "" || home === "/") return undefined;
  const base = home.endsWith("/") ? home.slice(0, -1) : home;
  if (path === base) return "";
  return path.startsWith(`${base}/`) ? path.slice(base.length + 1) : undefined;
}

/**
 * A path in the running text, written from `~` where it is in the home folder:
 * the whole absolute path filled the window's first lines.
 */
function readablePath(path: string, platform: NodeJS.Platform, home: string): string {
  const relative = homeRelative(path, platform, home);
  return relative === undefined ? path : relative === "" ? "~" : `~/${relative}`;
}

/**
 * Why Octant did not start, in words a person can act on. Every path refusal
 * names the folder and what to change; until 2026-11-29 a data folder made
 * with default permissions read "Octant host path validation failed
 * (unsafe-mode)" with only Quit.
 */
export function formatDesktopStartupFailure(
  error: unknown,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): string {
  if (error instanceof HostRuntimePathError) {
    const folder =
      error.path === undefined ? "Octant's data folder" : readablePath(error.path, platform, home);
    const computer = platform === "darwin" ? "this Mac" : "this computer";
    switch (error.code) {
      case "unsafe-mode":
        // The shell command is not running text: the window folds it under
        // "Fix it by hand" (`desktopStartupFailureByHand`).
        return (
          `Octant keeps your data in ${folder} and starts only when that folder is yours ` +
          `alone. Its permissions are different now, so other accounts on ${computer} may be ` +
          `able to open it.`
        );
      case "unsafe-owner":
        return (
          `${folder} belongs to another account on ${computer}. Octant keeps your data only ` +
          `in a folder you own. Give the folder to your account, or move it aside so Octant ` +
          `makes a new one, then open Octant again.`
        );
      case "unsafe-symlink":
        return (
          `Octant refuses a data folder whose path goes through a symbolic link: ${folder}. ` +
          `Point OCTANT_DATA_DIR at the real folder, or move the data to a path without ` +
          `links, then open Octant again.`
        );
      case "data-folder-unavailable":
        return (
          `Octant keeps your data in ${folder}, which is not available now. If it is on ` +
          `another disk, connect that disk and open Octant again. Octant does not make an ` +
          `empty folder in its place, so nothing there is lost.`
        );
      case "data-location-unreadable":
        return (
          `Octant could not read where its data folder is from ${folder}. Restore the file, ` +
          `or remove it to open Octant on its usual data folder, then open Octant again.`
        );
      default:
        return `Octant could not use ${folder}. ${error.message}`;
    }
  }
  if (error instanceof Error) return error.message;
  return "Octant could not start its local server.";
}

/** A fix the person can make themselves: a sentence, then the command to type. */
export interface StartupFailureByHand {
  readonly text: string;
  readonly command: string;
}

const shellQuoted = (path: string): string => `'${path.replaceAll("'", "'\\''")}'`;

/**
 * The manual fix for a refusal that has one, which the window folds above its
 * buttons; undefined where the message already says what to do. The command
 * writes the folder from `~` as the message does (the `~/` left outside the
 * quotes, so the shell still expands it): one folder written two ways a few
 * lines apart read as two folders.
 */
export function desktopStartupFailureByHand(
  error: unknown,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
): StartupFailureByHand | undefined {
  if (!(error instanceof HostRuntimePathError)) return undefined;
  if (error.code !== "unsafe-mode" || error.path === undefined) return undefined;
  const relative = homeRelative(error.path, platform, home);
  const folder =
    relative === undefined
      ? shellQuoted(error.path)
      : relative === ""
        ? "~"
        : `~/${shellQuoted(relative)}`;
  return {
    text: "Run this in Terminal, then open Octant again:",
    command: `chmod 700 ${folder}`,
  };
}
