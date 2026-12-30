import { createBlockedToolsClient } from "@octant/client-runtime/blocked-tools-client";
import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { ProviderClient } from "@octant/client-runtime/provider-client";
import { useMemo } from "react";
import { McpServersSettings } from "../extensions/McpServersSettings";
import { providersRunningAsThemselves } from "../extensions/mcpServerList";
import { useProviderController } from "../providers/useProviderController";
import type { RemoteProductPort } from "./remoteProductClients";

/**
 * Settings › MCP servers over the session, for a device the host's own person
 * paired. Any other session reads the same page without its switches, so the
 * shell mounts `McpServersSettings` alone for it.
 */
export function RemoteMcpServers(props: {
  readonly client: ExtensionClient;
  readonly port: RemoteProductPort;
  readonly providerClient: ProviderClient;
  readonly onOpenClaudeAndCodex: () => void;
}) {
  const { port } = props;
  const blockedTools = useMemo(() => createBlockedToolsClient(port), [port]);
  const { instances } = useProviderController({ client: props.providerClient });
  const ownProviders = useMemo(() => providersRunningAsThemselves(instances), [instances]);
  return (
    <McpServersSettings
      blockedTools={blockedTools}
      client={props.client}
      onOpenClaudeAndCodex={props.onOpenClaudeAndCodex}
      ownProviders={ownProviders}
    />
  );
}
