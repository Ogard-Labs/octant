import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign, X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ListenerTrustRefused } from "@octant/client-runtime/remote-listener-trust";
import { buildHostHelloSignaturePayload, buildPairingCode } from "@octant/domain";
import {
  clearRemotePageStorage,
  forgetPairedComputer,
  addComputerThroughConnect,
  installPairedComputerIpcHandlers,
  introduceWindowToHub,
  PAIRED_COMPUTER_CHANNELS,
  pairFromPairingCode,
  PairedComputerPins,
  settlePairedComputer,
  STAGED_PIN_MS,
} from "./pairedComputers";
import type { discoverComputers } from "./computerDiscovery";
import { requestPairedComputer } from "./pairedComputerRequests";
import { IPC_CHANNELS } from "./preload";

const ORIGIN = "https://100.101.102.103:8443";
const HOST_ID = "11111111-1111-4111-8111-111111111111";
const TICKET = {
  ticketId: "3f6c1d2e-8a4b-4c5d-9e6f-7a8b9c0d1e2f",
  ticketProof: Buffer.alloc(32, 7).toString("base64url"),
};

let directory: string;
let listenerCert: string;
let otherCert: string;

it("keeps prepared and promoted listener trust across restart and never restores a forgotten computer", () => {
  const path = join(directory, "transition-computers.json");
  const pins = new PairedComputerPins(path);
  const previous = { current: { kind: "pinned", pin: "sha256-old" } } as const;
  const staged = {
    ...previous,
    staged: { trust: { kind: "pinned", pin: "sha256-new" }, until: "2026-11-14T10:00:00.000Z" },
  } as const;
  pins.record({
    origin: ORIGIN,
    displayName: "Remote",
    pin: previous.current.pin,
    hostId: HOST_ID,
  });
  pins.rememberTrust(ORIGIN, previous, staged);
  const reopened = new PairedComputerPins(path);
  expect(reopened.trustFor(ORIGIN, false)).toEqual(staged);
  expect(reopened.hostIdFor(ORIGIN)).toBe(HOST_ID);
  const promoted = { current: staged.staged.trust };
  reopened.rememberTrust(ORIGIN, staged, promoted);
  expect(new PairedComputerPins(path).trustFor(ORIGIN, false)).toEqual(promoted);
  reopened.forget(ORIGIN);
  expect(() => reopened.rememberTrust(ORIGIN, staged, promoted)).toThrow("pairing changed");
  expect(new PairedComputerPins(path).pinFor(ORIGIN)).toBeUndefined();
});

function selfSignedCertificate(name: string): string {
  const key = join(directory, `${name}.key`);
  const cert = join(directory, `${name}.crt`);
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:P-256",
      "-nodes",
      "-keyout",
      key,
      "-out",
      cert,
      "-days",
      "1",
      "-subj",
      `/CN=${name}`,
    ],
    { stdio: "pipe" },
  );
  return readFileSync(cert, "utf8");
}

function pinOf(certificate: string): string {
  const spki = new X509Certificate(certificate).publicKey.export({ type: "spki", format: "der" });
  return `sha256-${createHash("sha256").update(spki).digest("base64url")}`;
}

function pairingCode(pin: string, origin = ORIGIN): string {
  const built = buildPairingCode({ origin, ...TICKET, pin });
  if (built.status !== "built") throw new Error(built.reason);
  return built.code;
}

beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "octant-paired-computers-"));
  listenerCert = selfSignedCertificate("listener");
  otherCert = selfSignedCertificate("other");
});

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

function freshPins(): PairedComputerPins {
  return new PairedComputerPins(join(mkdtempSync(join(directory, "pins-")), "pins.json"));
}

function storagePort() {
  return {
    clearStorageData: vi.fn(async () => {}),
    clearCache: vi.fn(async () => {}),
    clearAuthCache: vi.fn(async () => {}),
  };
}

/** A host that verifies itself with a hello signed by its identity key, answering the client's nonce. */
async function hostFetch(): Promise<typeof globalThis.fetch> {
  const hostKey = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const spki = hostKey.publicKey.export({ format: "der", type: "spki" });
  return async (input) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    const facts = {
      productId: "octant",
      hostId: HOST_ID,
      displayName: "Studio Mac",
      hostKeyFingerprint: createHash("sha256").update(spki).digest("hex"),
      serverBuildVersion: "0.1.0",
      supportedProtocolRange: { min: 1, max: 1 },
      authenticationProtocolVersions: [1],
      securityFloor: 1,
      remoteOrigin: ORIGIN,
      nonce: "host-nonce-1234567890",
      clientNonce: url.searchParams.get("clientNonce") ?? "",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    const signature = sign("sha256", Buffer.from(buildHostHelloSignaturePayload(facts), "utf8"), {
      key: hostKey.privateKey,
      dsaEncoding: "ieee-p1363",
    }).toString("base64url");
    return Response.json({ ...facts, hostPublicKey: spki.toString("base64url"), signature });
  };
}

