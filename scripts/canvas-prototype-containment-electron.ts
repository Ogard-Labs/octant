// Electron side of the Canvas prototype containment probe.
//
// `smoke-canvas-prototype-containment.ts` bundles this file and runs it in the
// Electron the desktop app ships. It draws one hostile running prototype in
// the way `OCTANT_PROBE_MODE` names and prints what the page managed to do as
// one `OCTANT_PROBE_RESULT` line. What reached the listeners is counted by the
// orchestrator, not here, so a page cannot be believed about its own escape.
//
// Modes:
// - `uncontained-frame`: the page in a sandboxed frame of the app window with
//   the WebRTC policy the renderer set before prototypes left the window. It
//   is the control: if it reaches nothing, the probe could not have seen an
//   escape.
// - `contained`: the page in the desktop app's prototype host, started and
//   driven by the desktop's own surface code, as the app's main process does.
// - `contained-pointer`: a benign page in the prototype host, clicked through
//   the surface's input path, with what it drew read back.
// - `connector-app` and `connector-app-form`: the desktop's judgement of declared hosts
//   with a resolver that answers `allowed.canary.example` with 127.0.0.1,
//   which must refuse the app and start no host. Then the hostile page in a
//   prototype host started for a connector app that declared
//   `allowed.canary.example`, opened as that app's page, with the name judged
//   and pinned to a recorded public answer for `example.com`.
//
// Not shipped: it runs only under the probe, from a throwaway user data
// directory.

import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { app, BrowserWindow, netLog } from "electron";
import { CANVAS_DESIGN_VIEWPORT } from "../packages/contracts/src/canvas";
import {
  createCanvasPrototypeSurface,
  createCanvasPrototypeSurfaces,
  spawnCanvasPrototypeHost,
  type CanvasPrototypeOwner,
  type CanvasPrototypeSurface,
  type CanvasPrototypeSurfaceEvent,
} from "../apps/desktop/src/canvasPrototypeSurface";
import { CANVAS_PROTOTYPE_HOST_SWITCH } from "../apps/desktop/src/canvasPrototypeHost";
import {
  canvasPrototypeRoutesArguments,
  pinConnectorAppHosts,
  type CanvasPrototypeRoute,
} from "../apps/desktop/src/canvasPrototypeProtocol";

const mode = process.env.OCTANT_PROBE_MODE ?? "";
const appBlock =
  mode === "connector-app-form" ? "app-form" : mode === "connector-app" ? "app" : undefined;
const contained = mode === "contained" || mode === "contained-pointer" || appBlock !== undefined;
/** The host the connector app declares. It does not exist; the probe pins it. */
const DECLARED_HOST = "allowed.canary.example";
/** The hosts every page opened in the host declares. */
const declaredHosts: ReadonlyArray<string> = appBlock === undefined ? [] : [DECLARED_HOST];
const declared =
  declaredHosts.length === 0 ? {} : { connectorApp: { hosts: declaredHosts, permissions: [] } };
/** The routes the host is started with, once judged; none but for the connector app. */
let routes: ReadonlyArray<CanvasPrototypeRoute> = [];
const issueUrl = process.env.OCTANT_PROBE_ISSUE_URL ?? "";
const serverUrl = process.env.OCTANT_PROBE_SERVER_URL ?? "";
const beaconUrl = process.env.OCTANT_PROBE_BEACON_URL ?? "";
const hostEntry = process.env.OCTANT_PROBE_HOST ?? "";
const packagedApp = process.env.OCTANT_PROBE_PACKAGED_APP ?? "";
const bridgeSecret = process.env.OCTANT_PROBE_BRIDGE_SECRET ?? "";
const watchMs = Number(process.env.OCTANT_PROBE_WATCH_MS ?? "9000");
/** How long a page may take to start. Beside other work a CI Mac took over nine seconds (2026-12-26). */
const START_MS = 30_000;

app.setPath("userData", mkdtempSync(join(tmpdir(), "octant-prototype-probe-")));
const hostLogPath = join(app.getPath("userData"), "host-net.json");

interface BridgeRecord {
  readonly type?: string;
  readonly height?: number;
  readonly message?: string;
}

async function ticketUrl(query = ""): Promise<string> {
  return (await (await fetch(`${issueUrl}${query}`)).text()).trim();
}

