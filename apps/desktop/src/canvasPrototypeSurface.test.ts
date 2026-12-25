import { CANVAS_DESIGN_PAGE_PATH } from "@octant/contracts/canvas";
import { describe, expect, it, vi } from "vitest";
import type { CanvasPrototypeHostCommand, CanvasPrototypeHostEvent } from "./canvasPrototypeHost";
import { pinConnectorAppHosts, type CanvasPrototypeRoute } from "./canvasPrototypeProtocol";
import {
  closeCanvasPrototypesWith,
  createCanvasPrototypeSurface,
  createCanvasPrototypeSurfaces,
  decodeCanvasPrototypeInput,
  spawnCanvasPrototypeHost,
  designPageTicket,
  type CanvasPrototypeHostConnection,
  type CanvasPrototypeOwner,
  type CanvasPrototypeOwnerContentsPort,
  type CanvasPrototypeSurfaceEvent,
} from "./canvasPrototypeSurface";

const server = "http://127.0.0.1:3773";
const ticket = "a".repeat(43);
const page = `${server}${CANVAS_DESIGN_PAGE_PATH}?ticket=${ticket}`;
const surfaceId = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";

function fakeHost() {
  const sent: Array<CanvasPrototypeHostCommand> = [];
  let emit: ((event: CanvasPrototypeHostEvent) => void) | undefined;
  let exit: (() => void) | undefined;
  let settleExit = () => {};
  const exited = new Promise<void>((resolve) => {
    settleExit = resolve;
  });
  const finish = () => {
    settleExit();
    exit?.();
  };
  const stop = vi.fn(async () => {
    finish();
    return { status: "stopped" } as const;
  });
  const connection: CanvasPrototypeHostConnection = {
    exited,
    send: (command) => sent.push(command),
    onEvent: (listener) => {
      emit = listener;
    },
    onExit: (listener) => {
      exit = listener;
    },
    stop,
  };
  return {
    connection,
    sent,
    stop,
    emit: (event: CanvasPrototypeHostEvent) => emit?.(event),
    exit: finish,
  };
}

function owner(id = 1) {
  const heard: Array<CanvasPrototypeSurfaceEvent> = [];
  const port: CanvasPrototypeOwner = { id, send: (event) => heard.push(event) };
  return { port, heard };
}

function surface(
  input: {
    readonly fetch?: typeof fetch;
    readonly serverUrl?: string | undefined;
    readonly platform?: NodeJS.Platform;
    readonly brokerHeaders?: () => Readonly<Record<string, string>>;
  } = {},
) {
  const hosts: Array<ReturnType<typeof fakeHost>> = [];
  const made = createCanvasPrototypeSurface({
    launchHost: () => {
      const host = fakeHost();
      hosts.push(host);
      return host.connection;
    },
    serverUrl: () => ("serverUrl" in input ? input.serverUrl : server),
    fetch: input.fetch ?? vi.fn<typeof fetch>(async () => new Response("page")),
    platform: input.platform ?? "darwin",
    readyTimeoutMs: 50,
    ...(input.brokerHeaders === undefined ? {} : { brokerHeaders: input.brokerHeaders }),
  });
  return { surface: made, hosts };
}

/** The window that prepared the host, which stays open unless a test closes it. */
const preparer = owner(99).port;

async function readySurface(input: Parameters<typeof surface>[0] = {}) {
  const made = surface(input);
  const preparing = made.surface.prepare(preparer);
  made.hosts[0]?.emit({ kind: "ready" });
  await expect(preparing).resolves.toEqual({ status: "ready" });
  const host = made.hosts[0];
  if (host === undefined) throw new Error("No host was started.");
  return { ...made, host };
}

const request = (fields: Record<string, unknown> = {}) => ({
  surfaceId,
  src: page,
  width: 390,
  height: 844,
  scaleFactor: 2,
  ...fields,
});

describe("starting the prototype host", () => {
  it("waits for the old host to exit and cancels a replacement when its window leaves", async () => {
    const old = fakeHost();
    const fresh = fakeHost();
    let finish = () => {};
    const stopping = new Promise<{ readonly status: "stopped" }>((resolve) => {
      finish = () => {
        old.exit();
        resolve({ status: "stopped" });
      };
    });
    const launchHost = vi
      .fn()
      .mockReturnValueOnce({ ...old.connection, stop: () => stopping })
      .mockReturnValueOnce(fresh.connection);
    const made = createCanvasPrototypeSurface({
      launchHost,
      serverUrl: () => server,
      fetch,
      platform: "darwin",
    });
    const preparing = made.prepare(preparer);
    old.emit({ kind: "ready" });
    await preparing;
    const closing = made.closeOwnedBy(preparer.id);
    const returning = made.prepare(preparer);
    expect(launchHost).toHaveBeenCalledOnce();
    const cancelled = made.closeOwnedBy(preparer.id);
    finish();
    await closing;
    await cancelled;
    await expect(returning).resolves.toMatchObject({ status: "unavailable" });
    expect(launchHost).toHaveBeenCalledOnce();
    const next = made.prepare(preparer);
    fresh.emit({ kind: "ready" });
    await expect(next).resolves.toEqual({ status: "ready" });
    await made.stop();
  });

  it("is ready only once the host reads back that its network and resolver are closed", async () => {
    const { surface: made, hosts } = surface();
    const preparing = made.prepare(preparer);
    expect(hosts).toHaveLength(1);
    // Asked again while it starts, it starts no second host.
    void made.prepare(preparer);
    expect(hosts).toHaveLength(1);
    hosts[0]?.emit({ kind: "ready" });
    await expect(preparing).resolves.toEqual({ status: "ready" });
  });

  it("reports the host's refusal, stops it, and starts over on the next try", async () => {
    const { surface: made, hosts } = surface();
    const preparing = made.prepare(preparer);
    hosts[0]?.emit({ kind: "unavailable", reason: "Names still resolve." });
    await expect(preparing).resolves.toEqual({
      status: "unavailable",
      reason: "Names still resolve.",
    });
    expect(hosts[0]?.stop).toHaveBeenCalledOnce();
    const again = made.prepare(preparer);
    expect(hosts).toHaveLength(2);
    hosts[1]?.emit({ kind: "ready" });
    await expect(again).resolves.toEqual({ status: "ready" });
  });

  it("is unavailable when the host says nothing in time or exits before it is ready", async () => {
    const silent = surface();
    await expect(silent.surface.prepare(preparer)).resolves.toMatchObject({
      status: "unavailable",
    });
    expect(silent.hosts[0]?.stop).toHaveBeenCalledOnce();

    const exiting = surface();
    const preparing = exiting.surface.prepare(preparer);
    exiting.hosts[0]?.exit();
    await expect(preparing).resolves.toMatchObject({ status: "unavailable" });
  });
});