describe("the pins the desktop keeps for paired computers", () => {
  it("never pins a public name or address", () => {
    const pins = freshPins();
    for (const origin of ["https://example.com", "https://203.0.113.7:8443"]) {
      expect(() =>
        pins.record({ origin, displayName: "Public", pin: pinOf(listenerCert) }),
      ).toThrow("Octant pins only a private network or Tailscale address.");
    }
    expect(pins.list()).toEqual([]);
  });

  it("keeps the pins owner-only and reads them back after a restart", () => {
    const path = join(mkdtempSync(join(directory, "pins-")), "pins.json");
    new PairedComputerPins(path).record({
      origin: ORIGIN,
      displayName: "Studio Mac",
      pin: pinOf(listenerCert),
    });

    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(new PairedComputerPins(path).pinFor(ORIGIN)).toBe(pinOf(listenerCert));
  });

  it("holds no pins from a damaged file or a record naming a public address", () => {
    const path = join(mkdtempSync(join(directory, "pins-")), "pins.json");
    writeFileSync(path, "{not json");
    expect(new PairedComputerPins(path).list()).toEqual([]);
    writeFileSync(
      path,
      JSON.stringify({
        version: 1,
        computers: [{ origin: "https://203.0.113.7", displayName: "x", pin: pinOf(otherCert) }],
      }),
    );
    expect(new PairedComputerPins(path).pinFor("https://203.0.113.7")).toBeUndefined();
  });

  it("a record saved before routes existed loads with its one origin as the only route", () => {
    const path = join(mkdtempSync(join(directory, "pins-")), "pins.json");
    writeFileSync(
      path,
      JSON.stringify({
        version: 1,
        computers: [{ origin: ORIGIN, displayName: "Studio Mac", pin: pinOf(listenerCert) }],
      }),
    );
    const pins = new PairedComputerPins(path);
    expect(pins.routesFor(ORIGIN)).toEqual([ORIGIN]);
    expect(pins.primaryFor(ORIGIN)).toBe(ORIGIN);
  });

  it("keeps the private routes a computer names and finds the computer by any of them", () => {
    const path = join(mkdtempSync(join(directory, "pins-")), "pins.json");
    const lan = "https://192.168.1.20:8443";
    new PairedComputerPins(path).record({
      origin: ORIGIN,
      displayName: "Studio Mac",
      pin: pinOf(listenerCert),
    });
    new PairedComputerPins(path).rememberRoutes(ORIGIN, [ORIGIN, lan, "https://203.0.113.7:8443"]);
    const pins = new PairedComputerPins(path);
    expect(pins.routesFor(ORIGIN)).toEqual([ORIGIN, lan]);
    expect(pins.primaryFor(lan)).toBe(ORIGIN);
    expect(pins.pinFor(lan)).toBe(pinOf(listenerCert));
    expect(pins.primaryFor("https://203.0.113.7:8443")).toBeUndefined();
  });

  it("an address that moves to another computer leaves the first one's routes", () => {
    const pins = freshPins();
    const studio = "https://192.168.1.30:8443";
    const shared = "https://100.64.0.9:8443";
    pins.record({ origin: ORIGIN, displayName: "Studio Mac", pin: pinOf(listenerCert) });
    pins.record({ origin: studio, displayName: "Office Mac", pin: pinOf(listenerCert) });
    // Another computer's paired origin is never taken as a route.
    pins.rememberRoutes(ORIGIN, [ORIGIN, shared, studio]);
    expect(pins.routesFor(ORIGIN)).toEqual([ORIGIN, shared]);
    expect(pins.primaryFor(shared)).toBe(ORIGIN);

    pins.rememberRoutes(studio, [studio, shared]);
    expect(pins.routesFor(ORIGIN)).toEqual([ORIGIN]);
    expect(pins.routesFor(studio)).toEqual([studio, shared]);
    expect(pins.primaryFor(shared)).toBe(studio);
  });

  it("saves only a complete ordering of this computer's addresses and drops retired routes", () => {
    const path = join(mkdtempSync(join(directory, "pins-")), "pins.json");
    const pins = new PairedComputerPins(path);
    const lan = "https://192.168.1.20:8443";
    const other = "https://192.168.1.21:8443";
    pins.record({ origin: ORIGIN, displayName: "Studio Mac", pin: pinOf(listenerCert) });
    pins.rememberRoutes(ORIGIN, [ORIGIN, lan]);
    expect(pins.setRouteOrder(ORIGIN, [other, ORIGIN])).toBe(false);
    expect(pins.setRouteOrder(ORIGIN, [ORIGIN, ORIGIN])).toBe(false);
    expect(pins.setRouteOrder(ORIGIN, [lan])).toBe(false);
    expect(pins.setRouteOrder(lan, [ORIGIN, lan])).toBe(false);
    expect(pins.pinFor(other)).toBeUndefined();
    expect(pins.routePriorityFor(ORIGIN)).toEqual([lan, ORIGIN]);
    expect(pins.setRouteOrder(ORIGIN, [ORIGIN, lan])).toBe(true);
    const restored = new PairedComputerPins(path);
    restored.rememberRoutes(ORIGIN, [lan, other, ORIGIN]);
    expect(restored.list()).toMatchObject([
      { routeOrder: [ORIGIN, lan, other], manualRouteOrder: true },
    ]);
    restored.rememberRoutes(ORIGIN, [other, ORIGIN]);
    expect(restored.routePriorityFor(ORIGIN)).toEqual([ORIGIN, other]);
    expect(restored.setRouteOrder(ORIGIN, [ORIGIN, lan, other])).toBe(false);
    expect(restored.setRouteOrder(ORIGIN, "automatic")).toBe(true);
    expect(new PairedComputerPins(path).routePriorityFor(ORIGIN)).toEqual([other, ORIGIN]);
    expect(restored.primaryFor(lan)).toBeUndefined();
  });
});

