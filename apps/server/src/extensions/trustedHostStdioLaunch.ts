import type { ExtensionPackageState } from "@octant/contracts/extensions";
import type { ExtensionPackageStore } from "./extensionPackageStore";
import type { UserAddedMcpServerStore } from "./userAddedMcpServers";

/**
 * Whether a server's command may start with the person's own `PATH`, outside
 * the extension sandbox. Only a server the person added by hand may, and never
 * under Strict. The host's own store of generated folders is the authority: the
 * installed package names its source as any package does, so its source kind
 * can neither grant this nor take it away.
 */
export function trustedHostStdioLaunchAllowed(input: {
  readonly launch: Parameters<ExtensionPackageStore["authorizeRuntimeLaunch"]>[0];
  readonly packages: ReadonlyArray<
    Pick<ExtensionPackageState, "extensionId" | "packageId" | "version" | "digest" | "source">
  >;
  readonly strict: (threadId: string | null) => boolean;
  readonly servers: Pick<UserAddedMcpServerStore, "addedByHand" | "allowNetwork">;
}): boolean {
  const { launch } = input;
  if (launch.sandbox?.kind !== "trusted-host-stdio") return false;
  const { threadId } = launch.sandbox.scope;
  if (input.strict(threadId === null ? null : String(threadId))) return false;
  const pkg = input.packages.find(
    (candidate) =>
      candidate.extensionId === launch.extensionId &&
      candidate.packageId === launch.packageId &&
      candidate.version === launch.version &&
      candidate.digest === launch.digest,
  );
  if (pkg === undefined || !("sourceRef" in pkg.source)) return false;
  const sourceRef = String(pkg.source.sourceRef);
  if (!input.servers.addedByHand(sourceRef)) return false;
  return !launch.sandbox.allowNetwork || input.servers.allowNetwork(sourceRef);
}
