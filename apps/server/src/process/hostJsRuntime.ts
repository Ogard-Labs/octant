import { isAbsolute } from "node:path";
import { windowsNativePath } from "@octant/domain/windows-confinement-policy";

/**
 * The JavaScript runtime running this host server. `bun` is the server's own
 * Bun in development; `electron-node` is the packaged app's Electron binary,
 * which runs as Node only with `ELECTRON_RUN_AS_NODE=1` in its environment.
 */
export type HostJsRuntimeKind = "bun" | "electron-node";

export interface HostJsRuntime {
  readonly kind: HostJsRuntimeKind;
  /** The runtime's absolute executable path. */
  readonly path: string;
}

/** What the server knows of the JavaScript runtime it runs on. */
export interface HostJsRuntimeHost {
  readonly versions: Readonly<Record<string, string | undefined>>;
  readonly execPath: string;
  /** Electron's process type; absent when Electron runs as Node. */
  readonly type?: string | undefined;
}

/**
 * Resolves the server's own JavaScript runtime executable: Bun in development,
 * or Electron running as Node in the packaged desktop app. Electron's main
 * process, plain Node, or relative paths return `undefined`.
 */
export function resolveHostJsRuntime(host: HostJsRuntimeHost): HostJsRuntime | undefined {
  if (!isAbsolute(host.execPath) && windowsNativePath(host.execPath) === undefined) {
    return undefined;
  }
  if (host.versions.bun !== undefined) return { kind: "bun", path: host.execPath };
  if (host.versions.electron !== undefined && host.type === undefined) {
    return { kind: "electron-node", path: host.execPath };
  }
  return undefined;
}
