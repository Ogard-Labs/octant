import { isAbsolute } from "node:path";
import { windowsNativePath } from "@octant/domain/windows-confinement-policy";

export interface HostJsRuntime {
  readonly kind: "bun" | "electron-node";
  readonly path: string;
}

/** What the server knows of the runtime it runs on. */
export interface HostJsRuntimeHost {
  readonly versions: Readonly<Record<string, string | undefined>>;
  readonly execPath: string;
  /** Electron's process type; absent when Electron runs as Node. */
  readonly type?: string | undefined;
}

/** The server runs on Bun in development and Electron in Node mode when packaged. */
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
