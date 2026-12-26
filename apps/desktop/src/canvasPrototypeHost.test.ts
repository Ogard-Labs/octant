import { readFileSync } from "node:fs";
import { CANVAS_DESIGN_BRIDGE_CHANNEL } from "@octant/contracts/canvas";
import {
  CONNECTOR_APP_CALL_PAYLOAD_MAX_BYTES,
  CONNECTOR_APP_RESULT_PAYLOAD_MAX_BYTES,
} from "@octant/contracts/connector-apps";
import { describe, expect, it, vi } from "vitest";
import {
  admittedConnectorAppHosts,
  canvasPrototypeRoutesArguments,
  canvasPrototypeRoutesFromArguments,
  pinConnectorAppHosts,
  remoteOctantServerHost,
} from "./canvasPrototypeProtocol";
import {
  CANVAS_PROTOTYPE_HOST_CHROMIUM_SWITCHES,
  canvasPrototypeHostChromiumSwitches,
  CANVAS_PROTOTYPE_APP_RESULT_CHANNEL,
  CANVAS_PROTOTYPE_STEP_CHANNEL,
  CANVAS_PROTOTYPE_THEME_CHANNEL,
  CANVAS_PROTOTYPE_PAGE_BRIDGE_CHANNEL,
  CANVAS_PROTOTYPE_SCHEME,
  createCanvasPrototypeHost,
  type CanvasPrototypeCancellable,
  type CanvasPrototypeHostEvent,
  type CanvasPrototypeHostPagePort,
  type CanvasPrototypeHostSessionPort,
  type CanvasPrototypeInput,
  type CanvasPrototypePaint,
  type CanvasPrototypeRectangle,
  MAX_BRIDGE_MESSAGES_PER_SECOND,
  MAX_RELAYS_PER_PAGE,
} from "./canvasPrototypeHost";

const NO_ROUTE = "SOCKS5 127.0.0.1:1";
const surfaceId = "11111111-1111-4111-8111-111111111111";
const address = `${CANVAS_PROTOTYPE_SCHEME}://page/${surfaceId}`;

function fakeSession(
  input: {
    readonly routes?: Record<string, string>;
    readonly resolves?: boolean;
    /** What the session's resolver answers for a declared host. */
    readonly pins?: Record<string, ReadonlyArray<string>>;
  } = {},
) {
  let serve: ((request: Request) => Promise<Response>) | undefined;
  let permitted: Parameters<CanvasPrototypeHostSessionPort["answerAsked"]>[0] | undefined;
  const session = {
    setProxy: vi.fn<CanvasPrototypeHostSessionPort["setProxy"]>(async () => undefined),
    resolveProxy: vi.fn<CanvasPrototypeHostSessionPort["resolveProxy"]>(
      async (url) => input.routes?.[url] ?? NO_ROUTE,
    ),
    resolveHost: vi.fn<CanvasPrototypeHostSessionPort["resolveHost"]>(async (name) => {
      const pinned = input.pins?.[name];
      if (pinned !== undefined) return { endpoints: pinned.map((address) => ({ address })) };
      if (input.resolves === true) return { endpoints: [{ address: "127.0.0.1" }] };
      throw new Error("net::ERR_NAME_NOT_RESOLVED");
    }),
    answerAsked: vi.fn<CanvasPrototypeHostSessionPort["answerAsked"]>((answer) => {
      permitted = answer;
    }),
    serve: vi.fn((handler: (request: Request) => Promise<Response>) => {
      serve = handler;
    }),
  } satisfies CanvasPrototypeHostSessionPort;
  return {
    session,
    answer: (request: Request) => serve?.(request),
    /** What the session answers a page that asks for a permission; refused before it is set. */
    asks: (contentsId: number, permission: string, mediaTypes: ReadonlyArray<string> = []) =>
      permitted?.(contentsId, permission, mediaTypes) ?? false,
  };
}

let lastContentsId = 0;

function fakePage() {
  lastContentsId += 1;
  let navigate: ((event: CanvasPrototypeCancellable) => void) | undefined;
  let gone: (() => void) | undefined;
  let bridge: ((payload: unknown) => void) | undefined;
  let paint: ((paint: CanvasPrototypePaint) => void) | undefined;
  const inputs: Array<CanvasPrototypeInput> = [];
  const port = {
    contentsId: lastContentsId,
    onPaint: (listener: (painted: CanvasPrototypePaint) => void) => {
      paint = listener;
    },
    onCursor: vi.fn(),
    onBridge: (listener: (payload: unknown) => void) => {
      bridge = listener;
    },
    onGone: (listener: () => void) => {
      gone = listener;
    },
    onNavigation: (listener: (event: CanvasPrototypeCancellable) => void) => {
      navigate = listener;
    },
    refuseNewWindows: vi.fn(),
    refuseNonProxiedUdp: vi.fn(),
    refuseUnloadPrompts: vi.fn(),
    load: vi.fn(),
    answerAppCall: vi.fn<CanvasPrototypeHostPagePort["answerAppCall"]>(),
    setTheme: vi.fn<CanvasPrototypeHostPagePort["setTheme"]>(),
    askStep: vi.fn<CanvasPrototypeHostPagePort["askStep"]>(),
    input: (input: CanvasPrototypeInput) => inputs.push(input),
    setSize: vi.fn(),
    close: vi.fn(),
  } satisfies CanvasPrototypeHostPagePort;
  return {
    port,
    inputs,
    navigate: (isMainFrame = true) => {
      let cancelled = false;
      navigate?.({ isMainFrame, preventDefault: () => (cancelled = true) });
      return cancelled;
    },
    bridge: (payload: unknown) => bridge?.(payload),
    paint: (painted: CanvasPrototypePaint) => paint?.(painted),
    gone: () => gone?.(),
  };
}

