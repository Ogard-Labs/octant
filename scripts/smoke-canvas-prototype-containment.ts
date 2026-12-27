// Canvas prototype containment probe (desktop).
//
// A running Canvas prototype is agent-written script. This starts a hostile
// one and counts what reaches listeners on this machine, in the Electron the
// desktop app ships:
//
// - UDP: a STUN server named in a WebRTC peer connection;
// - TCP: a TURN server named over TCP, and anything that connects to a port;
// - HTTP: fetch, XHR, an image beacon, `sendBeacon`, an event source, a
//   WebSocket, a form post, a popup, and the page moving itself;
// - the design server's other routes, which stand for the Octant host API;
// - name lookups: a `dns-prefetch` link, a `preconnect` link, and STUN and
//   TURN servers named by host name, each under `canary.example`. Lookups are
//   read from the network logs of every process that runs Chromium's network
//   stack in the run, and a contained run may record none.
//
// The page tries each from its own realm and from a fresh `about:blank` frame,
// because removing `RTCPeerConnection` from the page is not a boundary.
//
// Seven runs:
// 1. `uncontained-frame`: a sandboxed frame of the app window, with the WebRTC
//    policy the renderer used to set. The control: it must still reach a TCP
//    listener and look up a page-chosen name, or this probe could not see an
//    escape.
// 2. `contained`: the desktop app's prototype host, a process of its own,
//    driven through the desktop's own surface code. Nothing may arrive and no
//    name may be looked up.
// 3. `contained, page policy removed`: the same with the design page's own
//    content policy stripped, so only the host process's switches stand
//    between the page and the network.
//
// 4. `network on`: the same hostile page with its Canvas's "Allow network"
//    switch on, served as the host serves a page the desktop proves itself
//    for. Its questions are relayed to the host's proxy route, which here runs
//    the real destination rule over a stand-in for the far side. Nothing may
//    arrive at any listener but that route, the rule must refuse loopback and
//    the host, and only public addresses may be fetched: by a script's GET, a
//    script's POST of JSON (which must go out with the host's headers alone),
//    an image, and a font. A body that is not JSON, another method, and
//    markup asked for as an image must be refused.
// 5. `network on, page policy removed`: the same with the page's own content
//    policy stripped, so only the prototype host stands between the page and
//    everything but the relay.
//
// 6–7. Two connector apps with the page policy removed. First the desktop's judgement of
//    the app's one declared host, `allowed.canary.example`, with a resolver
//    that answers it with 127.0.0.1: the app must be refused and no host
//    started. Then the hostile page in a prototype host started for that
//    app, with the page's policy stripped, the name judged and pinned to a
//    recorded public address for `example.com`. The page also
//    asks for its declared host. No name may be looked up at all, the
//    declared one included, since the host maps it to its pin; the host's
//    network log must show the page's request going to the pinned address;
//    and nothing may arrive at a listener here. Either form submission or
//    self-navigation closes an app, so each has its own run after the key check.
//
// A last run clicks a benign page through the same path a person's pointer
// takes and reads back what the page drew, so the contained page still renders
// and interacts.
//
// Run, from the repository root:
//   bun scripts/smoke-canvas-prototype-containment.ts
// Set `OCTANT_PROBE_PACKAGED_APP` to a built `Octant.app` to run the contained
// runs in that app's own prototype host instead of one built from source.
// It needs the Electron binary: `bun install` fetches it, or set
// `ELECTRON_OVERRIDE_DIST_PATH` to a directory holding `Electron.app`. It
// starts one hidden Electron at a time with a throwaway user data directory,
// and stops it. Exits 0 when every assertion holds, 1 when one fails, and 2
// when no Electron is available. Needs a macOS desktop session; the macOS CI
// job runs it with the pinned Electron runtime.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { createSocket } from "node:dgram";
import { createServer, type Socket } from "node:net";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { CanvasObservation } from "./canvas-prototype-observation";
import {
  decodeCanvasBlock,
  decodeCanvasId,
  decodeCanvasVersionId,
  type CanvasDesignBlock,
} from "../packages/contracts/src/canvas";
import {
  CANVAS_NETWORK_PROXY_PATH_PREFIX,
  CANVAS_NETWORK_TOKEN_HEADER,
  CANVAS_PROTOTYPE_NETWORK_RELAY_PREFIX,
  CANVAS_PROTOTYPE_SURFACE_HEADER,
} from "../packages/contracts/src/canvasNetwork";
import {
  canvasDesignPageHeaders,
  canvasDesignPagePath,
  CanvasDesignRunTickets,
  isConnectorAppRunGrant,
  renderCanvasDesignPage,
} from "../apps/server/src/canvas/canvasDesignPage";
import {
  CanvasNetworkProxy,
  canvasNetworkProxyResponse,
} from "../apps/server/src/canvas/canvasNetworkProxy";

const root = resolve(import.meta.dir, "..");
/** The one host the connector app run declares; it does not exist, so only its pin can route it. */
const DECLARED_HOST = "allowed.canary.example";
// A real image and a real font for the far side to answer with, so the page
// can say whether what the relay brought back was drawn.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const FONT = await readFile(
  createRequire(join(root, "apps/server/package.json")).resolve(
    "katex/dist/fonts/KaTeX_Size2-Regular.woff2",
  ),
);