describe("pairing with another computer from its code", () => {
  it("stages the pin and hands back the ticket only after its hello verifies", async () => {
    const pins = freshPins();
    const fetchFor = vi.fn(await hostFetch().then((fetch) => () => fetch));

    const outcome = await pairFromPairingCode({
      code: pairingCode(pinOf(listenerCert)),
      pins,
      webBuildVersion: "0.1.0",
      fetchFor,
    });

    expect(outcome).toEqual({
      status: "verified",
      computer: { origin: ORIGIN, displayName: "Studio Mac" },
      ticket: TICKET,
      pin: pinOf(listenerCert),
    });
    expect(fetchFor).toHaveBeenCalledWith(ORIGIN, {
      current: { kind: "pinned", pin: pinOf(listenerCert) },
    });
    // Staged, not recorded: nothing persists until the other computer approves.
    expect(pins.pinFor(ORIGIN)).toBeUndefined();
    expect(pins.list()).toEqual([]);
    expect(pins.reachPinFor(ORIGIN, true)).toBe(pinOf(listenerCert));
  });

  it("records nothing when the computer serves another key", async () => {
    const pins = freshPins();

    const outcome = await pairFromPairingCode({
      code: pairingCode(pinOf(listenerCert)),
      pins,
      webBuildVersion: "0.1.0",
      fetchFor: () => async () => {
        throw new ListenerTrustRefused("pin-mismatch");
      },
    });

    expect(outcome).toEqual({
      status: "refused",
      message:
        "This isn't the computer you paired with: its security key has changed. Octant stopped before sending anything. If its key was replaced on purpose, pair again from that computer.",
    });
    expect(pins.list()).toEqual([]);
  });

  it("refuses a tampered or public code without connecting", async () => {
    const fetchFor = vi.fn();
    const pins = freshPins();
    const code = pairingCode(pinOf(listenerCert));

    for (const text of [`${code}A`, 42, code.replace("octant-pair-1.", "octant-pair-2.")]) {
      const outcome = await pairFromPairingCode({
        code: text,
        pins,
        webBuildVersion: "0.1.0",
        fetchFor,
      });
      expect(outcome.status).toBe("refused");
    }
    expect(fetchFor).not.toHaveBeenCalled();
    expect(pins.list()).toEqual([]);
  });

  it("answers only a trusted local window, on the channels the preload uses", async () => {
    const handlers = new Map<string, (event: unknown, ...args: readonly unknown[]) => unknown>();
    installPairedComputerIpcHandlers({
      handle: (channel, handler) => handlers.set(channel, handler),
      resolveOwnedWindow: () => {
        throw new Error("not an Octant window");
      },
      pins: freshPins,
      webBuildVersion: "0.1.0",
      hubAdministration: () => {
        throw new Error("No hub administration in this test.");
      },
    });

    expect([...handlers.keys()]).toEqual([
      IPC_CHANNELS.pairedComputerPair,
      IPC_CHANNELS.pairedComputerList,
      IPC_CHANNELS.pairedComputerForget,
      IPC_CHANNELS.pairedComputerSettle,
      IPC_CHANNELS.pairedComputerRequest,
      IPC_CHANNELS.pairedComputerIntroduceToHub,
      IPC_CHANNELS.pairedComputerRouteOrder,
      IPC_CHANNELS.pairedComputerAddThroughConnect,
      IPC_CHANNELS.pairedComputerRelaySigned,
      IPC_CHANNELS.pairedComputerDiscover,
    ]);
    expect(Object.values(PAIRED_COMPUTER_CHANNELS)).toEqual([...handlers.keys()]);
    for (const channel of handlers.keys()) {
      await expect(
        Promise.resolve().then(() => handlers.get(channel)?.({}, "octant-pair-1.x")),
      ).rejects.toThrow("Octant rejected an unauthorized paired-computer request.");
    }
  });
});