function host(session = fakeSession().session) {
  const sent: Array<CanvasPrototypeHostEvent> = [];
  const pages: Array<ReturnType<typeof fakePage>> = [];
  const made = createCanvasPrototypeHost({
    session,
    send: (event) => sent.push(event),
    createPage: () => {
      const page = fakePage();
      pages.push(page);
      return page.port;
    },
  });
  return { host: made, sent, pages };
}

const open = {
  kind: "open" as const,
  surfaceId,
  page: {
    status: 200,
    headers: { "content-type": "text/html", "content-security-policy": "default-src 'none'" },
    body: new TextEncoder().encode("<p>design</p>"),
  },
  width: 390,
  height: 844,
  scaleFactor: 2,
};

describe("the prototype host process", () => {
  it("is started with the agent's preview browser's no-route switches, a resolver that answers nothing among them", () => {
    expect(
      CANVAS_PROTOTYPE_HOST_CHROMIUM_SWITCHES.map(([name, value]) => `--${name}=${value}`),
    ).toEqual([
      "--proxy-server=socks5://127.0.0.1:1",
      "--proxy-bypass-list=<-loopback>",
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--webrtc-ip-handling-policy=disable_non_proxied_udp",
    ]);
  });

  it("says it is ready only after reading back a dead proxy for public and loopback addresses and that names do not resolve", async () => {
    const made = fakeSession();
    const { host: started, sent } = host(made.session);
    await started.start();
    expect(made.session.setProxy).toHaveBeenCalledWith({
      proxyRules: "socks5://127.0.0.1:1",
      proxyBypassRules: "<-loopback>",
    });
    expect(made.session.resolveProxy).toHaveBeenCalledWith("https://example.com/");
    expect(made.session.resolveProxy).toHaveBeenCalledWith("http://127.0.0.1:9/");
    expect(made.session.resolveHost).toHaveBeenCalledWith("localhost");
    expect(made.session.answerAsked).toHaveBeenCalledOnce();
    expect(sent).toEqual([{ kind: "ready" }]);
  });

  it("waits for a dead proxy that Chromium applies a moment after it is set, and serves nothing until then", async () => {
    const made = fakeSession();
    let reads = 0;
    made.session.resolveProxy.mockImplementation(async () => {
      reads += 1;
      return reads <= 2 ? "DIRECT" : NO_ROUTE;
    });
    const { host: started, sent } = host(made.session);
    await started.start();
    expect(sent).toEqual([{ kind: "ready" }]);
    expect(made.session.serve).toHaveBeenCalledOnce();
  });

  it("is unavailable, and serves nothing, when a name still resolves or an address would leave", async () => {
    const resolving = fakeSession({ resolves: true });
    const named = host(resolving.session);
    await named.host.start();
    expect(named.sent).toEqual([{ kind: "unavailable", reason: expect.stringMatching(/names/) }]);
    expect(resolving.session.serve).not.toHaveBeenCalled();

    for (const route of ["DIRECT", "SOCKS5 127.0.0.1:1; DIRECT", "PROXY 127.0.0.1:8080", ""]) {
      const routed = fakeSession({ routes: { "http://127.0.0.1:9/": route } });
      const leaking = host(routed.session);
      await leaking.host.start();
      expect(leaking.sent[0]?.kind).toBe("unavailable");
      expect(routed.session.serve).not.toHaveBeenCalled();
    }
  });
});