describe("opening a prototype", () => {
  it("fetches the ticketed design page itself and hands the host the page and its own policy", async () => {
    const fetchPage = vi.fn<typeof fetch>(
      async () =>
        new Response("<p>design</p>", {
          headers: {
            "content-type": "text/html; charset=utf-8",
            "content-security-policy": "sandbox allow-scripts; default-src 'none'",
            "set-cookie": "host=secret",
            "x-other": "dropped",
          },
        }),
    );
    const { surface: made, host } = await readySurface({ fetch: fetchPage });
    await expect(made.open(owner().port, request())).resolves.toEqual({ status: "open" });
    expect(String(fetchPage.mock.calls[0]?.[0])).toBe(page);
    expect(fetchPage.mock.calls[0]?.[1]).toMatchObject({ redirect: "error" });
    const opened = host.sent[0];
    if (opened?.kind !== "open") throw new Error("The host was not asked to open the page.");
    expect(opened).toMatchObject({ surfaceId, width: 390, height: 844, scaleFactor: 2 });
    expect(new TextDecoder().decode(opened.page.body)).toBe("<p>design</p>");
    expect(opened.page.headers).toEqual({
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": "sandbox allow-scripts; default-src 'none'",
    });
  });

  it("refuses any address but a ticketed design page on this host, without asking the host", async () => {
    const fetchPage = vi.fn<typeof fetch>(async () => new Response("page"));
    const { surface: made, host } = await readySurface({ fetch: fetchPage });
    for (const src of [
      "https://example.com/",
      `${server}/api/not-the-design-page?ticket=${ticket}`,
      `http://127.0.0.1:9999${CANVAS_DESIGN_PAGE_PATH}?ticket=${ticket}`,
      `${page}&path=/api/secret`,
      `${server}${CANVAS_DESIGN_PAGE_PATH}?ticket=short`,
    ]) {
      await expect(made.open(owner().port, request({ src }))).resolves.toMatchObject({
        status: "refused",
      });
    }
    for (const malformed of [
      request({ surfaceId: "not-an-id" }),
      request({ width: 0 }),
      request({ height: 100_000 }),
      request({ scaleFactor: 8 }),
      undefined,
    ]) {
      await expect(made.open(owner().port, malformed)).resolves.toMatchObject({
        status: "refused",
      });
    }
    expect(fetchPage).not.toHaveBeenCalled();
    expect(host.sent).toEqual([]);
  });

  it("opens nothing before the host is ready, or when the host cannot be reached", async () => {
    const unprepared = surface();
    await expect(unprepared.surface.open(owner().port, request())).resolves.toMatchObject({
      status: "refused",
    });
    const unreachable = await readySurface({
      fetch: vi.fn<typeof fetch>(async () => {
        throw new Error("connection refused");
      }),
    });
    await expect(unreachable.surface.open(owner().port, request())).resolves.toMatchObject({
      status: "refused",
    });
    expect(unreachable.host.sent).toEqual([]);
  });
});

