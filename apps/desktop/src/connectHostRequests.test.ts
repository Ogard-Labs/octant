import { CONNECT_HOST_ROUTES } from "@octant/contracts/octant-connect";
import { describe, expect, it, vi } from "vitest";
import { askConnectOpening, askConnectToAdd, createConnectSignInLook } from "./connectHostRequests";

const pairing = {
  hostId: "22222222-2222-4222-8222-222222222222",
  identityFingerprint: "a".repeat(64),
  pairingKeyFingerprint: "b".repeat(64),
};

function runtime(answer: () => Response) {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => answer());
  return {
    fetch,
    serverUrl: "http://127.0.0.1:4100",
    desktopBridgeSecret: "secret",
    windowCapability: "capability",
  };
}

describe("starting a connection through Octant Connect", () => {
  it("has this app's own host sign the first message, and names only the pairing", async () => {
    const host = runtime(() =>
      Response.json({
        status: "ok",
        connectAddress: "https://octant.example.com",
        hello: "signed",
      }),
    );
    expect(await askConnectOpening(host, pairing)).toEqual({
      address: "https://octant.example.com",
      hello: "signed",
    });
    const [url, init] = host.fetch.mock.calls[0] ?? [];
    expect(String(url)).toBe(`http://127.0.0.1:4100${CONNECT_HOST_ROUTES.open}`);
    expect(new Headers(init?.headers).get("x-octant-desktop-secret")).toBe("secret");
    expect(JSON.parse(String(init?.body))).toEqual(pairing);
  });

  it("starts nothing while the app is not signed in, or on a host that knows no Connect", async () => {
    const signedOut = runtime(() => Response.json({ status: "refused", kind: "no-sign-in" }));
    expect(await askConnectOpening(signedOut, pairing)).toBeUndefined();
    const older = runtime(() => Response.json({ error: "not found" }, { status: 404 }));
    expect(await askConnectOpening(older, pairing)).toBeUndefined();
  });
});

describe("adding another of the person's computers", () => {
  const request = { hostId: pairing.hostId, devicePublicKey: "k".repeat(120) };

  it("sends the host only which computer and the window's key for it", async () => {
    const host = runtime(() => Response.json({ status: "refused", kind: "removed-there" }));
    const asked = { ...request, pin: "sha256-window" };
    expect(await askConnectToAdd(host, asked)).toEqual({
      status: "refused",
      kind: "removed-there",
    });
    const [url, init] = host.fetch.mock.calls[0] ?? [];
    expect(String(url)).toBe(`http://127.0.0.1:4100${CONNECT_HOST_ROUTES.addComputer}`);
    expect(JSON.parse(String(init?.body))).toEqual(request);
  });

  it("says the host is unreachable when it does not answer or cannot be read", async () => {
    for (const answer of [
      () => Response.json({ error: "not found" }, { status: 404 }),
      () => Response.json({ status: "added", computer: {} }),
      () => {
        throw new TypeError("fetch failed");
      },
    ]) {
      expect(await askConnectToAdd(runtime(answer), request)).toEqual({
        status: "refused",
        kind: "unreachable",
      });
    }
  });
});

describe("whether this app may go through Octant Connect", () => {
  const status = (signedIn: object | undefined) => ({
    ...(signedIn === undefined ? {} : { signedIn }),
    standing: { kind: "unknown" },
    asking: [],
    reachable: false,
    remoteAccess: "off",
    profile: { kind: "off" },
  });
  const signedIn = (change: object = {}) => ({
    address: "https://octant.example.com",
    email: "ada@example.com",
    entryId: "22222222-2222-4222-8222-222222222222",
    name: "Studio",
    role: "desktop",
    contact: "connected",
    ...change,
  });
  const look = (value: object) => {
    const host = runtime(() => Response.json(value));
    return createConnectSignInLook()(() => host);
  };

  it("is so only for an app that is signed in, not one signed in without a window", async () => {
    const own = await look(status(signedIn()));
    expect(own).toEqual(expect.any(String));
    expect(await look(status(signedIn({ contact: "connecting" })))).toBe(own);
    expect(await look(status(signedIn({ contact: "ended" })))).toBeUndefined();
    expect(await look(status(signedIn({ role: "computer" })))).toBeUndefined();
    expect(await look(status(undefined))).toBeUndefined();
  });

  it("tells one sign-in from another", async () => {
    const again = signedIn({ entryId: "33333333-3333-4333-8333-333333333333" });
    const elsewhere = signedIn({ address: "https://other.example.com" });
    const names = [signedIn(), again, elsewhere].map((each) => look(status(each)));
    expect(new Set(await Promise.all(names)).size).toBe(3);
  });

  it("asks once for many requests, and again a little later", async () => {
    let now = 0;
    const host = runtime(() => Response.json(status(signedIn())));
    const ask = createConnectSignInLook(() => now);
    await Promise.all([ask(() => host), ask(() => host)]);
    expect(host.fetch).toHaveBeenCalledTimes(1);
    now = 5_000;
    await ask(() => host);
    expect(host.fetch).toHaveBeenCalledTimes(2);
  });

  it("is not so for an app without a host of its own", async () => {
    const noHost = () => {
      throw new Error("no host");
    };
    expect(await createConnectSignInLook()(noHost)).toBeUndefined();
  });
});
