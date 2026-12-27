import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  KeyboardInputEvent,
  MouseInputEvent,
  MouseWheelInputEvent,
  NativeImage,
  Rectangle,
  Session,
  WebContents,
} from "electron";
import type { CanvasFrameTheme } from "@octant/contracts/canvas";
import { CANVAS_PROTOTYPE_NETWORK_RELAY_PREFIX } from "@octant/contracts/canvas-network";
import {
  CONNECTOR_APP_RESULT_PAYLOAD_MAX_BYTES,
  type ConnectorAppPermission,
} from "@octant/contracts/connector-apps";
import {
  CANVAS_NETWORK_MAX_REQUEST_BODY_BYTES,
  type CanvasNetworkResource,
} from "@octant/domain/canvas-network-policy";
import { parseNetworkAddress } from "@octant/domain/safe-network-policy";
import { canvasPrototypeRelayRequest } from "./canvasPrototypeNetwork";
import {
  canvasPrototypeRoutesFromArguments,
  prototypeTheme,
  type CanvasPrototypeRoute,
} from "./canvasPrototypeProtocol";
import { CANVAS_PROTOTYPE_PRELOAD_FILENAME } from "./runtimePaths";
export { CANVAS_PROTOTYPE_HOST_SWITCH } from "./canvasPrototypeProtocol";

/**
 * The prototype host: the process a running Canvas prototype is drawn in on
 * the desktop.
 *
 * A prototype is agent-written script. A page in a session of the app's own
 * process could be kept off the network by a proxy that is never a proxy, but
 * not off the app's resolver: Electron has no resolver rule for one session,
 * the app's other sessions need to resolve names, and a `dns-prefetch` link or
 * a peer connection's server name made the app look up a name the page chose.
 * So the page runs here, in a process of its own started with the same no-route
 * switches as the agent's preview browser, which include a resolver rule that
 * answers every name with not-found. Nothing in this process needs a name.
 *
 * The page is drawn offscreen. This process sends its pixels to the desktop
 * app, which draws them in the window, and plays back the pointer and keys the
 * app forwards. It reaches nothing but the app: the page arrives in the `open`
 * message, already fetched by the app from the host, and is served once under
 * a private scheme.
 *
 * A page whose Canvas has "Allow network" on is given no route either. It may
 * ask one address of that private scheme for a fetch, and this process hands
 * the question to the app, which asks the host's proxy. Nothing here connects
 * anywhere, with the switch on or off (see `canvasPrototypeNetwork.ts`).
 *
 * A connector app's page that declared hosts, outside Strict, is the one page
 * given a route, and never in this process as other pages know it: the app
 * judges where those hosts lead and starts a second host for it, with the
 * routes argument naming each host and the one public address it was pinned
 * to. That process's resolver answers those names with their pinned
 * addresses alone and every other name with not-found, and its proxy is
 * direct for those hosts alone and the dead proxy for everything else,
 * loopback included.
 */

/**
 * No route out, for everything in this process. The same switches as the
 * agent's preview browser (`CANVAS_PREVIEW_BROWSER_ARGS` in the server), which
 * measured nothing arriving with all four. Port 1 is never a proxy; the bypass
 * rule keeps loopback behind it; the resolver rule answers every name, IP
 * literals and `localhost` included, with not-found; and WebRTC sends no UDP
 * outside the proxy.
 */
export const CANVAS_PROTOTYPE_HOST_CHROMIUM_SWITCHES: ReadonlyArray<
  readonly [name: string, value: string]
> = [
  ["proxy-server", "socks5://127.0.0.1:1"],
  ["proxy-bypass-list", "<-loopback>"],
  ["host-resolver-rules", "MAP * ~NOTFOUND"],
  ["webrtc-ip-handling-policy", "disable_non_proxied_udp"],
];

const NO_ROUTE_PROXY = "socks5://127.0.0.1:1";
const NO_ROUTE_BYPASS = "<-loopback>";

/**
 * The switches a prototype host starts with. With no routes, exactly the
 * no-route switches above. For a connector app's pinned routes, the same
 * four with two changed: the resolver rule maps each declared host to the
 * address the app judged and every other name to not-found (Chromium applies
 * the first `MAP` that matches, so the pins come first), and the proxy
 * bypass, which still keeps loopback behind the dead proxy, names those hosts
 * and no pattern, so only they go direct. A subdomain of a declared host is
 * not declared. The name is never handed to the system resolver here, so a
 * DNS answer that changes after the app judged it cannot move the route.
 */
export function canvasPrototypeHostChromiumSwitches(
  routes: ReadonlyArray<CanvasPrototypeRoute>,
): ReadonlyArray<readonly [name: string, value: string]> {
  if (routes.length === 0) return CANVAS_PROTOTYPE_HOST_CHROMIUM_SWITCHES;
  const pinned = (address: string) => (address.includes(":") ? `[${address}]` : address);
  return [
    ["proxy-server", NO_ROUTE_PROXY],
    ["proxy-bypass-list", [NO_ROUTE_BYPASS, ...routes.map((route) => route.host)].join(";")],
    [
      "host-resolver-rules",
      [
        ...routes.map((route) => `MAP ${route.host} ${pinned(route.address)}`),
        "MAP * ~NOTFOUND",
      ].join(", "),
    ],
    ["webrtc-ip-handling-policy", "disable_non_proxied_udp"],
  ];
}

/**
 * The address a host with routes reads back as still going to the dead
 * proxy. `.invalid` is never a declared host (`admittedConnectorAppHosts`),
 * so a host that declared `example.com` still proves its other names have no
 * route.
 */
const UNDECLARED_PROBE = "https://octant-no-route.invalid/";
const DEAD_ROUTE = /^SOCKS5 127\.0\.0\.1:1$/;
const DIRECT_ROUTE = /^DIRECT$/;

