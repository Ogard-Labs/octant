import { CONNECT_HOST_ROUTES } from "@octant/contracts/octant-connect";
import { describe, expect, it, vi } from "vitest";
import { askConnectOpening } from "./connectOpening";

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