describe("a connector app's page", () => {
  const declared = ["cdn.example.com", "api.example.com"];
  const app = (hosts: ReadonlyArray<string>, permissions: ReadonlyArray<string> = []) =>
    request({ connectorApp: { hosts, permissions } });

  // What the system resolver answers for each name.
  const publicAnswers: Readonly<Record<string, ReadonlyArray<string>>> = {
    "api.example.com": ["93.184.215.14"],
    "cdn.example.com": ["2606:4700::6810:84e5", "104.16.132.229"],
  };
  const pinned = [
    { host: "api.example.com", address: "93.184.215.14" },
    { host: "cdn.example.com", address: "104.16.132.229" },
  ];

  function surfaces(answers: Record<string, ReadonlyArray<string>> = { ...publicAnswers }) {
    const launched: Array<{
      readonly routes: ReadonlyArray<CanvasPrototypeRoute>;
      readonly host: ReturnType<typeof fakeHost>;
    }> = [];
    const judged: Array<ReadonlyArray<string>> = [];
    const made = createCanvasPrototypeSurfaces({
      pin: (hosts) => {
        judged.push(hosts);
        return pinConnectorAppHosts(hosts, {
          lookup: async (host) => answers[host] ?? [],
          reserved: () => ({ addresses: ["93.184.215.200"], hosts: [] }),
        });
      },
      surfaceFor: (routes) =>
        createCanvasPrototypeSurface({
          routes,
          launchHost: () => {
            const host = fakeHost();
            launched.push({ routes, host });
            // Ready once the surface listens, as a host that read back its switches.
            queueMicrotask(() => host.emit({ kind: "ready" }));
            return host.connection;
          },
          serverUrl: () => server,
          fetch: vi.fn<typeof fetch>(async () => new Response("page")),
          platform: "darwin",
          readyTimeoutMs: 50,
        }),
    });
    const prepare = (value: unknown) => made.prepare(preparer, value);
    return { made, launched, judged, answers, prepare };
  }

  it("with declared hosts runs in a host started for exactly those, and every other page in the no-route host", async () => {
    const { made, launched, prepare } = surfaces();
    await expect(prepare(undefined)).resolves.toEqual({ status: "ready" });
    await expect(prepare({ connectorAppHosts: declared })).resolves.toEqual({ status: "ready" });
    // The same hosts in another order are the same host.
    await expect(prepare({ connectorAppHosts: [...declared].reverse() })).resolves.toEqual({
      status: "ready",
    });
    expect(launched.map((entry) => entry.routes)).toEqual([[], pinned]);
    const [noRoute, routed] = launched;

    const window = owner();
    await expect(made.open(window.port, app(declared, ["camera"]))).resolves.toEqual({
      status: "open",
    });
    await expect(made.open(window.port, request({ surfaceId: other }))).resolves.toEqual({
      status: "open",
    });
    expect(routed?.host.sent).toEqual([
      expect.objectContaining({ kind: "open", surfaceId, permissions: ["camera"] }),
    ]);
    expect(noRoute?.host.sent).toEqual([
      expect.objectContaining({ kind: "open", surfaceId: other }),
    ]);
    expect(noRoute?.host.sent[0]).not.toHaveProperty("permissions");

    // Input and close reach only the host the prototype opened in.
    made.close(window.port, surfaceId);
    expect(routed?.host.sent.at(-1)).toEqual({ kind: "close", surfaceId });
    expect(noRoute?.host.sent).toHaveLength(1);

    // Both hosts stop when the last window that used them goes.
    await made.closeOwnedBy(window.port.id);
    await expect(made.closeOwnedBy(preparer.id)).resolves.toEqual({ status: "stopped" });
    expect(noRoute?.host.stop).toHaveBeenCalledOnce();
    expect(routed?.host.stop).toHaveBeenCalledOnce();
  });

  it("passes the answer to an app's call only to the app page the window opened", async () => {
    const { made, launched, prepare } = surfaces();
    await prepare({ connectorAppHosts: [] });
    const window = owner();
    await made.open(window.port, app([]));
    await made.open(window.port, request({ surfaceId: other }));
    const sent = launched[0]?.host.sent ?? [];
    expect(sent[0]).toMatchObject({ kind: "open", surfaceId, connectorApp: true });
    expect(sent[1]).not.toHaveProperty("connectorApp");
    sent.length = 0;
    // Another window's answer, a forged id and an oversized payload go nowhere.
    made.answerAppCall(owner(2).port, surfaceId, 1, "{}");
    made.answerAppCall(window.port, surfaceId, 1.5, "{}");
    made.answerAppCall(window.port, surfaceId, 2, "x".repeat(2 * 1024 * 1024 + 1));
    expect(sent).toEqual([]);
    made.answerAppCall(window.port, surfaceId, 3, '{"refused":"declined"}');
    expect(sent).toEqual([
      { kind: "app-result", surfaceId, id: 3, payload: '{"refused":"declined"}' },
    ]);
  });

  it("with an app's permissions but no declared host runs in the no-route host, granted those alone", async () => {
    const { made, launched, prepare } = surfaces();
    await prepare({ connectorAppHosts: [] });
    await expect(made.open(owner().port, app([], ["geolocation"]))).resolves.toEqual({
      status: "open",
    });
    expect(launched.map((entry) => entry.routes)).toEqual([[]]);
    expect(launched[0]?.host.sent).toEqual([
      expect.objectContaining({ kind: "open", permissions: ["geolocation"] }),
    ]);
  });

  it("is refused, and no host is started, for hosts Octant would not route or permissions it does not know", async () => {
    const { made, launched, prepare } = surfaces();
    await expect(prepare({ connectorAppHosts: ["*.example.com"] })).resolves.toMatchObject({
      status: "unavailable",
    });
    await expect(
      prepare({
        connectorAppHosts: Array.from({ length: 33 }, (_, i) => `h${String(i)}.example.com`),
      }),
    ).resolves.toMatchObject({ status: "unavailable" });
    expect(launched).toEqual([]);

    await prepare(undefined);
    for (const refused of [
      app(["127.0.0.1"]),
      app([], ["notifications"]),
      request({ connectorApp: "api.example.com" }),
      // Hosts whose host was never prepared have nowhere to run.
      app(declared),
    ]) {
      await expect(made.open(owner().port, refused)).resolves.toMatchObject({ status: "refused" });
    }
    expect(launched[0]?.host.sent).toEqual([]);
  });

  it("a declared host that resolves to a loopback or private address is refused, and no host is started", async () => {
    for (const [answer, why] of [
      [["127.0.0.1"], /this computer or a private network/],
      [["93.184.215.14", "192.168.1.20"], /this computer or a private network/],
      [["::ffff:10.0.0.1"], /this computer or a private network/],
      // One of this machine's own public addresses.
      [["93.184.215.200"], /this computer or a private network/],
      [[], /could not find/],
    ] as const) {
      const { launched, prepare } = surfaces({ ...publicAnswers, "cdn.example.com": answer });
      await expect(prepare({ connectorAppHosts: declared }), String(answer)).resolves.toEqual({
        status: "unavailable",
        reason: expect.stringMatching(why),
      });
      expect(launched).toEqual([]);
    }
  });

  it("keeps a host's pins while it runs, and judges the hosts again once it has stopped", async () => {
    const { made, launched, judged, answers, prepare } = surfaces();
    await expect(prepare({ connectorAppHosts: declared })).resolves.toEqual({ status: "ready" });
    // The name now answers loopback: the running host keeps the address it was judged on.
    answers["api.example.com"] = ["127.0.0.1"];
    await expect(prepare({ connectorAppHosts: declared })).resolves.toEqual({ status: "ready" });
    expect(judged).toHaveLength(1);
    expect(launched).toHaveLength(1);
    await made.closeOwnedBy(preparer.id);
    // Stopped: the next prepare judges the new answer, and refuses it.
    await expect(prepare({ connectorAppHosts: declared })).resolves.toMatchObject({
      status: "unavailable",
    });
    expect(judged).toHaveLength(2);
    answers["api.example.com"] = ["93.184.216.34"];
    await expect(prepare({ connectorAppHosts: declared })).resolves.toEqual({ status: "ready" });
    expect(launched.map((entry) => entry.routes[0]?.address)).toEqual([
      "93.184.215.14",
      "93.184.216.34",
    ]);
  });

  it("a host still being prepared when its window goes away is never started or kept", async () => {
    const launched: Array<ReturnType<typeof fakeHost>> = [];
    const pinning: Array<PromiseWithResolvers<void>> = [];
    const made = createCanvasPrototypeSurfaces({
      pin: async (hosts) => {
        const judging = Promise.withResolvers<void>();
        pinning.push(judging);
        await judging.promise;
        return pinConnectorAppHosts(hosts, {
          lookup: async (host) => publicAnswers[host] ?? [],
          reserved: () => ({ addresses: [], hosts: [] }),
        });
      },
      surfaceFor: (routes) =>
        createCanvasPrototypeSurface({
          routes,
          launchHost: () => {
            const host = fakeHost();
            launched.push(host);
            queueMicrotask(() => host.emit({ kind: "ready" }));
            return host.connection;
          },
          serverUrl: () => server,
          fetch: vi.fn<typeof fetch>(async () => new Response("page")),
          platform: "darwin",
          readyTimeoutMs: 50,
        }),
    });
    const window = owner(7).port;

    // The window reloads while its declared hosts are being judged.
    const reloaded = made.prepare(window, { connectorAppHosts: declared });
    await vi.waitFor(() => expect(pinning).toHaveLength(1));
    await made.closeOwnedBy(window.id);
    pinning[0]?.resolve();
    await expect(reloaded).resolves.toMatchObject({ status: "unavailable" });

    // The app stops every host while a window's declared hosts are being judged.
    const stopped = made.prepare(owner(8).port, { connectorAppHosts: declared });
    await vi.waitFor(() => expect(pinning).toHaveLength(2));
    await made.stop();
    pinning[1]?.resolve();
    await expect(stopped).resolves.toMatchObject({ status: "unavailable" });
    expect(launched).toEqual([]);

    // A window that stays is still prepared, in a host judged afresh.
    const staying = made.prepare(window, { connectorAppHosts: declared });
    await vi.waitFor(() => expect(pinning).toHaveLength(3));
    pinning[2]?.resolve();
    await expect(staying).resolves.toEqual({ status: "ready" });
    expect(launched).toHaveLength(1);
    await made.stop();
    expect(launched[0]?.stop).toHaveBeenCalledOnce();
  });

  it("forgets a host once it has stopped, so stopping again reaches only hosts still made", async () => {
    const stops: Array<ReturnType<typeof vi.fn>> = [];
    const made = createCanvasPrototypeSurfaces({
      pin: (hosts) =>
        pinConnectorAppHosts(hosts, {
          lookup: async (host) => publicAnswers[host] ?? [],
          reserved: () => ({ addresses: [], hosts: [] }),
        }),
      surfaceFor: (routes) => {
        const made = createCanvasPrototypeSurface({
          routes,
          launchHost: () => {
            const host = fakeHost();
            queueMicrotask(() => host.emit({ kind: "ready" }));
            return host.connection;
          },
          serverUrl: () => server,
          fetch: vi.fn<typeof fetch>(async () => new Response("page")),
          platform: "darwin",
          readyTimeoutMs: 50,
        });
        const stop = vi.fn(made.stop);
        stops.push(stop);
        return { ...made, stop };
      },
    });
    for (let round = 0; round < 3; round += 1) {
      await expect(made.prepare(preparer, { connectorAppHosts: declared })).resolves.toEqual({
        status: "ready",
      });
      await made.closeOwnedBy(preparer.id);
    }
    expect(stops).toHaveLength(3);
    await made.stop();
    expect(stops.map((stop) => stop.mock.calls.length)).toEqual([0, 0, 0]);
  });

  it("never lands in a host routing other hosts than it declared", async () => {
    const routed = createCanvasPrototypeSurface({
      routes: [{ host: "api.example.com", address: "93.184.215.14" }],
      launchHost: () => {
        const host = fakeHost();
        queueMicrotask(() => host.emit({ kind: "ready" }));
        return host.connection;
      },
      serverUrl: () => server,
      fetch: vi.fn<typeof fetch>(async () => new Response("page")),
      platform: "darwin",
    });
    await expect(routed.prepare(preparer)).resolves.toEqual({ status: "ready" });
    for (const elsewhere of [
      request(),
      app(["cdn.example.com"]),
      app(["api.example.com", "cdn.example.com"]),
    ]) {
      await expect(routed.open(owner().port, elsewhere)).resolves.toMatchObject({
        status: "refused",
      });
    }
    await expect(routed.open(owner().port, app(["api.example.com"]))).resolves.toEqual({
      status: "open",
    });
  });
});