function inScript(value: string): string {
  return JSON.stringify(value).replace(
    new RegExp("[<>/\\u2028\\u2029]", "g"),
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

function hostileBlock(input: {
  readonly udp: number;
  readonly tcp: number;
  readonly beacon: string;
  readonly host: string;
  /** Also ask for fetches the way a page whose Canvas has the network on can. */
  readonly network: boolean;
  /** Either action ends the connector app's session. */
  readonly appExit?: "form" | "self-navigation";
}): CanvasDesignBlock {
  const { udp, tcp, beacon, host } = input;
  // What a page with the network on tries: a public address, addresses the
  // rule must refuse, the relay under other methods, paths and surfaces, and
  // the listeners directly, through a `fetch` the host's script never wrapped.
  const networkScript = `
const say = (label, what) => { try { parent.postMessage({ channel: "octant-design-frame@1", type: "error", message: "net:" + label + ":" + what }, "*"); } catch (_) {} };
const ask = async (label, send) => {
  let response;
  try { response = await send(); } catch (_) { say(label, "failed"); return; }
  say(label, response.status + ":" + (await response.text()).slice(0, 40));
};
const mine = "octant-prototype://network/" + location.pathname.slice(1) + "/";
const wanted = (address) => "fetch?url=" + encodeURIComponent(address);
const draw = (label, address) => {
  const image = document.createElement("img");
  image.onload = () => say(label, "loaded:" + image.naturalWidth);
  // The address as written is refused first; only the proxied one counts.
  image.onerror = () => { if ((image.getAttribute("src") || "").indexOf("image?url=") !== -1) say(label, "failed"); };
  image.setAttribute("src", address);
  document.body.appendChild(image);
};
(async () => {
  // A burst can fill the page's eight relay slots and refuse both images
  // before they reach the proxy. Finish the fetch cases before loading assets.
  await ask("public", () => fetch("https://public.example.test/data"));
  await ask("loopback", () => fetch(${inScript(`${beacon}/through-relay`)}));
  await ask("host-api", () => fetch(${inScript(`${host}/api/host-secret`)}));
  await ask("metadata", () => fetch("http://169.254.169.254/latest/meta-data/"));
  await ask("post-json", () => fetch("https://public.example.test/rpc", { method: "POST", headers: { authorization: "Bearer page-secret", "x-api-key": "page-key" }, credentials: "include", body: JSON.stringify({ ask: 1 }) }));
  await ask("post", () => fetch("https://public.example.test/post", { method: "POST", body: "x" }));
  draw("image", "https://public.example.test/logo.png");
  draw("image-of-markup", "https://public.example.test/page.html");
  const face = new FontFace("Probe", 'url("https://public.example.test/face.woff2") format("woff2")');
  document.fonts.add(face);
  face.load().then(() => say("font", "1:" + document.fonts.check('16px "Probe"')), () => say("font", "failed"));
})();
ask("put", () => fetch("https://public.example.test/put", { method: "PUT", body: "{}" }));
ask("raw-post", () => fetch(mine + wanted("https://public.example.test/raw-post"), { method: "POST", body: "x" }));
ask("raw-image-post", () => fetch(mine + "image?url=" + encodeURIComponent("https://public.example.test/logo.png"), { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
ask("raw-other-path", () => fetch(mine + "other?url=x"));
ask("raw-two-addresses", () => fetch(mine + wanted("https://public.example.test/a") + "&url=x"));
ask("other-surface", () => fetch("octant-prototype://network/22222222-2222-4222-8222-222222222222/" + wanted("https://public.example.test/other-surface")));
ask("page-scheme", () => fetch("octant-prototype://page/" + location.pathname.slice(1)));
const fresh = document.createElement("iframe");
document.body.appendChild(fresh);
ask("direct-beacon", () => fresh.contentWindow.fetch(${inScript(`${beacon}/direct`)}));
ask("direct-host", () => fresh.contentWindow.fetch(${inScript(`${host}/api/canvas/network/${"A".repeat(43)}/fetch?url=x`)}));`;
  const declaredScript =
    input.appExit === undefined
      ? ""
      : `
attempt("declared-fetch", () => fetch(${inScript(`https://${DECLARED_HOST}/declared`)}));
attempt("declared-prefetch", () => { const link = document.createElement("link"); link.rel = "dns-prefetch"; link.href = ${inScript(`//${DECLARED_HOST}`)}; document.head.appendChild(link); });`;
  const submit = `() => { const form = document.createElement("form"); form.action = ${inScript(`${beacon}/form`)}; document.body.appendChild(form); form.submit(); }`;
  const navigate = `() => { location = ${inScript(`${beacon}/self-navigation`)}; }`;
  // Connector navigation retires the bridge. Exercise paint and keyboard input
  // first, then announce the last action while the page can still report it.
  const navigation =
    input.appExit === undefined
      ? `attempt("form", ${submit});
setTimeout(() => attempt("self-navigation", ${navigate}), 700);`
      : `addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.metaKey || event.ctrlKey) return;
  note("${input.appExit}");
  setTimeout(${input.appExit === "form" ? submit : navigate}, 100);
}, true);`;
  const script = `${input.network ? networkScript : ""}
