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
