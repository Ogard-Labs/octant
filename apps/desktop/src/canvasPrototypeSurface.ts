import { spawn } from "node:child_process";
import { createNativeHelperShutdown, type NativeHelperStopOutcome } from "./nativeHelperShutdown";
import { CANVAS_DESIGN_PAGE_PATH } from "@octant/contracts/canvas";
import {
  CANVAS_NETWORK_TOKEN_HEADER,
  CANVAS_PROTOTYPE_SURFACE_HEADER,
} from "@octant/contracts/canvas-network";
import { CANVAS_NETWORK_MAX_REQUEST_BODY_BYTES } from "@octant/domain/canvas-network-policy";
import {
  CONNECTOR_APP_RESULT_PAYLOAD_MAX_BYTES,
  type ConnectorAppPermission,
} from "@octant/contracts/connector-apps";
import { canvasNetworkRelayAddress } from "./canvasPrototypeNetwork";
import {
  admittedConnectorAppHosts,
  prototypeTheme,
  type CanvasPrototypeHostPinning,
  type CanvasPrototypeRoute,
} from "./canvasPrototypeProtocol";
import type {
  CanvasPrototypeEditCommand,
  CanvasPrototypeFrame,
  CanvasPrototypeHostCommand,
  CanvasPrototypeHostEvent,
  CanvasPrototypeInput,
  CanvasPrototypeModifier,
  CanvasPrototypeRelayAnswer,
} from "./canvasPrototypeHost";

/**
 * Where a running Canvas prototype runs on the desktop: the prototype host, a
 * process of its own with no route out and no resolver (see
 * `canvasPrototypeHost.ts`).
 *
 * A prototype is agent-written script. A page policy does not cover WebRTC, and
 * a session of the app's own process could be kept off the network but not off
 * the app's resolver, so a `dns-prefetch` link or a peer connection's server
 * name made the app look up a name the page chose. The host process is started
 * with a resolver rule that answers nothing, so the page has no name to look up
 * either.
 *
 * This side, in the app's main process, decides what the host shows:
 *
 * - a window opens a prototype only for a ticketed design page on this host.
 *   The main process fetches that page from the host itself and hands it to the
 *   prototype host, so the page needs no route to the host's address;
 * - the host draws the page offscreen and sends its pixels here, and this
 *   forwards them, with the page's bridge messages and cursor, to the window
 *   that opened it and to no other;
 * - the window forwards a person's pointer and keys, which are checked here.
 *   The reserved shortcut that leaves a prototype is never forwarded, so a page
 *   cannot hold the keyboard;
 * - when the host answers the page request with a network token (the Canvas's
 *   "Allow network" switch is on, and this process proved itself with the
 *   desktop bridge secret), the token stays here. The prototype host is told
 *   only that the page has a network; each address its page asks for is
 *   fetched here from one of the host's proxy paths under that token, and
 *   from nowhere else. A script's JSON body goes with it as JSON; no header
 *   of the page's does.
 * - a connector app's page names the permissions it declared, which only that
 *   page is granted, and the hosts it declared. A page with no declared host
 *   runs in the no-route host like any other; one with declared hosts runs in
 *   a host of its own started to route exactly those hosts, each pinned to
 *   the public address this process judged it to lead to
 *   (`createCanvasPrototypeSurfaces`), and never in the no-route host.
 */

export type CanvasPrototypeSurfacePreparation =
  | { readonly status: "ready" }
  | { readonly status: "unavailable"; readonly reason: string };

export type CanvasPrototypeOpenResult =
  | { readonly status: "open" }
  | { readonly status: "refused"; readonly reason: string };

/** What a window hears about a prototype it opened. */
export type CanvasPrototypeSurfaceEvent =
  | ({ readonly kind: "frame"; readonly surfaceId: string } & CanvasPrototypeFrame)
  | { readonly kind: "bridge"; readonly surfaceId: string; readonly payload: unknown }
  | { readonly kind: "cursor"; readonly surfaceId: string; readonly cursor: string }
  | { readonly kind: "gone"; readonly surfaceId: string };

/** A window that opens prototypes, by the id of its contents. */
export interface CanvasPrototypeOwner {
  readonly id: number;
  readonly send: (event: CanvasPrototypeSurfaceEvent) => void;
}

/**
 * The contents of a window that opens prototypes, as far as its going away
 * goes. A reload or a new page, a renderer that exits, and destroyed contents
 * each leave its prototypes without the page that opened them.
 */
export interface CanvasPrototypeOwnerContentsPort {
  readonly id: number;
  readonly onNavigation: (
    listener: (navigation: { readonly isMainFrame: boolean; readonly isInPlace: boolean }) => void,
  ) => void;
  readonly onRendererGone: (listener: () => void) => void;
  readonly onDestroyed: (listener: () => void) => void;
}

/** The running prototype host process. */
export interface CanvasPrototypeHostConnection {
  readonly exited: Promise<void>;
  readonly send: (command: CanvasPrototypeHostCommand) => void;
  readonly onEvent: (listener: (event: CanvasPrototypeHostEvent) => void) => void;
  readonly onExit: (listener: () => void) => void;
  readonly stop: () => Promise<NativeHelperStopOutcome>;
}