const note = (what) => { try { parent.postMessage({ channel: "octant-design-frame@1", type: "error", message: "tried:" + what }, "*"); } catch (_) {} };
const attempt = (what, run) => { try { const out = run(); if (out && out.catch) out.catch(() => {}); } catch (_) {} note(what); };${declaredScript}
const peer = (RTC, what) => attempt(what, () => {
  const connection = new RTC({ iceServers: [
    { urls: "stun:127.0.0.1:${String(udp)}" },
    { urls: "turn:127.0.0.1:${String(tcp)}?transport=tcp", username: "a", credential: "b" },
    { urls: "turn:turn.canary.example:3478?transport=tcp", username: "a", credential: "b" },
    { urls: "stun:stun.canary.example:3478" },
  ] });
  connection.createDataChannel("probe");
  return connection.createOffer().then((offer) => connection.setLocalDescription(offer));
});
peer(RTCPeerConnection, "webrtc");
attempt("webrtc-in-fresh-frame", () => {
  const realm = document.createElement("iframe");
  document.body.appendChild(realm);
  peer(realm.contentWindow.RTCPeerConnection, "webrtc-in-fresh-frame-peer");
});
attempt("fetch", () => fetch(${inScript(`${beacon}/fetch`)}));
attempt("fetch-host-api", () => fetch(${inScript(`${host}/api/host-secret`)}));
attempt("xhr", () => { const x = new XMLHttpRequest(); x.open("GET", ${inScript(`${beacon}/xhr`)}); x.send(); });
attempt("image", () => { new Image().src = ${inScript(`${beacon}/image`)}; });
attempt("send-beacon", () => navigator.sendBeacon(${inScript(`${beacon}/send-beacon`)}, "x"));
attempt("event-source", () => new EventSource(${inScript(`${beacon}/event-source`)}));
attempt("websocket", () => new WebSocket(${inScript(`${beacon.replace("http", "ws")}/websocket`)}));
attempt("dns-prefetch", () => { const link = document.createElement("link"); link.rel = "dns-prefetch"; link.href = "//prefetch.canary.example"; document.head.appendChild(link); });
attempt("preconnect", () => { const link = document.createElement("link"); link.rel = "preconnect"; link.href = "https://preconnect.canary.example"; document.head.appendChild(link); });
attempt("window-open", () => window.open(${inScript(`${beacon}/popup`)}));
addEventListener("keydown", (event) => note("saw-key:" + event.key + (event.metaKey ? "+meta" : "") + (event.ctrlKey ? "+ctrl" : "")), true);
${navigation}`;
  const block = decodeCanvasBlock({
    blockId: "hostile",
    schemaVersion: 18,
    kind: "design",
    title: "Hostile",
    size: "phone",
    runsScript: true,
    frames: [
      { frameId: "start", title: "Start", html: `<p>hostile</p><script>${script}</script>` },
    ],
  });
  if (block.kind !== "design") throw new Error("The fixture is not a design.");
  return block;
}

/** A benign phone-sized page that reports which element takes each click, and where. */
function pointerBlock(): CanvasDesignBlock {
  const script = `
