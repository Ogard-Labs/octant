import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  carriedByRelay,
  fetchMobileCanvasDesignPageHtml,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { decodeHostAnswer } from "@octant/contracts";
import {
  connectorAppLoadFailure,
  type ConnectorAppLoadFailure,
  type ConnectorAppToolCall,
} from "@octant/client-runtime/connector-app-calls";
import {
  ConnectorAppHostOutcome,
  ConnectorAppRunOutcome,
  ConnectorAppToolCallOutcome,
  type ConnectorAppHostAsk,
  type ConnectorAppHostRequest,
  type ConnectorAppPermission,
  type ConnectorAppRunRequest,
  type ConnectorAppToolCallRequest,
} from "@octant/contracts/connector-apps";
import { t } from "../../language/translate";

/*
 * The phone's side of a connector app: asking the host for the app a call
 * kept, and the rules its WebView is held to. Kept apart from the view so
 * they can be checked without drawing a WebView.
 */

export type KeptConnectorApp = Extract<ConnectorAppRunOutcome, { readonly kind: "ready" }>;

/** The turn whose calls' apps the phone draws, and the host it asks. */
export interface ConnectorAppTurn {
  readonly transport: MobileRemoteTransport;
  /** Older hosts serve their page directly at this address. A relay needs none. */
  readonly origin?: string | undefined;
  readonly mode: ThreadRoute;
  readonly threadId: string;
  /** A folderless attempt id, folder turn's request id, or Code operation id. */
  readonly turnId: string;
}

/**
 * Asks the host for the app one call kept: its row facts, and with `run` a
 * one-load ticket for its page. Keep a disconnect distinct from a refusal.
 */
export async function askForConnectorApp(
  turn: ConnectorAppTurn,
  toolCallId: string,
  run: boolean,
  scheme: "light" | "dark",
  signal?: AbortSignal,
): Promise<KeptConnectorApp | ConnectorAppLoadFailure> {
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
    const send = (input: ConnectorAppRunRequest) =>
      turn.transport.authenticatedFetch({
        method: "POST",
        path: "/api/canvas/connector-app-run",
        body: JSON.stringify(input),
        ...(signal === undefined ? {} : { signal }),
      });
    let response = await send(run ? { ...request, pairedPage: true } : request);
    // Only a direct host that rejected the new request shape before issuing
    // a ticket can be asked again with the old shape.
    if (
      run &&
      response.status === 400 &&
      !carriedByRelay(response) &&
      turn.origin !== undefined &&
      ORIGIN.test(turn.origin.replace(/\/$/, "")) &&
      !signal?.aborted
    ) {
      response = await send(request);
    }
    if (!response.ok) return connectorAppLoadFailure(response);
    const text = await response.text();
    let app: ConnectorAppRunOutcome;
    try {
      app = decodeHostAnswer(ConnectorAppRunOutcome)(JSON.parse(text));
    } catch {
      return connectorAppLoadFailure(response);
    }
    // A relayed connection can still have a saved direct address. It was
    // unavailable for this request, so never send a legacy ticket to it.
    if (run && app.kind === "ready" && !app.pairedPage && carriedByRelay(response)) {
      return {
        kind: "unavailable",
        reason: t("Update Octant on the computer to run this app through the relay."),
      };
    }
    return app;
  } catch (error) {
    return connectorAppLoadFailure(error);
  }
}

/**
 * Asks the computer for a tool call the app's page made. The answer waits
 * while the computer asks a person; aborting (Stop, or the view going away)
 * withdraws the ask. A computer that cannot be reached is a refusal.
 */
export async function askForConnectorAppCall(
  turn: ConnectorAppTurn,
  toolCallId: string,
  call: ConnectorAppToolCall,
  signal: AbortSignal,
): Promise<ConnectorAppToolCallOutcome> {
  const request: ConnectorAppToolCallRequest = {
    mode: turn.mode,
    threadId: turn.threadId,
    turnId: turn.turnId,
    toolCallId,
    name: call.name,
    inputJson: call.inputJson,
  };
  try {
    const response = await turn.transport.authenticatedFetch({
      method: "POST",
      path: "/api/extensions/app-tool-calls",
      body: JSON.stringify(request),
      signal,
    });
    if (!response.ok) return { kind: "refused", reason: "failed" };
    return decodeHostAnswer(ConnectorAppToolCallOutcome)(await response.json());
  } catch {
    return { kind: "refused", reason: "failed" };
  }
}

/**
 * Asks the computer for one of the app's other requests: a read of its
 * server, a note, a message or a save, under the same checks and asks as on
 * the computer. A computer that cannot be reached is a refusal.
 */