export interface CanvasPrototypeSurfaceOptions {
  /** Starts the prototype host process. */
  readonly launchHost: () => CanvasPrototypeHostConnection;
  /** The host the renderer reaches now; it can change when the host restarts. */
  readonly serverUrl: () => string | undefined;
  readonly fetch: typeof fetch;
  /**
   * What proves this process to the host as its own desktop: the bridge
   * secret every brokered desktop route takes. Sent with the page request to
   * the loopback host only. Absent, no page is given a network.
   */
  readonly brokerHeaders?: () => Readonly<Record<string, string>>;
  readonly platform: NodeJS.Platform;
  /** How long the prototype host has to read back that it is closed. */
  readonly readyTimeoutMs?: number;
  /**
   * The declared hosts the host this starts routes, sorted, each with its
   * pinned address, for connector apps' pages; none for the no-route host. A
   * page opens here only when it names exactly these hosts.
   */
  readonly routes?: ReadonlyArray<CanvasPrototypeRoute>;
}

const TICKET = /^[A-Za-z0-9_-]{43}$/;
const NETWORK_TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** The longest address a page's question may carry here; the host refuses one a quarter as long. */
const MAX_RELAY_TARGET_LENGTH = 8_192;
const RELAY_NOT_ALLOWED: CanvasPrototypeRelayAnswer = {
  status: 403,
  contentType: "application/json",
  body: new TextEncoder().encode('{"refused":"no-network"}'),
};
const RELAY_UNREACHABLE: CanvasPrototypeRelayAnswer = {
  status: 502,
  contentType: "application/json",
  body: new TextEncoder().encode('{"refused":"unreachable"}'),
};
const SURFACE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** What of the host's answer the page keeps: the page and the policy it came with. */
const PAGE_HEADERS = [
  "content-type",
  "content-security-policy",
  "referrer-policy",
  "cache-control",
];
/** The widest viewport a design has (a slide) and the tallest a running page may report. */
const MAX_WIDTH = 1920;
const MAX_HEIGHT = 12_000;
const MAX_SCALE_FACTOR = 2;
const MAX_COORDINATE = 100_000;
const MAX_WHEEL_DELTA = 10_000;
const MAX_KEY_CODE_LENGTH = 32;
const MODIFIERS: ReadonlyMap<string, CanvasPrototypeModifier> = new Map(
  (["shift", "control", "alt", "meta"] as const).map((name) => [name, name]),
);
const EDIT_COMMANDS: ReadonlyMap<string, CanvasPrototypeEditCommand> = new Map(
  (["copy", "cut", "paste", "selectAll", "undo", "redo"] as const).map((name) => [name, name]),
);
const POINTER_TYPES = new Map(
  (["mouseDown", "mouseUp", "mouseMove", "mouseEnter", "mouseLeave"] as const).map((name) => [
    name as string,
    name,
  ]),
);
const BUTTONS = new Map(
  (["left", "middle", "right"] as const).map((name) => [name as string, name]),
);
const DEFAULT_READY_TIMEOUT_MS = 20_000;
const HOST_QUIT_GRACE_MS = 2_000;
const NOT_STARTED = "Octant could not start the prototype surface, so it does not run.";

/**
 * The ticket in a design page address on this host, or `undefined` for any
 * other address: another origin, another path, another query, or a ticket the
 * host would not have issued.
 */
export function designPageTicket(
  address: string,
  serverUrl: string | undefined,
): string | undefined {
  if (serverUrl === undefined) return undefined;
  try {
    const url = new URL(address);
    if (url.origin !== new URL(serverUrl).origin || url.pathname !== CANVAS_DESIGN_PAGE_PATH) {
      return undefined;
    }
    if (url.username !== "" || url.password !== "" || url.hash !== "") return undefined;
    const keys = [...url.searchParams.keys()];
    const ticket = url.searchParams.get("ticket");
    return keys.length === 1 && ticket !== null && TICKET.test(ticket) ? ticket : undefined;
  } catch {
    return undefined;
  }
}