describe("a prototype host started for a connector app's declared hosts", () => {
  const declared = ["api.example.com", "cdn.example.com"];
  const pinned = [
    { host: "api.example.com", address: "93.184.215.14" },
    { host: "cdn.example.com", address: "2606:4700::6810:84e5" },
  ];
  const routesArgument = (entries: string) => [`--octant-canvas-prototype-routes=${entries}`];

  it("a connector app's page resolves only its declared hosts, each to its pinned address, and every other page still has no route", () => {
    expect(canvasPrototypeHostChromiumSwitches([])).toBe(CANVAS_PROTOTYPE_HOST_CHROMIUM_SWITCHES);
    expect(
      canvasPrototypeHostChromiumSwitches(pinned).map(([name, value]) => `--${name}=${value}`),
    ).toEqual([
      "--proxy-server=socks5://127.0.0.1:1",
      "--proxy-bypass-list=<-loopback>;api.example.com;cdn.example.com",
      "--host-resolver-rules=MAP api.example.com 93.184.215.14, MAP cdn.example.com [2606:4700::6810:84e5], MAP * ~NOTFOUND",
      "--webrtc-ip-handling-policy=disable_non_proxied_udp",
    ]);
    // The app starts the host for those hosts with them, and every other host with none.
    expect(canvasPrototypeRoutesArguments([])).toEqual([]);
    expect(canvasPrototypeRoutesFromArguments(["--octant-canvas-prototype-host"])).toEqual([]);
    const routed = ["entry.mjs", "--octant-canvas-prototype-host"];
    routed.push(...canvasPrototypeRoutesArguments([...pinned].reverse()));
    expect(canvasPrototypeRoutesFromArguments(routed)).toEqual(pinned);
    // The host judges a pin again: a host pinned to an address the internet
    // does not route, or named twice, or with no address, does not start.
    for (const entries of [
      "api.example.com=127.0.0.1",
      "api.example.com=192.168.1.1",
      "api.example.com=::1",
      "api.example.com=0x7f.1",
      "api.example.com",
      "api.example.com=93.184.215.14=1",
      "api.example.com=93.184.215.14,api.example.com=93.184.215.15",
      "router.local=93.184.215.14",
    ]) {
      expect(canvasPrototypeRoutesFromArguments(routesArgument(entries)), entries).toBeUndefined();
    }
  });

  it("a declared host that resolves to a loopback or private address is refused, and a public one is pinned to the address judged", async () => {
    const reserved = () => ({ addresses: ["93.184.215.200"], hosts: [] });
    const judge = (answers: Record<string, ReadonlyArray<string>>) =>
      pinConnectorAppHosts(declared, {
        lookup: async (host) => answers[host] ?? [],
        reserved,
        timeoutMs: 20,
      });
    await expect(
      judge({
        "api.example.com": ["2606:4700::6810:84e4", "93.184.215.14"],
        "cdn.example.com": ["2606:4700::6810:84e5"],
      }),
    ).resolves.toEqual({ kind: "pinned", routes: pinned });
    for (const [answer, reason] of [
      [["127.0.0.1"], "private-address"],
      [["10.0.0.7"], "private-address"],
      [["93.184.215.14", "169.254.169.254"], "private-address"],
      [["::1"], "private-address"],
      [["fd00::1"], "private-address"],
      [["93.184.215.200"], "octant-address"],
      [[], "unresolvable"],
    ] as const) {
      await expect(
        judge({ "api.example.com": ["93.184.215.14"], "cdn.example.com": answer }),
        String(answer),
      ).resolves.toEqual({ kind: "refused", host: "cdn.example.com", reason });
    }
    // A name that never answers is refused at the bound, and one that fails is unresolvable.
    await expect(
      pinConnectorAppHosts(["api.example.com"], {
        lookup: () => new Promise(() => {}),
        reserved,
        timeoutMs: 20,
      }),
    ).resolves.toMatchObject({ kind: "refused", reason: "unresolvable" });
    await expect(
      pinConnectorAppHosts(["api.example.com"], {
        lookup: async () => {
          throw new Error("ENOTFOUND");
        },
        reserved,
      }),
    ).resolves.toMatchObject({ kind: "refused", reason: "unresolvable" });
  });

  it("refuses a declared host that names the remote Octant server the desktop reaches, or leads to its address", async () => {
    expect(remoteOctantServerHost("http://127.0.0.1:3773/")).toBeUndefined();
    expect(remoteOctantServerHost("http://localhost:3773/")).toBeUndefined();
    expect(remoteOctantServerHost("http://[::1]:3773/")).toBeUndefined();
    expect(remoteOctantServerHost(undefined)).toBeUndefined();
    expect(remoteOctantServerHost("https://Octant.Example.com./")).toBe("octant.example.com");
    expect(remoteOctantServerHost("https://93.184.215.9/")).toBe("93.184.215.9");

    const judge = (host: string) =>
      pinConnectorAppHosts([host], {
        lookup: async () => ["93.184.215.9"],
        reserved: () => ({ addresses: ["93.184.215.9"], hosts: ["octant.example.com"] }),
      });
    await expect(judge("octant.example.com")).resolves.toEqual({
      kind: "refused",
      host: "octant.example.com",
      reason: "octant-address",
    });
    await expect(judge("another-name.example.com")).resolves.toMatchObject({
      kind: "refused",
      reason: "octant-address",
    });
  });

  it("refuses every declared host when the remote Octant server's name fails to resolve or does not answer in time", async () => {
    const reserved = () => ({ addresses: [], hosts: [] });
    const answers = (server: () => Promise<ReadonlyArray<string>>) => (host: string) =>
      host === "octant.example.com" ? server() : Promise.resolve(["93.184.215.14"]);
    for (const server of [
      () => Promise.reject(new Error("ENOTFOUND")),
      () => new Promise<ReadonlyArray<string>>(() => {}),
      () => Promise.resolve([]),
    ]) {
      await expect(
        pinConnectorAppHosts(["api.example.com"], {
          lookup: answers(server),
          reserved,
          server: "octant.example.com",
          timeoutMs: 20,
        }),
      ).resolves.toEqual({
        kind: "refused",
        host: "octant.example.com",
        reason: "server-unresolvable",
      });
    }
    // A declared host leading to the address the server's name answers is refused.
    await expect(
      pinConnectorAppHosts(["api.example.com"], {
        lookup: answers(() => Promise.resolve(["93.184.215.14"])),
        reserved,
        server: "octant.example.com",
        timeoutMs: 20,
      }),
    ).resolves.toEqual({ kind: "refused", host: "api.example.com", reason: "octant-address" });
  });

  it("refuses to route a host that is not a plain host name, or more than 32", () => {
    expect(
      admittedConnectorAppHosts(["cdn.example.com", "api.example.com", "api.example.com"]),
    ).toEqual(declared);
    for (const name of [
      "*.example.com",
      "example.com:443",
      "https://example.com",
      "Example.com",
      "localhost",
      "app.localhost",
      "octant-no-route.invalid",
      "router.local",
      "127.0.0.1",
      "[::1]",
      "example",
      "exa mple.com",
      "-bad.example.com",
      `${"a".repeat(64)}.example.com`,
      `${"a.".repeat(127)}com`,
    ]) {
      expect(admittedConnectorAppHosts([name]), name).toBeUndefined();
      expect(
        canvasPrototypeRoutesFromArguments(routesArgument(`${name}=93.184.215.14`)),
        name,
      ).toBe(undefined);
    }
    const many = Array.from({ length: 33 }, (_, index) => `h${String(index)}.example.com`);
    expect(admittedConnectorAppHosts(many)).toBeUndefined();
    expect(admittedConnectorAppHosts(many.slice(0, 32))).toHaveLength(32);
    expect(admittedConnectorAppHosts("api.example.com")).toBeUndefined();
    for (const argv of [
      ["--octant-canvas-prototype-routes="],
      ["--octant-canvas-prototype-routes"],
      [
        "--octant-canvas-prototype-routes=a.example.com",
        "--octant-canvas-prototype-routes=b.example.com",
      ],
    ]) {
      expect(canvasPrototypeRoutesFromArguments(argv)).toBeUndefined();
    }
  });

  it("says it is ready only after reading back that its declared hosts go direct to their pins and nothing else does", async () => {
    const direct = { "https://api.example.com/": "DIRECT", "https://cdn.example.com/": "DIRECT" };
    const pins = {
      "api.example.com": ["93.184.215.14"],
      "cdn.example.com": ["2606:4700:0:0:0:0:6810:84e5"],
    };
    const made = fakeSession({ routes: direct, pins });
    const sent: Array<CanvasPrototypeHostEvent> = [];
    const started = createCanvasPrototypeHost({
      session: made.session,
      routes: pinned,
      send: (event) => sent.push(event),
      createPage: () => fakePage().port,
    });
    await started.start();
    expect(made.session.setProxy).toHaveBeenCalledWith({
      proxyRules: "socks5://127.0.0.1:1",
      proxyBypassRules: "<-loopback>,api.example.com,cdn.example.com",
    });
    expect(made.session.resolveProxy).toHaveBeenCalledWith("https://octant-no-route.invalid/");
    expect(made.session.resolveProxy).toHaveBeenCalledWith("http://127.0.0.1:9/");
    expect(made.session.resolveHost).toHaveBeenCalledWith("localhost");
    expect(made.session.resolveHost).toHaveBeenCalledWith("api.example.com");
    expect(sent).toEqual([{ kind: "ready" }]);

    // A declared host the proxy does not let through, or that resolves to
    // anything but its pin, is a host that does not run.
    for (const session of [
      fakeSession({ routes: { "https://api.example.com/": "DIRECT" }, pins }),
      fakeSession({ routes: direct }),
      fakeSession({
        routes: direct,
        pins: { ...pins, "api.example.com": ["93.184.215.14", "127.0.0.1"] },
      }),
    ]) {
      const refused: Array<CanvasPrototypeHostEvent> = [];
      await createCanvasPrototypeHost({
        session: session.session,
        routes: pinned,
        send: (event) => refused.push(event),
        createPage: () => fakePage().port,
      }).start();
      expect(refused).toEqual([
        { kind: "unavailable", reason: expect.stringMatching(/declared hosts/) },
      ]);
      expect(session.session.serve).not.toHaveBeenCalled();
    }
  });
});