describe("adding one of the person's own computers through Octant Connect", () => {
  const LAN = "https://192.168.1.20:8443";
  const NEW_ORIGIN = "https://100.64.0.9:8443";
  const PIN = `sha256-${"p".repeat(43)}`;
  const asked = { hostId: HOST_ID, devicePublicKey: "k".repeat(120) };
  const added = (change: Record<string, unknown> = {}) =>
    ({
      status: "added",
      computer: {
        hostId: HOST_ID,
        name: "Studio Mac",
        origin: ORIGIN,
        routes: [ORIGIN, LAN],
        pin: PIN,
        identityFingerprint: "f".repeat(64),
        deviceId: "33333333-3333-4333-8333-333333333333",
        ...change,
      },
    }) as never;

  it("keeps the pin and the addresses that computer signed for, never the window's", async () => {
    const pins = freshPins();
    const ask = vi.fn(async () => added());
    const request = { ...asked, pin: "sha256-window", origin: NEW_ORIGIN };
    expect(await addComputerThroughConnect({ request, pins, ask })).toEqual(added());
    expect(ask).toHaveBeenCalledWith(asked);
    expect(pins.pinFor(ORIGIN)).toBe(PIN);
    expect(pins.hostIdFor(ORIGIN)).toBe(HOST_ID);
    expect(pins.routesFor(ORIGIN)).toEqual([ORIGIN, LAN]);
    expect(pins.pinFor(NEW_ORIGIN)).toBeUndefined();
  });

  it("keeps the chosen address order when it is added again, and drops an address it left", async () => {
    const pins = freshPins();
    const add = (change?: Record<string, unknown>) =>
      addComputerThroughConnect({ request: asked, pins, ask: async () => added(change) });
    await add();
    pins.setRouteOrder(ORIGIN, [LAN, ORIGIN]);
    await add();
    expect(pins.routePriorityFor(ORIGIN)).toEqual([LAN, ORIGIN]);
    await add({ origin: NEW_ORIGIN, routes: [NEW_ORIGIN] });
    expect(pins.list().map(({ origin }) => origin)).toEqual([NEW_ORIGIN]);
  });

  it("leaves a computer off that the person took off while it was asked again", async () => {
    const pins = freshPins();
    await addComputerThroughConnect({ request: asked, pins, ask: async () => added() });
    const ask = async () => {
      pins.forget(ORIGIN);
      return added();
    };
    expect(await addComputerThroughConnect({ request: asked, pins, ask })).toMatchObject({
      status: "refused",
    });
    expect(pins.list()).toEqual([]);
  });

  it("records nothing for a refusal, another computer's answer or an address that is not private", async () => {
    const pins = freshPins();
    const answer = (value: never) =>
      addComputerThroughConnect({ request: asked, pins, ask: async () => value });
    const refused = { status: "refused", kind: "removed-there" } as never;
    expect(await answer(refused)).toEqual(refused);
    for (const change of [{ hostId: "another" }, { origin: "https://example.com" }]) {
      expect(await answer(added(change))).toEqual({ status: "refused", kind: "invalid" });
    }
    expect(
      await addComputerThroughConnect({ request: "x", pins, ask: async () => added() }),
    ).toEqual({ status: "refused", kind: "invalid" });
    expect(pins.list()).toEqual([]);
  });
});