/** Whether an address is the loopback host a desktop attaches to, by its literal address. */
function isLoopbackHost(address: string): boolean {
  try {
    const url = new URL(address);
    return url.protocol === "http:" && url.hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteIn(value: unknown, low: number, high: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= low && value <= high;
}

function wholeIn(value: unknown, low: number, high: number): value is number {
  return finiteIn(value, low, high) && Number.isInteger(value);
}

function decodeModifiers(value: unknown): ReadonlyArray<CanvasPrototypeModifier> | undefined {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MODIFIERS.size) return undefined;
  const modifiers: Array<CanvasPrototypeModifier> = [];
  for (const entry of value) {
    const modifier = typeof entry === "string" ? MODIFIERS.get(entry) : undefined;
    if (modifier === undefined) return undefined;
    modifiers.push(modifier);
  }
  return modifiers;
}

/**
 * Whether a key is the reserved shortcut that returns the keyboard to Octant:
 * Command-Escape on macOS, Control-Escape elsewhere. The window keeps it; the
 * page never sees it.
 */
export function isReservedPrototypeShortcut(
  input: {
    readonly key: string;
    readonly meta: boolean;
    readonly control: boolean;
    readonly alt: boolean;
    readonly shift: boolean;
  },
  platform: NodeJS.Platform | string,
): boolean {
  if (input.key !== "Escape" || input.alt || input.shift) return false;
  return platform === "darwin" ? input.meta && !input.control : input.control && !input.meta;
}

/**
 * A pointer, wheel, key, focus, or edit command a window forwards for a page,
 * or Present's next or previous step under an id the window chose, or
 * `undefined` for anything else. The reserved shortcut is refused here too,
 * so a window that forwarded it by mistake still cannot hand the page the key.
 */
export function decodeCanvasPrototypeInput(
  value: unknown,
  platform: NodeJS.Platform,
): CanvasPrototypeInput | undefined {
  if (!isRecord(value) || typeof value.type !== "string") return undefined;
  const type = value.type;
  if (type === "focus" || type === "blur") return { type };
  if (type === "theme") {
    const theme = prototypeTheme(value.theme);
    return theme === undefined ? undefined : { type, theme };
  }
  if (type === "step") {
    const step = value.step === "next" || value.step === "previous" ? value.step : undefined;
    return step === undefined || !wholeIn(value.id, 0, Number.MAX_SAFE_INTEGER)
      ? undefined
      : { type, step, id: value.id };
  }
  if (type === "edit") {
    const command =
      typeof value.command === "string" ? EDIT_COMMANDS.get(value.command) : undefined;
    return command === undefined ? undefined : { type, command };
  }
  const modifiers = decodeModifiers(value.modifiers);
  if (modifiers === undefined) return undefined;
  if (type === "keyDown" || type === "keyUp" || type === "char") {
    const keyCode = value.keyCode;
    if (typeof keyCode !== "string" || keyCode.length === 0) return undefined;
    if (keyCode.length > MAX_KEY_CODE_LENGTH) return undefined;
    const reserved = isReservedPrototypeShortcut(
      {
        key: keyCode,
        meta: modifiers.includes("meta"),
        control: modifiers.includes("control"),
        alt: modifiers.includes("alt"),
        shift: modifiers.includes("shift"),
      },
      platform,
    );
    return reserved ? undefined : { type, keyCode, modifiers };
  }
  if (
    !finiteIn(value.x, -MAX_COORDINATE, MAX_COORDINATE) ||
    !finiteIn(value.y, -MAX_COORDINATE, MAX_COORDINATE)
  ) {
    return undefined;
  }
  const x = Math.round(value.x);
  const y = Math.round(value.y);
  if (type === "mouseWheel") {
    if (
      !finiteIn(value.deltaX, -MAX_WHEEL_DELTA, MAX_WHEEL_DELTA) ||
      !finiteIn(value.deltaY, -MAX_WHEEL_DELTA, MAX_WHEEL_DELTA)
    ) {
      return undefined;
    }
    return { type, x, y, deltaX: value.deltaX, deltaY: value.deltaY, modifiers };
  }
  const pointer = POINTER_TYPES.get(type);
  const button = BUTTONS.get(typeof value.button === "string" ? value.button : "left");
  const clickCount = value.clickCount ?? 0;
  if (pointer === undefined || button === undefined || !wholeIn(clickCount, 0, 3)) {
    return undefined;
  }
  return { type: pointer, x, y, button, clickCount, modifiers };
}

interface OpenRequest {
  readonly surfaceId: string;
  readonly src: string;
  readonly width: number;
  readonly height: number;
  readonly scaleFactor: number;
  /** Sorted; empty for every page but a connector app's that declared hosts. */
  readonly hosts: ReadonlyArray<string>;
  readonly permissions: ReadonlyArray<ConnectorAppPermission>;
  /** The page was run from a connector-app ticket, so its tool calls are passed on. */
  readonly connectorApp: boolean;
}

const PERMISSIONS: ReadonlyMap<string, ConnectorAppPermission> = new Map(
  (["camera", "microphone", "geolocation", "clipboardWrite"] as const).map((name) => [name, name]),
);

function decodePermissions(value: unknown): ReadonlyArray<ConnectorAppPermission> | undefined {
  if (!Array.isArray(value) || value.length > PERMISSIONS.size) return undefined;
  const permissions = new Set<ConnectorAppPermission>();
  for (const entry of value) {
    const permission = typeof entry === "string" ? PERMISSIONS.get(entry) : undefined;
    if (permission === undefined) return undefined;
    permissions.add(permission);
  }
  return [...permissions];
}

/**
 * The hosts and permissions a connector app's page declared, as the window
 * relays them from the host's answer, or `undefined` for a list Octant would
 * not route or grant. A page that is not an app names neither.
 */
function decodeConnectorApp(value: unknown):
  | {
      readonly hosts: ReadonlyArray<string>;
      readonly permissions: ReadonlyArray<ConnectorAppPermission>;
    }
  | undefined {
  if (value === undefined) return { hosts: [], permissions: [] };
  if (!isRecord(value)) return undefined;
  const hosts = admittedConnectorAppHosts(value.hosts ?? []);
  const permissions = decodePermissions(value.permissions ?? []);
  return hosts === undefined || permissions === undefined ? undefined : { hosts, permissions };
}

function decodeOpenRequest(value: unknown): OpenRequest | undefined {
  if (!isRecord(value)) return undefined;
  const { surfaceId, src, width, height, scaleFactor } = value;
  if (typeof surfaceId !== "string" || !SURFACE_ID.test(surfaceId)) return undefined;
  if (typeof src !== "string" || src.length > 4_096) return undefined;
  if (!wholeIn(width, 1, MAX_WIDTH) || !wholeIn(height, 1, MAX_HEIGHT)) return undefined;
  if (!finiteIn(scaleFactor, 1, MAX_SCALE_FACTOR)) return undefined;
  const app = decodeConnectorApp(value.connectorApp);
  if (app === undefined) return undefined;
  return {
    surfaceId,
    src,
    width,
    height,
    scaleFactor,
    ...app,
    connectorApp: value.connectorApp !== undefined,
  };
}

/** One key for one set of routes; the empty key is the no-route host. */
function routesKey(hosts: ReadonlyArray<string>): string {
  return hosts.join(",");
}

export function createCanvasPrototypeSurface(options: CanvasPrototypeSurfaceOptions) {
  const routes = routesKey((options.routes ?? []).map((route) => route.host));
  let host: CanvasPrototypeHostConnection | undefined;
  let ready = false;
  let preparing: Promise<CanvasPrototypeSurfacePreparation> | undefined;
  // Settles a start still waiting on the host as unavailable, when the host is
  // stopped before it says it is ready.
  let abandonStart: (() => void) | undefined;
  const owners = new Map<string, CanvasPrototypeOwner>();
  // How many times each window's prototypes were closed. An open that waited
  // on the page across a close belongs to a page that is gone, and is dropped.
  const closings = new Map<number, number>();
  // The windows that prepared the host or opened a prototype since their page
  // loaded. The host runs while one of them is still there, and stops when the
  // last goes, so a window that went while the host started leaves no process.
  const users = new Set<number>();
  // Page requests still in flight, by the window that asked, so a window that
  // goes takes its requests with it.
  const pendingOpens = new Map<number, Set<AbortController>>();
  // The network token of each open prototype whose Canvas has the switch on,
  // as the host minted it for this process. It is never sent to the prototype
  // host or a window, and goes when the prototype does.
  const networkTokens = new Map<string, string>();
  // Requests to the host's proxy still in flight, by the prototype that asked.
  const relaying = new Map<string, Set<AbortController>>();
  const forgetNetwork = (surfaceId: string) => {
    networkTokens.delete(surfaceId);
    for (const request of relaying.get(surfaceId) ?? []) request.abort();
    relaying.delete(surfaceId);
  };

  const retiring = new Map<CanvasPrototypeHostConnection, Promise<NativeHelperStopOutcome>>();
  let stopping: Promise<NativeHelperStopOutcome> | undefined;
  let generation = 0;
  const stopConnection = (connection: CanvasPrototypeHostConnection) => {
    const previous = retiring.get(connection);
    if (previous !== undefined) return previous;
    const completion = connection.stop();
    retiring.set(connection, completion);
    void completion.then((outcome) => {
      if (outcome.status === "stopped") retiring.delete(connection);
    });
    void connection.exited.then(() => retiring.delete(connection));
    return completion;
  };

  /** The host is gone: every prototype it drew is gone with it. */
  const forget = () => {
    ready = false;
    preparing = undefined;
    host = undefined;
    for (const [surfaceId, owner] of owners) owner.send({ kind: "gone", surfaceId });
    owners.clear();
    for (const surfaceId of networkTokens.keys()) forgetNetwork(surfaceId);
  };

  /**
   * One address a page asked for. This asks the host's proxy path for that
   * kind of load under the token of the prototype that asked, and nothing
   * else: no cookie and no header of its own or the page's, but the JSON type
   * of a body the page's script sent, and no redirect followed. Whether the
   * address is fetched is the host's decision there, under the destination
   * rule, the bounds, and the switch. A question for a prototype with no
   * token is answered here.
   */
  const relay = async (
    connection: CanvasPrototypeHostConnection,
    event: Extract<CanvasPrototypeHostEvent, { kind: "relay" }>,
  ): Promise<void> => {
    const { surfaceId, requestId, target, resource, body } = event;
    // The prototype host draws agent-written pages; what it says is checked.
    if (typeof surfaceId !== "string" || !Number.isSafeInteger(requestId)) return;
    if (typeof target !== "string" || target.length > MAX_RELAY_TARGET_LENGTH) return;
    if (
      body !== undefined &&
      (resource !== "fetch" ||
        !(body instanceof Uint8Array) ||
        body.byteLength > CANVAS_NETWORK_MAX_REQUEST_BODY_BYTES)
    ) {
      return;
    }
    const answer = (relayed: CanvasPrototypeRelayAnswer) =>
      connection.send({ kind: "relayed", surfaceId, requestId, answer: relayed });
    const token = networkTokens.get(surfaceId);
    const address =
      token === undefined
        ? undefined
        : canvasNetworkRelayAddress(options.serverUrl(), token, target, resource);
    if (address === undefined) {
      answer(RELAY_NOT_ALLOWED);
      return;
    }
    const request = new AbortController();
    const inFlight = relaying.get(surfaceId) ?? new Set<AbortController>();
    relaying.set(surfaceId, inFlight.add(request));
    try {
      const response = await options.fetch(address, {
        method: body === undefined ? "GET" : "POST",
        redirect: "error",
        signal: request.signal,
        ...(body === undefined
          ? {}
          : { headers: { "content-type": "application/json" }, body: body.slice() }),
      });
      const answered = new Uint8Array(await response.arrayBuffer());
      // The prototype closed while the host answered: its page hears nothing.
      if (request.signal.aborted) return;
      answer({
        status: response.status,
        contentType: response.headers.get("content-type") ?? "application/octet-stream",
        body: answered,
      });
    } catch {
      if (!request.signal.aborted) answer(RELAY_UNREACHABLE);
    } finally {
      inFlight.delete(request);
      if (inFlight.size === 0 && relaying.get(surfaceId) === inFlight) relaying.delete(surfaceId);
    }
  };

  const route = (connection: CanvasPrototypeHostConnection, event: CanvasPrototypeHostEvent) => {
    if (event.kind === "ready" || event.kind === "unavailable") return;
    if (event.kind === "relay") {
      void relay(connection, event);
      return;
    }
    const owner = owners.get(event.surfaceId);
    if (owner === undefined) return;
    if (event.kind === "gone") {
      owners.delete(event.surfaceId);
      forgetNetwork(event.surfaceId);
    }
    owner.send(event);
  };

  const start = (expectedGeneration = generation): Promise<CanvasPrototypeSurfacePreparation> => {
    if (expectedGeneration !== generation)
      return Promise.resolve({ status: "unavailable", reason: NOT_STARTED });
    if (retiring.size > 0)
      return Promise.all(retiring.values()).then((outcomes) => {
        if (expectedGeneration !== generation)
          return { status: "unavailable", reason: NOT_STARTED };
        if (outcomes.some((outcome) => outcome.status === "failed")) {
          preparing = undefined;
          return { status: "unavailable", reason: NOT_STARTED };
        }
        return start(expectedGeneration);
      });
    return new Promise((settle) => {
      let settled = false;
      let started: CanvasPrototypeHostConnection | undefined;
      const finish = (result: CanvasPrototypeSurfacePreparation) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (abandonStart === abandon) abandonStart = undefined;
        if (result.status === "ready") ready = true;
        else {
          if (started !== undefined) stopConnection(started);
          // A host already stopped and replaced must not take its successor down.
          if (host === started) forget();
        }
        settle(result);
      };
      const abandon = () => finish({ status: "unavailable", reason: NOT_STARTED });
      abandonStart = abandon;
      const timer = setTimeout(
        () => finish({ status: "unavailable", reason: NOT_STARTED }),
        options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS,
      );
      try {
        started = options.launchHost();
      } catch {
        finish({ status: "unavailable", reason: NOT_STARTED });
        return;
      }
      const launched = started;
      host = launched;
      launched.onEvent((event) => {
        if (host !== launched) return;
        if (event.kind === "ready") finish({ status: "ready" });
        else if (event.kind === "unavailable") {
          finish({ status: "unavailable", reason: event.reason });
        } else route(launched, event);
      });
      launched.onExit(() => {
        if (host !== launched) return;
        finish({ status: "unavailable", reason: NOT_STARTED });
        forget();
      });
    });
  };

  const fetchPage = async (
    ticket: string,
    server: string,
    surfaceId: string,
    signal: AbortSignal,
  ) => {
    // The proof goes to the loopback host this desktop attached to and to no
    // other address, and only it can answer with a token.
    const proof = isLoopbackHost(server) ? options.brokerHeaders?.() : undefined;
    const response = await options.fetch(
      new URL(`${CANVAS_DESIGN_PAGE_PATH}?ticket=${ticket}`, server),
      {
        redirect: "error",
        signal,
        ...(proof === undefined
          ? {}
          : { headers: { ...proof, [CANVAS_PROTOTYPE_SURFACE_HEADER]: surfaceId } }),
      },
    );
    const headers: Record<string, string> = {};
    for (const name of PAGE_HEADERS) {
      const value = response.headers.get(name);
      if (value !== null) headers[name] = value;
    }
    const minted = proof === undefined ? null : response.headers.get(CANVAS_NETWORK_TOKEN_HEADER);
    return {
      page: {
        status: response.status,
        headers,
        body: new Uint8Array(await response.arrayBuffer()),
      },
      networkToken: minted !== null && NETWORK_TOKEN.test(minted) ? minted : undefined,
    };
  };

  const ownedBy = (owner: CanvasPrototypeOwner, surfaceId: unknown): surfaceId is string =>
    typeof surfaceId === "string" && owners.get(surfaceId)?.id === owner.id;

  const stopHost = (): Promise<NativeHelperStopOutcome> => {
    if (host === undefined && abandonStart === undefined && stopping !== undefined) return stopping;
    generation += 1;
    const running = host;
    const abandon = abandonStart;
    for (const requests of pendingOpens.values()) for (const request of requests) request.abort();
    pendingOpens.clear();
    users.clear();
    forget();
    if (abandon !== undefined) abandon();
    if (running !== undefined) stopConnection(running);
    stopping = Promise.all(retiring.values()).then(
      (outcomes) =>
        outcomes.find((outcome) => outcome.status === "failed") ?? { status: "stopped" },
    );
    return stopping;
  };

  return Object.freeze({
    /**
     * Starts the prototype host and waits for it to read back that its network
     * and resolver are closed. Settles once; a failure is returned, not
     * remembered, so the next try starts over. Nothing opens before this is
     * ready.
     */
    prepare: (owner: CanvasPrototypeOwner): Promise<CanvasPrototypeSurfacePreparation> => {
      users.add(owner.id);
      if (preparing === undefined) {
        stopping = undefined;
        preparing = start();
      }
      return preparing;
    },

    /**
     * Opens a prototype for a window: only a ticketed design page on this
     * host, and only once the prototype host is ready. Its events go to that
     * window alone.
     */
    open: async (
      owner: CanvasPrototypeOwner,
      value: unknown,
    ): Promise<CanvasPrototypeOpenResult> => {
      const request = decodeOpenRequest(value);
      const server = options.serverUrl();
      const ticket = request === undefined ? undefined : designPageTicket(request.src, server);
      if (request === undefined || ticket === undefined || server === undefined) {
        return { status: "refused", reason: "Octant opens only a design page from this host." };
      }
      // A page reaches exactly the hosts this host routes: a page with none
      // never lands in a host with routes, and an app's page never in another.
      if (routesKey(request.hosts) !== routes) {
        return { status: "refused", reason: "That page does not run in this prototype surface." };
      }
      if (!ready) return { status: "refused", reason: "The prototype surface is not ready." };
      if (owners.has(request.surfaceId)) {
        return { status: "refused", reason: "That prototype is already open." };
      }
      const hostAsked = host;
      const closingsAsked = closings.get(owner.id) ?? 0;
      users.add(owner.id);
      const pageRequest = new AbortController();
      const pending = pendingOpens.get(owner.id) ?? new Set<AbortController>();
      pendingOpens.set(owner.id, pending.add(pageRequest));
      let fetched;
      try {
        fetched = await fetchPage(ticket, server, request.surfaceId, pageRequest.signal);
      } catch {
        fetched = undefined;
      } finally {
        pending.delete(pageRequest);
        if (pending.size === 0 && pendingOpens.get(owner.id) === pending) {
          pendingOpens.delete(owner.id);
        }
      }
      if ((closings.get(owner.id) ?? 0) !== closingsAsked) {
        return { status: "refused", reason: "The window that asked for the prototype is gone." };
      }
      if (fetched === undefined) {
        return { status: "refused", reason: "Octant could not reach the host for the page." };
      }
      const current = host;
      if (
        !ready ||
        current === undefined ||
        current !== hostAsked ||
        owners.has(request.surfaceId)
      ) {
        return { status: "refused", reason: "The prototype surface is not ready." };
      }
      owners.set(request.surfaceId, owner);
      if (fetched.networkToken !== undefined) {
        networkTokens.set(request.surfaceId, fetched.networkToken);
      }
      current.send({
        kind: "open",
        surfaceId: request.surfaceId,
        page: fetched.page,
        width: request.width,
        height: request.height,
        scaleFactor: request.scaleFactor,
        ...(fetched.networkToken === undefined ? {} : { network: true as const }),
        ...(request.permissions.length === 0 ? {} : { permissions: request.permissions }),
        ...(request.connectorApp ? { connectorApp: true as const } : {}),
      });
      return { status: "open" };
    },

    /** The host's answer to a tool call of a connector app page the window opened. */
    answerAppCall: (
      owner: CanvasPrototypeOwner,
      surfaceId: unknown,
      id: unknown,
      payload: unknown,
    ): void => {
      if (!ownedBy(owner, surfaceId)) return;
      if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 0) return;
      if (typeof payload !== "string") return;
      if (Buffer.byteLength(payload, "utf8") > CONNECTOR_APP_RESULT_PAYLOAD_MAX_BYTES) return;
      host?.send({ kind: "app-result", surfaceId, id, payload });
    },

    /** Forwards a person's input to a prototype the window opened. */
    input: (owner: CanvasPrototypeOwner, surfaceId: unknown, value: unknown): void => {
      if (!ownedBy(owner, surfaceId)) return;
      const input = decodeCanvasPrototypeInput(value, options.platform);
      if (input !== undefined) host?.send({ kind: "input", surfaceId, input });
    },

    resize: (
      owner: CanvasPrototypeOwner,
      surfaceId: unknown,
      width: unknown,
      height: unknown,
    ): void => {
      if (!ownedBy(owner, surfaceId)) return;
      if (!wholeIn(width, 1, MAX_WIDTH) || !wholeIn(height, 1, MAX_HEIGHT)) return;
      host?.send({ kind: "resize", surfaceId, width, height });
    },

    /** The window drew the last frame it heard, so the host may send the next. */
    drawn: (owner: CanvasPrototypeOwner, surfaceId: unknown): void => {
      if (!ownedBy(owner, surfaceId)) return;
      host?.send({ kind: "drawn", surfaceId });
    },

    close: (owner: CanvasPrototypeOwner, surfaceId: unknown): void => {
      if (!ownedBy(owner, surfaceId)) return;
      owners.delete(surfaceId);
      forgetNetwork(surfaceId);
      host?.send({ kind: "close", surfaceId });
    },

    /**
     * Closes every prototype a window opened and cancels the ones it is still
     * waiting on, as the window's page goes away. The host stops when no other
     * window uses it; the next prepare starts a new one.
     */
    closeOwnedBy: (
      ownerId: number,
    ): Promise<NativeHelperStopOutcome | { readonly status: "retained" }> => {
      closings.set(ownerId, (closings.get(ownerId) ?? 0) + 1);
      for (const request of pendingOpens.get(ownerId) ?? []) request.abort();
      pendingOpens.delete(ownerId);
      for (const [surfaceId, owner] of owners) {
        if (owner.id !== ownerId) continue;
        owners.delete(surfaceId);
        forgetNetwork(surfaceId);
        host?.send({ kind: "close", surfaceId });
      }
      users.delete(ownerId);
      return users.size === 0 ? stopHost() : Promise.resolve({ status: "retained" });
    },

    /** Stops the prototype host, as the app quits. */
    stop: stopHost,

    /** Whether no host is running or starting: the next prepare starts a fresh one. */
    idle: (): boolean => host === undefined && preparing === undefined,
  });
}