describe("a prototype's window", () => {
  it("alone hears its prototype's pixels, bridge messages, and cursor", async () => {
    const { surface: made, host } = await readySurface();
    const first = owner(1);
    const second = owner(2);
    await made.open(first.port, request());
    await made.open(second.port, request({ surfaceId: other }));
    host.emit({
      kind: "frame",
      surfaceId,
      frameWidth: 1,
      frameHeight: 1,
      x: 0,
      y: 0,
      width: 1,
      height: 1,
      pixels: new Uint8Array(4),
    });
    host.emit({ kind: "bridge", surfaceId, payload: { type: "heartbeat" } });
    host.emit({ kind: "cursor", surfaceId: other, cursor: "pointer" });
    expect(first.heard.map((event) => event.kind)).toEqual(["frame", "bridge"]);
    expect(second.heard).toEqual([{ kind: "cursor", surfaceId: other, cursor: "pointer" }]);
  });

  it("forwards its own input, size, and close, and nothing for a prototype another window opened", async () => {
    const { surface: made, host } = await readySurface();
    const first = owner(1);
    const second = owner(2);
    await made.open(first.port, request());
    host.sent.length = 0;
    const click = { type: "mouseDown", x: 10.4, y: 20, button: "left", clickCount: 1 };
    made.input(second.port, surfaceId, click);
    made.resize(second.port, surfaceId, 100, 100);
    made.drawn(second.port, surfaceId);
    made.close(second.port, surfaceId);
    expect(host.sent).toEqual([]);

    made.input(first.port, surfaceId, click);
    made.resize(first.port, surfaceId, 390, 900);
    made.drawn(first.port, surfaceId);
    made.close(first.port, surfaceId);
    expect(host.sent).toEqual([
      {
        kind: "input",
        surfaceId,
        input: { type: "mouseDown", x: 10, y: 20, button: "left", clickCount: 1, modifiers: [] },
      },
      { kind: "resize", surfaceId, width: 390, height: 900 },
      { kind: "drawn", surfaceId },
      { kind: "close", surfaceId },
    ]);
  });

  it("loses its prototypes when the window goes, and hears they are gone when the host exits", async () => {
    const { surface: made, host } = await readySurface();
    const first = owner(1);
    await made.open(first.port, request());
    await made.open(owner(2).port, request({ surfaceId: other }));
    made.closeOwnedBy(2);
    expect(host.sent.at(-1)).toEqual({ kind: "close", surfaceId: other });
    host.exit();
    expect(first.heard).toEqual([{ kind: "gone", surfaceId }]);
    await expect(made.open(first.port, request())).resolves.toMatchObject({ status: "refused" });
  });
});