describe("looking for computers", () => {
  const searched = {
    status: "searched",
    computers: [],
    asked: 0,
    alreadyPaired: 0,
    leftOut: 0,
  } as const;

  function discoverHandler(discover: typeof discoverComputers, pins = freshPins()) {
    const handlers = new Map<string, (event: unknown, ...args: readonly unknown[]) => unknown>();
    installPairedComputerIpcHandlers({
      handle: (channel, handler) => handlers.set(channel, handler),
      resolveOwnedWindow: () => undefined,
      pins: () => pins,
      webBuildVersion: "0.1.0",
      hubAdministration: () => {
        throw new Error("No hub administration in this test.");
      },
      discover,
    });
    return () => handlers.get(PAIRED_COMPUTER_CHANNELS.discover)?.({});
  }

  it("runs one look at a time, shares its answer, and looks again when asked later", async () => {
    let finish: () => void = () => {};
    const discover = vi.fn(
      () => new Promise<typeof searched>((resolve) => (finish = () => resolve(searched))),
    );
    const look = discoverHandler(discover);

    const both = [look(), look()];
    await Promise.resolve();
    finish();

    expect(await Promise.all(both)).toEqual([searched, searched]);
    expect(discover).toHaveBeenCalledOnce();
    const again = look();
    await Promise.resolve();
    finish();
    await again;
    expect(discover).toHaveBeenCalledTimes(2);
  });

  it("knows a computer paired here by its address, another of its routes, or its host id", async () => {
    const pins = freshPins();
    pins.record({ origin: ORIGIN, displayName: "Studio Mac", pin: "sha256-a", hostId: HOST_ID });
    pins.rememberRoutes(ORIGIN, [ORIGIN, "https://192.168.1.20:8443"]);
    let isPaired: Parameters<typeof discoverComputers>[0]["isPaired"] = () => false;
    await discoverHandler(async (input) => {
      isPaired = input.isPaired;
      return searched;
    }, pins)();

    expect(isPaired({ origin: ORIGIN })).toBe(true);
    expect(isPaired({ origin: "https://192.168.1.20:8443" })).toBe(true);
    expect(isPaired({ origin: "https://100.64.0.9:8443", hostId: HOST_ID })).toBe(true);
    expect(isPaired({ origin: "https://100.64.0.9:8443" })).toBe(false);
  });
});