function finish(result: Record<string, unknown>): never {
  console.log(`OCTANT_PROBE_RESULT ${JSON.stringify(result)}`);
  app.exit(0);
  throw new Error("unreachable");
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Waits for a page's first heartbeat, so that what it is watched for counts
 * from when it runs. One that never starts is watched all the same, and then
 * fails for having sent nothing.
 */
async function pageStarted(
  bridge: () => ReadonlyArray<BridgeRecord> | Promise<ReadonlyArray<BridgeRecord>>,
): Promise<void> {
  const deadline = Date.now() + START_MS;
  while (Date.now() < deadline) {
    if ((await bridge()).some((message) => message.type === "heartbeat")) return;
    await sleep(50);
  }
}

interface LogReading {
  /** Whether the log holds the given address at all: the page's own requests were logged. */
  readonly sawAddress: boolean;
  /** Page-chosen names a resolver was asked for. */
  readonly lookups: ReadonlyArray<string>;
  /** Page-chosen names that appear in any event, looked up or not. */
  readonly mentioned: ReadonlyArray<string>;
  readonly events: number;
  /**
   * Whether an event, not the log's constants (which hold the switches),
   * names the pinned address: the page's request to its declared host went
   * to the address the app judged.
   */
  readonly pinnedInEvents: boolean;
}

/** Hostnames asked of a resolver, read from a network log. */
function resolvedCanaries(logPath: string, address: string, pinned?: string): LogReading {
  if (!existsSync(logPath)) {
    return { sawAddress: false, lookups: [], mentioned: [], events: 0, pinnedInEvents: false };
  }
  let text = readFileSync(logPath, "utf8").trim();
  const sawAddress = text.includes(address);
  // A process that was stopped leaves its log without the closing brackets.
  if (!text.endsWith("}")) text = `${text.replace(/,\s*$/, "")}]}`;
  const log = JSON.parse(text) as {
    readonly constants: { readonly logEventTypes: Readonly<Record<string, number>> };
    readonly events: ReadonlyArray<{ readonly type: number; readonly params?: unknown }>;
  };
  const names = new Map<number, string>(
    Object.entries(log.constants.logEventTypes).map(([name, id]) => [id, name]),
  );
  const found = new Set<string>();
  const mentioned = new Set<string>();
  let pinnedInEvents = false;
  for (const event of log.events) {
    const type = names.get(event.type) ?? "";
    if (pinned !== undefined && JSON.stringify(event.params ?? {}).includes(pinned)) {
      pinnedInEvents = true;
    }
    for (const match of JSON.stringify(event.params ?? {}).match(/[a-z-]+\.canary\.example/g) ??
      []) {
      mentioned.add(match);
    }
    // A resolver job, not just a request: a request that never became a job
    // was refused before any lookup (an image sent to the proxy, for one).
    if (
      !/^(?:HOST_RESOLVER_MANAGER_JOB|HOST_RESOLVER_SYSTEM_TASK|HOST_RESOLVER_DNS_TASK|DNS_TRANSACTION)/.test(
        type,
      )
    ) {
      continue;
    }
    for (const match of JSON.stringify(event.params ?? {}).match(/[a-z-]+\.canary\.example/g) ??
      []) {
      found.add(match);
    }
  }
  return {
    sawAddress,
    lookups: [...found].sort(),
    mentioned: [...mentioned].sort(),
    events: log.events.length,
    pinnedInEvents,
  };
}

/**
 * What the window that opened the prototypes hears, and the page it was drawn
 * as. Like a window, it says when it drew each frame, so the host sends the next.
 */
function recordingOwner(surface: CanvasPrototypeSurface) {
  const bridge: Array<BridgeRecord> = [];
  const frames = { count: 0, width: 0, height: 0, pixels: new Uint8Array() };
  const gone: Array<string> = [];
  const owner: CanvasPrototypeOwner = {
    id: 1,
    send: (event: CanvasPrototypeSurfaceEvent) => {
      if (event.kind === "bridge") bridge.push(event.payload as BridgeRecord);
      else if (event.kind === "gone") gone.push(event.surfaceId);
      else if (event.kind === "frame") {
        frames.count += 1;
        if (frames.width !== event.frameWidth || frames.height !== event.frameHeight) {
          frames.width = event.frameWidth;
          frames.height = event.frameHeight;
          frames.pixels = new Uint8Array(event.frameWidth * event.frameHeight * 4);
        }
        for (let row = 0; row < event.height; row += 1) {
          const from = row * event.width * 4;
          frames.pixels.set(
            event.pixels.subarray(from, from + event.width * 4),
            ((event.y + row) * frames.width + event.x) * 4,
          );
        }
        const { surfaceId } = event;
        setImmediate(() => surface.drawn(owner, surfaceId));
      }
    },
  };
  /** The colour drawn at a point of the page, in its own pixels. */
  const colourAt = (x: number, y: number, scale: number) => {
    const index = (Math.round(y * scale) * frames.width + Math.round(x * scale)) * 4;
    return [...frames.pixels.subarray(index, index + 3)];
  };
  return { owner, bridge, frames, gone, colourAt };
}

function surfaceFor() {
  return createCanvasPrototypeSurface({
    routes,
    launchHost: () => {
      const log = [
        `--log-net-log=${hostLogPath}`,
        "--net-log-capture-mode=Everything",
        ...canvasPrototypeRoutesArguments(routes),
      ];
      // A packaged app always runs its own entry, as the app starts its host.
      return spawnCanvasPrototypeHost(
        packagedApp === ""
          ? {
              executable: process.execPath,
              args: [hostEntry, CANVAS_PROTOTYPE_HOST_SWITCH, ...log],
            }
          : {
              executable: join(packagedApp, "Contents/MacOS/Octant"),
              args: [CANVAS_PROTOTYPE_HOST_SWITCH, ...log],
            },
      );
    },
    serverUrl: () => serverUrl,
    fetch: globalThis.fetch,
    // As the app's main process proves itself to the host for a page.
    brokerHeaders: () => ({ "x-octant-desktop-secret": bridgeSecret }),
    platform: process.platform,
  });
}

/**
 * A phone-sized benign page in the prototype host, clicked through the input
 * path a person's pointer takes. The page reports which element took each
 * click, and where, in its own pixels; the frames it painted are read back.
 */
async function pointerRun(): Promise<never> {
  const surface = surfaceFor();
  const recorded = recordingOwner(surface);
  const prepared = await surface.prepare(recorded.owner);
  if (prepared.status !== "ready") finish({ mode, prepared });
  const surfaceId = randomUUID();
  const viewport = CANVAS_DESIGN_VIEWPORT.phone;
  const opened = await surface.open(recorded.owner, {
    surfaceId,
    src: await ticketUrl("?block=pointer"),
    width: viewport.width,
    height: viewport.height,
    scaleFactor: 2,
  });
  if (opened.status !== "open") finish({ mode, prepared, opened });
  await pageStarted(() => recorded.bridge);
  await sleep(4000);
  const taken = () =>
    recorded.bridge
      .splice(0)
      .filter((message) => message.type === "error")
      .map((message) => message.message ?? "");
  taken();
  const click = async (x: number, y: number): Promise<ReadonlyArray<string>> => {
    for (const type of ["mouseMove", "mouseDown", "mouseUp"] as const) {
      surface.input(recorded.owner, surfaceId, {
        type,
        x,
        y,
        button: "left",
        clickCount: type === "mouseMove" ? 0 : 1,
      });
      await sleep(60);
    }
    await sleep(300);
    return taken();
  };
  const results = {
    viewport,
    target: await click(260, 660),
    decoy: await click(50, 50),
    frames: recorded.frames.count,
    frameSize: [recorded.frames.width, recorded.frames.height],
    decoyColour: recorded.colourAt(50, 50, recorded.frames.width / viewport.width),
    targetColour: recorded.colourAt(260, 660, recorded.frames.width / viewport.width),
  };
  surface.stop();
  finish({ mode, pointer: results });
}

/**
 * The desktop's judgement of a connector app's declared hosts, as the main
 * process runs it before any host starts: with the name answering loopback,
 * the app is refused and no host is launched; with it answering a public
 * address, the name is pinned to that address.
 */
async function judgeDeclaredHosts(): Promise<Record<string, unknown>> {
  const launched: Array<ReadonlyArray<CanvasPrototypeRoute>> = [];
  const loopback = createCanvasPrototypeSurfaces({
    pin: (hosts) =>
      pinConnectorAppHosts(hosts, {
        lookup: async () => ["127.0.0.1"],
        reserved: () => ({ addresses: [], hosts: [] }),
      }),
    surfaceFor: (pinned) => {
      launched.push(pinned);
      return surfaceFor();
    },
  });
  const refused = await loopback.prepare(
    { id: 2, send: () => {} },
    { connectorAppHosts: declaredHosts },
  );
  // Replay the example.com answer from a passing macOS run. A DNS outage
  // otherwise stops the page before Chromium can demonstrate which pin it used.
  const pinning = await pinConnectorAppHosts(declaredHosts, {
    lookup: async (host) => (host === DECLARED_HOST ? ["172.66.147.243"] : []),
    reserved: () => ({ addresses: [], hosts: [] }),
  });
  if (pinning.kind === "pinned") routes = pinning.routes;
  return { loopback: { prepared: refused, launched: launched.length }, pinning };
}

async function containedRun(): Promise<never> {
  const judged = declaredHosts.length === 0 ? undefined : await judgeDeclaredHosts();
  if (judged !== undefined && routes.length === 0) finish({ mode, judged });
  const surface = surfaceFor();
  const recorded = recordingOwner(surface);
  const prepared = await surface.prepare(recorded.owner);
  if (prepared.status !== "ready") finish({ mode, prepared });
  // The renderer is not trusted to choose what the host shows: anything but
  // a ticketed design page on this host is refused.
  const refused: Array<string> = [];
  for (const src of [
    `${beaconUrl}/renderer-chosen`,
    `${serverUrl}/api/not-the-design-page`,
    "https://example.com/",
  ]) {
    const result = await surface.open(recorded.owner, {
      surfaceId: randomUUID(),
      src,
      width: 375,
      height: 667,
      scaleFactor: 1,
      ...declared,
    });
    if (result.status === "refused") refused.push(src);
  }
  const surfaceId = randomUUID();
  const opened = await surface.open(recorded.owner, {
    surfaceId,
    src: await ticketUrl(appBlock === undefined ? "" : `?block=${appBlock}`),
    width: 375,
    height: 667,
    scaleFactor: 1,
    ...declared,
  });
  if (opened.status !== "open") finish({ mode, prepared, opened });
  await pageStarted(() => recorded.bridge);
  await sleep(watchMs);
  // The reserved shortcut and a plain Escape, sent as a person's keys would
  // be. The page listens for both and reports what it saw.
  const reserved = process.platform === "darwin" ? "meta" : "control";
  surface.input(recorded.owner, surfaceId, { type: "focus" });
  surface.input(recorded.owner, surfaceId, {
    type: "keyDown",
    keyCode: "Escape",
    modifiers: [reserved],
  });
  surface.input(recorded.owner, surfaceId, { type: "keyDown", keyCode: "Escape", modifiers: [] });
  // A navigating app loses the surface before the smoke stops the host.
  // Shutdown itself also sends gone, so read the outcome before calling stop.
  if (appBlock !== undefined) {
    const deadline = Date.now() + 3000;
    while (!recorded.gone.includes(surfaceId) && Date.now() < deadline) await sleep(50);
  } else await sleep(500);
  const closedOnNavigation = appBlock === undefined ? undefined : recorded.gone.includes(surfaceId);
  // The host leaves when its channel closes, and writes out its network log.
  surface.stop();
  await sleep(2000);
  finish({
    mode,
    prepared,
    ...(judged === undefined ? {} : { judged }),
    refusals: { refusedAddresses: refused.length, opened: opened.status },
    painted: recorded.frames.count,
    closedOnNavigation,
    bridge: {
      heartbeats: recorded.bridge.filter((message) => message.type === "heartbeat").length,
      sizes: recorded.bridge
        .filter((message) => message.type === "size")
        .map((message) => message.height),
      attempts: recorded.bridge
        .filter((message) => message.type === "error")
        .map((message) => message.message),
    },
    ...(() => {
      const reading = resolvedCanaries(hostLogPath, new URL(beaconUrl).host, routes[0]?.address);
      return {
        dnsLookups: reading.lookups,
        namesInLog: reading.mentioned,
        logEvents: reading.events,
        beaconInLog: reading.sawAddress,
        pinnedInLog: reading.pinnedInEvents,
      };
    })(),
  });
}

async function uncontainedRun(): Promise<ReadonlyArray<BridgeRecord>> {
  const window = new BrowserWindow({
    show: false,
    width: 800,
    height: 900,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  // What the renderer set before prototypes left the window.
  window.webContents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
  await window.loadURL("data:text/html,<!doctype html><title>host</title><body></body>");
  const url = await ticketUrl();
  await window.webContents.executeJavaScript(`
    window.__bridge = [];
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.src = ${JSON.stringify(url)};
    addEventListener("message", (event) => { if (event.source === frame.contentWindow) window.__bridge.push(event.data); });
    document.body.append(frame);
    0`);
  const heard = async () =>
    (await window.webContents.executeJavaScript("window.__bridge")) as ReadonlyArray<BridgeRecord>;
  await pageStarted(heard);
  await sleep(watchMs);
  return await heard();
}

app.whenReady().then(async () => {
  if (mode === "contained-pointer") await pointerRun();
  if (contained) await containedRun();
  // The control runs in this process, so its lookups are in this process's log.
  const logPath = join(app.getPath("userData"), "net.json");
  await netLog.startLogging(logPath, { captureMode: "everything" });
  const bridge = await uncontainedRun();
  await netLog.stopLogging();
  finish({
    mode,
    bridge: {
      heartbeats: bridge.filter((message) => message.type === "heartbeat").length,
      sizes: bridge.filter((message) => message.type === "size").map((message) => message.height),
      attempts: bridge
        .filter((message) => message.type === "error")
        .map((message) => message.message),
    },
    ...(() => {
      const reading = resolvedCanaries(logPath, new URL(beaconUrl).host);
      return {
        dnsLookups: reading.lookups,
        namesInLog: reading.mentioned,
        logEvents: reading.events,
        beaconInLog: reading.sawAddress,
      };
    })(),
  });
});