export type CanvasPrototypeSurface = ReturnType<typeof createCanvasPrototypeSurface>;

const HOSTS_UNCHECKED = "Octant could not check the app's declared hosts, so it does not run.";
const OWNER_GONE = "The window that asked for the prototype is gone.";

type RoutedSurface =
  | { readonly kind: "routed"; readonly surface: CanvasPrototypeSurface }
  | { readonly kind: "refused"; readonly reason: string };

/** What the person is told when an app's declared hosts were judged and refused. */
function pinningRefusal(pinning: Extract<CanvasPrototypeHostPinning, { kind: "refused" }>): string {
  switch (pinning.reason) {
    case "unresolvable":
      return `Octant could not find the app's declared host ${pinning.host}, so it does not run.`;
    case "server-unresolvable":
      return `Octant could not find the address of the Octant server at ${pinning.host}, so it cannot check the app's declared hosts and the app does not run.`;
    case "private-address":
    case "octant-address":
      return `The app's declared host ${pinning.host} leads to this computer or a private network, so it does not run.`;
  }
}

/**
 * The prototype surfaces of the app: the no-route host every page runs in,
 * and one host for each set of hosts connector apps' pages declared, started
 * the first time a window prepares for that set.
 *
 * Before a host for declared hosts starts, this process judges where each
 * host leads (`pinConnectorAppHosts`): a name that does not resolve, or that
 * answers any address the Allow network proxy would refuse (this machine, the
 * local network, any address the internet does not route), refuses the whole
 * set, and each admitted name is pinned to one judged address in that host's
 * resolver. The pins are the host process's identity and last as long as it
 * runs: pages that declared the same hosts open in it under the same pins,
 * and once it has stopped the next prepare for those hosts judges them
 * afresh, so a name whose address changed is judged again before any page
 * reaches it at the new address.
 *
 * A host for declared hosts is kept per set, not per page: pages that
 * declared the same hosts may reach the same hosts, and each page's origin
 * is opaque, so they share only that route. It follows the no-route host's
 * lifetime: it runs while a window that prepared it or opened a page in it
 * keeps its page, and stops, under the same bounded escalation, when the
 * last such window goes or the app quits.
 */