describe("settling a pairing", () => {
  const pairing = async (pins: PairedComputerPins, certificate: string) =>
    pairFromPairingCode({
      code: pairingCode(pinOf(certificate)),
      pins,
      webBuildVersion: "0.1.0",
      fetchFor: await hostFetch().then((fetch) => () => fetch),
    });

  it("records the pin only when the other computer approved, and keeps it after a restart", async () => {
    const path = join(mkdtempSync(join(directory, "pins-")), "pins.json");
    const pins = new PairedComputerPins(path);
    await pairing(pins, listenerCert);
    expect(new PairedComputerPins(path).list()).toEqual([]);

    expect(settlePairedComputer({ origin: ORIGIN, outcome: "approved", pins })).toEqual({
      status: "settled",
    });

    expect(new PairedComputerPins(path).pinFor(ORIGIN)).toBe(pinOf(listenerCert));
  });

  it("drops an abandoned pairing and leaves nothing recorded", async () => {
    const pins = freshPins();
    await pairing(pins, listenerCert);

    expect(settlePairedComputer({ origin: ORIGIN, outcome: "abandoned", pins }).status).toBe(
      "settled",
    );

    expect(pins.reachPinFor(ORIGIN, true)).toBeUndefined();
    expect(pins.list()).toEqual([]);
  });

  it("leaves a completed pairing alone when a fresh code for the same computer is abandoned", async () => {
    const path = join(mkdtempSync(join(directory, "pins-")), "pins.json");
    const pins = new PairedComputerPins(path);
    pins.record({ origin: ORIGIN, displayName: "Studio Mac", pin: pinOf(listenerCert) });

    await expect(pairing(pins, listenerCert)).resolves.toMatchObject({ status: "verified" });
    settlePairedComputer({ origin: ORIGIN, outcome: "abandoned", pins });

    expect(pins.pinFor(ORIGIN)).toBe(pinOf(listenerCert));
    expect(new PairedComputerPins(path).pinFor(ORIGIN)).toBe(pinOf(listenerCert));
    await expect(forgetPairedComputer({ origin: ORIGIN, pins })).resolves.toEqual({
      status: "forgotten",
    });
  });

  it("refuses a code whose key differs from the one recorded, and changes nothing", async () => {
    const pins = freshPins();
    pins.record({ origin: ORIGIN, displayName: "Studio Mac", pin: pinOf(listenerCert) });

    const outcome = await pairing(pins, otherCert);

    expect(outcome.status).toBe("refused");
    expect(pins.reachPinFor(ORIGIN, true)).toBe(pinOf(listenerCert));
    expect(settlePairedComputer({ origin: ORIGIN, outcome: "approved", pins }).status).toBe(
      "refused",
    );
    expect(pins.pinFor(ORIGIN)).toBe(pinOf(listenerCert));
  });

  it("pairs the computer now at an address another computer still names as a route, and the route leaves that one", async () => {
    const pins = freshPins();
    const office = "https://192.168.1.30:8443";
    pins.record({ origin: office, displayName: "Office Mac", pin: "sha256-office" });
    pins.rememberRoutes(office, [office, ORIGIN]);
    // Forgetting an address that is only another computer's route forgets nothing.
    await expect(forgetPairedComputer({ origin: ORIGIN, pins })).resolves.toMatchObject({
      status: "refused",
    });
    expect(pins.routesFor(office)).toEqual([office, ORIGIN]);

    await expect(pairing(pins, listenerCert)).resolves.toMatchObject({ status: "verified" });
    expect(pins.reachPinFor(ORIGIN, true)).toBe(pinOf(listenerCert));
    expect(pins.pairingOpenAt(ORIGIN)).toBe(true);
    expect(pins.trustFor(ORIGIN, true)).toEqual({
      current: { kind: "pinned", pin: pinOf(listenerCert) },
    });
    expect(settlePairedComputer({ origin: ORIGIN, outcome: "approved", pins }).status).toBe(
      "settled",
    );

    expect(pins.pinFor(ORIGIN)).toBe(pinOf(listenerCert));
    expect(pins.routesFor(office)).toEqual([office]);
    expect(pins.pinFor(office)).toBe("sha256-office");
  });

  it("keeps a computer already recorded on its recorded pin, so a live session's hello is never redirected", () => {
    const pins = freshPins();
    pins.record({ origin: ORIGIN, displayName: "Studio Mac", pin: "sha256-recorded" });
    pins.stage({ origin: ORIGIN, displayName: "Studio Mac", pin: "sha256-staged" });

    for (const pairingRoute of [true, false]) {
      expect(pins.reachPinFor(ORIGIN, pairingRoute)).toBe("sha256-recorded");
    }
  });

  it("refreshes the recorded name when a fresh code for the same key is approved", async () => {
    const pins = freshPins();
    pins.record({ origin: ORIGIN, displayName: "Old name", pin: pinOf(listenerCert) });

    await pairing(pins, listenerCert);
    settlePairedComputer({ origin: ORIGIN, outcome: "approved", pins });

    expect(pins.list()).toEqual([{ origin: ORIGIN, displayName: "Studio Mac" }]);
  });

  it("lets a pairing that was never settled lapse, and refuses to approve one that lapsed", async () => {
    let now = 1_000_000;
    const pins = new PairedComputerPins(
      join(mkdtempSync(join(directory, "pins-")), "pins.json"),
      () => now,
    );
    await pairing(pins, listenerCert);
    now += STAGED_PIN_MS + 1;

    expect(pins.reachPinFor(ORIGIN, true)).toBeUndefined();
    expect(settlePairedComputer({ origin: ORIGIN, outcome: "approved", pins }).status).toBe(
      "refused",
    );
    expect(pins.list()).toEqual([]);
  });

  it("refuses approval when no pairing is open, and an outcome it does not know", () => {
    const pins = freshPins();
    expect(settlePairedComputer({ origin: ORIGIN, outcome: "approved", pins }).status).toBe(
      "refused",
    );
    expect(settlePairedComputer({ origin: ORIGIN, outcome: "forgotten", pins }).status).toBe(
      "refused",
    );
    expect(settlePairedComputer({ origin: 42, outcome: "approved", pins }).status).toBe("refused");
  });

  it("forgetting a computer also drops a pairing open for it, so a later approval records nothing", async () => {
    const pins = freshPins();
    pins.record({ origin: ORIGIN, displayName: "Studio Mac", pin: pinOf(listenerCert) });
    await pairing(pins, listenerCert);

    await forgetPairedComputer({ origin: ORIGIN, pins });

    expect(settlePairedComputer({ origin: ORIGIN, outcome: "approved", pins }).status).toBe(
      "refused",
    );
    expect(pins.pinFor(ORIGIN)).toBeUndefined();
  });

  it("forgets a pairing that was never recorded, so it cannot be approved afterwards", async () => {
    const pins = freshPins();
    await pairing(pins, listenerCert);

    await expect(forgetPairedComputer({ origin: ORIGIN, pins })).resolves.toEqual({
      status: "forgotten",
    });

    expect(settlePairedComputer({ origin: ORIGIN, outcome: "approved", pins }).status).toBe(
      "refused",
    );
    expect(pins.pinFor(ORIGIN)).toBeUndefined();
    expect(pins.reachPinFor(ORIGIN, true)).toBeUndefined();
  });
});