describe("a page's permissions in the prototype host", () => {
  it("grants a connector app's page only the permissions it declared, and every other page none", async () => {
    const made = fakeSession();
    const { host: started, pages } = host(made.session);
    await started.start();
    started.receive({ ...open, permissions: ["camera", "clipboardWrite"] });
    started.receive({ ...open, surfaceId: "22222222-2222-4222-8222-222222222222" });
    const app = pages[0]?.port.contentsId ?? -1;
    const design = pages[1]?.port.contentsId ?? -1;

    expect(made.asks(app, "media", ["video"])).toBe(true);
    expect(made.asks(app, "clipboard-sanitized-write")).toBe(true);
    // A microphone it did not declare, alone or with the camera, is refused.
    expect(made.asks(app, "media", ["audio"])).toBe(false);
    expect(made.asks(app, "media", ["video", "audio"])).toBe(false);
    expect(made.asks(app, "media", [])).toBe(false);
    for (const permission of ["geolocation", "clipboard-read", "notifications", "openExternal"]) {
      expect(made.asks(app, permission)).toBe(false);
    }
    expect(made.asks(design, "media", ["video"])).toBe(false);
    expect(made.asks(design, "clipboard-sanitized-write")).toBe(false);

    // A closed page's permissions go with it.
    started.receive({ kind: "close", surfaceId });
    expect(made.asks(app, "media", ["video"])).toBe(false);
  });
});