/**
 * How long the host keeps reading a route back after `setProxy` before it
 * calls the network open. Chromium applies a new proxy configuration
 * asynchronously, and a read straight after the change once came back as
 * something other than the dead proxy on a macOS CI runner, leaving the
 * prototype unavailable for that launch. Nothing is served before the read
 * succeeds, so waiting a moment widens nothing; a route that never settles
 * still fails closed.
 */
const ROUTE_READ_ATTEMPTS = 10;
const ROUTE_READ_INTERVAL_MS = 25;

async function readsRoute(
  session: Pick<CanvasPrototypeHostSessionPort, "resolveProxy">,
  probe: string,
  expected: RegExp,
): Promise<boolean> {
  for (let attempt = 0; attempt < ROUTE_READ_ATTEMPTS; attempt += 1) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, ROUTE_READ_INTERVAL_MS));
    const route = await session.resolveProxy(probe);
    if (expected.test(route.trim())) return true;
  }
  return false;
}

/**
 * Whether a declared host resolves, in this process, to its pinned address
 * and to nothing else: the resolver rule took, and the name's own DNS is not
 * asked.
 */
async function resolvesOnlyTo(
  session: Pick<CanvasPrototypeHostSessionPort, "resolveHost">,
  route: CanvasPrototypeRoute,
): Promise<boolean> {
  const pinned = parseNetworkAddress(route.address);
  let answer: unknown;
  try {
    answer = await session.resolveHost(route.host);
  } catch {
    return false;
  }
  const endpoints =
    typeof answer === "object" && answer !== null && "endpoints" in answer
      ? answer.endpoints
      : undefined;
  if (pinned === undefined || !Array.isArray(endpoints) || endpoints.length === 0) return false;
  return endpoints.every((endpoint: unknown) => {
    const address =
      typeof endpoint === "object" && endpoint !== null && "address" in endpoint
        ? endpoint.address
        : undefined;
    const parsed = typeof address === "string" ? parseNetworkAddress(address) : undefined;
    return (
      parsed !== undefined &&
      parsed.family === pinned.family &&
      parsed.bytes.every((byte, index) => byte === pinned.bytes[index])
    );
  });
}

/** The scheme the page is served under, to this process's one session. */
export const CANVAS_PROTOTYPE_SCHEME = "octant-prototype";
/** In memory: not prefixed `persist:`, so nothing a page does outlives the process. */
const CANVAS_PROTOTYPE_PARTITION = "octant-canvas-prototype";
/**
 * What the page's preload sends its bridge messages on. It repeats the string
 * in `canvasPrototypePreload.ts`, which a test holds equal.
 */
export const CANVAS_PROTOTYPE_PAGE_BRIDGE_CHANNEL = "octant-canvas-prototype-bridge";
/**
 * What the host sends a connector app page's preload the answer to one of its
 * tool calls on. It repeats the string in `canvasPrototypePreload.ts`.
 */
export const CANVAS_PROTOTYPE_APP_RESULT_CHANNEL = "octant-canvas-prototype-app-result";
/**
 * What the host sends a page's preload Present's next or previous step on,
 * for the page's bridge to offer the page. It repeats the string in
 * `canvasPrototypePreload.ts`.
 */
export const CANVAS_PROTOTYPE_STEP_CHANNEL = "octant-canvas-prototype-step";
export const CANVAS_PROTOTYPE_THEME_CHANNEL = "octant-canvas-prototype-theme";

const SURFACE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A prototype paints at most this often; each paint crosses two processes. */
const FRAME_RATE = 30;
/**
 * The pixel bytes one prototype may send the app in a second. A frame is raw
 * RGBA and crosses two processes, and the tallest page at twice its pixels is
 * about 370 MB, so a page that repaints all of itself would otherwise flood
 * both. This allows a full phone-sized repaint (5 MB at 2x) about 25 times a
 * second; a frame larger than what is left is sent, and the next one waits
 * until the budget is paid back.
 */
export const MAX_FRAME_BYTES_PER_SECOND = 128 * 1024 * 1024;
/**
 * The bridge messages one page may pass on in a second: the renderer stops a
 * page past 250, so one more still shows it the flood, and the rest of that
 * second is dropped here rather than crossing two processes.
 */
export const MAX_BRIDGE_MESSAGES_PER_SECOND = 251;
/**
 * The questions one page may have waiting on the app at a time. The host's
 * proxy fetches 4 at once for a Canvas and refuses the rest, so twice that is
 * room for a page's own queue and no more is carried across two processes.
 */
export const MAX_RELAYS_PER_PAGE = 8;

export type CanvasPrototypeModifier = "shift" | "control" | "alt" | "meta";
/** A step Present asks a running slide's page to take before it moves the deck. */
export type CanvasPrototypeStep = "next" | "previous";
export type CanvasPrototypeEditCommand = "copy" | "cut" | "paste" | "selectAll" | "undo" | "redo";
const EDIT_COMMANDS: ReadonlySet<string> = new Set<CanvasPrototypeEditCommand>([
  "copy",
  "cut",
  "paste",
  "selectAll",
  "undo",
  "redo",
]);

/** What the app forwards for a page: a person's pointer, wheel, keys, focus, and edit commands. */
export type CanvasPrototypeInput =
  | {
      readonly type: "mouseDown" | "mouseUp" | "mouseMove" | "mouseEnter" | "mouseLeave";
      readonly x: number;
      readonly y: number;
      readonly button: "left" | "middle" | "right";
      readonly clickCount: number;
      readonly modifiers: ReadonlyArray<CanvasPrototypeModifier>;
    }
  | {
      readonly type: "mouseWheel";
      readonly x: number;
      readonly y: number;
      readonly deltaX: number;
      readonly deltaY: number;
      readonly modifiers: ReadonlyArray<CanvasPrototypeModifier>;
    }
  | {
      readonly type: "keyDown" | "keyUp" | "char";
      readonly keyCode: string;
      readonly modifiers: ReadonlyArray<CanvasPrototypeModifier>;
    }
  | { readonly type: "theme"; readonly theme: CanvasFrameTheme }
  | { readonly type: "focus" | "blur" }
  | { readonly type: "edit"; readonly command: CanvasPrototypeEditCommand }
  /**
   * Present's next or previous, asked of the page by its bridge under `id`;
   * the page's answer comes back as a bridge message naming the same id.
   */
  | { readonly type: "step"; readonly step: CanvasPrototypeStep; readonly id: number };

