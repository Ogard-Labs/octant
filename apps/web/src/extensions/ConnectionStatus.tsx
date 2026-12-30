import type {
  McpServerConnection,
  McpServerConnectionState,
} from "@octant/contracts/extension-rpc";
import type { StatusTone } from "@octant/theme/status-presentation";
import { useSettingsDisplay } from "../privacy/displayMask";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";

/** The one word for how a server is connecting, the same wherever it is said. */
export const CONNECTION_LABEL: Record<McpServerConnectionState, string> = {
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
      <OctantStatusChip tone={TONE[state]}>{CONNECTION_LABEL[state]}</OctantStatusChip>
      {reason !== undefined && connectionNeedsAttention(state) ? (
        <span className="connection-status__reason">{display.text(reason, "host")}</span>
      ) : null}
    </span>
  );
}