export async function askForConnectorAppRequest(
  turn: ConnectorAppTurn,
  toolCallId: string,
  ask: ConnectorAppHostAsk,
  signal: AbortSignal,
): Promise<ConnectorAppHostOutcome> {
  const request: ConnectorAppHostRequest = {
    mode: turn.mode,
    threadId: turn.threadId,
    turnId: turn.turnId,
    toolCallId,
    request: ask,
  };
  try {
    const response = await turn.transport.authenticatedFetch({
      method: "POST",
      path: "/api/extensions/app-requests",
      body: JSON.stringify(request),
      signal,
    });
    if (!response.ok) return { kind: "refused", reason: "failed" };
    return decodeHostAnswer(ConnectorAppHostOutcome)(await response.json());
  } catch {
    return { kind: "refused", reason: "failed" };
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

export type ConnectorAppSource =
  | { readonly kind: "paired"; readonly html: string; readonly relayId: string }
  | { readonly kind: "direct"; readonly uri: string };

/** No ticket or paired address reaches the WebView for a paired page. */
export async function loadConnectorAppSource(
  turn: ConnectorAppTurn,
  app: KeptConnectorApp,
  signal: AbortSignal,
): Promise<ConnectorAppSource | ConnectorAppLoadFailure | undefined> {
  if (app.page === undefined || signal.aborted) return undefined;
  if (app.pairedPage !== true) {
    const uri = turn.origin === undefined ? undefined : connectorAppPageUrl(turn.origin, app.page);
    return uri === undefined ? undefined : { kind: "direct", uri };
  }
  try {
    const document = await fetchMobileCanvasDesignPageHtml(
      turn.transport,
      app.page,
      signal,
      "paired-app",
    );
    if (signal.aborted) return undefined;
    if (document.kind === "unavailable") {
      // Run can request a new ticket for an expired one. A disconnect needs
      // a fresh read of the saved call before asking for another ticket.
      if (document.status === 404 || document.status === undefined) return undefined;
      return connectorAppLoadFailure(document);
    }
    return { kind: "paired", html: document.html, relayId: globalThis.crypto.randomUUID() };
  } catch (error) {
    return connectorAppLoadFailure(error);
  }
}

/** The page the WebView shows and the origins its policy lets it frame. */
export interface ConnectorAppShownPage {
  readonly url: string;
  readonly frameOrigins: ReadonlyArray<string>;
}

/** An address the WebView is about to load, and whether it is the page's own frame. */
export interface ConnectorAppLoadRequest {
  readonly url: string;
  readonly isTopFrame: boolean;
}

/** A subframe's document that comes from the page itself and so reaches nothing. */
const LOCAL_FRAME = /^(?:blob:|about:blank$|about:srcdoc$)/;
const HTTPS_ORIGIN = /^https:\/\/([a-z0-9.-]+)(?::([0-9]{1,5}))?(?:[/?#]|$)/;

/** The `https:` origin of an address, written as the host's policy writes it. */
function httpsOrigin(address: string): string | undefined {
  const match = HTTPS_ORIGIN.exec(address.toLowerCase());
  if (match === null) return undefined;
  const port = match[2] === undefined || match[2] === "443" ? "" : `:${match[2]}`;
  return `https://${match[1] ?? ""}${port}`;
}

/**
 * Whether the WebView may load `requested` while it shows `page`. The page's
 * own frame loads the one ticketed page or a blank document and nothing else:
 * a link, a form, a script or a redirect that leaves the page is refused. iOS
 * also asks for every subframe, and the page's policy already lets it frame
 * `blob:` and its declared frame origins, so a subframe may load those and a
 * blank or `srcdoc` document as well; a refusal there would break an app the
 * policy admits.
 */
export function connectorAppAllowsLoad(
  page: ConnectorAppShownPage,
  requested: ConnectorAppLoadRequest,
): boolean {
  if (requested.url === page.url || requested.url === "about:blank") return true;
  if (requested.isTopFrame !== false) return false;
  if (LOCAL_FRAME.test(requested.url)) return true;
  const origin = httpsOrigin(requested.url);
  return (
    origin !== undefined && page.frameOrigins.some((declared) => httpsOrigin(declared) === origin)
  );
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
  input: t("The call's input was too large to keep, so the app does not have it."),
  result: t("The call's result was too large to keep, so the app does not have it."),
  both: t("The call's input and result were too large to keep, so the app has neither."),
} as const;

export function connectorAppLeftOutNote(leftOut: KeptConnectorApp["leftOut"]): string | undefined {
  const input = leftOut.includes("input");
  const result = leftOut.includes("result");
  if (input && result) return LEFT_OUT_WORDS.both;
  if (input) return LEFT_OUT_WORDS.input;
  if (result) return LEFT_OUT_WORDS.result;
  return undefined;
}

interface ScreenFrame {
  readonly pageX: number;
  readonly pageY: number;
  readonly width: number;
  readonly height: number;
}

/** Clip the native page at the transcript edges without resizing its document.
 * The stage and the transcript have different origins in a tablet split view. */
export function connectorAppFrame(stage: ScreenFrame, viewport: ScreenFrame, slot: ScreenFrame) {
  "worklet";
  const left = Math.max(viewport.pageX, slot.pageX);
  const top = Math.max(viewport.pageY, slot.pageY);
  return {
    left: left - stage.pageX,
    top: top - stage.pageY,
    width: Math.max(0, Math.min(viewport.pageX + viewport.width, slot.pageX + slot.width) - left),
    height: Math.max(0, Math.min(viewport.pageY + viewport.height, slot.pageY + slot.height) - top),
    pageLeft: slot.pageX - left,
    pageTop: slot.pageY - top,
    pageWidth: slot.width,
    pageHeight: slot.height,
  };
}