describe("forgetting a paired computer", () => {
  it("drops its pin so nothing can reach it, and keeps the pins of other computers", async () => {
    const path = join(mkdtempSync(join(directory, "pins-")), "pins.json");
    const pins = new PairedComputerPins(path);
    pins.record({ origin: ORIGIN, displayName: "Studio Mac", pin: pinOf(listenerCert) });
    const other = "https://100.101.102.104:8443";
    pins.record({ origin: other, displayName: "Laptop", pin: pinOf(otherCert) });

    const outcome = await forgetPairedComputer({ origin: ORIGIN, pins });

    expect(outcome).toEqual({ status: "forgotten" });
    expect(new PairedComputerPins(path).list()).toEqual([{ origin: other, displayName: "Laptop" }]);
    await expect(
      requestPairedComputer({
        request: { origin: ORIGIN, method: "GET", path: "/api/remote/hello" },
        pins,
        fetchFor: () => {
          throw new Error("a forgotten computer must not be dialled");
        },
      }),
    ).resolves.toEqual({ status: "refused", message: "Octant isn't paired with that computer." });
  });

  it("forgets the pages of that computer's servers too", async () => {
    const pins = freshPins();
    pins.record({ origin: ORIGIN, displayName: "Studio Mac", pin: pinOf(listenerCert) });
    const forgetListener = vi.fn().mockResolvedValue({ status: "forgotten" });

    const outcome = await forgetPairedComputer({
      origin: ORIGIN,
      pins,
      serverPages: { forgetListener },
    });

    expect(forgetListener).toHaveBeenCalledWith(ORIGIN);
    expect(outcome).toEqual({ status: "forgotten" });
  });

  it("forgets the computer and says so when its server pages could not be cleared", async () => {
    for (const forgetListener of [
      vi.fn().mockResolvedValue({ status: "incomplete" }),
      vi.fn().mockRejectedValue(new Error("x")),
    ]) {
      const pins = freshPins();
      pins.record({ origin: ORIGIN, displayName: "Studio Mac", pin: pinOf(listenerCert) });

      const outcome = await forgetPairedComputer({
        origin: ORIGIN,
        pins,
        serverPages: { forgetListener },
      });

      expect(outcome.status).toBe("forgotten");
      expect(outcome).toHaveProperty("warning");
      expect(pins.list()).toEqual([]);
    }
  });

  it("refuses a computer it isn't paired with and touches nothing", async () => {
    const pins = freshPins();
    const forgetListener = vi.fn();

    for (const origin of [ORIGIN, 42]) {
      await expect(
        forgetPairedComputer({ origin, pins, serverPages: { forgetListener } }),
      ).resolves.toEqual({ status: "refused", message: "Octant isn't paired with that computer." });
    }
    expect(forgetListener).not.toHaveBeenCalled();
  });

  it("attempts every clearing step even when an earlier one fails", async () => {
    const storage = {
      ...storagePort(),
      clearStorageData: vi.fn().mockRejectedValue(new Error("x")),
    };

    await expect(clearRemotePageStorage(storage, ORIGIN)).rejects.toThrow("x");
    expect(storage.clearCache).toHaveBeenCalledOnce();
    expect(storage.clearAuthCache).toHaveBeenCalledOnce();
  });

  it("clears one origin's page storage through the helper any unpair path can call", async () => {
    const storage = storagePort();
    await clearRemotePageStorage(storage, ORIGIN);
    expect(storage.clearStorageData).toHaveBeenCalledWith({ origin: ORIGIN });
  });
});

describe("the connections that wait for another request", () => {
  /** One that waits, opened to a computer under its present pairing. */
  function waits(pins: PairedComputerPins, origin: string) {
    const close = vi.fn();
    const kept = pins.connections.to(origin, "pairing", "own");
    const connection = {
      servedPin: "sha256-a",
      heardAt: 0,
      rest: () => undefined,
      wake: () => true,
      close,
    } as unknown as Parameters<typeof kept.keep>[0];
    kept.keep(connection, 60_000, kept.generation);
    expect(close).not.toHaveBeenCalled();
    return close;
  }

  it("end when the computer is added again, since the window has a new key for it", () => {
    const pins = freshPins();
    const added = {
      origin: ORIGIN,
      displayName: "Laptop",
      pin: "sha256-a",
      hostId: HOST_ID,
      routes: [ORIGIN],
    };
    pins.recordAdded(added);
    const closed = waits(pins, ORIGIN);
    pins.recordAdded(added);
    expect(closed).toHaveBeenCalledOnce();
  });

  it("end when the computer leaves the ones this window is introduced to", () => {
    const pins = freshPins();
    const other = "https://100.101.102.104:8443";
    const member = (origin: string, hostId: string) => ({
      origin,
      displayName: "Laptop",
      pin: "sha256-a",
      hostId,
    });
    const stays = member(ORIGIN, HOST_ID);
    pins.replaceHubMembers([stays, member(other, "22222222-2222-4222-8222-222222222222")]);
    const kept = waits(pins, ORIGIN);
    const closed = waits(pins, other);
    pins.replaceHubMembers([stays]);
    expect(closed).toHaveBeenCalledOnce();
    expect(kept).not.toHaveBeenCalled();
  });
});

