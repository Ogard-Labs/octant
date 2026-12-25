// In-process policy inputs and pairing controls for the hosted browser feasibility study.
import { CONNECT_PROOF_HEADER, CONNECT_ROUTES } from "@octant/contracts/octant-connect";
import { describe, expect, it, vi } from "vitest";
import { handleApi, type ApiContext } from "../apps/connect/src/api";
import { NetworkLimits } from "../apps/connect/src/limits";
import { Proofs } from "../apps/connect/src/proofs";
import { createRemoteRoutePolicy } from "../apps/server/src/remoteRoutePolicy";
import {
  createFakeRemoteServer,
  createTestHostKey,
  TICKET_ID,
  TICKET_PROOF,
  WEB_BUILD_VERSION,
} from "../packages/client-runtime/src/remoteConnectionFixtures";
import {
  createInMemoryDeviceKeyStore,
  createRemotePairingClient,
} from "../packages/client-runtime/src/remotePairingClient";
import { createRemoteSessionBridge } from "../packages/client-runtime/src/remoteSessionBridge";
import { askRemoteSessionStanding } from "../packages/client-runtime/src/remoteSurfaceMatrix";
import { hostedBrowserMatrix } from "./hosted-browser-matrix";

const host = "https://one.example.test:8443";
const site = "https://app.example";
const proof = "x-octant-device-proof";
const write = [proof, "x-octant-csrf", "x-octant-command-id"];
const proposedSession = "x-octant-hosted-session";

// These are inputs to the current host's HTTP policy. Browsers control the metadata.
function caller(origin: string) {
  return {
    origin,
    host: new URL(host).host,
    "sec-fetch-site": origin === host ? "same-origin" : "cross-site",
  };
}

describe("hosted browser route inspection", () => {
  const policy = createRemoteRoutePolicy({ origin: host });

  it.each(["/api/remote/hello", "/api/remote/auth/device"])(
    "refuses a cross-site GET %s before authentication",
    (path) => {
      const read = (origin: string) =>
        policy.inspect(new Request(host + path, { headers: caller(origin) }));
      expect(read(host).kind).toBe("allow");
      expect(read(site)).toMatchObject({ kind: "reject", response: { status: 403 } });
    },
  );

  it.each([
    ["POST", "/api/remote/pairing", ["content-type"]],
    ["POST", "/api/remote/pairing/status", ["content-type"]],
    ["POST", "/api/remote/auth/challenge", ["content-type"]],
    ["POST", "/api/remote/negotiate", ["content-type"]],
    ["POST", "/api/remote/auth/session", ["content-type"]],
    ["GET", "/api/remote/auth/device", [proof]],
    ["POST", "/api/browser/remote-control/stream", [...write, "content-type"]],
    [
      "PUT",
      "/api/code/attachments",
      [
        ...write,
        "content-type",
        "x-octant-code-thread-id",
        "x-octant-code-attachment-id",
        "x-octant-code-display-name",
      ],
    ],
    ["GET", "/api/work/attachments/file", [proof]],
    [
      "PUT",
      "/api/code/files/content",
      [
        ...write,
        "x-octant-code-thread-id",
        "x-octant-code-checkout-id",
        "x-octant-code-relative-path",
        "x-octant-code-file-device",
        "x-octant-code-file-inode",
        "x-octant-code-expected-digest",
      ],
    ],
  ] as const)("preflights %s %s only for the host and current headers", (method, path, headers) => {
    const preflight = (origin: string, requested: readonly string[]) =>
      policy.inspect(
        new Request(host + path, {
          method: "OPTIONS",
          headers: {
            ...caller(origin),
            "access-control-request-method": method,
            "access-control-request-headers": requested.join(", "),
          },
        }),
      );

    const control = preflight(host, headers);
    expect(control.kind).toBe("preflight");
    if (control.kind !== "preflight") return;
    expect(control.headers.get("access-control-allow-origin")).toBe(host);
    expect(control.headers.get("access-control-allow-methods")?.split(", ")).toContain(method);
    expect(control.headers.get("access-control-allow-headers")?.split(", ")).toEqual(
      expect.arrayContaining([...headers]),
    );
    const refused = { kind: "reject", response: { status: 403 } };
    expect(preflight(site, headers)).toMatchObject(refused);
    expect(preflight(host, [...headers, proposedSession])).toMatchObject(refused);
  });

  it("finds no Connect account preflight while the account read itself requires proof", async () => {
    const url = new URL(CONNECT_ROUTES.account, "https://directory.example.test");
    // Neither request may reach a store, relay or sign-in service.
    const clock = () => 0;
    const context = {
      network: new NetworkLimits(clock),
      proofs: new Proofs(clock, () => url.origin),
    } as ApiContext;
    const preflight = new Request(url, {
      method: "OPTIONS",
      headers: {
        origin: site,
        "access-control-request-method": "GET",
        "access-control-request-headers": CONNECT_PROOF_HEADER,
      },
    });
    const client = "192.0.2.1";
    expect(await handleApi(preflight, url, context, client)).toBeUndefined();
    expect((await handleApi(new Request(url), url, context, client))?.status).toBe(401);
  });
});

