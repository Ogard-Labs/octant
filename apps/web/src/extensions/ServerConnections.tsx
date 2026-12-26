import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type {
  McpServerConnection,
  McpServerConnectionState,
} from "@octant/contracts/extension-rpc";
import { useState, type ReactNode } from "react";
import { useHostNames, useSettingsDisplay } from "../privacy/displayMask";
import {
  SettingsAddRow,
  SettingsEmptyRow,
  SettingsSection,
  SettingsSkeletonRows,
} from "../settings/primitives";
import { OctantAlert } from "../ui/base/OctantAlert";
import type { StatusTone } from "@octant/theme/status-presentation";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import { OctantButton } from "../ui/base/OctantButton";
import { McpServerSignInControl } from "./McpServerSignInControl";
import { interfaceLocale } from "../theme/interfaceLocale";

const LABEL: Record<McpServerConnectionState, string> = {
  connected: "Connected",
  connecting: "Connecting",
  ready: "Ready",
  "needs-sign-in": "Needs sign-in",
  failed: "Not connecting",
  off: "Off",
  blocked: "Blocked",
};

const TONE: Record<McpServerConnectionState, StatusTone> = {
  connected: "positive",
  connecting: "progress",
  ready: "neutral",
  "needs-sign-in": "held",
  failed: "negative",
  off: "neutral",
  blocked: "neutral",
};

const TRANSPORT: Record<McpServerConnection["transport"], string> = {
  "streamable-http": "Hosted",
  stdio: "Runs on this computer",
  unknown: "Unknown transport",
};

/** Whether the row is a server the person has to act on before it works. */
export function connectionNeedsAttention(state: McpServerConnectionState): boolean {
  return state === "needs-sign-in" || state === "failed" || state === "blocked";
}

/** The state word, and for a server that is not working, the host's reason beside it. */
export function ConnectionStatus(props: {
  readonly connection: Pick<McpServerConnection, "state" | "reason">;
}) {
  const { state, reason } = props.connection;
  const display = useSettingsDisplay();
  return (
    <span className="connection-status" data-state={state}>
      <OctantStatusChip tone={TONE[state]}>{LABEL[state]}</OctantStatusChip>
      {reason !== undefined && connectionNeedsAttention(state) ? (
        <span className="connection-status__reason">{display.text(reason, "host")}</span>
      ) : null}
    </span>
  );
}

function checkedLabel(checkedAt: string | undefined): string | undefined {
  if (checkedAt === undefined) return undefined;
  const at = new Date(checkedAt);
  return `Last checked ${at.toLocaleString(interfaceLocale, { dateStyle: "medium", timeStyle: "short" })}`;
}

export function serverKey(server: Pick<McpServerConnection, "extensionId" | "componentId">) {
  return `${server.extensionId}:${server.componentId}`;
}

export interface ServerConnectionsProps {
  readonly serverName?: ReturnType<typeof useHostNames>;
  readonly servers: ReadonlyArray<McpServerConnection> | undefined;
  readonly client: Pick<ExtensionClient, "mcpServerSignIn" | "reconnectMcpServer">;
  /** Whether this is the Octant window on the host: only it may sign in or reconnect. */
  readonly localHost: boolean;
  readonly disabled: boolean;
  /** The first read has not answered: the list shows its shape, not a failure. */
  readonly loading?: boolean;
  readonly manageConnector?: (server: McpServerConnection) => (() => void) | undefined;
  /** Adds an MCP server: at the end of the empty line, or as the list's last row. */
  readonly addServer?: ReactNode;
  /** Told after a Reconnect or a sign-in change, so the listing is read again. */
  readonly onChanged: () => void;
}

/**
 * Every installed MCP server and connector with how it is connecting. A row
 * that needs a sign-in offers it; a row whose connection failed offers
 * Reconnect, which drops the failed connection so the next task connects
 * fresh. The listing comes from what the host retained, never a probe.
 */
