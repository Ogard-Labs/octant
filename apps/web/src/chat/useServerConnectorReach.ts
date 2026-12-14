import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type {
  ExtensionSnapshot,
  McpServerConnectionListing,
} from "@octant/contracts/extension-rpc";
import { useEffect, useState } from "react";
import { readSharedExtensionSnapshot } from "../shell/firstPartyPluginsEffective";

/**
 * Why a composer on a thread in a Project on a server shows a skill, plugin or
 * connector as unavailable. The host refuses the same selections at send; this
 * only says so before the person picks one.
 */
export const SERVER_THREAD_UNAVAILABLE_REASON = "runs on this computer, so not on a server";

/**
 * The same, as the `@` list's line for such a row. The list's rows are one
 * line, and at the narrowest composer the longer reason was cut off before it
 * said why.
 */
export const SERVER_THREAD_UNAVAILABLE_ROW = "Runs only on this computer";

/**
 * The MCP servers a thread in a Project on a server may use: those the host
 * reaches over an address. Anything else runs a program on this computer.
 */
export interface ServerConnectorReach {
  /** Composer references, `@package/component`, of servers reached over an address. */
  readonly hostedReferences: ReadonlySet<string>;
  readonly hosted: (packageId: string, componentId: string) => boolean;
}

export function serverConnectorReach(
  snapshot: Pick<ExtensionSnapshot, "packages">,
  listing: McpServerConnectionListing,
): ServerConnectorReach {
  const hostedKeys = new Set(
    listing.servers
      .filter((server) => server.transport === "streamable-http")
      .map((server) => `${String(server.packageId)}/${String(server.componentId)}`),
  );
  const hostedReferences = new Set(
    snapshot.packages.flatMap((packageState) => {
      const slug = packageState.slug;
      if (slug === undefined) return [];
      return packageState.components
        .filter((component) =>
          hostedKeys.has(`${String(packageState.packageId)}/${String(component.component.id)}`),
        )
        .map((component) => `@${slug}/${String(component.component.id)}`);
    }),
  );
  return {
    hostedReferences,
    hosted: (packageId, componentId) => hostedKeys.has(`${packageId}/${componentId}`),
  };
}

const NOTHING_HOSTED = serverConnectorReach({ packages: [] }, { servers: [] });

/**
 * Reads which MCP servers are reached over an address when the composer is on
 * a thread in a Project on a server; `undefined` anywhere else. Until the
 * host answers, nothing counts as reached over an address.
 */
export function useServerConnectorReach(
  client: ExtensionClient | undefined,
  onServer: boolean,
): ServerConnectorReach | undefined {
  const [reach, setReach] = useState<ServerConnectorReach>(NOTHING_HOSTED);
  useEffect(() => {
    if (client === undefined || !onServer) return;
    let current = true;
    void Promise.all([readSharedExtensionSnapshot(client), client.mcpServerConnections()])
      .then(([snapshot, listing]) => {
        if (current) setReach(serverConnectorReach(snapshot, listing));
      })
      .catch(() => {
        if (current) setReach(NOTHING_HOSTED);
      });
    return () => {
      current = false;
    };
  }, [client, onServer]);
  return onServer ? reach : undefined;
}
