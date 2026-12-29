import {
  CONNECTOR_APP_BRIDGE_CHANNEL,
  CONNECTOR_APP_CONTEXT_ID,
  CONNECTOR_APP_CALL_PAYLOAD_MAX_BYTES,
  CONNECTOR_APP_CALLS_IN_FLIGHT_MAX,
  CONNECTOR_APP_FILE_MAX_BYTES,
  CONNECTOR_APP_RESULT_PAYLOAD_MAX_BYTES,
  decodeConnectorAppPageRequest,
  type ConnectorAppPermission,
  type ConnectorAppHostAsk,
  type ConnectorAppHostOutcome,
  type ConnectorAppPageRequest,
  type ConnectorAppRunOutcome,
  type ConnectorAppSavedFile,
  type ConnectorAppToolCallOutcome,
  type ConnectorAppToolCallRefusal,
} from "@octant/contracts/connector-apps";
import { RemoteConnectionError, remoteRefusalCopy } from "./remoteConnection";

/*
 * The surface's side of a connector app's tool calls, shared by the browser,
 * the desktop app and the phone. Every message is only the page's claim: a
 * call is read only from a page run from a connector-app ticket, bounded, and
 * answered at most once; what the call may do is the host's decision.
 */

export type ConnectorAppLoadFailure =
  | Extract<ConnectorAppRunOutcome, { kind: "unavailable" }>
  | { readonly kind: "disconnected"; readonly reason: string };

/** Only transport failures and temporary HTTP errors offer another read.
 * The browser throws a CanvasClientFailure and the phone has the Response. */
export function connectorAppLoadFailure(error: unknown): ConnectorAppLoadFailure {
  if (error instanceof RemoteConnectionError) {
    const refusal = remoteRefusalCopy(error);
    if (refusal) return { kind: "unavailable", reason: refusal };
    if (error.category !== "unavailable") {
      return {
        kind: "unavailable",
        reason: "Check the connection to this computer before opening the app.",
      };
    }
  }
  const status =
    typeof error === "object" && error !== null && "status" in error ? error.status : undefined;
  if (
    typeof status === "number" &&
    status > 0 &&
    status < 500 &&
    status !== 408 &&
    status !== 429
  ) {
    return { kind: "unavailable", reason: "This computer could not open the app." };
  }
  return { kind: "disconnected", reason: "Octant could not reach the computer for this app." };
}

/** One tool call an app's page asked for, as the host is asked it. */
export interface ConnectorAppToolCall {
  readonly id: number;
  readonly name: string;
  readonly inputJson: string;
}

/** A tool call, or one of the app's other requests. */
export type ConnectorAppCall =
  | ConnectorAppToolCall
  | { readonly id: number; readonly request: ConnectorAppPageRequest };

const encoder = new TextEncoder();

/** Reuse the ticket's reply path to notify the live page without reloading it. */
export function connectorAppDisplayContext(fullScreen: boolean, theme: "light" | "dark") {
  return {
    channel: CONNECTOR_APP_BRIDGE_CHANNEL,
    type: "app-result",
    id: CONNECTOR_APP_CONTEXT_ID,
    payload: JSON.stringify({ displayMode: fullScreen ? "fullscreen" : "inline", theme }),
  } as const;
}

/** The `app-call` a page posted, or `undefined` for a forged, oversized or other message. */
export function readConnectorAppCall(data: unknown): ConnectorAppCall | undefined {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return undefined;
  const message = data as Readonly<Record<string, unknown>>;
  if (message.channel !== CONNECTOR_APP_BRIDGE_CHANNEL || message.type !== "app-call") {
    return undefined;
  }
  const { id, payload } = message;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= CONNECTOR_APP_CONTEXT_ID)
    return undefined;
  if (typeof payload !== "string") return undefined;
  if (encoder.encode(payload).byteLength > CONNECTOR_APP_CALL_PAYLOAD_MAX_BYTES) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
  if ("request" in parsed) {
    try {
      return { id, request: decodeConnectorAppPageRequest(parsed.request) };
    } catch {
      return undefined;
    }
  }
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

/** What a surface grants itself and asks its host, for one running app. */
export interface ConnectorAppSurface {
  readonly tool: (
    call: ConnectorAppToolCall,
    signal: AbortSignal,
  ) => Promise<ConnectorAppToolCallOutcome>;
  readonly host: (
    ask: ConnectorAppHostAsk,
    signal: AbortSignal,
  ) => Promise<ConnectorAppHostOutcome>;
  /** The phone also waits for explicit consent. Closing the page withdraws the request. */
  readonly openLink: (url: string, signal: AbortSignal) => boolean | Promise<boolean>;
  /** Sets the display mode the surface allows now, and says which it is. */
  readonly displayMode: (mode: "inline" | "fullscreen" | "pip") => "inline" | "fullscreen";
  /** Hands files the person allowed to the platform's own save. */
  readonly save: (files: ReadonlyArray<ConnectorAppSavedFile>) => Promise<boolean>;
}

