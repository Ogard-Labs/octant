import type { MobileRemoteTransport } from "@octant/client-runtime";
import { decodeHostAnswer } from "@octant/contracts";
import {
  ConnectorAppRunOutcome,
  type ConnectorAppPermission,
  type ConnectorAppRunRequest,
} from "@octant/contracts/connector-apps";

/*
 * The phone's side of a connector app: asking the host for the app a call
 * kept, and the rules its WebView is held to. Kept apart from the view so
 * they can be checked without drawing a WebView.
 */

export type KeptConnectorApp = Extract<ConnectorAppRunOutcome, { readonly kind: "ready" }>;

/** The turn whose calls' apps the phone draws, and the host it asks. */
export interface ConnectorAppTurn {
  readonly transport: MobileRemoteTransport;
  /** The paired computer's address, which the app's page is loaded from. */
  readonly origin: string;
  readonly mode: "work" | "code";
  readonly threadId: string;
  /** A Work turn's request id or a Code operation id. */
  readonly turnId: string;
}

const UNREACHABLE = "Octant could not reach the computer for this app.";

/**
 * Asks the host for the app one call kept: its row facts, and with `run` a
 * one-load ticket for its page. A host that cannot be reached or answers out
 * of contract is an unavailable app, never a throw.
 */
export async function askForConnectorApp(
  turn: ConnectorAppTurn,
  toolCallId: string,
  run: boolean,
  scheme: "light" | "dark",
): Promise<ConnectorAppRunOutcome> {
  const request: ConnectorAppRunRequest = {
    mode: turn.mode,
    threadId: turn.threadId,
    turnId: turn.turnId,
    toolCallId,
    run,
    platform: "mobile",
    ...(run ? { scheme } : {}),
  };
  try {
    const response = await turn.transport.authenticatedFetch({
      method: "POST",
      path: "/api/canvas/connector-app-run",
      body: JSON.stringify(request),
    });
    if (!response.ok) return { kind: "unavailable", reason: UNREACHABLE };
    return decodeHostAnswer(ConnectorAppRunOutcome)(await response.json());
  } catch {
    return { kind: "unavailable", reason: UNREACHABLE };
  }
}

/** An app runs as soon as its row is shown, unless Strict holds it for Run. */
export function connectorAppOpening(app: Pick<KeptConnectorApp, "strict">): "run" | "wait" {
  return app.strict ? "wait" : "run";
}

const ORIGIN = /^https?:\/\/[^/?#@\s]+$/;
const TICKETED_PAGE = /^\/api\/canvas\/design-page\?ticket=[A-Za-z0-9_-]{43}$/;

/**
 * The absolute address the WebView loads: the ticketed page on the paired
 * computer's own address, and nothing else. Undefined when either part is not
 * what the host is allowed to hand out. The address is written as the WebView
 * reports it back (lower case, no default port), since the load check
 * compares the two exactly.
 */
export function connectorAppPageUrl(origin: string, page: string): string | undefined {
  const base = (origin.endsWith("/") ? origin.slice(0, -1) : origin)
    .toLowerCase()
    .replace(/^(https:\/\/[^/]+):443$/, "$1")
    .replace(/^(http:\/\/[^/]+):80$/, "$1");
  if (!ORIGIN.test(base) || !TICKETED_PAGE.test(page)) return undefined;
  return `${base}${page}`;
}

/**
 * Whether the WebView may load `requested` while it shows `pageUrl`: the one
 * ticketed page and a blank document, and no other address in any frame. A
 * link, a form, a script or a redirect that leaves the page is refused.
 */
export function connectorAppAllowsLoad(pageUrl: string, requested: string): boolean {
  return requested === pageUrl || requested === "about:blank";
}

/**
 * What the WebView may grant the page: the camera and microphone prompt only
 * when the app declared one of them, and location only when it declared it.
 */
export function connectorAppWebViewGrants(permissions: ReadonlyArray<ConnectorAppPermission>): {
  readonly mediaCapturePermissionGrantType: "prompt" | "deny";
  readonly geolocationEnabled: boolean;
} {
  const media = permissions.includes("camera") || permissions.includes("microphone");
  return {
    mediaCapturePermissionGrantType: media ? "prompt" : "deny",
    geolocationEnabled: permissions.includes("geolocation"),
  };
}

const LEFT_OUT_WORDS = {
  input: "The call's input was too large to keep, so the app does not have it.",
  result: "The call's result was too large to keep, so the app does not have it.",
  both: "The call's input and result were too large to keep, so the app has neither.",
} as const;

export function connectorAppLeftOutNote(leftOut: KeptConnectorApp["leftOut"]): string | undefined {
  const input = leftOut.includes("input");
  const result = leftOut.includes("result");
  if (input && result) return LEFT_OUT_WORDS.both;
  if (input) return LEFT_OUT_WORDS.input;
  if (result) return LEFT_OUT_WORDS.result;
  return undefined;
}