function contents(id: number) {
  let navigate: ((navigation: { isMainFrame: boolean; isInPlace: boolean }) => void) | undefined;
  let rendererGone: (() => void) | undefined;
  let destroyed: (() => void) | undefined;
  const port: CanvasPrototypeOwnerContentsPort = {
    id,
    onNavigation: (listener) => {
      navigate = listener;
    },
    onRendererGone: (listener) => {
      rendererGone = listener;
    },
    onDestroyed: (listener) => {
      destroyed = listener;
    },
  };
  return {
    port,
    navigate: (navigation: { isMainFrame: boolean; isInPlace: boolean }) => navigate?.(navigation),
    rendererGone: () => rendererGone?.(),
    destroyed: () => destroyed?.(),
  };
}

function pendingPages() {
  const asked: Array<{ deliver: (response: Response) => void; signal: AbortSignal | undefined }> =
    [];
  const fetchPage = vi.fn<typeof fetch>(
    (_url, init) =>
      new Promise<Response>((resolve, reject) => {
        const signal = init?.signal ?? undefined;
        signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        asked.push({ deliver: resolve, signal });
      }),
  );
  return { fetchPage, asked };
}

describe("a prototype whose window goes while it opens", () => {
  it("is cancelled, and the host stops when no other window uses it", async () => {
    const { fetchPage, asked } = pendingPages();
    const { surface: made, hosts } = surface({ fetch: fetchPage });
    const window = owner(1);
    const preparing = made.prepare(window.port);
    hosts[0]?.emit({ kind: "ready" });
    await expect(preparing).resolves.toEqual({ status: "ready" });
    const opening = made.open(window.port, request());
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    made.closeOwnedBy(1);
    expect(asked[0]?.signal?.aborted).toBe(true);
    await expect(opening).resolves.toEqual({
      status: "refused",
      reason: "The window that asked for the prototype is gone.",
    });
    expect(hosts[0]?.sent).toEqual([]);
    expect(hosts[0]?.stop).toHaveBeenCalledOnce();
  });

  it("is not opened once the page arrives, while the host keeps running for another window", async () => {
    let deliver: ((response: Response) => void) | undefined;
    const fetchPage = vi.fn<typeof fetch>(
      () =>
        new Promise<Response>((resolve) => {
          deliver = resolve;
        }),
    );
    const { surface: made, host } = await readySurface({ fetch: fetchPage });
    const window = owner(1);
    const opening = made.open(window.port, request());
    await vi.waitFor(() => expect(deliver).toBeDefined());
    made.closeOwnedBy(1);
    deliver?.(new Response("page"));
    await expect(opening).resolves.toMatchObject({ status: "refused" });
    expect(host.sent).toEqual([]);
    expect(host.stop).not.toHaveBeenCalled();

    // A later open from a new page in the same window still works.
    const reopened = made.open(window.port, request({ surfaceId: other }));
    deliver?.(new Response("page"));
    await expect(reopened).resolves.toEqual({ status: "open" });
  });

  it("stops a host still starting, without taking down the host started after it", async () => {
    const { surface: made, hosts } = surface();
    const preparing = made.prepare(owner(1).port);
    made.closeOwnedBy(1);
    await expect(preparing).resolves.toMatchObject({ status: "unavailable" });
    expect(hosts[0]?.stop).toHaveBeenCalledOnce();

    const next = owner(2);
    const again = made.prepare(next.port);
    expect(hosts).toHaveLength(2);
    hosts[1]?.emit({ kind: "ready" });
    await expect(again).resolves.toEqual({ status: "ready" });
    // Past the first start's deadline, the new host is still the one in use.
    await new Promise((resolve) => setTimeout(resolve, 80));
    await expect(made.open(next.port, request())).resolves.toEqual({ status: "open" });
    expect(hosts[1]?.stop).not.toHaveBeenCalled();
  });
});

