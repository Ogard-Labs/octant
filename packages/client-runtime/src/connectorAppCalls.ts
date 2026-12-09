import {
  CONNECTOR_APP_BRIDGE_CHANNEL,
  CONNECTOR_APP_CALL_PAYLOAD_MAX_BYTES,
  CONNECTOR_APP_CALLS_IN_FLIGHT_MAX,
  CONNECTOR_APP_RESULT_PAYLOAD_MAX_BYTES,
  type ConnectorAppToolCallOutcome,
  type ConnectorAppToolCallRefusal,
} from "@octant/contracts/connector-apps";

/*
 * The surface's side of a connector app's tool calls, shared by the browser,
 * the desktop app and the phone. Every message is only the page's claim: a
 * call is read only from a page run from a connector-app ticket, bounded, and
 * answered at most once; what the call may do is the host's decision.
 */

/** One call an app's page asked for, as the host is asked it. */
export interface ConnectorAppCall {
  readonly id: number;
  readonly name: string;
  readonly inputJson: string;
}

const encoder = new TextEncoder();

/** The `app-call` a page posted, or `undefined` for a forged, oversized or other message. */
export function readConnectorAppCall(data: unknown): ConnectorAppCall | undefined {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return undefined;
  const message = data as Readonly<Record<string, unknown>>;
  if (message.channel !== CONNECTOR_APP_BRIDGE_CHANNEL || message.type !== "app-call") {
    return undefined;
  }
  const { id, payload } = message;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 0) return undefined;
  if (typeof payload !== "string") return undefined;
  if (encoder.encode(payload).byteLength > CONNECTOR_APP_CALL_PAYLOAD_MAX_BYTES) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
  const { name, arguments: args } = parsed as Readonly<Record<string, unknown>>;
  if (typeof name !== "string" || name.trim() === "" || name.length > 255) return undefined;
  if (args !== undefined && (typeof args !== "object" || args === null || Array.isArray(args))) {
    return undefined;
  }
  return { id, name, inputJson: JSON.stringify(args ?? {}) };
}

/**
 * The `app-result` payload for the host's answer: the tool's result as its
 * server sent it, or the refusal. A result over the bound is refused.
 */
export function connectorAppResultPayload(outcome: ConnectorAppToolCallOutcome): string {
  if (outcome.kind === "refused") return JSON.stringify({ refused: outcome.reason });
  const payload = `{"result":${outcome.resultJson},"isError":${String(outcome.isError)}}`;
  return encoder.encode(payload).byteLength > CONNECTOR_APP_RESULT_PAYLOAD_MAX_BYTES
    ? JSON.stringify({ refused: "result-too-large" })
    : payload;
}

/**
 * Relays one page's calls to the host: at most 16 wait at once and the next
 * is refused at once, a repeated id is ignored, and `close` (Stop, or the view
 * going away) withdraws every call still waiting, which withdraws its ask.
 */
export function relayConnectorAppCalls(options: {
  readonly ask: (
    call: ConnectorAppCall,
    signal: AbortSignal,
  ) => Promise<ConnectorAppToolCallOutcome>;
  readonly post: (id: number, payload: string) => void;
}): { readonly take: (data: unknown) => boolean; readonly close: () => void } {
  const waiting = new Map<number, AbortController>();
  let closed = false;
  const refuse = (id: number, reason: ConnectorAppToolCallRefusal) =>
    options.post(id, connectorAppResultPayload({ kind: "refused", reason }));
  return {
    take: (data) => {
      const call = readConnectorAppCall(data);
      if (call === undefined) return false;
      if (closed || waiting.has(call.id)) return true;
      if (waiting.size >= CONNECTOR_APP_CALLS_IN_FLIGHT_MAX) {
        refuse(call.id, "too-many-at-once");
        return true;
      }
      const controller = new AbortController();
      waiting.set(call.id, controller);
      void options
        .ask(call, controller.signal)
        .catch((): ConnectorAppToolCallOutcome => ({ kind: "refused", reason: "failed" }))
        .then((outcome) => {
          if (waiting.get(call.id) !== controller) return;
          waiting.delete(call.id);
          if (!closed) options.post(call.id, connectorAppResultPayload(outcome));
        });
      return true;
    },
    close: () => {
      closed = true;
      for (const controller of waiting.values()) controller.abort();
      waiting.clear();
    },
  };
}