/** The input played back on a page as a person's own, excluding bridge messages. */
export type CanvasPrototypePlayedInput = Exclude<
  CanvasPrototypeInput,
  { readonly type: "step" | "theme" }
>;

/** The design page as the app fetched it from the host. */
export interface CanvasPrototypeHostPage {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Uint8Array;
}

/** What the app brings back for a page's question: the host's answer, or its own refusal. */
export interface CanvasPrototypeRelayAnswer {
  readonly status: number;
  readonly contentType: string;
  readonly body: Uint8Array;
}

export type CanvasPrototypeHostCommand =
  | {
      readonly kind: "open";
      readonly surfaceId: string;
      readonly page: CanvasPrototypeHostPage;
      readonly width: number;
      readonly height: number;
      readonly scaleFactor: number;
      /**
       * The app holds a network token for this page, so the page's questions
       * are handed to it. The token itself never comes here.
       */
      readonly network?: true;
      /**
       * A connector app's page: the permissions it declared, which the host
       * grants that page and no other. Absent for every other page.
       */
      readonly permissions?: ReadonlyArray<ConnectorAppPermission>;
      /** A page run from a connector-app ticket, whose tool calls are passed on. */
      readonly connectorApp?: true;
    }
  | {
      /** The host's answer to one of a connector app page's tool calls. */
      readonly kind: "app-result";
      readonly surfaceId: string;
      readonly id: number;
      readonly payload: string;
    }
  | {
      readonly kind: "relayed";
      readonly surfaceId: string;
      readonly requestId: number;
      readonly answer: CanvasPrototypeRelayAnswer;
    }
  | {
      readonly kind: "resize";
      readonly surfaceId: string;
      readonly width: number;
      readonly height: number;
    }
  | { readonly kind: "input"; readonly surfaceId: string; readonly input: CanvasPrototypeInput }
  /** The window drew the last frame it was sent, so the next may go. */
  | { readonly kind: "drawn"; readonly surfaceId: string }
  | { readonly kind: "close"; readonly surfaceId: string };