describe("a page in the prototype host", () => {
  it("is served once, as the app handed it over, and nothing else is served", async () => {
    const made = fakeSession();
    const { host: started, pages } = host(made.session);
    await started.start();
    started.receive(open);
    expect(pages[0]?.port.load).toHaveBeenCalledWith(address);
    const response = await made.answer(new Request(address));
    expect(response?.status).toBe(200);
    expect(await response?.text()).toBe("<p>design</p>");
    expect(response?.headers.get("content-security-policy")).toBe("default-src 'none'");
    // A second load of the same address gets nothing.
    expect((await made.answer(new Request(address)))?.status).toBe(404);
    for (const elsewhere of [
      `${CANVAS_PROTOTYPE_SCHEME}://page/22222222-2222-4222-8222-222222222222`,
      `${CANVAS_PROTOTYPE_SCHEME}://other/${surfaceId}`,
      `${address}?x=1`,
    ]) {
      expect((await made.answer(new Request(elsewhere)))?.status).toBe(404);
    }
  });

  it("refuses new windows and non-proxied UDP, and cancels every navigation the page starts", async () => {
    const { host: started, pages } = host();
    await started.start();
    started.receive(open);
    const page = pages[0];
    expect(page?.port.refuseNewWindows).toHaveBeenCalledOnce();
    expect(page?.port.refuseNonProxiedUdp).toHaveBeenCalledOnce();
    // A page's `beforeunload` cannot keep it, or the host, from closing.
    expect(page?.port.refuseUnloadPrompts).toHaveBeenCalledOnce();
    expect(page?.navigate()).toBe(true);
  });

  it("stops a connector app leaving its own document and withdraws its bridge", async () => {
    const { host: started, sent, pages } = host();
    await started.start();
    started.receive({ ...open, connectorApp: true });
    const page = pages[0];
    sent.length = 0;
    expect(page?.navigate(false)).toBe(true);
    expect(page?.port.close).not.toHaveBeenCalled();
    expect(page?.navigate()).toBe(true);
    page?.gone();
    page?.bridge({ channel: CANVAS_DESIGN_BRIDGE_CHANNEL, type: "heartbeat" });
    expect(page?.port.close).toHaveBeenCalledOnce();
    expect(sent).toEqual([{ kind: "gone", surfaceId }]);
  });

  it("passes on the page's bridge messages and input, and says when the page is gone", async () => {
    const { host: started, sent, pages } = host();
    await started.start();
    started.receive(open);
    sent.length = 0;
    pages[0]?.bridge({ channel: CANVAS_DESIGN_BRIDGE_CHANNEL, type: "heartbeat" });
    started.receive({ kind: "input", surfaceId, input: { type: "focus" } });
    expect(pages[0]?.inputs).toEqual([{ type: "focus" }]);
    pages[0]?.gone();
    expect(sent).toEqual([
      {
        kind: "bridge",
        surfaceId,
        payload: { channel: CANVAS_DESIGN_BRIDGE_CHANNEL, type: "heartbeat" },
      },
      { kind: "gone", surfaceId },
    ]);
    expect(pages[0]?.port.close).toHaveBeenCalledOnce();
  });
});

/** A paint of a whole frame of the tallest, widest page at twice its pixels. */
function largePaint(dirty: CanvasPrototypeRectangle, reads: Array<CanvasPrototypeRectangle>) {
  const frameWidth = 3_840;
  const frameHeight = 24_000;
  return {
    frameWidth,
    frameHeight,
    dirty,
    read: (rectangle: CanvasPrototypeRectangle) => {
      reads.push(rectangle);
      // The budget counts the rectangle's RGBA bytes; the test need not make them.
      return new Uint8Array(0);
    },
  } satisfies CanvasPrototypePaint;
}