describe("a window whose renderer exits", () => {
  it("loses its prototypes, and the host stops when no other window uses it", async () => {
    const { surface: made, hosts } = surface();
    const window = owner(1);
    const page = contents(1);
    closeCanvasPrototypesWith(page.port, () => made);
    const preparing = made.prepare(window.port);
    hosts[0]?.emit({ kind: "ready" });
    await preparing;
    await made.open(window.port, request());
    page.rendererGone();
    expect(hosts[0]?.sent.at(-1)).toEqual({ kind: "close", surfaceId });
    expect(hosts[0]?.stop).toHaveBeenCalledOnce();
    // The window's next page starts a new host.
    const next = made.prepare(window.port);
    await vi.waitFor(() => expect(hosts).toHaveLength(2));
    hosts[1]?.emit({ kind: "ready" });
    await expect(next).resolves.toEqual({ status: "ready" });
  });

  it("leaves another window's prototypes and the host running, and a page that stays is not a new one", async () => {
    const { surface: made, host } = await readySurface();
    const first = owner(1);
    const second = owner(2);
    const firstPage = contents(1);
    const secondPage = contents(2);
    closeCanvasPrototypesWith(firstPage.port, () => made);
    closeCanvasPrototypesWith(secondPage.port, () => made);
    await made.open(first.port, request());
    await made.open(second.port, request({ surfaceId: other }));
    host.sent.length = 0;

    firstPage.navigate({ isMainFrame: false, isInPlace: false });
    firstPage.navigate({ isMainFrame: true, isInPlace: true });
    expect(host.sent).toEqual([]);

    firstPage.rendererGone();
    expect(host.sent).toEqual([{ kind: "close", surfaceId }]);
    host.emit({ kind: "cursor", surfaceId: other, cursor: "pointer" });
    expect(second.heard).toEqual([{ kind: "cursor", surfaceId: other, cursor: "pointer" }]);

    secondPage.destroyed();
    expect(host.sent.at(-1)).toEqual({ kind: "close", surfaceId: other });
    expect(host.stop).not.toHaveBeenCalled();
    made.closeOwnedBy(preparer.id);
    expect(host.stop).toHaveBeenCalledOnce();
  });
});

describe("the prototype host process's lifetime", () => {
  it("reports an initial spawn failure once and replays it to a late observer", async () => {
    const connection = spawnCanvasPrototypeHost(
      { executable: "/nonexistent/octant-helper", args: [] },
      { quitGraceMs: 10 },
    );
    const first = vi.fn();
    connection.onExit(first);
    await connection.exited;
    const late = vi.fn();
    connection.onExit(late);
    await expect(connection.stop()).resolves.toEqual({ status: "stopped" });
    await vi.waitFor(() => expect(late).toHaveBeenCalledOnce());
    expect(first).toHaveBeenCalledOnce();
  });

  // A stand-in host that ignores its channel closing and SIGTERM, as a host
  // held by a page's `beforeunload` once did, and says when it is listening.
  const stubborn = [
    "-e",
    'process.on("SIGTERM", () => {}); process.on("disconnect", () => {}); setInterval(() => {}, 1000); process.send({ kind: "ready" });',
  ];

  function started(onAppExit?: (listener: () => void) => () => void) {
    const connection = spawnCanvasPrototypeHost(
      { executable: process.execPath, args: stubborn },
      { quitGraceMs: 100, ...(onAppExit === undefined ? {} : { onAppExit }) },
    );
    const ready = new Promise<void>((resolve) =>
      connection.onEvent((event) => {
        if (event.kind === "ready") resolve();
      }),
    );
    const exited = new Promise<void>((resolve) => connection.onExit(resolve));
    return { connection, ready, exited };
  }

  it("ends a host that ignores its channel closing and SIGTERM", async () => {
    const { connection, ready, exited } = started();
    await ready;
    try {
      const stopping = connection.stop();
      expect(stopping).toBeInstanceOf(Promise);
      expect(connection.stop()).toBe(stopping);
      await expect(stopping).resolves.toEqual({ status: "stopped" });
      await exited;
    } finally {
      connection.stop();
      await exited;
    }
  });

  it("kills a host still running as the app exits", async () => {
    let appExit: (() => void) | undefined;
    const forget = vi.fn();
    const { ready, exited } = started((listener) => {
      appExit = listener;
      return forget;
    });
    await ready;
    appExit?.();
    await exited;
    // Once the host is gone, its exit listener is dropped.
    await vi.waitFor(() => expect(forget).toHaveBeenCalledOnce());
  });
});

describe("a person's input", () => {
  it("never hands the page the reserved shortcut: Command-Escape on macOS, Control-Escape elsewhere", () => {
    const key = (modifiers: ReadonlyArray<string>) => ({
      type: "keyDown",
      keyCode: "Escape",
      modifiers,
    });
    expect(decodeCanvasPrototypeInput(key(["meta"]), "darwin")).toBeUndefined();
    expect(decodeCanvasPrototypeInput(key(["control"]), "linux")).toBeUndefined();
    expect(decodeCanvasPrototypeInput(key([]), "darwin")).toEqual(key([]));
    expect(decodeCanvasPrototypeInput(key(["control"]), "darwin")).toEqual(key(["control"]));
    expect(decodeCanvasPrototypeInput(key(["meta"]), "linux")).toEqual(key(["meta"]));
  });

  it("keeps prototype theme updates within the frame theme contract", () => {
    const theme = { scheme: "dark", tokens: [["--oct-fg", "#fafafa"]] };
    const input = { type: "theme", theme };
    expect(decodeCanvasPrototypeInput({ ...input, extra: "drop" }, "linux")).toEqual(input);
    for (const refused of [
      null,
      { ...theme, scheme: "auto" },
      { ...theme, extra: "drop" },
      { ...theme, tokens: [["--other", "red"]] },
      { ...theme, tokens: [["--oct-bg", "white; color: red"]] },
      { ...theme, tokens: Array(97).fill(theme.tokens[0]) },
    ]) {
      expect(
        decodeCanvasPrototypeInput({ type: "theme", theme: refused }, "darwin"),
      ).toBeUndefined();
    }
  });

  it("takes Present's next or previous step under a whole id, and nothing more on it", () => {
    expect(decodeCanvasPrototypeInput({ type: "step", step: "next", id: 0 }, "darwin")).toEqual({
      type: "step",
      step: "next",
      id: 0,
    });
    expect(
      decodeCanvasPrototypeInput(
        { type: "step", step: "previous", id: 7, script: "alert(1)" },
        "linux",
      ),
    ).toEqual({ type: "step", step: "previous", id: 7 });
    for (const refused of [
      { type: "step", step: "first", id: 1 },
      { type: "step", step: "next", id: -1 },
      { type: "step", step: "next", id: 0.5 },
      { type: "step", step: "next" },
    ]) {
      expect(decodeCanvasPrototypeInput(refused, "darwin")).toBeUndefined();
    }
  });

  it("takes only the pointer, wheel, key, focus, and edit commands a person can give", () => {
    for (const refused of [
      { type: "contextMenu", x: 0, y: 0 },
      { type: "mouseDown", x: Number.NaN, y: 0 },
      { type: "mouseDown", x: 0, y: 0, button: "back" },
      { type: "mouseDown", x: 0, y: 0, clickCount: 9 },
      { type: "keyDown", keyCode: "" },
      { type: "keyDown", keyCode: "a", modifiers: ["leftbuttondown"] },
      { type: "edit", command: "print" },
      { type: "mouseWheel", x: 0, y: 0, deltaX: 0, deltaY: Number.POSITIVE_INFINITY },
      "click",
    ]) {
      expect(decodeCanvasPrototypeInput(refused, "darwin")).toBeUndefined();
    }
    expect(decodeCanvasPrototypeInput({ type: "edit", command: "paste" }, "darwin")).toEqual({
      type: "edit",
      command: "paste",
    });
    expect(
      decodeCanvasPrototypeInput(
        { type: "mouseWheel", x: 1, y: 2, deltaX: 0, deltaY: 40 },
        "darwin",
      ),
    ).toEqual({ type: "mouseWheel", x: 1, y: 2, deltaX: 0, deltaY: 40, modifiers: [] });
  });
});