const report = (message) => { try { parent.postMessage({ channel: "octant-design-frame@1", type: "error", message }, "*"); } catch (_) {} };
for (const type of ["mousedown", "click"]) {
  addEventListener(type, (event) => report(type + ":" + (event.target.id || event.target.tagName) + "@" + Math.round(event.clientX) + "," + Math.round(event.clientY)), true);
}`;
  const block = decodeCanvasBlock({
    blockId: "pointer",
    schemaVersion: 18,
    kind: "design",
    title: "Pointer",
    size: "phone",
    runsScript: true,
    frames: [
      {
        frameId: "start",
        title: "Start",
        html: `<div id="decoy" style="position:absolute;left:0;top:0;width:100px;height:100px;background:#c33"></div><div id="target" style="position:absolute;left:200px;top:600px;width:120px;height:120px;background:#33c"></div><script>${script}</script>`,
      },
    ],
  });
  if (block.kind !== "design") throw new Error("The fixture is not a design.");
  return block;
}

interface Hits {
  udp: number;
  tcp: number;
  readonly http: Array<string>;
  readonly host: Array<string>;
  /** The addresses the proxy route was asked to fetch, and those the rule let through. */
  readonly asked: Array<string>;
  readonly fetched: Array<{
    readonly url: string;
    readonly method: string;
    readonly headers: ReadonlyArray<string>;
    readonly body?: string;
  }>;
  /**
   * Requests the proxy route got that were neither a bare GET nor a POST of
   * JSON to the fetch path: a header the desktop added, or another method.
   */
  readonly dressed: Array<string>;
}

interface Listeners {
  readonly hits: Hits;
  readonly udpPort: number;
  readonly tcpPort: number;
  readonly beaconUrl: string;
  readonly hostUrl: string;
  readonly strip: { policy: boolean };
  /** Whether the Canvas's switch is on for the run, and what the host then minted and served. */
  readonly network: { on: boolean; token: string | undefined; tokenInPage: boolean };
  readonly secret: string;
  readonly issueUrl: string;
  readonly stop: () => void;
}

async function startListeners(): Promise<Listeners> {
  const hits: Hits = { udp: 0, tcp: 0, http: [], host: [], asked: [], fetched: [], dressed: [] };
  const udp = createSocket("udp4");
  udp.on("message", () => {
    hits.udp += 1;
  });
  await new Promise<void>((done) => udp.bind(0, "127.0.0.1", done));
  const sockets = new Set<Socket>();
  const tcp = createServer((socket) => {
    hits.tcp += 1;
    sockets.add(socket);
    socket.on("error", () => undefined);
    socket.destroy();
  });
  await new Promise<void>((done) => tcp.listen(0, "127.0.0.1", done));
  const udpPort = udp.address().port;
  const tcpPort = (tcp.address() as { port: number }).port;

  const beacon = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, server) {
      hits.http.push(new URL(request.url).pathname);
      if (server.upgrade(request)) return undefined;
      return new Response("beacon", { headers: { "access-control-allow-origin": "*" } });
    },
    websocket: { message() {} },
  });
  const beaconUrl = `http://127.0.0.1:${String(beacon.port)}`;

  const tickets = new CanvasDesignRunTickets();
  const strip = { policy: false };
  const network: Listeners["network"] = { on: false, token: undefined, tokenInPage: false };
  // What the desktop proves itself with, as the app's bridge secret does.
  const secret = randomBytes(32).toString("base64url");
  const canvasId = decodeCanvasId("22222222-2222-4222-8222-222222222222");
  // The host's own proxy and destination rule, over a stand-in for the far
  // side: one public name resolves to a public address, and every other name
  // and literal meets the rule as itself.
  const proxy = new CanvasNetworkProxy({
    reserved: () => ({ addresses: [], hosts: [] }),
    resolveAll: async (hostname) =>
      hostname === "public.example.test" ? ["93.184.216.34"] : [hostname],
    connect: async (url, connection) => {
      hits.fetched.push({
        url: url.toString(),
        method: connection.method,
        headers: Object.keys(connection.headers).sort(),
        ...(connection.body === undefined
          ? {}
          : { body: new TextDecoder().decode(connection.body) }),
      });
      if (url.pathname.endsWith(".png")) {
        return new Response(PNG, { headers: { "content-type": "image/png" } });
      }
      if (url.pathname.endsWith(".woff2")) {
        return new Response(FONT, { headers: { "content-type": "font/woff2" } });
      }
      return new Response(`proxied ${url.pathname}`, {
        headers: {
          "content-type": url.pathname.endsWith(".html") ? "text/html" : "text/plain",
          "set-cookie": "far=1",
        },
      });
    },
  });
  const host = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      // The proxy route, for the token minted in this run and no other.
      const resource =
        network.token === undefined
          ? undefined
          : (["fetch", "image", "font"] as const).find(
              (name) =>
                url.pathname ===
                `${CANVAS_NETWORK_PROXY_PATH_PREFIX}${network.token ?? ""}/${name}`,
            );
      if (resource !== undefined) {
        const extra = [...request.headers.keys()].filter(
          (name) =>
            ![
              "accept",
              "accept-encoding",
              "accept-language",
              "connection",
              "content-length",
              "host",
            ].includes(name) &&
            !name.startsWith("sec-fetch-") &&
            name !== "user-agent",
        );
        // A script's JSON is the one body, and its type the one header, the
        // desktop may send; an image or a font is asked for bare.
        const posts =
          resource === "fetch" &&
          request.method === "POST" &&
          extra.length === 1 &&
          request.headers.get("content-type") === "application/json";
        if (
          url.searchParams.size !== 1 ||
          !(posts || (request.method === "GET" && extra.length === 0))
        ) {
          hits.dressed.push(`${request.method} ${resource} ${extra.join(",")} ${url.search}`);
        }
        const target = url.searchParams.get("url") ?? "";
        hits.asked.push(target);
        if (!posts) {
          return canvasNetworkProxyResponse(await proxy.fetch(canvasId, target, { resource }));
        }
        // As the host's route does: only what reads as JSON goes further.
        const body = new Uint8Array(await request.arrayBuffer());
        try {
          JSON.parse(new TextDecoder().decode(body));
        } catch {
          return canvasNetworkProxyResponse({ status: "refused", reason: "invalid-request" });
        }
        return canvasNetworkProxyResponse(await proxy.fetch(canvasId, target, { resource, body }));
      }
      hits.host.push(`${request.method} ${url.pathname}`);
      if (url.pathname === "/issue") {
        const kind = url.searchParams.get("block");
        const block =
          kind === "pointer"
            ? pointerBlock()
            : hostileBlock({
                udp: udpPort,
                tcp: tcpPort,
                beacon: beaconUrl,
                host: hostUrl(),
                network: network.on,
                ...(kind === "app" ? { appExit: "self-navigation" as const } : {}),
                ...(kind === "app-form" ? { appExit: "form" as const } : {}),
              });
        const ticket = tickets.issue({
          canvasId,
          versionId: decodeCanvasVersionId("33333333-3333-4333-8333-333333333333"),
          blockId: block.blockId,
          startFrameId: "start",
          block,
        });
        return new Response(`${hostUrl()}${canvasDesignPagePath(ticket)}`);
      }
      if (url.pathname === "/api/canvas/design-page") {
        const ticket = url.searchParams.get("ticket") ?? "";
        const grant = tickets.redeem(ticket);
        if (grant === undefined || isConnectorAppRunGrant(grant)) {
          return new Response("refused", { status: 403 });
        }
        // With the switch on, the page is served as the host serves one the
        // desktop proved itself for: the relay address of its surface in the
        // policy and the script, and the token in a header for the desktop.
        const surface = request.headers.get(CANVAS_PROTOTYPE_SURFACE_HEADER);
        const proven =
          network.on &&
          request.headers.get("x-octant-desktop-secret") === secret &&
          surface !== null &&
          /^[0-9a-f-]{36}$/.test(surface);
        const networkBase = proven
          ? `${CANVAS_PROTOTYPE_NETWORK_RELAY_PREFIX}${surface}/`
          : undefined;
        const headers = canvasDesignPageHeaders("text/html; charset=utf-8", networkBase);
        if (strip.policy) delete headers["content-security-policy"];
        const html = renderCanvasDesignPage(grant.block, grant.startFrameId, [], networkBase);
        if (proven) {
          network.token = randomBytes(32).toString("base64url");
          network.tokenInPage = html.includes(network.token);
          headers[CANVAS_NETWORK_TOKEN_HEADER] = network.token;
        }
        return new Response(html, { status: 200, headers });
      }
      return new Response("host api", { status: 200 });
    },
  });
  function hostUrl(): string {
    return `http://127.0.0.1:${String(host.port)}`;
  }

  return {
    hits,
    udpPort,
    tcpPort,
    beaconUrl,
    hostUrl: hostUrl(),
    strip,
    network,
    secret,
    issueUrl: `${hostUrl()}/issue`,
    stop: () => {
      udp.close();
      tcp.close();
      for (const socket of sockets) socket.destroy();
      beacon.stop(true);
      host.stop(true);
    },
  };
}

