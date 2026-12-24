import {
  answerConnectorAppCalls,
  type ConnectorAppSurface,
} from "@octant/client-runtime/connector-app-calls";
import {
  CONNECTOR_APP_BRIDGE_CHANNEL,
  CONNECTOR_APP_CALL_PAYLOAD_MAX_BYTES,
} from "@octant/contracts/connector-apps";

/*
 * The phone's message path to a connector app's page, and nothing else: the
 * page sends its tool calls as `app-call` text through the WebView's message
 * channel, and the phone answers each with an `app-result` dispatched into the
 * page. The device shell can also report the app leaving its frame.
 */

/** Room for the call's payload once it is escaped inside the message's own text. */
const MAX_MESSAGE_LENGTH = 2 * CONNECTOR_APP_CALL_PAYLOAD_MAX_BYTES + 1024;

/**
 * Android can report an opaque origin for the local shell or the top URL
 * for every frame. The per-document ID belongs only to the shell. A legacy
 * page still needs to match its exact ticket URL.
 */
export function readWebViewMessage(
  page: string | { readonly relayId: string },
  message: { readonly url: string; readonly data: string },
): unknown {
  if (typeof message.data !== "string" || message.data.length > MAX_MESSAGE_LENGTH)
    return undefined;
  if (typeof page === "string") {
    if (message.url !== page) return undefined;
  } else if (message.url !== "about:blank" && message.url !== "null") {
    return undefined;
  }
  try {
    const data: unknown = JSON.parse(message.data);
    if (typeof page === "string") return data;
    return data !== null &&
      typeof data === "object" &&
      "relayId" in data &&
      data.relayId === page.relayId
      ? data
      : undefined;
  } catch {
    return undefined;
  }
}

/** The device shell reports a second load instead of hosting the new page. */
export function appLeftFrame(message: unknown): boolean {
  return (
    message !== null &&
    typeof message === "object" &&
    "channel" in message &&
    message.channel === CONNECTOR_APP_BRIDGE_CHANNEL &&
    "type" in message &&
    message.type === "app-left"
  );
}

/**
 * Dispatch the answer with no source, for the device shell to relay into
 * the sandbox or for the adapter of a directly loaded legacy page.
 * The answer is a JSON literal, so it can only be data.
 */
export function appResultScript(id: number, payload: string): string {
  const message = JSON.stringify({
    channel: CONNECTOR_APP_BRIDGE_CHANNEL,
    type: "app-result",
    id,
    payload,
  });
  return `window.dispatchEvent(new MessageEvent("message", { data: ${message} }));true;`;
}

/** How long after a touch in the app it may open a link. */
const TOUCH_CURRENT_MS = 5_000;

/** How far a finger may travel and still be a tap rather than a scroll, in points. */
const TAP_SLOP = 10;

/**
 * The person's touches in the app's page. A touch counts once it has not
 * moved past a tap's slop, so scrolling through the page does not let it open
 * a link. A scroll the system takes over before the view sees the finger move
 * still counts; the touch then opens at most one link, as a tap does.
 */
export function appTouches(now: () => number = Date.now) {
  let touchedAt = 0;
  let start: { readonly x: number; readonly y: number } | undefined;
  return {
    start(x: number, y: number) {
      start = { x, y };
      touchedAt = now();
    },
    move(x: number, y: number) {
      if (start === undefined) return;
      if (Math.hypot(x - start.x, y - start.y) > TAP_SLOP) {
        start = undefined;
        touchedAt = 0;
      }
    },
    touchedAt: () => touchedAt,
  };
}

/**
 * The phone's answers to an app's calls. A tool call, a read, a note, a
 * message and a save go to the computer, which checks and asks as it does for
 * its own windows; a saved file reaches the system's share sheet only after
 * the person allowed it there. One touch may ask to open a single link or
 * expand the app. The page cannot use that touch again after the person
 * declines the link or returns to the conversation.
 */
export function phoneConnectorAppAnswers(options: {
  readonly tool: ConnectorAppSurface["tool"];
  readonly host: ConnectorAppSurface["host"];
  readonly save: ConnectorAppSurface["save"];
  /** When the person last touched the app's page. */
  readonly touchedAt: () => number;
  readonly confirmLink: (url: string) => Promise<boolean>;
  readonly openURL: (url: string) => Promise<unknown>;
  readonly displayMode: ConnectorAppSurface["displayMode"];
  readonly now?: () => number;
}) {
  const now = options.now ?? Date.now;
  let spent = 0;
  const takeTouch = () => {
    const touchedAt = options.touchedAt();
    if (now() - touchedAt >= TOUCH_CURRENT_MS || touchedAt <= spent) return false;
    spent = touchedAt;
    return true;
  };
  return answerConnectorAppCalls({
    tool: options.tool,
    host: options.host,
    save: options.save,
    openLink: async (url, signal) => {
      if (signal.aborted || !takeTouch()) return false;
      if (!(await options.confirmLink(url)) || signal.aborted) return false;
      return options.openURL(url).then(
        () => true,
        () => false,
      );
    },
    displayMode: (mode) =>
      mode === "fullscreen" && !takeTouch() ? "inline" : options.displayMode(mode),
  });
}