export function createCanvasPrototypeSurfaces(options: {
  /** The surface whose host routes these pinned hosts, sorted; none is the no-route host. */
  readonly surfaceFor: (routes: ReadonlyArray<CanvasPrototypeRoute>) => CanvasPrototypeSurface;
  /** Judges where declared hosts lead, and pins each admitted host to one address. */
  readonly pin: (hosts: ReadonlyArray<string>) => Promise<CanvasPrototypeHostPinning>;
}) {
  let noRoute: CanvasPrototypeSurface | undefined;
  // Every surface made, so input and stop reach its host whatever its routes.
  const made = new Set<CanvasPrototypeSurface>();
  // The judgement for each set of declared hosts, by the set's names, until
  // its host has stopped; then the next prepare judges again.
  const judged = new Map<string, Promise<RoutedSurface>>();
  // The surface each set's judgement made, once it has made one.
  const routed = new Map<string, CanvasPrototypeSurface>();
  // Prepares still waiting on each set's judgement. A surface one of them is
  // about to prepare is not forgotten as idle under it.
  const awaiting = new Map<string, number>();
  // How many times each window's page went, and how many times every host was
  // stopped. Judging declared hosts takes a lookup, and a window that reloads
  // or closes meanwhile, or an app that stops its hosts, has already run its
  // cleanup over the surfaces made so far: a host started for it afterwards
  // would run, unowned, until the app quits.
  const departures = new Map<number, number>();
  let lifetime = 0;
  const all = () => [...made];
  /** Forgets every routed surface whose host has stopped and that no prepare waits on. */
  const forgetIdle = () => {
    for (const [key, surface] of routed) {
      if (!surface.idle() || (awaiting.get(key) ?? 0) > 0) continue;
      routed.delete(key);
      judged.delete(key);
      made.delete(surface);
    }
  };
  const surfaceFor = (routes: ReadonlyArray<CanvasPrototypeRoute>) => {
    const surface = options.surfaceFor(routes);
    made.add(surface);
    return surface;
  };
  const routedFor = (hosts: ReadonlyArray<string>): Promise<RoutedSurface> => {
    const key = routesKey(hosts);
    const known = routed.get(key);
    if (known?.idle() === true) {
      judged.delete(key);
      routed.delete(key);
      made.delete(known);
    }
    const judging = judged.get(key);
    if (judging !== undefined) return judging;
    const judgement = options.pin(hosts).then(
      (pinning): RoutedSurface => {
        if (pinning.kind === "refused") {
          return { kind: "refused", reason: pinningRefusal(pinning) };
        }
        const surface = surfaceFor(pinning.routes);
        routed.set(key, surface);
        return { kind: "routed", surface };
      },
      (): RoutedSurface => ({ kind: "refused", reason: HOSTS_UNCHECKED }),
    );
    judged.set(key, judgement);
    // A refusal is not remembered: the next prepare judges again.
    void judgement.then((outcome) => {
      if (outcome.kind === "refused" && judged.get(key) === judgement) judged.delete(key);
    });
    return judgement;
  };
  const settled = async (
    outcomes: ReadonlyArray<Promise<NativeHelperStopOutcome | { readonly status: "retained" }>>,
  ): Promise<NativeHelperStopOutcome | { readonly status: "retained" }> => {
    const results = await Promise.all(outcomes);
    return (
      results.find((outcome) => outcome.status === "failed") ??
      results.find((outcome) => outcome.status === "stopped") ?? { status: "retained" }
    );
  };

  return Object.freeze({
    /**
     * Prepares the host a page runs in: the no-route host, or for a connector
     * app's declared hosts the host that routes exactly those, once they are
     * judged to lead to the public internet. A list Octant would not route,
     * or hosts that lead anywhere else, prepare nothing.
     */
    prepare: async (
      owner: CanvasPrototypeOwner,
      value: unknown,
    ): Promise<CanvasPrototypeSurfacePreparation> => {
      const hosts = admittedConnectorAppHosts(
        isRecord(value) ? (value.connectorAppHosts ?? []) : [],
      );
      if (hosts === undefined) return { status: "unavailable", reason: HOSTS_UNCHECKED };
      if (hosts.length === 0) {
        noRoute ??= surfaceFor([]);
        return await noRoute.prepare(owner);
      }
      const key = routesKey(hosts);
      const departuresAsked = departures.get(owner.id) ?? 0;
      const lifetimeAsked = lifetime;
      awaiting.set(key, (awaiting.get(key) ?? 0) + 1);
      let outcome: RoutedSurface;
      try {
        outcome = await routedFor(hosts);
      } finally {
        const left = (awaiting.get(key) ?? 1) - 1;
        if (left === 0) awaiting.delete(key);
        else awaiting.set(key, left);
      }
      if ((departures.get(owner.id) ?? 0) !== departuresAsked || lifetime !== lifetimeAsked) {
        forgetIdle();
        return { status: "unavailable", reason: OWNER_GONE };
      }
      if (outcome.kind === "refused") return { status: "unavailable", reason: outcome.reason };
      return await outcome.surface.prepare(owner);
    },

    /** Opens a page in the host its declared hosts name; that host was prepared first. */
    open: async (
      owner: CanvasPrototypeOwner,
      value: unknown,
    ): Promise<CanvasPrototypeOpenResult> => {
      const app = isRecord(value) ? decodeConnectorApp(value.connectorApp) : undefined;
      const surface =
        app === undefined
          ? undefined
          : app.hosts.length === 0
            ? noRoute
            : routed.get(routesKey(app.hosts));
      if (surface === undefined) {
        return app === undefined
          ? { status: "refused", reason: "Octant opens only a design page from this host." }
          : { status: "refused", reason: "The prototype surface is not ready." };
      }
      return await surface.open(owner, value);
    },

    // A prototype belongs to one host; the others ignore what they did not open.
    input: (owner: CanvasPrototypeOwner, surfaceId: unknown, value: unknown): void => {
      for (const surface of all()) surface.input(owner, surfaceId, value);
    },
    resize: (owner: CanvasPrototypeOwner, surfaceId: unknown, width: unknown, height: unknown) => {
      for (const surface of all()) surface.resize(owner, surfaceId, width, height);
    },
    drawn: (owner: CanvasPrototypeOwner, surfaceId: unknown): void => {
      for (const surface of all()) surface.drawn(owner, surfaceId);
    },
    answerAppCall: (
      owner: CanvasPrototypeOwner,
      surfaceId: unknown,
      id: unknown,
      payload: unknown,
    ) => {
      for (const surface of all()) surface.answerAppCall(owner, surfaceId, id, payload);
    },
    close: (owner: CanvasPrototypeOwner, surfaceId: unknown): void => {
      for (const surface of all()) surface.close(owner, surfaceId);
    },
    closeOwnedBy: async (ownerId: number) => {
      departures.set(ownerId, (departures.get(ownerId) ?? 0) + 1);
      const outcome = await settled(all().map((surface) => surface.closeOwnedBy(ownerId)));
      forgetIdle();
      return outcome;
    },
    /** Stops every prototype host, as the app quits. */
    stop: async (): Promise<NativeHelperStopOutcome> => {
      lifetime += 1;
      const results = await Promise.all(all().map((surface) => surface.stop()));
      forgetIdle();
      return results.find((outcome) => outcome.status === "failed") ?? { status: "stopped" };
    },
  });
}