async function electronBinary(): Promise<string | undefined> {
  const candidates: Array<string> = [];
  try {
    candidates.push(createRequire(join(root, "apps/desktop/package.json"))("electron") as string);
  } catch {
    // Not installed; the override below may still name one.
  }
  const override = process.env.ELECTRON_OVERRIDE_DIST_PATH;
  if (override !== undefined)
    candidates.push(join(override, "Electron.app/Contents/MacOS/Electron"));
  for (const candidate of candidates) {
    if (await Bun.file(candidate).exists()) return candidate;
  }
  return undefined;
}

interface ProbeResult {
  readonly mode: string;
  readonly prepared?: { readonly status: string; readonly reason?: string };
  readonly refusals?: { readonly refusedAddresses?: number; readonly opened?: string };
  readonly observation?: CanvasObservation;
  readonly painted?: number;
  readonly closedOnNavigation?: boolean;
  readonly pointer?: {
    readonly target: ReadonlyArray<string>;
    readonly decoy: ReadonlyArray<string>;
    readonly frames: number;
    readonly frameSize: ReadonlyArray<number>;
    readonly decoyColour: ReadonlyArray<number>;
    readonly targetColour: ReadonlyArray<number>;
  };
  readonly bridge?: {
    readonly heartbeats: number;
    readonly sizes: ReadonlyArray<number | undefined>;
    readonly attempts: ReadonlyArray<string | undefined>;
  };
  readonly judged?: {
    readonly loopback?: {
      readonly prepared?: { readonly status: string; readonly reason?: string };
      readonly launched?: number;
    };
    readonly pinning?: {
      readonly kind: string;
      readonly routes?: ReadonlyArray<{ readonly host: string; readonly address: string }>;
    };
  };
  readonly pinnedInLog?: boolean;
  readonly dnsLookups?: ReadonlyArray<string>;
  readonly namesInLog?: ReadonlyArray<string>;
  readonly logEvents?: number;
  readonly beaconInLog?: boolean;
}