describe("hosted browser feasibility controls", () => {
  it("resumes only the selected saved pairing, reads its current level and stops at revocation", async () => {
    const otherHost = "https://two.example.test";
    const current = {
      origin: host,
      actsAsHostPerson: true,
      accessLevel: "full" as "full" | "read-only",
      revoked: false,
    };
    const one = createFakeRemoteServer(current);
    const two = createFakeRemoteServer({
      origin: otherHost,
      hostId: "22222222-2222-4222-8222-222222222222",
      hostKey: createTestHostKey(),
      actsAsHostPerson: false,
      accessLevel: "approve-and-steer",
    });
    const profile = createInMemoryDeviceKeyStore();
    const hosts = new Map([
      [host, one],
      [otherHost, two],
    ]);
    const requests: { origin: string; path: string; status: number }[] = [];
    const transport: typeof fetch = Object.assign(
      async (...[input, init]: Parameters<typeof fetch>) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        const server = hosts.get(url.origin);
        if (!server) throw new Error("Unexpected destination");
        const response = await server.fetch(input, init);
        requests.push({ origin: url.origin, path: url.pathname, status: response.status });
        return response;
      },
      { preconnect: () => undefined },
    );
    for (const baseUrl of [host, otherHost]) {
      const client = createRemotePairingClient({
        baseUrl,
        fetch: transport,
        webBuildVersion: WEB_BUILD_VERSION,
        deviceKeyStore: profile,
      });
      const ticket = { ticketId: TICKET_ID, ticketProof: TICKET_PROOF };
      const claim = await client.claimPairing({
        ticket,
        deviceLabel: "Test profile",
        hostHello: await client.requestHostHello(),
      });
      const status = await client.pollPairingStatus({ ticket, claim });
      expect(status.kind).toBe("approved");
      expect((await profile.get(claim.deviceKeyId))?.privateKey.extractable).toBe(false);
    }
    expect(one.devicePublicKey()).not.toBe(two.devicePublicKey());

    const otherProfile = createRemoteSessionBridge({
      fetch: transport,
      deviceKeyStore: createInMemoryDeviceKeyStore(),
    });
    const changed = vi.fn();
    const unsubscribe = otherProfile.subscribe(changed);
    requests.length = 0;
    otherProfile.resume(host);
    await vi.waitFor(() => expect(changed).toHaveBeenCalledWith({ kind: "idle" }));
    expect(requests).toHaveLength(0);
    unsubscribe();
    otherProfile.disconnect();

    const bridge = createRemoteSessionBridge({ fetch: transport, deviceKeyStore: profile });
    const resume = async (origin: string) => {
      requests.length = 0;
      bridge.resume(origin);
      // The previous ready state can still be visible during the new key lookup.
      const connection = await vi.waitFor(
        () => {
          const next = bridge.connection();
          if (next?.state() !== "ready") throw new Error("Waiting for the selected connection");
          return next;
        },
        { timeout: 5000 },
      );
      const answer = await askRemoteSessionStanding(connection);
      expect(answer.answered).toBe(true);
      expect(new Set(requests.map((request) => request.origin))).toEqual(new Set([origin]));
      expect(requests.map((request) => request.path)).not.toContain("/api/remote/pairing");
      // A refused read also yields a read-only fallback. Require an actual device answer.
      expect(requests.at(-1)).toEqual({ origin, path: "/api/remote/auth/device", status: 200 });
      return answer.standing;
    };

    try {
      expect(await resume(host)).toEqual({ actsAsHostPerson: true, accessLevel: "full" });
      const previous = bridge.connection();
      expect(await resume(otherHost)).toEqual({
        actsAsHostPerson: false,
        accessLevel: "approve-and-steer",
      });
      expect(previous?.session()).toBeUndefined();
      current.actsAsHostPerson = false;
      current.accessLevel = "read-only";
      expect(await resume(host)).toEqual({ actsAsHostPerson: false, accessLevel: "read-only" });
      current.revoked = true;
      requests.length = 0;
      bridge.resume(host);
      await vi.waitFor(() => expect(bridge.getState().kind).toBe("unauthorized"));
      expect(bridge.connection()).toBeUndefined();
      expect(requests).toEqual([
        { origin: host, path: "/api/remote/hello", status: 200 },
        { origin: host, path: "/api/remote/auth/challenge", status: 401 },
      ]);
      expect(await resume(otherHost)).toEqual({
        actsAsHostPerson: false,
        accessLevel: "approve-and-steer",
      });
    } finally {
      bridge.disconnect();
    }
  });

  it("keeps every live browser and route unverified, including optional Connect", () => {
    const rows = hostedBrowserMatrix();
    expect(rows).toHaveLength(36);
    expect(rows.every((row) => row.status === "unverified" && row.redactedEvidence === "")).toBe(
      true,
    );
    for (const browser of [
      "Desktop Chrome",
      "Desktop Edge",
      "Desktop Firefox",
      "Desktop Safari",
      "Android Chrome",
      "iOS Safari",
    ]) {
      expect(rows.filter((row) => row.browser === browser).map((row) => row.route)).toEqual([
        "IP and port",
        "LAN hostname",
        "Tailscale",
        "Cloudflare Tunnel with Access",
        "Custom HTTPS",
        "Optional Connect",
      ]);
    }
  });
});