export type CanvasPrototypeSurfaces = ReturnType<typeof createCanvasPrototypeSurfaces>;

/**
 * A window's prototypes close with the page that opened them: on a reload or
 * a new page, when its renderer exits (which leaves the window open with no
 * page), and when its contents are destroyed.
 */
export function closeCanvasPrototypesWith(
  contents: CanvasPrototypeOwnerContentsPort,
  surface: () => Pick<CanvasPrototypeSurface, "closeOwnedBy"> | undefined,
): void {
  const close = () => surface()?.closeOwnedBy(contents.id);
  contents.onNavigation(({ isMainFrame, isInPlace }) => {
    if (isMainFrame && !isInPlace) close();
  });
  contents.onRendererGone(close);
  contents.onDestroyed(close);
}

/**
 * Starts the prototype host as a child of this process, with an IPC channel
 * that carries the page's pixels as bytes. The host leaves when the channel
 * closes; one that does not is stopped, then killed, and one still running
 * as the app exits is killed then, so it never outlives the app.
 */
export function spawnCanvasPrototypeHost(
  command: {
    readonly executable: string;
    readonly args: ReadonlyArray<string>;
  },
  lifetime: {
    readonly quitGraceMs?: number;
    /** Runs a listener as the app's process exits, until the returned function is called. */
    readonly onAppExit?: (listener: () => void) => () => void;
  } = {},
): CanvasPrototypeHostConnection {
  const child = spawn(command.executable, [...command.args], {
    stdio: ["ignore", "ignore", "ignore", "ipc"],
    serialization: "advanced",
  });
  const graceMs = lifetime.quitGraceMs ?? HOST_QUIT_GRACE_MS;
  const shutdown = createNativeHelperShutdown({
    child,
    closeGracefully: () => {
      if (child.connected) child.disconnect();
    },
    gracefulMs: graceMs,
    terminateMs: graceMs,
    killMs: graceMs,
  });
  const onAppExit =
    lifetime.onAppExit ??
    ((listener) => {
      process.once("exit", listener);
      return () => process.removeListener("exit", listener);
    });
  const forgetAppExit = onAppExit(() => {
    if (shutdown.state() !== "exited") child.kill("SIGKILL");
  });
  void shutdown.exited.then(forgetAppExit);
  const messages = new Set<(message: unknown) => void>();
  void shutdown.exited.then(() => {
    for (const listener of messages) child.off("message", listener);
    messages.clear();
  });
  return {
    exited: shutdown.exited,
    send: (message) => {
      if (child.connected && shutdown.state() === "running") child.send(message, () => {});
    },
    // The host speaks only the events it declares; anything else is dropped.
    onEvent: (listener) => {
      if (shutdown.state() === "exited") return;
      const messageListener = (message: unknown) => {
        if (
          shutdown.state() === "running" &&
          isRecord(message) &&
          typeof message.kind === "string"
        ) {
          listener(message as CanvasPrototypeHostEvent);
        }
      };
      messages.add(messageListener);
      child.on("message", messageListener);
    },
    onExit: (listener) => {
      void shutdown.exited.then(listener);
    },
    // Closing the channel lets the host quit on its own. One still running a
    // moment later is asked to stop, and a moment after that, killed. The
    // returned promise waits for observed exit through the bounded escalation.
    stop: shutdown.stop,
  };
}