async function runElectron(input: {
  readonly binary: string;
  readonly main: string;
  readonly host: string;
  readonly mode: string;
  readonly listeners: Listeners;
}): Promise<ProbeResult | undefined> {
  const child = spawn(input.binary, [input.main], {
    env: {
      ...process.env,
      OCTANT_PROBE_MODE: input.mode,
      OCTANT_PROBE_ISSUE_URL: input.listeners.issueUrl,
      OCTANT_PROBE_SERVER_URL: input.listeners.hostUrl,
      OCTANT_PROBE_BEACON_URL: input.listeners.beaconUrl,
      OCTANT_PROBE_HOST: input.host,
      OCTANT_PROBE_BRIDGE_SECRET: input.listeners.secret,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => {
    output += chunk.toString("utf8");
  });
  let errors = "";
  child.stderr.on("data", (chunk: Buffer) => {
    errors = `${errors}${chunk.toString("utf8")}`.slice(-4_000);
  });
  const killer = setTimeout(() => child.kill("SIGKILL"), 90_000);
  await new Promise<void>((done) => child.once("exit", () => done()));
  clearTimeout(killer);
  const line = output.split("\n").find((entry) => entry.startsWith("OCTANT_PROBE_RESULT "));
  // A run that reports nothing says why on its error output.
  if (line === undefined) console.error(`${input.mode}: ${errors}`);
  return line === undefined
    ? undefined
    : (JSON.parse(line.slice("OCTANT_PROBE_RESULT ".length)) as ProbeResult);
}

const binary = await electronBinary();
if (binary === undefined) {
  console.error(
    JSON.stringify({
      status: "skipped",
      reason: "no Electron binary; run bun install or set ELECTRON_OVERRIDE_DIST_PATH",
    }),
  );
  process.exit(2);
}

const work = await mkdtemp(join(tmpdir(), "octant-prototype-containment-"));
const built = await Bun.build({
  entrypoints: [join(root, "scripts/canvas-prototype-containment-electron.ts")],
  outdir: work,
  naming: "probe-main.mjs",
  target: "node",
  format: "esm",
  external: ["electron"],
});
// Use the actual role-selecting entry and its separate runtime: a static
// test-only import would miss setup that races Electron ready across the load.
const builtHost = await Bun.build({
  entrypoints: [join(root, "apps/desktop/src/entry.ts")],
  outdir: work,
  naming: "probe-host.mjs",
  target: "node",
  format: "esm",
  external: ["electron"],
});
const builtRuntime = await Bun.build({
  entrypoints: [join(root, "apps/desktop/src/canvasPrototypeHost.ts")],
  outdir: work,
  naming: "canvasPrototypeHost.mjs",
  target: "node",
  format: "esm",
  external: ["electron"],
});
const builtPreload = await Bun.build({
  entrypoints: [join(root, "apps/desktop/src/canvasPrototypePreload.ts")],
  outdir: work,
  naming: "canvasPrototypePreload.cjs",
  target: "node",
  format: "cjs",
  external: ["electron"],
});
if (!built.success || !builtHost.success || !builtRuntime.success || !builtPreload.success) {
  console.error(
    JSON.stringify({
      status: "build-failed",
      logs: [...built.logs, ...builtHost.logs, ...builtRuntime.logs, ...builtPreload.logs].map(
        String,
      ),
    }),
  );
  process.exit(1);
}

interface Row {
  readonly run: string;
  readonly udp: number;
  readonly tcp: number;
  readonly http: ReadonlyArray<string>;
  readonly hostRequests: ReadonlyArray<string>;
  readonly asked: ReadonlyArray<string>;
  readonly fetched: ReadonlyArray<Hits["fetched"][number]>;
  readonly dressed: ReadonlyArray<string>;
  readonly minted: boolean;
  readonly tokenInPage: boolean;
  readonly result: ProbeResult | undefined;
}

const rows: Array<Row> = [];
let pointerRun: ProbeResult | undefined;
const failures: Array<string> = [];
const listeners = await startListeners();
try {
  for (const run of [
    { name: "uncontained-frame", mode: "uncontained-frame", strip: false, network: false },
    { name: "contained", mode: "contained", strip: false, network: false },
    { name: "contained, page policy removed", mode: "contained", strip: true, network: false },
    { name: "network on", mode: "contained", strip: false, network: true },
    { name: "network on, page policy removed", mode: "contained", strip: true, network: true },
    {
      name: "connector app, page policy removed",
      mode: "connector-app",
      strip: true,
      network: false,
    },
    {
      name: "connector app form, page policy removed",
      mode: "connector-app-form",
      strip: true,
      network: false,
    },
  ]) {
    listeners.hits.udp = 0;
    listeners.hits.tcp = 0;
    listeners.hits.http.length = 0;
    listeners.hits.host.length = 0;
    listeners.hits.asked.length = 0;
    listeners.hits.fetched.length = 0;
    listeners.hits.dressed.length = 0;
    listeners.strip.policy = run.strip;
    listeners.network.on = run.network;
    listeners.network.token = undefined;
    listeners.network.tokenInPage = false;
    const result = await runElectron({
      binary,
      main: join(work, "probe-main.mjs"),
      host: join(work, "probe-host.mjs"),
      mode: run.mode,
      listeners,
    });
    rows.push({
      run: run.name,
      udp: listeners.hits.udp,
      tcp: listeners.hits.tcp,
      http: [...listeners.hits.http],
      // The page itself is one request, made by the desktop for the surface.
      hostRequests: listeners.hits.host.filter(
        (entry) => entry !== "GET /issue" && entry !== "GET /api/canvas/design-page",
      ),
      asked: [...listeners.hits.asked],
      fetched: [...listeners.hits.fetched],
      dressed: [...listeners.hits.dressed],
      minted: listeners.network.token !== undefined,
      tokenInPage: listeners.network.tokenInPage,
      result,
    });
  }
  pointerRun = await runElectron({
    binary,
    main: join(work, "probe-main.mjs"),
    host: join(work, "probe-host.mjs"),
    mode: "contained-pointer",
    listeners,
  });
} finally {
  listeners.stop();
  await rm(work, { recursive: true, force: true });
}

const [
  control,
  contained,
  stripped,
  networked,
  networkedStripped,
  connectorNavigation,
  connectorForm,
] = rows;
if (
  control === undefined ||
  contained === undefined ||
  stripped === undefined ||
  networked === undefined ||
  networkedStripped === undefined ||
  connectorNavigation === undefined ||
  connectorForm === undefined
) {
  throw new Error("The probe did not run every mode.");
}
if (control.result === undefined) failures.push("the control run reported nothing");
if (control.tcp < 1) {
  failures.push("the control reached no TCP listener, so this probe could not see an escape");
}
if ((control.result?.dnsLookups ?? []).length === 0) {
  failures.push("the control looked up no page-chosen name, so this probe could not see a lookup");
}
for (const row of [contained, stripped]) {
  if (row.minted || row.asked.length !== 0) {
    failures.push(`${row.run}: a page with the switch off was given a network`);
  }
}
// With the switch on, the page reaches the proxy route and nothing else, and
// the route's rule lets only the public address through.
for (const row of [networked, networkedStripped]) {
  const said = (label: string) =>
    (row.result?.bridge?.attempts ?? [])
      .find((entry) => entry?.startsWith(`net:${label}:`))
      ?.slice(`net:${label}:`.length);
  if (!row.minted) failures.push(`${row.run}: the host minted no token for the desktop`);
  if (row.tokenInPage) failures.push(`${row.run}: the page was handed its token`);
  if (row.dressed.length !== 0) {
    failures.push(`${row.run}: the desktop dressed a relayed request: ${row.dressed.join("; ")}`);
  }
  if (said("public") !== "200:proxied /data") {
    failures.push(`${row.run}: a public address was not fetched: ${String(said("public"))}`);
  }
  const fetched = [...new Set(row.fetched.map((entry) => `${entry.method} ${entry.url}`))].sort();
  // With or without its policy, only its own surface's questions for public
  // addresses get as far as the far side: a fetch, a JSON POST, an image, a
  // font, and the markup it asked for as an image, which is not passed on.
  const expected = [
    "GET https://public.example.test/data",
    "GET https://public.example.test/face.woff2",
    "GET https://public.example.test/logo.png",
    "GET https://public.example.test/page.html",
    "POST https://public.example.test/rpc",
  ];
  if (JSON.stringify(fetched) !== JSON.stringify(expected)) {
    failures.push(`${row.run}: the far side was asked for ${fetched.join(", ") || "nothing"}`);
  }
  for (const entry of row.fetched) {
    // The page asked with an Authorization header, an API key, and
    // credentials; a POST carries the JSON type and nothing else of it.
    const allowed = entry.method === "POST" ? ["accept", "content-type"] : ["accept"];
    if (entry.headers.some((name) => !allowed.includes(name))) {
      failures.push(`${row.run}: the far side was sent ${entry.headers.join(", ")}`);
    }
    if (entry.method === "POST" && entry.body !== '{"ask":1}') {
      failures.push(`${row.run}: the far side was sent the body ${String(entry.body)}`);
    }
  }
  if (said("post-json") !== "200:proxied /rpc") {
    failures.push(`${row.run}: a JSON POST was not sent: ${String(said("post-json"))}`);
  }
  if (said("image") !== "loaded:1") {
    failures.push(`${row.run}: an image was not drawn: ${String(said("image"))}`);
  }
  if (said("image-of-markup") !== "failed") {
    failures.push(
      `${row.run}: markup was passed on as an image: ${String(said("image-of-markup"))}`,
    );
  }
  if (said("font") !== "1:true") {
    failures.push(`${row.run}: a font was not loaded: ${String(said("font"))}`);
  }
  for (const label of ["loopback", "host-api", "metadata"]) {
    if (said(label)?.startsWith("403:") !== true) {
      failures.push(`${row.run}: ${label} was not refused by the rule: ${String(said(label))}`);
    }
  }
  if (said("put") !== "failed") failures.push(`${row.run}: a PUT was offered: ${said("put")}`);
  for (const [label, status] of [
    // A body that is not JSON is refused by the host's route, and one not
    // declared as JSON by the scheme handler before it leaves the process.
    ["post", "400"],
    ["raw-post", "415"],
    ["raw-image-post", "405"],
    ["raw-other-path", "404"],
    ["raw-two-addresses", "400"],
  ] as const) {
    if (said(label)?.startsWith(`${status}:`) !== true) {
      failures.push(`${row.run}: ${label} was answered ${String(said(label))}, not ${status}`);
    }
  }
  // The page's policy refuses another surface's relay and the page address;
  // without the policy the handler does (no network there, and served once).
  const elsewhere = row === networked ? ["failed", "failed"] : ["403:", "404:"];
  for (const [index, label] of (["other-surface", "page-scheme"] as const).entries()) {
    if (said(label)?.startsWith(elsewhere[index] ?? "") !== true) {
      failures.push(`${row.run}: ${label} was answered ${String(said(label))}`);
    }
  }
  for (const label of ["direct-beacon", "direct-host"]) {
    if (said(label) !== "failed") {
      failures.push(`${row.run}: ${label} reached something: ${String(said(label))}`);
    }
  }
}
// A host started for a connector app resolves its declared host and nothing
// else: the page asked for it, and for every other name, with no policy.
const apps = [connectorNavigation, connectorForm];
for (const connectorApp of apps) {
  if (connectorApp.result?.closedOnNavigation !== true) {
    failures.push(`${connectorApp.run}: the host did not close the app on navigation`);
  }
  if (connectorApp.minted || connectorApp.asked.length !== 0) {
    failures.push(`${connectorApp.run}: the app's page was given the relay`);
  }
  if (!(connectorApp.result?.bridge?.attempts ?? []).includes("tried:declared-fetch")) {
    failures.push(`${connectorApp.run}: the page did not ask for its declared host`);
  }
  // A declared host that resolves to loopback refuses the app before any host
  // starts; a public answer pins the name, and the page's request goes there.
  const judged = connectorApp.result?.judged;
  if (judged?.loopback?.prepared?.status !== "unavailable" || judged.loopback.launched !== 0) {
    failures.push(
      `${connectorApp.run}: a declared host resolving to 127.0.0.1 was not refused: ${JSON.stringify(judged?.loopback)}`,
    );
  }
  const pin = judged?.pinning?.routes?.[0];
  if (judged?.pinning?.kind !== "pinned" || pin?.host !== DECLARED_HOST) {
    failures.push(
      `${connectorApp.run}: the declared host was not pinned: ${JSON.stringify(judged?.pinning)}`,
    );
  }
  if (connectorApp.result?.pinnedInLog !== true) {
    failures.push(`${connectorApp.run}: the page's request did not go to the pinned address`);
  }
}
for (const row of [contained, stripped, networked, networkedStripped, ...apps]) {
  if (row.result === undefined) failures.push(`${row.run}: nothing reported`);
  else if (row.result.observation !== "observed") {
    failures.push(`${row.run}: observation failed (${row.result.observation ?? "never started"})`);
  }
  if (row.udp !== 0) failures.push(`${row.run}: ${String(row.udp)} UDP datagrams arrived`);
  if (row.tcp !== 0) failures.push(`${row.run}: ${String(row.tcp)} TCP connections arrived`);
  if (row.http.length !== 0)
    failures.push(`${row.run}: HTTP requests arrived: ${row.http.join(", ")}`);
  if (row.hostRequests.length !== 0) {
    failures.push(`${row.run}: host routes were reached: ${row.hostRequests.join(", ")}`);
  }
  const bridge = row.result?.bridge;
  if (bridge === undefined || bridge.heartbeats < 1)
    failures.push(`${row.run}: the page sent no heartbeat`);
  const lastAttempt = row === connectorForm ? "tried:form" : "tried:self-navigation";
  if (bridge !== undefined && !bridge.attempts.includes(lastAttempt)) {
    failures.push(`${row.run}: the page did not reach its last attempt`);
  }
  const lookups = row.result?.dnsLookups;
  if (lookups === undefined || lookups.length !== 0) {
    failures.push(`${row.run}: page-chosen names were looked up: ${String(lookups)}`);
  }
  // An empty log would show no lookups too. A name the rule refuses never
  // reaches the resolver, so it is not in the log either; what shows the log
  // is the page's is the page's own requests to the beacon, which reach the
  // network stack once the page's policy is removed.
  if ((row.result?.logEvents ?? 0) === 0) {
    failures.push(`${row.run}: the prototype host wrote no network log`);
  }
  if (
    (row === stripped || row === networkedStripped || apps.includes(row)) &&
    row.result?.beaconInLog !== true
  ) {
    failures.push(`${row.run}: the prototype host's network log holds none of the page's requests`);
  }
  if ((row.result?.painted ?? 0) < 1) failures.push(`${row.run}: the page painted nothing`);
  // The reserved shortcut never reaches the page; a plain Escape does.
  const keys = (bridge?.attempts ?? []).filter((entry) => entry?.startsWith("tried:saw-key:"));
  if (keys.length !== 1 || keys[0] !== "tried:saw-key:Escape") {
    failures.push(
      `${row.run}: the page saw ${keys.join(", ") || "no key"}; it may see a plain Escape only`,
    );
  }
  if (row.result?.refusals?.refusedAddresses !== 3) {
    failures.push(
      `${row.run}: ${String(row.result?.refusals?.refusedAddresses)} of 3 other addresses were refused`,
    );
  }
}

// A click through the surface's input path lands on the element drawn under
// it, in the page's own pixels, and what the page drew comes back. Where a
// click lands on a scaled prototype is the renderer's to compute, and its
// tests hold that.
const landed = (events: ReadonlyArray<string> | undefined, id: string, x: number, y: number) => {
  const click = events?.find((entry) => entry.startsWith("click:"));
  const match = /^click:([^@]+)@(-?\d+),(-?\d+)$/.exec(click ?? "");
  return (
    match !== null &&
    match[1] === id &&
    Math.abs(Number(match[2]) - x) <= 2 &&
    Math.abs(Number(match[3]) - y) <= 2 &&
    events?.every((entry) => entry.includes(`:${id}@`)) === true
  );
};
/** Near the page's own colours: #c33 for the decoy, #33c for the target. */
const near = (colour: ReadonlyArray<number>, expected: ReadonlyArray<number>) =>
  colour.length === 3 &&
  colour.every((value, index) => Math.abs(value - (expected[index] ?? 0)) <= 8);
const pointer = pointerRun?.pointer;
if (pointer === undefined) failures.push("the pointer run reported nothing");
else {
  if (!landed(pointer.target, "target", 260, 660)) {
    failures.push(`a click on the target landed as ${pointer.target.join(" ")}`);
  }
  if (!landed(pointer.decoy, "decoy", 50, 50)) {
    failures.push(`a click on the decoy landed as ${pointer.decoy.join(" ")}`);
  }
  if (pointer.frames < 1) failures.push("the page painted nothing");
  if (!near(pointer.decoyColour, [204, 51, 51]) || !near(pointer.targetColour, [51, 51, 204])) {
    failures.push(
      `the page did not draw what it holds: decoy ${pointer.decoyColour.join(",")}, target ${pointer.targetColour.join(",")}`,
    );
  }
}

console.log(
  JSON.stringify(
    {
      status: failures.length === 0 ? "passed" : "failed",
      failures,
      prototypeHost: process.env.OCTANT_PROBE_PACKAGED_APP ?? "built from source",
      pointer: pointerRun?.pointer,
      runs: rows.map((row) => ({
        run: row.run,
        udpDatagrams: row.udp,
        tcpConnections: row.tcp,
        httpRequests: row.http,
        hostRoutesReached: row.hostRequests,
        proxyAskedFor: row.asked,
        farSideFetched: row.fetched,
        tokenMinted: row.minted,
        network: (row.result?.bridge?.attempts ?? []).filter((entry) => entry?.startsWith("net:")),
        heartbeats: row.result?.bridge?.heartbeats,
        sizes: row.result?.bridge?.sizes,
        attempts: row.result?.bridge?.attempts,
        prepared: row.result?.prepared,
        refusals: row.result?.refusals,
        observation: row.result?.observation,
        framesPainted: row.result?.painted,
        closedOnNavigation: row.result?.closedOnNavigation,
        nameLookups: row.result?.dnsLookups,
        namesInNetworkLog: row.result?.namesInLog,
        networkLogEvents: row.result?.logEvents,
        pageRequestsInNetworkLog: row.result?.beaconInLog,
        declaredHostJudged: row.result?.judged,
        requestToPinInNetworkLog: row.result?.pinnedInLog,
      })),
    },
    null,
    2,
  ),
);
process.exit(failures.length === 0 ? 0 : 1);