describe("a window's introduction to its hub", () => {
  const member = (origin: string, name: string) => ({
    memberId: "22222222-2222-4222-8222-222222222222",
    name,
    origin,
    pin: `sha256-${"A".repeat(43)}`,
    identityKeyFingerprint: "a".repeat(64),
  });
  const answered = (body: unknown) => async () => ({ status: 200, body });

  it("pins only the members the host names, keeps a computer paired directly, and drops a member the host stops naming", async () => {
    const path = join(mkdtempSync(join(directory, "pins-")), "pins.json");
    const pins = new PairedComputerPins(path);
    pins.record({ origin: ORIGIN, displayName: "Studio Mac", pin: "sha256-direct" });
    const hubMember = "https://100.101.102.104:8443";

    const outcome = await introduceWindowToHub({
      request: { memberId: "x", devicePublicKey: "y", deviceLabel: "z" },
      pins,
      send: answered({
        membership: "member",
        introduction: "introduced",
        hubMemberId: HOST_ID,
        members: [member(hubMember, "Mini PC"), member(ORIGIN, "Studio Mac")],
      }),
    });

    expect(outcome).toMatchObject({ membership: "member", introduction: "introduced" });
    expect(pins.isThroughHub(hubMember)).toBe(true);
    expect(pins.pinFor(hubMember)).toBe(`sha256-${"A".repeat(43)}`);
    // The computer the person paired keeps its own pin and stays theirs.
    expect(pins.isThroughHub(ORIGIN)).toBe(false);
    expect(pins.pinFor(ORIGIN)).toBe("sha256-direct");
    expect(pins.list()).toEqual([{ origin: ORIGIN, displayName: "Studio Mac" }]);
    expect(new PairedComputerPins(path).isThroughHub(hubMember)).toBe(true);

    await introduceWindowToHub({
      request: {},
      pins,
      send: answered({ membership: "none" }),
    });
    expect(pins.pinFor(hubMember)).toBeUndefined();
    expect(pins.pinFor(ORIGIN)).toBe("sha256-direct");
  });

  it("a member named again keeps the routes it named while its key and host stay the same", () => {
    const path = join(mkdtempSync(join(directory, "pins-")), "pins.json");
    const pins = new PairedComputerPins(path);
    const hubMember = "https://100.101.102.104:8443";
    const lan = "https://192.168.1.40:8443";
    const named = {
      origin: hubMember,
      displayName: "Mini PC",
      pin: "sha256-member",
      hostId: HOST_ID,
    };
    pins.replaceHubMembers([named]);
    pins.rememberRoutes(hubMember, [hubMember, lan]);

    pins.replaceHubMembers([named]);
    expect(pins.routesFor(lan)).toEqual([hubMember, lan]);
    expect(new PairedComputerPins(path).pinFor(lan)).toBe("sha256-member");

    // A new key at that origin is another pairing: the old routes do not carry over.
    pins.replaceHubMembers([{ ...named, pin: "sha256-replaced" }]);
    expect(pins.routesFor(hubMember)).toEqual([hubMember]);
    expect(pins.pinFor(lan)).toBeUndefined();
  });

  it("keeps the pins it holds when the host cannot be asked or answers something unreadable", async () => {
    const pins = freshPins();
    const hubMember = "https://100.101.102.104:8443";
    pins.replaceHubMembers([
      { origin: hubMember, displayName: "Mini PC", pin: "sha256-member", hostId: HOST_ID },
    ]);

    for (const send of [
      async () => ({ status: 503, body: {} }),
      answered({ membership: "member", members: "everyone" }),
      async () => {
        throw new Error("host down");
      },
    ]) {
      expect(await introduceWindowToHub({ request: {}, pins, send })).toEqual({
        membership: "unavailable",
      });
    }
    expect(pins.pinFor(hubMember)).toBe("sha256-member");
  });
});