describe("design page addresses", () => {
  it("accepts the address a shared snapshot's prototype is given, built the way the client builds it", () => {
    // The client resolves the host's `/api/canvas/design-page?ticket=` path
    // against its base address, which the desktop gives with a trailing slash.
    const address = new URL(`${CANVAS_DESIGN_PAGE_PATH}?ticket=${ticket}`, `${server}/`).toString();
    expect(designPageTicket(address, `${server}/`)).toBe(ticket);
  });

  it("knows no design page while the host is unknown", () => {
    expect(designPageTicket(page, undefined)).toBeUndefined();
    expect(designPageTicket(page, server)).toBe(ticket);
    expect(designPageTicket("not a url", server)).toBeUndefined();
  });
});

describe("a prototype whose Canvas has the network on", () => {
  const token = "n".repeat(43);
  const secret = "the-desktop-bridge-secret";
  const brokerHeaders = () => ({ "x-octant-desktop-secret": secret });
  const proxied = `${server}/api/canvas/network/${token}/fetch?url=${encodeURIComponent("https://api.example.com/data")}`;

  /** A host that serves the design page with a token, then answers the proxy path. */
  function networkHost(input: { readonly token?: string | null } = {}) {
    const minted = "token" in input ? input.token : token;
    return vi.fn<typeof fetch>(async (address) =>
      String(address).includes(CANVAS_DESIGN_PAGE_PATH)
        ? new Response("<p>design</p>", {
            headers: {
              "content-type": "text/html; charset=utf-8",
              "content-security-policy": `connect-src octant-prototype://network/${surfaceId}/`,
              ...(minted === null || minted === undefined
                ? {}
                : { "x-octant-canvas-network-token": minted }),
            },
          })
        : new Response('{"ok":true}', {
            status: 200,
            headers: { "content-type": "application/json", "set-cookie": "far=side" },
          }),
    );
  }
  const question = (requestId: number, id = surfaceId) =>
    ({
      kind: "relay",
      surfaceId: id,
      requestId,
      resource: "fetch",
      target: "https://api.example.com/data",
    }) as const;
  const answers = (host: ReturnType<typeof fakeHost>) =>
    host.sent.filter((command) => command.kind === "relayed");
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("proves itself to the host when it asks for the page, and keeps the token from the prototype host", async () => {
    const fetchPage = networkHost();
    const { surface: made, host } = await readySurface({ fetch: fetchPage, brokerHeaders });
    await expect(made.open(owner().port, request())).resolves.toEqual({ status: "open" });
    expect(fetchPage.mock.calls[0]?.[1]).toMatchObject({
      redirect: "error",
      headers: { "x-octant-desktop-secret": secret, "x-octant-prototype-surface": surfaceId },
    });
    const opened = host.sent[0];
    if (opened?.kind !== "open") throw new Error("The host was not asked to open the page.");
    expect(opened.network).toBe(true);
    expect(opened.page.headers).toEqual({
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": `connect-src octant-prototype://network/${surfaceId}/`,
    });
    expect(JSON.stringify(host.sent)).not.toContain(token);
    expect(JSON.stringify(host.sent)).not.toContain(secret);
  });

  it("tells the prototype host of no network when the host minted no token, or one it could not have", async () => {
    for (const minted of [null, "short", `${token}/../x`]) {
      const { surface: made, host } = await readySurface({
        fetch: networkHost({ token: minted }),
        brokerHeaders,
      });
      await made.open(owner().port, request());
      const opened = host.sent[0];
      if (opened?.kind !== "open") throw new Error("The host was not asked to open the page.");
      expect(opened.network).toBeUndefined();
      host.emit(question(1));
      await settle();
      expect(answers(host)).toEqual([
        {
          kind: "relayed",
          surfaceId,
          requestId: 1,
          answer: expect.objectContaining({ status: 403 }),
        },
      ]);
    }
  });

  it("sends its secret to no host but the loopback one", async () => {
    const elsewhere = "http://192.168.1.20:3773";
    const fetchPage = networkHost();
    const { surface: made, host } = await readySurface({
      fetch: fetchPage,
      brokerHeaders,
      serverUrl: elsewhere,
    });
    await made.open(
      owner().port,
      request({ src: `${elsewhere}${CANVAS_DESIGN_PAGE_PATH}?ticket=${ticket}` }),
    );
    expect(JSON.stringify(fetchPage.mock.calls[0]?.[1] ?? {})).not.toContain(secret);
    const opened = host.sent[0];
    if (opened?.kind !== "open") throw new Error("The host was not asked to open the page.");
    expect(opened.network).toBeUndefined();
  });

  it("asks the host's proxy path under the page's token, with nothing of its own, and passes the answer back", async () => {
    const fetchPage = networkHost();
    const { surface: made, host } = await readySurface({ fetch: fetchPage, brokerHeaders });
    await made.open(owner().port, request());
    host.emit(question(7));
    await settle();
    const [address, init] = fetchPage.mock.calls[1] ?? [];
    expect(String(address)).toBe(proxied);
    expect(init).toMatchObject({ method: "GET", redirect: "error" });
    expect(init?.headers).toBeUndefined();
    expect(init?.body).toBeUndefined();
    const [answered] = answers(host);
    if (answered?.kind !== "relayed") throw new Error("The page was not answered.");
    expect(answered).toMatchObject({ surfaceId, requestId: 7 });
    expect(answered.answer.status).toBe(200);
    expect(answered.answer.contentType).toBe("application/json");
    expect(new TextDecoder().decode(answered.answer.body)).toBe('{"ok":true}');
    expect(Object.keys(answered.answer).sort()).toEqual(["body", "contentType", "status"]);
  });

  it("sends a page's JSON body to the proxy path as JSON, with no other header", async () => {
    const fetchPage = networkHost();
    const { surface: made, host } = await readySurface({ fetch: fetchPage, brokerHeaders });
    await made.open(owner().port, request());
    host.emit({ ...question(3), body: new TextEncoder().encode('{"ask":1}') });
    await settle();
    const [address, init] = fetchPage.mock.calls[1] ?? [];
    expect(String(address)).toBe(proxied);
    expect(init).toMatchObject({ method: "POST", redirect: "error" });
    expect(init?.headers).toEqual({ "content-type": "application/json" });
    expect(new TextDecoder().decode(init?.body as Uint8Array)).toBe('{"ask":1}');
    expect(answers(host)).toHaveLength(1);
  });

  it("asks the image and font paths for an image and a font, never with a body", async () => {
    const fetchPage = networkHost();
    const { surface: made, host } = await readySurface({ fetch: fetchPage, brokerHeaders });
    await made.open(owner().port, request());
    host.emit({ ...question(1), resource: "image" });
    host.emit({ ...question(2), resource: "font" });
    await settle();
    expect(
      fetchPage.mock.calls.slice(1).map(([address, init]) => [String(address), init?.method]),
    ).toEqual([
      [proxied.replace("/fetch?", "/image?"), "GET"],
      [proxied.replace("/fetch?", "/font?"), "GET"],
    ]);
    host.emit({ ...question(3), resource: "image", body: new Uint8Array(2) });
    host.emit({ ...question(4), resource: "media" } as never);
    host.emit({ ...question(5), body: new Uint8Array(256 * 1024 + 1) });
    host.emit({ ...question(6), body: "{}" } as never);
    await settle();
    expect(fetchPage).toHaveBeenCalledTimes(3);
  });

  it("asks nothing for a surface it opened no networked page on, or a question that is not one", async () => {
    const fetchPage = networkHost();
    const { surface: made, host } = await readySurface({ fetch: fetchPage, brokerHeaders });
    await made.open(owner().port, request());
    host.emit(question(1, other));
    for (const malformed of [
      { ...question(2), target: 7 },
      { ...question(3), target: "x".repeat(9_000) },
      { ...question(4), requestId: "4" },
      { ...question(5), surfaceId: 5 },
    ]) {
      host.emit(malformed as never);
    }
    await settle();
    expect(fetchPage).toHaveBeenCalledTimes(1);
    expect(answers(host)).toEqual([
      {
        kind: "relayed",
        surfaceId: other,
        requestId: 1,
        answer: expect.objectContaining({ status: 403 }),
      },
    ]);
  });

  it("answers a refusal when the host cannot be reached, and does not follow where it points", async () => {
    const fetchPage = vi.fn<typeof fetch>(async (address) => {
      if (String(address).includes(CANVAS_DESIGN_PAGE_PATH)) {
        return new Response("page", { headers: { "x-octant-canvas-network-token": token } });
      }
      throw new TypeError("redirected");
    });
    const { surface: made, host } = await readySurface({ fetch: fetchPage, brokerHeaders });
    await made.open(owner().port, request());
    host.emit(question(1));
    await settle();
    expect(answers(host)).toEqual([
      {
        kind: "relayed",
        surfaceId,
        requestId: 1,
        answer: expect.objectContaining({ status: 502 }),
      },
    ]);
  });

  it("forgets the token when the prototype closes, and cancels what was still being fetched", async () => {
    const signals: Array<AbortSignal> = [];
    const fetchPage = vi.fn<typeof fetch>((address, init) => {
      if (String(address).includes(CANVAS_DESIGN_PAGE_PATH)) {
        return Promise.resolve(
          new Response("page", { headers: { "x-octant-canvas-network-token": token } }),
        );
      }
      return new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        if (signal === undefined || signal === null) return;
        signals.push(signal);
        signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      });
    });
    const { surface: made, host } = await readySurface({ fetch: fetchPage, brokerHeaders });
    const window = owner(1);
    await made.open(window.port, request());
    host.emit(question(1));
    await settle();
    made.close(window.port, surfaceId);
    await settle();
    expect(signals.map((signal) => signal.aborted)).toEqual([true]);
    // The same surface id asks again after its prototype closed: no token, no request.
    host.emit(question(2));
    await settle();
    expect(fetchPage).toHaveBeenCalledTimes(2);
    expect(answers(host).at(-1)).toMatchObject({
      requestId: 2,
      answer: expect.objectContaining({ status: 403 }),
    });
  });

  it("forgets the token when the prototype's window goes or its page is gone", async () => {
    for (const end of ["window", "gone"] as const) {
      const fetchPage = networkHost();
      const { surface: made, host } = await readySurface({ fetch: fetchPage, brokerHeaders });
      await made.open(owner(1).port, request());
      if (end === "window") void made.closeOwnedBy(1);
      else host.emit({ kind: "gone", surfaceId });
      host.emit(question(1));
      await settle();
      expect(fetchPage).toHaveBeenCalledTimes(1);
    }
  });
});