describe("a page's frames", () => {
  it("never leave more than one frame waiting for the window, and fold paints meanwhile into the next", async () => {
    vi.useFakeTimers();
    try {
      const { host: started, sent, pages } = host();
      await started.start();
      started.receive(open);
      sent.length = 0;
      const reads: Array<CanvasPrototypeRectangle> = [];
      const page = pages[0];
      for (let index = 0; index < 500; index += 1) {
        page?.paint(largePaint({ x: index, y: index, width: 10, height: 10 }, reads));
      }
      const frames = () => sent.filter((event) => event.kind === "frame");
      // The first paint goes; the other 499 wait, read nothing, and send nothing.
      expect(frames()).toHaveLength(1);
      expect(reads).toEqual([{ x: 0, y: 0, width: 10, height: 10 }]);

      started.receive({ kind: "drawn", surfaceId });
      expect(frames()).toHaveLength(2);
      expect(reads.at(-1)).toEqual({ x: 1, y: 1, width: 508, height: 508 });
      // Drawn again with nothing new painted, nothing is sent.
      started.receive({ kind: "drawn", surfaceId });
      expect(frames()).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keep to a byte budget each second, so whole-page repaints wait their turn", async () => {
    vi.useFakeTimers();
    try {
      const { host: started, sent, pages } = host();
      await started.start();
      started.receive(open);
      sent.length = 0;
      const reads: Array<CanvasPrototypeRectangle> = [];
      const whole = { x: 0, y: 0, width: 3_840, height: 24_000 };
      const frames = () => sent.filter((event) => event.kind === "frame").length;
      // A whole frame is about 370 MB, past a second's budget: it goes, and
      // the next waits until that is paid back.
      pages[0]?.paint(largePaint(whole, reads));
      started.receive({ kind: "drawn", surfaceId });
      pages[0]?.paint(largePaint(whole, reads));
      expect(frames()).toBe(1);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(frames()).toBe(1);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(frames()).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a page's input and bridge", () => {
  it("runs only the six edit commands, whatever name arrives", async () => {
    const { host: started, pages } = host();
    await started.start();
    started.receive(open);
    for (const command of ["loadURL", "executeJavaScript", "constructor", "copy"]) {
      started.receive({
        kind: "input",
        surfaceId,
        input: { type: "edit", command } as CanvasPrototypeInput,
      });
    }
    expect(pages[0]?.inputs).toEqual([{ type: "edit", command: "copy" }]);
  });

  it("forwards only validated theme changes to a live design without playing input", async () => {
    const { host: started, pages } = host();
    await started.start();
    started.receive(open);
    const theme = { scheme: "light", tokens: [["--oct-bg", "white"]] } as const;
    started.receive({ kind: "input", surfaceId, input: { type: "theme", theme } });
    started.receive({
      kind: "input",
      surfaceId,
      input: { type: "theme", theme: { ...theme, tokens: [["bad", "red"]] } },
    });
    expect(pages[0]?.port.setTheme).toHaveBeenCalledExactlyOnceWith(theme);
    expect(pages[0]?.inputs).toEqual([]);
  });

  it("asks the page's bridge Present's step, and never plays it back as the person's input", async () => {
    const { host: started, pages } = host();
    await started.start();
    started.receive(open);
    started.receive({ kind: "input", surfaceId, input: { type: "step", step: "next", id: 3 } });
    for (const input of [
      { type: "step", step: "reload", id: 4 },
      { type: "step", step: "previous", id: -1 },
      { type: "step", step: "previous", id: 1.5 },
    ]) {
      started.receive({ kind: "input", surfaceId, input: input as CanvasPrototypeInput });
    }
    expect(pages[0]?.port.askStep).toHaveBeenCalledTimes(1);
    expect(pages[0]?.port.askStep).toHaveBeenCalledWith({ id: 3, step: "next" });
    expect(pages[0]?.inputs).toEqual([]);
  });

  it("passes on no more bridge messages a second than shows the window a flood", async () => {
    vi.useFakeTimers();
    try {
      const { host: started, sent, pages } = host();
      await started.start();
      started.receive(open);
      sent.length = 0;
      const heartbeat = { channel: CANVAS_DESIGN_BRIDGE_CHANNEL, type: "heartbeat" };
      for (let index = 0; index < 5_000; index += 1) pages[0]?.bridge(heartbeat);
      expect(sent).toHaveLength(MAX_BRIDGE_MESSAGES_PER_SECOND);
      await vi.advanceTimersByTimeAsync(1_000);
      pages[0]?.bridge(heartbeat);
      expect(sent).toHaveLength(MAX_BRIDGE_MESSAGES_PER_SECOND + 1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the page's preload", () => {
  it("repeats the bridge's channel and the channel the host listens on", () => {
    const source = readFileSync(new URL("./canvasPrototypePreload.ts", import.meta.url), "utf8");
    expect(source).toContain(`const PAGE_CHANNEL = "${CANVAS_DESIGN_BRIDGE_CHANNEL}";`);
    expect(source).toContain(`const HOST_CHANNEL = "${CANVAS_PROTOTYPE_PAGE_BRIDGE_CHANNEL}";`);
    expect(source).toContain(
      `const APP_RESULT_CHANNEL = "${CANVAS_PROTOTYPE_APP_RESULT_CHANNEL}";`,
    );
    expect(source).toContain(`const THEME_CHANNEL = "${CANVAS_PROTOTYPE_THEME_CHANNEL}";`);
    expect(source).toContain(`const STEP_CHANNEL = "${CANVAS_PROTOTYPE_STEP_CHANNEL}";`);
    expect(source).toContain(
      `const MAX_CALL_BYTES = ${String(CONNECTOR_APP_CALL_PAYLOAD_MAX_BYTES / 1024)} * 1024;`,
    );
  });
});

describe("a connector app page's tool calls", () => {
  const call = { channel: CANVAS_DESIGN_BRIDGE_CHANNEL, type: "app-call", id: 1, payload: "{}" };

  it("a forged, oversized or non-app page's call message is ignored", async () => {
    const { host: started, sent, pages } = host();
    await started.start();
    // A design page is not an app: its call never leaves the host, and an
    // answer sent for it reaches nothing.
    started.receive(open);
    sent.length = 0;
    pages[0]?.bridge(call);
    started.receive({ kind: "app-result", surfaceId, id: 1, payload: '{"refused":"declined"}' });
    expect(sent).toEqual([]);
    expect(pages[0]?.port.answerAppCall).not.toHaveBeenCalled();
    started.receive({ kind: "close", surfaceId });

    started.receive({ ...open, connectorApp: true });
    sent.length = 0;
    pages[1]?.bridge(call);
    expect(sent).toEqual([{ kind: "bridge", surfaceId, payload: call }]);
    // An answer over the bound, or with a forged id, is not posted into the page.
    started.receive({ kind: "app-result", surfaceId, id: -1, payload: "{}" });
    started.receive({
      kind: "app-result",
      surfaceId,
      id: 2,
      payload: "x".repeat(CONNECTOR_APP_RESULT_PAYLOAD_MAX_BYTES + 1),
    });
    expect(pages[1]?.port.answerAppCall).not.toHaveBeenCalled();
    started.receive({ kind: "app-result", surfaceId, id: 1, payload: '{"refused":"declined"}' });
    expect(pages[1]?.port.answerAppCall).toHaveBeenCalledWith({
      id: 1,
      payload: '{"refused":"declined"}',
    });
  });
});

describe("a page whose Canvas has the network on", () => {
  const relay = `${CANVAS_PROTOTYPE_SCHEME}://network/${surfaceId}/fetch`;
  const asked = `${relay}?url=${encodeURIComponent("https://api.example.com/data")}`;
  const relays = (sent: ReadonlyArray<CanvasPrototypeHostEvent>) =>
    sent.filter((event) => event.kind === "relay");

  async function started(network: boolean) {
    const made = fakeSession();
    const running = host(made.session);
    await running.host.start();
    running.host.receive(network ? { ...open, network: true } : open);
    return { ...running, answer: made.answer };
  }

  it("hands its question to the app and answers it with what the app brings back", async () => {
    const { host: running, sent, answer } = await started(true);
    const pending = answer(new Request(asked));
    const [question] = relays(sent);
    expect(question).toEqual({
      kind: "relay",
      surfaceId,
      requestId: expect.any(Number),
      resource: "fetch",
      target: "https://api.example.com/data",
    });
    if (question?.kind !== "relay") throw new Error("The app was not asked.");
    running.receive({
      kind: "relayed",
      surfaceId,
      requestId: question.requestId,
      answer: {
        status: 200,
        contentType: "application/json",
        body: new TextEncoder().encode('{"ok":true}'),
      },
    });
    const response = await pending;
    expect(response?.status).toBe(200);
    expect(await response?.text()).toBe('{"ok":true}');
    // What a page with an opaque origin needs to read it, and nothing that makes it a document.
    expect(Object.fromEntries(response?.headers ?? [])).toEqual({
      "access-control-allow-origin": "*",
      "cache-control": "no-store",
      "content-disposition": "attachment",
      "content-security-policy": "sandbox; default-src 'none'",
      "content-type": "application/json",
      "x-content-type-options": "nosniff",
    });
  });

  it("hands the app a page's JSON body with its question, and nothing else of the request", async () => {
    const { sent, answer } = await started(true);
    void answer(
      new Request(asked, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer page-secret",
          cookie: "a=1",
        },
        body: '{"ask":1}',
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    const [question] = relays(sent);
    if (question?.kind !== "relay") throw new Error("The app was not asked.");
    expect(Object.keys(question).sort()).toEqual([
      "body",
      "kind",
      "requestId",
      "resource",
      "surfaceId",
      "target",
    ]);
    expect(question.resource).toBe("fetch");
    expect(new TextDecoder().decode(question.body)).toBe('{"ask":1}');
  });

  it("refuses a body that is not declared JSON or is past the bound, and hands the app nothing", async () => {
    const { sent, answer } = await started(true);
    const post = (body: string, type: string) =>
      answer(new Request(asked, { method: "POST", headers: { "content-type": type }, body }));
    expect((await post("a=1", "text/plain"))?.status).toBe(415);
    expect((await post("a=1", "application/x-www-form-urlencoded"))?.status).toBe(415);
    const large = await post(JSON.stringify("x".repeat(256 * 1024)), "application/json");
    expect(large?.status).toBe(413);
    expect(await large?.json()).toEqual({ refused: "request-too-large" });
    expect(relays(sent)).toEqual([]);
  });

  it("hands the app an image's and a font's address as that kind, and answers a preflight itself", async () => {
    const { sent, answer } = await started(true);
    for (const resource of ["image", "font"] as const) {
      void answer(
        new Request(
          `${CANVAS_PROTOTYPE_SCHEME}://network/${surfaceId}/${resource}?url=${encodeURIComponent("https://cdn.example.com/a")}`,
        ),
      );
    }
    expect(relays(sent).map((event) => event.kind === "relay" && event.resource)).toEqual([
      "image",
      "font",
    ]);
    const preflight = await answer(new Request(asked, { method: "OPTIONS" }));
    expect(preflight?.status).toBe(204);
    expect(preflight?.headers.get("access-control-allow-methods")).toBe("GET, POST");
    expect(preflight?.headers.get("access-control-allow-headers")).toBe("content-type");
    expect(preflight?.headers.get("access-control-allow-origin")).toBe("*");
    expect(relays(sent)).toHaveLength(2);
  });

  it("still serves the page once and nothing else under the page's own address", async () => {
    const { answer } = await started(true);
    expect((await answer(new Request(address)))?.status).toBe(200);
    expect((await answer(new Request(address)))?.status).toBe(404);
  });

  it("hands the app nothing for a page without the network, another address, or another method", async () => {
    const without = await started(false);
    expect((await without.answer(new Request(asked)))?.status).toBe(403);
    expect(relays(without.sent)).toEqual([]);

    const { sent, answer } = await started(true);
    for (const [request, status] of [
      [new Request(asked, { method: "PUT", body: "x" }), 405],
      [new Request(asked, { method: "POST", body: "x" }), 415],
      [new Request(relay), 400],
      [new Request(`${relay}?url=a&url=b`), 400],
      [new Request(`${CANVAS_PROTOTYPE_SCHEME}://network/${surfaceId}/other?url=a`), 404],
      [
        new Request(
          `${CANVAS_PROTOTYPE_SCHEME}://network/22222222-2222-4222-8222-222222222222/fetch?url=a`,
        ),
        403,
      ],
    ] as const) {
      const response = await answer(request);
      expect(response?.status).toBe(status);
      expect(response?.headers.get("access-control-allow-origin")).toBe("*");
    }
    expect(relays(sent)).toEqual([]);
  });

  it("answers what a closed page still waits on, and gives a late answer to nobody", async () => {
    const { host: running, sent, answer } = await started(true);
    const pending = answer(new Request(asked));
    const [question] = relays(sent);
    if (question?.kind !== "relay") throw new Error("The app was not asked.");
    running.receive({ kind: "close", surfaceId });
    expect((await pending)?.status).toBe(503);
    expect(() =>
      running.receive({
        kind: "relayed",
        surfaceId,
        requestId: question.requestId,
        answer: { status: 200, contentType: "text/plain", body: new Uint8Array() },
      }),
    ).not.toThrow();
    // Closed, the surface has no network: the same address is refused.
    expect((await answer(new Request(asked)))?.status).toBe(403);
  });

  it("gives an answer only to the page that asked", async () => {
    const { host: running, sent, answer } = await started(true);
    let settled = false;
    const pending = answer(new Request(asked))?.then((response) => {
      settled = true;
      return response;
    });
    const [question] = relays(sent);
    if (question?.kind !== "relay") throw new Error("The app was not asked.");
    running.receive({
      kind: "relayed",
      surfaceId: "22222222-2222-4222-8222-222222222222",
      requestId: question.requestId,
      answer: { status: 200, contentType: "text/plain", body: new Uint8Array() },
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    running.receive({ kind: "close", surfaceId });
    await pending;
  });

  it("holds only so many of one page's questions at a time", async () => {
    const { sent, answer } = await started(true);
    for (let index = 0; index < MAX_RELAYS_PER_PAGE; index += 1) void answer(new Request(asked));
    expect((await answer(new Request(asked)))?.status).toBe(429);
    expect(relays(sent)).toHaveLength(MAX_RELAYS_PER_PAGE);
  });

  it("turns an answer the page could not be given into a refusal, never a throw", async () => {
    const { host: running, sent, answer } = await started(true);
    const outcomes: Array<number | undefined> = [];
    for (const status of [204, 99, 700]) {
      const pending = answer(new Request(asked));
      const question = relays(sent).at(-1);
      if (question?.kind !== "relay") throw new Error("The app was not asked.");
      running.receive({
        kind: "relayed",
        surfaceId,
        requestId: question.requestId,
        answer: { status, contentType: "text/plain", body: new TextEncoder().encode("x") },
      });
      outcomes.push((await pending)?.status);
    }
    expect(outcomes).toEqual([204, 502, 502]);
  });
});
