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
 * page. Every other message the page sends is dropped here.
 */

/** Room for the call's payload once it is escaped inside the message's own text. */
const MAX_MESSAGE_LENGTH = 2 * CONNECTOR_APP_CALL_PAYLOAD_MAX_BYTES + 1024;

/**
 * A WebView message's data for the call relay, which reads only a well-formed
 * call from it; `undefined` for a message from any page but the ticketed one,
 * an oversized one, or text that is not JSON.
 */
export function readWebViewMessage(
  pageUrl: string,
  message: { readonly url: string; readonly data: string },
): unknown {
  if (message.url !== pageUrl || message.data.length > MAX_MESSAGE_LENGTH) return undefined;
  try {
    return JSON.parse(message.data);
  } catch {
    return undefined;
  }
}

/**
 * The script that hands the page the answer to one call, as a message event
 * with no source, which the adapter takes only in a page that is its own
 * parent. The answer is written as a JSON literal, so it can only be data.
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

/**
 * The phone's answers to an app's calls. A tool call, a read, a note, a
 * message and a save go to the computer, which checks and asks as it does for
 * its own windows; a saved file reaches the system's share sheet only after
 * the person allowed it there. A link opens in the system browser only while
 * a touch in the app is current. The phone draws an app inline only.
 */
export function phoneConnectorAppAnswers(options: {
  readonly tool: ConnectorAppSurface["tool"];
  readonly host: ConnectorAppSurface["host"];
  readonly save: ConnectorAppSurface["save"];
  /** When the person last touched the app's page. */
  readonly touchedAt: () => number;
  readonly openURL: (url: string) => Promise<unknown>;
  readonly now?: () => number;
}) {
  const now = options.now ?? Date.now;
  return answerConnectorAppCalls({
    tool: options.tool,
    host: options.host,
    save: options.save,
    openLink: (url) => {
      if (now() - options.touchedAt() >= TOUCH_CURRENT_MS) return false;
      void options.openURL(url).catch(() => undefined);
      return true;
    },
    displayMode: () => "inline",
  });
}