/** A rectangle of a page, in device pixels. */
export interface CanvasPrototypeRectangle {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * One paint of a page: the whole frame's size, the rectangle that changed, and
 * a way to read any rectangle of this paint as RGBA. Reading is the costly
 * part, so it happens only for what is sent.
 */
export interface CanvasPrototypePaint {
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly dirty: CanvasPrototypeRectangle;
  readonly read: (rectangle: CanvasPrototypeRectangle) => Uint8Array;
}

/** A changed rectangle of a page, in device pixels, as RGBA. */
export interface CanvasPrototypeFrame {
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8Array;
}

export type CanvasPrototypeHostEvent =
  | { readonly kind: "ready" }
  | { readonly kind: "unavailable"; readonly reason: string }
  | ({ readonly kind: "frame"; readonly surfaceId: string } & CanvasPrototypeFrame)
  | { readonly kind: "bridge"; readonly surfaceId: string; readonly payload: unknown }
  | { readonly kind: "cursor"; readonly surfaceId: string; readonly cursor: string }
  /** A page with a network asks the app to have the host fetch one address. */
  | {
      readonly kind: "relay";
      readonly surfaceId: string;
      readonly requestId: number;
      /** Whether a script, an image element, or a font face is asking. */
      readonly resource: CanvasNetworkResource;
      readonly target: string;
      /** A script's JSON body, already held to the host's bound; it makes the question a `POST`. */
      readonly body?: Uint8Array;
    }
  | { readonly kind: "gone"; readonly surfaceId: string };

export interface CanvasPrototypeCancellable {
  readonly isMainFrame: boolean;
  readonly preventDefault: () => void;
}

export interface CanvasPrototypeHostSessionPort {
  readonly setProxy: (config: {
    readonly proxyRules: string;
    readonly proxyBypassRules: string;
  }) => Promise<void>;
  readonly resolveProxy: (url: string) => Promise<string>;
  /** Resolves a name the way a page's request would; rejects when it does not resolve. */
  readonly resolveHost: (name: string) => Promise<unknown>;
  /**
   * Refuses every device, screen-capture, and download request, and answers
   * each permission a page asks or checks with `permitted`, given the page's
   * contents id, the permission's name, and the media it wants.
   */
  readonly answerAsked: (
    permitted: (
      contentsId: number,
      permission: string,
      mediaTypes: ReadonlyArray<string>,
    ) => boolean,
  ) => void;
  readonly serve: (handler: (request: Request) => Promise<Response>) => void;
}

/** One page drawn offscreen. */
export interface CanvasPrototypeHostPagePort {
  /** The id a permission request names the page by. */
  readonly contentsId: number;
  readonly onPaint: (listener: (paint: CanvasPrototypePaint) => void) => void;
  readonly onCursor: (listener: (cursor: string) => void) => void;
  readonly onBridge: (listener: (payload: unknown) => void) => void;
  /** Hands the page's preload the answer to one of the page's tool calls. */
  readonly answerAppCall: (answer: { readonly id: number; readonly payload: string }) => void;
  readonly setTheme: (theme: CanvasFrameTheme) => void;
  /** Offers the page Present's step, through its preload and bridge. */
  readonly askStep: (question: { readonly id: number; readonly step: CanvasPrototypeStep }) => void;
  readonly onGone: (listener: () => void) => void;
  readonly onNavigation: (listener: (event: CanvasPrototypeCancellable) => void) => void;
  readonly refuseNewWindows: () => void;
  readonly refuseNonProxiedUdp: () => void;
  /** Lets the page be closed whatever its `beforeunload` asks. */
  readonly refuseUnloadPrompts: () => void;
  readonly load: (url: string) => void;
  readonly input: (input: CanvasPrototypePlayedInput) => void;
  readonly setSize: (width: number, height: number) => void;
  readonly close: () => void;
}

export interface CanvasPrototypeHostOptions {
  readonly session: CanvasPrototypeHostSessionPort;
  /**
   * The hosts this process was started to route, for a connector app's page,
   * each with the address it is pinned to; none by default.
   */
  readonly routes?: ReadonlyArray<CanvasPrototypeRoute>;
  readonly createPage: (input: {
    readonly width: number;
    readonly height: number;
    readonly scaleFactor: number;
  }) => CanvasPrototypeHostPagePort;
  readonly send: (event: CanvasPrototypeHostEvent) => void;
}

/** The smallest rectangle holding both, or the one that exists. */
function union(
  first: CanvasPrototypeRectangle | undefined,
  second: CanvasPrototypeRectangle,
): CanvasPrototypeRectangle {
  if (first === undefined) return second;
  const x = Math.min(first.x, second.x);
  const y = Math.min(first.y, second.y);
  return {
    x,
    y,
    width: Math.max(first.x + first.width, second.x + second.width) - x,
    height: Math.max(first.y + first.height, second.y + second.height) - y,
  };
}

/** A rectangle cut to the frame, whole pixels only. */
function within(
  rectangle: CanvasPrototypeRectangle,
  frameWidth: number,
  frameHeight: number,
): CanvasPrototypeRectangle {
  const x = Math.max(0, Math.min(frameWidth, Math.floor(rectangle.x)));
  const y = Math.max(0, Math.min(frameHeight, Math.floor(rectangle.y)));
  const right = Math.max(x, Math.min(frameWidth, Math.ceil(rectangle.x + rectangle.width)));
  const bottom = Math.max(y, Math.min(frameHeight, Math.ceil(rectangle.y + rectangle.height)));
  return { x, y, width: right - x, height: bottom - y };
}

/**
 * Sends a page's paints to the app at the pace the app draws them: one frame
 * at a time until the window says it drew it, within a byte budget per second.
 * Paints meanwhile are folded into one changed rectangle of the latest paint,
 * so a page that paints faster than the window draws costs no more.
 */
function paceFrames(
  surfaceId: string,
  send: (event: CanvasPrototypeHostEvent) => void,
): {
  readonly painted: (paint: CanvasPrototypePaint) => void;
  readonly drawn: () => void;
  readonly stop: () => void;
} {
  let latest: CanvasPrototypePaint | undefined;
  let changed: CanvasPrototypeRectangle | undefined;
  let awaitingDrawn = false;
  let budget = MAX_FRAME_BYTES_PER_SECOND;
  let budgetAt = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const flush = () => {
    if (stopped || awaitingDrawn || timer !== undefined) return;
    if (latest === undefined || changed === undefined) return;
    const now = Date.now();
    budget = Math.min(
      MAX_FRAME_BYTES_PER_SECOND,
      budget + ((now - budgetAt) * MAX_FRAME_BYTES_PER_SECOND) / 1000,
    );
    budgetAt = now;
    if (budget < 0) {
      timer = setTimeout(
        () => {
          timer = undefined;
          flush();
        },
        Math.ceil((-budget * 1000) / MAX_FRAME_BYTES_PER_SECOND),
      );
      return;
    }
    const { frameWidth, frameHeight } = latest;
    const rectangle = within(changed, frameWidth, frameHeight);
    changed = undefined;
    if (rectangle.width === 0 || rectangle.height === 0) return;
    const pixels = latest.read(rectangle);
    budget -= rectangle.width * rectangle.height * 4;
    awaitingDrawn = true;
    send({ kind: "frame", surfaceId, frameWidth, frameHeight, ...rectangle, pixels });
  };

  return {
    painted: (paint) => {
      // A frame of a new size starts the window's canvas over: all of it is new.
      const resized =
        latest !== undefined &&
        (latest.frameWidth !== paint.frameWidth || latest.frameHeight !== paint.frameHeight);
      latest = paint;
      changed = resized
        ? { x: 0, y: 0, width: paint.frameWidth, height: paint.frameHeight }
        : union(changed, paint.dirty);
      flush();
    },
    drawn: () => {
      awaitingDrawn = false;
      flush();
    },
    stop: () => {
      stopped = true;
      latest = undefined;
      if (timer !== undefined) clearTimeout(timer);
    },
  };
}

function isAppCall(payload: unknown): boolean {
  return typeof payload === "object" && payload !== null && "type" in payload
    ? payload.type === "app-call"
    : false;
}

/** Passes on at most so many of a page's bridge messages in each second. */
function capBridgeMessages(forward: (payload: unknown) => void): (payload: unknown) => void {
  let windowStart = 0;
  let count = 0;
  return (payload) => {
    const now = Date.now();
    if (now - windowStart >= 1000) {
      windowStart = now;
      count = 0;
    }
    count += 1;
    if (count <= MAX_BRIDGE_MESSAGES_PER_SECOND) forward(payload);
  };
}

/**
 * The input to play back on a page, or `undefined`. The app checks input
 * before sending it, and this checks the edit command again because it names a
 * method the host calls.
 */
function admittedInput(input: CanvasPrototypeInput): CanvasPrototypeInput | undefined {
  if (input.type === "theme") {
    const theme = prototypeTheme(input.theme);
    return theme === undefined ? undefined : { type: "theme", theme };
  }
  if (input.type === "edit" && !EDIT_COMMANDS.has(input.command)) return undefined;
  if (
    input.type === "step" &&
    ((input.step !== "next" && input.step !== "previous") ||
      !Number.isSafeInteger(input.id) ||
      input.id < 0)
  ) {
    return undefined;
  }
  return input;
}

function pageAddress(surfaceId: string): string {
  return `${CANVAS_PROTOTYPE_SCHEME}://page/${surfaceId}`;
}

/** The surface in an address under the page scheme, or `undefined`. */
function addressedSurface(address: string): string | undefined {
  try {
    const url = new URL(address);
    if (url.protocol !== `${CANVAS_PROTOTYPE_SCHEME}:` || url.hostname !== "page") return undefined;
    if (url.search !== "" || url.hash !== "") return undefined;
    const surfaceId = url.pathname.slice(1);
    return SURFACE_ID.test(surfaceId) ? surfaceId : undefined;
  } catch {
    return undefined;
  }
}

/**
 * What every answer to a page's question carries, a refusal included: the
 * headers the host's proxy route sets. The page's origin is opaque, so it
 * reads the answer only with the first; the rest keep fetched markup from
 * ever being a document.
 */
const RELAY_ANSWER_HEADERS: Readonly<Record<string, string>> = {
  "access-control-allow-origin": "*",
  "cache-control": "no-store",
  "content-disposition": "attachment",
  "content-security-policy": "sandbox; default-src 'none'",
  "x-content-type-options": "nosniff",
};

function relayRefusal(status: number, reason: string): Response {
  return new Response(JSON.stringify({ refused: reason }), {
    status,
    headers: { ...RELAY_ANSWER_HEADERS, "content-type": "application/json" },
  });
}

const RELAY_REFUSAL_STATUS = {
  "not-the-relay": 404,
  "method-not-allowed": 405,
  "request-type-not-allowed": 415,
  "invalid-request": 400,
  "no-network": 403,
} as const;

/**
 * A page's JSON body, or `undefined` once it passes the host's bound. Read
 * here so a body the host would refuse is never carried across two processes.
 */
async function relayBody(request: Request): Promise<Uint8Array | undefined> {
  if (
    Number(request.headers.get("content-length") ?? "0") > CANVAS_NETWORK_MAX_REQUEST_BODY_BYTES
  ) {
    return undefined;
  }
  if (request.body === null) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > CANVAS_NETWORK_MAX_REQUEST_BODY_BYTES) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

/** The app's answer as the page's response; one a response cannot carry is the far side's fault. */
function relayedResponse(answer: CanvasPrototypeRelayAnswer): Response {
  if (!Number.isInteger(answer.status) || answer.status < 200 || answer.status > 599) {
    return relayRefusal(502, "unreachable");
  }
  const bodyless = answer.status === 204 || answer.status === 205 || answer.status === 304;
  return new Response(bodyless ? null : answer.body.slice().buffer, {
    status: answer.status,
    headers: { ...RELAY_ANSWER_HEADERS, "content-type": answer.contentType },
  });
}

/**
 * Whether a page that declared these permissions is given the one it asks
 * for. Only a connector app's page declares any, so every other page, and
 * every other permission, is refused: a camera for `camera`, a microphone
 * for `microphone` (a request for both needs both), a location for
 * `geolocation`, and writing the clipboard for `clipboardWrite`. Reading the
 * clipboard, notifications, devices, and the rest are never given.
 */
export function connectorAppPermits(
  declared: ReadonlyArray<ConnectorAppPermission>,
  permission: string,
  mediaTypes: ReadonlyArray<string>,
): boolean {
  switch (permission) {
    case "media":
      return (
        mediaTypes.length > 0 &&
        mediaTypes.every(
          (type) =>
            (type === "video" && declared.includes("camera")) ||
            (type === "audio" && declared.includes("microphone")),
        )
      );
    case "geolocation":
      return declared.includes("geolocation");
    case "clipboard-sanitized-write":
      return declared.includes("clipboardWrite");
    default:
      return false;
  }
}

export function createCanvasPrototypeHost(options: CanvasPrototypeHostOptions) {
  const routes = options.routes ?? [];
  const pages = new Map<string, CanvasPrototypeHostPagePort>();
  // What each open page declared, by the contents id a permission request names.
  const permits = new Map<number, ReadonlyArray<ConnectorAppPermission>>();
  const pacers = new Map<string, ReturnType<typeof paceFrames>>();
  // A page is served once, to the load this process starts for it.
  const unserved = new Map<string, CanvasPrototypeHostPage>();

  const answerPage = async (request: Request): Promise<Response> => {
    const surfaceId = addressedSurface(request.url);
    const page = surfaceId === undefined ? undefined : unserved.get(surfaceId);
    if (request.method !== "GET" || surfaceId === undefined || page === undefined) {
      return new Response(null, { status: 404 });
    }
    unserved.delete(surfaceId);
    return new Response(page.body.slice().buffer, { status: page.status, headers: page.headers });
  };

  // The surfaces the app said have a network, and what their pages wait on.
  const networked = new Set<string>();
  // Pages run from a connector-app ticket: only theirs pass on a tool call.
  const apps = new Set<string>();
  const relays = new Map<
    number,
    { readonly surfaceId: string; readonly settle: (response: Response) => void }
  >();
  let lastRelay = 0;

  /**
   * A page's question. Only the admitted request shapes are handed to the
   * app, and only the surface, which of the three paths, the address asked
   * for, and a script's JSON body: no header of the page's goes with it. The
   * app decides where that goes, and the host decides whether it is fetched.
   */
  const answerRelay = async (request: Request): Promise<Response> => {
    const decision = canvasPrototypeRelayRequest(
      {
        url: request.url,
        method: request.method,
        contentType: request.headers.get("content-type"),
      },
      (surfaceId) => networked.has(surfaceId),
    );
    if (decision.status === "refused") {
      return relayRefusal(RELAY_REFUSAL_STATUS[decision.reason], decision.reason);
    }
    if (decision.status === "preflight") {
      return new Response(null, {
        status: 204,
        headers: {
          ...RELAY_ANSWER_HEADERS,
          "access-control-allow-methods": "GET, POST",
          "access-control-allow-headers": "content-type",
        },
      });
    }
    let waiting = 0;
    for (const relay of relays.values()) if (relay.surfaceId === decision.surfaceId) waiting += 1;
    if (waiting >= MAX_RELAYS_PER_PAGE) return relayRefusal(429, "too-many-requests");
    lastRelay += 1;
    const requestId = lastRelay;
    // The place is taken before the body is read, so a page cannot open more
    // questions than its bound by sending slow bodies.
    const answered = new Promise<Response>((settle) => {
      relays.set(requestId, { surfaceId: decision.surfaceId, settle });
    });
    let body: Uint8Array | undefined;
    if (decision.method === "POST") {
      body = await relayBody(request).catch(() => undefined);
      if (body === undefined) {
        relays.delete(requestId);
        return relayRefusal(413, "request-too-large");
      }
      // The page closed while its body arrived: it was already answered.
      if (!relays.has(requestId)) return answered;
    }
    options.send({
      kind: "relay",
      surfaceId: decision.surfaceId,
      requestId,
      resource: decision.resource,
      target: decision.target,
      ...(body === undefined ? {} : { body }),
    });
    return answered;
  };

  const answer = (request: Request): Promise<Response> =>
    request.url.startsWith(CANVAS_PROTOTYPE_NETWORK_RELAY_PREFIX)
      ? answerRelay(request)
      : answerPage(request);

  const close = (surfaceId: string) => {
    networked.delete(surfaceId);
    apps.delete(surfaceId);
    for (const [requestId, relay] of relays) {
      if (relay.surfaceId !== surfaceId) continue;
      relays.delete(requestId);
      relay.settle(relayRefusal(503, "page-closed"));
    }
    unserved.delete(surfaceId);
    pacers.get(surfaceId)?.stop();
    pacers.delete(surfaceId);
    const page = pages.get(surfaceId);
    if (page !== undefined) permits.delete(page.contentsId);
    page?.close();
    pages.delete(surfaceId);
  };

  const open = (command: Extract<CanvasPrototypeHostCommand, { kind: "open" }>) => {
    if (!SURFACE_ID.test(command.surfaceId) || pages.has(command.surfaceId)) return;
    const { surfaceId } = command;
    const page = options.createPage({
      width: command.width,
      height: command.height,
      scaleFactor: command.scaleFactor,
    });
    pages.set(surfaceId, page);
    const pacer = paceFrames(surfaceId, options.send);
    pacers.set(surfaceId, pacer);
    page.refuseNonProxiedUdp();
    page.refuseNewWindows();
    page.refuseUnloadPrompts();
    // The page this process loads is the only one: a page that moves itself,
    // or is redirected, loads nothing.
    const gone = () => {
      if (pages.get(surfaceId) !== page) return;
      close(surfaceId);
      options.send({ kind: "gone", surfaceId });
    };
    page.onNavigation((event) => {
      event.preventDefault();
      // A connector app leaving its document also loses the active bridge.
      // A blocked child frame must not take the app down with it.
      if (command.connectorApp === true && event.isMainFrame) gone();
    });
    page.onPaint(pacer.painted);
    page.onCursor((cursor) => options.send({ kind: "cursor", surfaceId, cursor }));
    page.onBridge(
      capBridgeMessages((payload) => {
        // Another page's call is dropped here, before it crosses a process.
        if (pages.get(surfaceId) !== page) return;
        if (isAppCall(payload) && !apps.has(surfaceId)) return;
        options.send({ kind: "bridge", surfaceId, payload });
      }),
    );
    page.onGone(gone);
    unserved.set(surfaceId, command.page);
    if (command.network === true) networked.add(surfaceId);
    if (command.connectorApp === true) apps.add(surfaceId);
    if (command.permissions !== undefined && command.permissions.length > 0) {
      permits.set(page.contentsId, command.permissions);
    }
    page.load(pageAddress(surfaceId));
  };

  return Object.freeze({
    /**
     * Closes the session's network and reads back that it is closed: a public
     * and a loopback address go to the dead proxy, and `localhost` does not
     * resolve, which it does under any resolver but the not-found rule. A
     * host started with routes also reads back that each declared host, and
     * nothing else, goes direct, and that each resolves to its pinned address
     * and no other. Only then does it serve pages and say it is ready.
     */
    start: async (): Promise<void> => {
      const unavailable = (reason: string) => options.send({ kind: "unavailable", reason });
      const closed = "Octant could not close the prototype surface's network, so it does not run.";
      try {
        await options.session.setProxy({
          proxyRules: NO_ROUTE_PROXY,
          proxyBypassRules: [NO_ROUTE_BYPASS, ...routes.map((route) => route.host)].join(","),
        });
        const deadProbes =
          routes.length === 0
            ? ["https://example.com/", "http://127.0.0.1:9/"]
            : [UNDECLARED_PROBE, "http://127.0.0.1:9/"];
        for (const probe of deadProbes) {
          if (!(await readsRoute(options.session, probe, DEAD_ROUTE))) {
            unavailable(closed);
            return;
          }
        }
        for (const route of routes) {
          if (
            !(await readsRoute(options.session, `https://${route.host}/`, DIRECT_ROUTE)) ||
            !(await resolvesOnlyTo(options.session, route))
          ) {
            unavailable("Octant could not open the app's declared hosts, so it does not run.");
            return;
          }
        }
        const resolves = await options.session.resolveHost("localhost").then(
          () => true,
          () => false,
        );
        if (resolves) {
          unavailable(
            "Octant could not stop the prototype surface looking up names, so it does not run.",
          );
          return;
        }
        options.session.answerAsked((contentsId, permission, mediaTypes) =>
          connectorAppPermits(permits.get(contentsId) ?? [], permission, mediaTypes),
        );
        options.session.serve(answer);
        options.send({ kind: "ready" });
      } catch {
        unavailable("Octant could not start the prototype surface, so it does not run.");
      }
    },

    receive: (command: CanvasPrototypeHostCommand): void => {
      switch (command.kind) {
        case "open":
          open(command);
          return;
        case "resize":
          pages.get(command.surfaceId)?.setSize(command.width, command.height);
          return;
        case "input": {
          const input = admittedInput(command.input);
          if (input === undefined) return;
          const page = pages.get(command.surfaceId);
          // A step is a question for the page's bridge, never an event the
          // page receives as the person's own.
          if (input.type === "step") page?.askStep({ id: input.id, step: input.step });
          else if (input.type === "theme") {
            if (!apps.has(command.surfaceId)) page?.setTheme(input.theme);
          } else page?.input(input);
          return;
        }
        case "drawn":
          pacers.get(command.surfaceId)?.drawn();
          return;
        case "relayed": {
          // An answer goes to the question it names, of the surface it names.
          const relay = relays.get(command.requestId);
          if (relay === undefined || relay.surfaceId !== command.surfaceId) return;
          relays.delete(command.requestId);
          relay.settle(relayedResponse(command.answer));
          return;
        }
        case "app-result":
          if (
            apps.has(command.surfaceId) &&
            Number.isSafeInteger(command.id) &&
            command.id >= 0 &&
            typeof command.payload === "string" &&
            Buffer.byteLength(command.payload, "utf8") <= CONNECTOR_APP_RESULT_PAYLOAD_MAX_BYTES
          ) {
            pages
              .get(command.surfaceId)
              ?.answerAppCall({ id: command.id, payload: command.payload });
          }
          return;
        case "close":
          close(command.surfaceId);
          return;
      }
    },
  });
}

/** BGRA (premultiplied, as Chromium paints offscreen) to straight RGBA for a canvas. */
function rgbaFrom(bitmap: Buffer): Uint8Array {
  const pixels = new Uint8Array(bitmap.length);
  for (let index = 0; index + 3 < bitmap.length; index += 4) {
    const a = bitmap[index + 3] ?? 0;
    const b = bitmap[index] ?? 0;
    const g = bitmap[index + 1] ?? 0;
    const r = bitmap[index + 2] ?? 0;
    if (a === 255 || a === 0) {
      pixels[index] = r;
      pixels[index + 1] = g;
      pixels[index + 2] = b;
      pixels[index + 3] = a;
    } else {
      pixels[index] = Math.min(255, Math.round((r * 255) / a));
      pixels[index + 1] = Math.min(255, Math.round((g * 255) / a));
      pixels[index + 2] = Math.min(255, Math.round((b * 255) / a));
      pixels[index + 3] = a;
    }
  }
  return pixels;
}

function paintOf(dirty: Rectangle, image: NativeImage): CanvasPrototypePaint {
  const frame = image.getSize();
  return {
    frameWidth: frame.width,
    frameHeight: frame.height,
    dirty,
    read: (rectangle) => rgbaFrom(image.crop(rectangle).toBitmap()),
  };
}

/** Runs one of the edit commands a page takes, by name, and nothing else. */
function runEditCommand(contents: WebContents, command: CanvasPrototypeEditCommand): void {
  switch (command) {
    case "copy":
      contents.copy();
      return;
    case "cut":
      contents.cut();
      return;
    case "paste":
      contents.paste();
      return;
    case "selectAll":
      contents.selectAll();
      return;
    case "undo":
      contents.undo();
      return;
    case "redo":
      contents.redo();
      return;
  }
}

type ElectronInput = MouseInputEvent | MouseWheelInputEvent | KeyboardInputEvent;

/** The event Chromium takes for a forwarded pointer, wheel, or key; focus and edits are not events. */
function electronInput(input: CanvasPrototypePlayedInput): ElectronInput | undefined {
  switch (input.type) {
    case "focus":
    case "blur":
    case "edit":
      return undefined;
    case "mouseWheel":
      return {
        type: "mouseWheel",
        x: input.x,
        y: input.y,
        // A page scrolls down for a positive DOM delta; Chromium's wheel
        // event counts the other way.
        deltaX: -input.deltaX,
        deltaY: -input.deltaY,
        canScroll: true,
        modifiers: [...input.modifiers],
      };
    case "keyDown":
    case "keyUp":
    case "char":
      return { type: input.type, keyCode: input.keyCode, modifiers: [...input.modifiers] };
    default:
      return {
        type: input.type,
        x: input.x,
        y: input.y,
        button: input.button,
        clickCount: input.clickCount,
        modifiers: [...input.modifiers],
      };
  }
}

function sessionPort(session: Session): CanvasPrototypeHostSessionPort {
  return {
    setProxy: (config) => session.setProxy(config),
    resolveProxy: (url) => session.resolveProxy(url),
    resolveHost: (name) => session.resolveHost(name),
    answerAsked: (permitted) => {
      session.setPermissionCheckHandler((contents, permission, _origin, details) =>
        contents === null
          ? false
          : permitted(
              contents.id,
              permission,
              details.mediaType === undefined ? [] : [details.mediaType],
            ),
      );
      session.setPermissionRequestHandler((contents, permission, callback, details) =>
        callback(
          permitted(
            contents.id,
            permission,
            "mediaTypes" in details ? (details.mediaTypes ?? []) : [],
          ),
        ),
      );
      session.setDevicePermissionHandler(() => false);
      session.setDisplayMediaRequestHandler((_request, callback) => callback({}));
      session.on("will-download", (event) => event.preventDefault());
    },
    serve: (handler) => session.protocol.handle(CANVAS_PROTOTYPE_SCHEME, handler),
  };
}

/**
 * Runs this process as the prototype host. The desktop app starts it with an
 * IPC channel; when that channel closes, the app is gone and so is this.
 * Resolves after pre-ready setup, so the entry can await it without blocking
 * Electron ready on the pages that need ready to start.
 */
export async function runCanvasPrototypeHost(): Promise<void> {
  const { app, BrowserWindow, ipcMain, protocol, session } = await import("electron");
  // The app names the hosts it started this process to route; a list it
  // could not have written leaves this process with nothing to run.
  const routes = canvasPrototypeRoutesFromArguments(process.argv);
  if (routes === undefined) {
    if (process.connected) {
      process.send?.({
        kind: "unavailable",
        reason: "Octant could not check the app's declared hosts, so it does not run.",
      });
    }
    app.exit(1);
    return;
  }
  for (const [name, value] of canvasPrototypeHostChromiumSwitches(routes)) {
    app.commandLine.appendSwitch(name, value);
  }
  // No Dock icon, menu, or focus of its own: this process only paints.
  if (process.platform === "darwin") app.setActivationPolicy("prohibited");
  const userData = mkdtempSync(join(tmpdir(), "octant-prototype-host-"));
  app.setPath("userData", userData);
  app.setPath("sessionData", userData);
  protocol.registerSchemesAsPrivileged([
    {
      scheme: CANVAS_PROTOTYPE_SCHEME,
      // A page whose Canvas has the network on asks an address of this scheme
      // with `fetch`, from an opaque origin; without these two Chromium
      // refuses a fetch of a scheme it does not know. They open no route: the
      // one thing that answers the scheme is this process's handler.
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
    },
  ]);
  const send = (event: CanvasPrototypeHostEvent) => {
    if (process.connected) process.send?.(event);
  };
  const removeData = () => rmSync(userData, { recursive: true, force: true });
  app.on("will-quit", removeData);
  // Started without the app's channel, it has nobody to paint for.
  if (process.send === undefined) {
    app.quit();
    return;
  }
  // When the app is gone, or asks this to stop, this leaves at once: a quit
  // could wait on a page's `beforeunload`, and a page has no say here.
  const leave = () => {
    removeData();
    app.exit(0);
  };
  process.on("disconnect", leave);
  process.on("SIGTERM", leave);
  // A closed page is not the end of the host: it stays until the app is gone.
  app.on("window-all-closed", () => undefined);

  void app
    .whenReady()
    .then(() => {
      const pageSession = session.fromPartition(CANVAS_PROTOTYPE_PARTITION);
      const preload = resolve(
        dirname(fileURLToPath(import.meta.url)),
        CANVAS_PROTOTYPE_PRELOAD_FILENAME,
      );
      const bridges = new Map<number, (payload: unknown) => void>();
      ipcMain.on(CANVAS_PROTOTYPE_PAGE_BRIDGE_CHANNEL, (event, payload: unknown) => {
        bridges.get(event.sender.id)?.(payload);
      });

      const host = createCanvasPrototypeHost({
        session: sessionPort(pageSession),
        routes,
        send,
        createPage: ({ width, height, scaleFactor }) => {
          const window = new BrowserWindow({
            show: false,
            transparent: true,
            backgroundColor: "#00000000",
            width,
            height,
            useContentSize: true,
            webPreferences: {
              contextIsolation: true,
              nodeIntegration: false,
              nodeIntegrationInSubFrames: false,
              offscreen: { deviceScaleFactor: scaleFactor },
              plugins: false,
              preload,
              sandbox: true,
              session: pageSession,
              webSecurity: true,
              webviewTag: false,
            },
          });
          const contents = window.webContents;
          const id = contents.id;
          contents.setFrameRate(FRAME_RATE);
          return {
            contentsId: id,
            onPaint: (listener) =>
              contents.on("paint", (_event, dirty, image) => listener(paintOf(dirty, image))),
            onCursor: (listener) => contents.on("cursor-changed", (_event, type) => listener(type)),
            onBridge: (listener) => {
              bridges.set(id, listener);
            },
            answerAppCall: (answer) => {
              if (!contents.isDestroyed())
                contents.send(CANVAS_PROTOTYPE_APP_RESULT_CHANNEL, answer);
            },
            setTheme: (theme) => {
              if (!contents.isDestroyed()) contents.send(CANVAS_PROTOTYPE_THEME_CHANNEL, theme);
            },
            askStep: (question) => {
              if (!contents.isDestroyed()) contents.send(CANVAS_PROTOTYPE_STEP_CHANNEL, question);
            },
            onGone: (listener) => {
              contents.on("render-process-gone", () => listener());
              contents.on("unresponsive", () => listener());
            },
            onNavigation: (listener) => {
              // The load this process starts is not one of these; every
              // navigation the page or a redirect starts is.
              contents.on("will-navigate", (event) => listener(event));
              contents.on("will-redirect", (event) => listener(event));
              contents.on("will-frame-navigate", (event) => listener(event));
            },
            refuseNewWindows: () => contents.setWindowOpenHandler(() => ({ action: "deny" })),
            refuseNonProxiedUdp: () =>
              contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp"),
            refuseUnloadPrompts: () =>
              contents.on("will-prevent-unload", (event) => event.preventDefault()),
            load: (url) => {
              void contents.loadURL(url).catch(() => undefined);
            },
            input: (input) => {
              if (window.isDestroyed()) return;
              if (input.type === "focus") window.focusOnWebView();
              else if (input.type === "blur") window.blurWebView();
              else if (input.type === "edit") runEditCommand(contents, input.command);
              else {
                const event = electronInput(input);
                if (event !== undefined) contents.sendInputEvent(event);
              }
            },
            setSize: (nextWidth, nextHeight) => {
              if (!window.isDestroyed()) window.setContentSize(nextWidth, nextHeight);
            },
            close: () => {
              bridges.delete(id);
              if (!window.isDestroyed()) window.destroy();
            },
          };
        },
      });
      process.on("message", (command: CanvasPrototypeHostCommand) => host.receive(command));
      return host.start();
    })
    .catch(() => {
      try {
        send({
          kind: "unavailable",
          reason: "Octant could not start its artifact prototype host.",
        });
        removeData();
      } finally {
        app.exit(1);
      }
    });
}