export function ServerConnections(props: ServerConnectionsProps) {
  const display = useSettingsDisplay();
  const [busy, setBusy] = useState<string>();
  const [refusal, setRefusal] = useState<string>();
  const servers = props.servers ?? [];
  const localName = useHostNames(props.serverName ? [] : servers.map(serverKey), "Server");
  const serverName = props.serverName ?? localName;

  const reconnect = async (server: McpServerConnection) => {
    setBusy(serverKey(server));
    setRefusal(undefined);
    try {
      const result = await props.client.reconnectMcpServer({
        extensionId: String(server.extensionId),
        componentId: String(server.componentId),
      });
      if (result.kind === "refused") setRefusal(result.message);
    } catch {
      setRefusal("Reconnect did not reach this computer. Try again.");
    } finally {
      setBusy(undefined);
      props.onChanged();
    }
  };

  return (
    <SettingsSection
      className="extensions-settings__section"
      {...(servers.some((server) => server.state === "failed")
        ? {
            description:
              "Reconnect drops a failed connection, and the next thread that uses the server connects again. A call that failed is not sent again.",
          }
        : {})}
      title="Server connections"
    >
      <div className="extensions-settings__body">
        {props.loading === true ? (
          <SettingsSkeletonRows label="Reading server connections…" rows={3} />
        ) : props.servers === undefined ? (
          <SettingsEmptyRow {...(props.addServer === undefined ? {} : { action: props.addServer })}>
            Server connections could not be read.
          </SettingsEmptyRow>
        ) : servers.length === 0 ? (
          <SettingsEmptyRow {...(props.addServer === undefined ? {} : { action: props.addServer })}>
            No MCP servers or connectors are installed.
          </SettingsEmptyRow>
        ) : (
          <ul aria-label="Server connections" className="connectors">
            {servers.map((server) => {
              const key = serverKey(server);
              const name = serverName(key, server.serverName);
              const checked = checkedLabel(server.checkedAt);
              const manage = props.manageConnector?.(server);
              return (
                <li className="connectors__row" data-state={server.state} key={key}>
                  <span className="connectors__text">
                    <span className="connectors__name">
                      {display.enabled || server.serverName === server.packageName
                        ? name
                        : `${server.packageName} · ${name}`}
                    </span>
                    <span className="connectors__detail">
                      {TRANSPORT[server.transport]}
                      {checked === undefined ? "" : ` · ${checked}`}
                    </span>
                    <ConnectionStatus connection={server} />
                  </span>
                  {manage !== undefined ? (
                    <span className="connectors__actions">
                      <OctantButton
                        aria-label={`Manage ${name}`}
                        disabled={props.disabled}
                        onClick={manage}
                        size="sm"
                        type="button"
                        variant="outline"
                      >
                        Manage
                      </OctantButton>
                    </span>
                  ) : props.localHost ? (
                    <span className="connectors__actions">
                      {server.state === "needs-sign-in" ? (
                        <McpServerSignInControl
                          client={props.client}
                          componentId={String(server.componentId)}
                          disabled={props.disabled}
                          extensionId={String(server.extensionId)}
                          onChanged={props.onChanged}
                        />
                      ) : null}
                      {server.state === "failed" ? (
                        <OctantButton
                          aria-label={`Reconnect ${name}`}
                          disabled={props.disabled || busy !== undefined}
                          onClick={() => void reconnect(server)}
                          size="sm"
                          variant="outline"
                        >
                          {busy === key ? "Reconnecting…" : "Reconnect"}
                        </OctantButton>
                      ) : null}
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {refusal === undefined ? null : (
          <OctantAlert className="provider-settings__alert" tone="warning">
            {display.enabled ? "Could not reconnect to this server." : refusal}
          </OctantAlert>
        )}
        {props.addServer === undefined || servers.length === 0 ? null : (
          <SettingsAddRow>{props.addServer}</SettingsAddRow>
        )}
      </div>
    </SettingsSection>
  );
}