const result = (value: unknown): ConnectorAppToolCallOutcome => ({
  kind: "result",
  resultJson: JSON.stringify(value),
  isError: false,
});
const refusal = (reason: ConnectorAppToolCallRefusal): ConnectorAppToolCallOutcome => ({
  kind: "refused",
  reason,
});

function webAddress(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      parsed.username === "" &&
      parsed.password === ""
      ? parsed.href
      : undefined;
  } catch {
    return undefined;
  }
}

/** Bytes a base64 text holds, read without decoding it. */
function base64Bytes(text: string): number {
  const padding = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
  return Math.floor((text.length * 3) / 4) - padding;
}

/**
 * Answers each of an app page's calls on one surface: a tool call and the
 * host's requests go to the host, which checks and asks; a link and full
 * screen are the surface's own; files come back from the host only once the
 * person allowed them, and each is checked against the bound before it is saved.
 */
export function answerConnectorAppCalls(
  surface: ConnectorAppSurface,
): (call: ConnectorAppCall, signal: AbortSignal) => Promise<ConnectorAppToolCallOutcome> {
  return async (call, signal) => {
    if (signal.aborted) return refusal("not-now");
    if (!("request" in call)) return surface.tool(call, signal);
    const { request } = call;
    if (request.kind === "open-link") {
      const url = webAddress(request.url);
      if (url === undefined) return refusal("input-invalid");
      return (await surface.openLink(url, signal)) ? result({}) : refusal("not-now");
    }
    if (request.kind === "display-mode") return result({ mode: surface.displayMode(request.mode) });
    const outcome = await surface.host(request, signal);
    if (signal.aborted) return refusal("not-now");
    if (outcome.kind !== "files") return outcome;
    if (request.kind !== "save-files") return refusal("failed");
    if (outcome.files.some((file) => base64Bytes(file.base64) > CONNECTOR_APP_FILE_MAX_BYTES)) {
      return refusal("too-large");
    }
    return (await surface.save(outcome.files).catch(() => false)) ? result({}) : refusal("failed");
  };
}

/**
 * The trusted document in a paired phone's private WebView. The app arrives
 * over the device transport with its own policy already ahead of any markup.
 * Keep it in an opaque frame and relay only calls from that frame and replies
 * from the native view. Android can label every frame with the same URL. A
 * per-mount relay id remains in the outer document and is attached only to
 * native-bound messages. No device address, credential or ticket is embedded.
 */
export function connectorAppPairedShell(
  html: string,
  permissions: readonly ConnectorAppPermission[],
  relayId: string,
): string {
  const allow = (["camera", "microphone", "geolocation", "clipboardWrite"] as const)
    .map((permission) => {
      const name = permission === "clipboardWrite" ? "clipboard-write" : permission;
      return `${name} ${permissions.includes(permission) ? "'src'" : "'none'"}`;
    })
    .join("; ");
  const source = JSON.stringify(html).replaceAll("<", "\\u003c");
  return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>html,body,iframe{margin:0;width:100%;height:100%;display:block;border:0;overflow:hidden}</style></head>
<body><script>
(function(){
  "use strict";
  var channel = ${JSON.stringify(CONNECTOR_APP_BRIDGE_CHANNEL)};
  var relayId = ${JSON.stringify(relayId).replaceAll("<", "\\u003c")};
  var frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts allow-forms");
  frame.setAttribute("allow", ${JSON.stringify(allow)});
  frame.referrerPolicy = "no-referrer";
  var loaded = false;
  var stopped = false;
  function send(value) {
    value.relayId = relayId;
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(value));
  }
  frame.addEventListener("load", function () {
    if (loaded) {
      stopped = true;
      frame.remove();
      send({channel:channel, type:"app-left"});
    }
    loaded = true;
  });
  window.addEventListener("message", function(event) {
    var data = event.data;
    if (stopped || !data || data.channel !== channel || typeof data.payload !== "string" || !Number.isSafeInteger(data.id)) return;
    if (event.source === frame.contentWindow && event.origin === "null" && data.type === "app-call" && data.payload.length <= ${CONNECTOR_APP_CALL_PAYLOAD_MAX_BYTES}) {
      send({channel:channel, type:"app-call", id:data.id, payload:data.payload});
    } else if (event.source === null && data.type === "app-result") {
      frame.contentWindow.postMessage({channel:channel, type:"app-result", id:data.id, payload:data.payload}, "*");
    }
  });
  frame.srcdoc = ${source};
  document.body.appendChild(frame);
})();
</script></body></html>`;
}
