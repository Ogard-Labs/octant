import { describe, expect, it, vi } from "vitest";
import {
  HubAdministrationControlFailure,
  sendHubAdministrationOperation,
} from "./hubAdministrationControls";

const MEMBER_ID = "77777777-7777-4777-8777-777777777777";
const OFFER_ID = "88888888-8888-4888-8888-888888888888";

function runtime(respond: (url: string, init: RequestInit | undefined) => Response) {
  const calls: Array<{ readonly url: string; readonly init: RequestInit | undefined }> = [];
  return {
    calls,
    runtime: {
      serverUrl: "http://127.0.0.1:4317",
      desktopBridgeSecret: "bridge-secret",
      windowCapability: "A".repeat(43),
      fetch: vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, init });
        return respond(url, init);
      }) as unknown as typeof globalThis.fetch,
    },
  };
}

describe("hub administration controls", () => {
  it("sends a valid operation to its fixed route with this window's authority and hands back a refusal as an answer", async () => {
    const { calls, runtime: controls } = runtime(() =>
      Response.json({ status: "refused", kind: "unknown-offer" }, { status: 409 }),
    );
    expect(
      await sendHubAdministrationOperation(controls, "provision-apply", { offerId: OFFER_ID }),
    ).toEqual({ status: 409, body: { status: "refused", kind: "unknown-offer" } });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://127.0.0.1:4317/api/desktop/hub/provision/apply");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(calls[0]?.init?.body).toBe(JSON.stringify({ offerId: OFFER_ID }));
    expect(calls[0]?.init?.headers).toEqual({
      "x-octant-desktop-secret": "bridge-secret",
      "x-octant-window-capability": "A".repeat(43),
      "content-type": "application/json",
    });
  });

  it("reads the status with a GET and no body", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({ publicEntrance: {} }));
    expect(await sendHubAdministrationOperation(controls, "status", undefined)).toEqual({
      status: 200,
      body: { publicEntrance: {} },
    });
    expect(calls[0]?.url).toBe("http://127.0.0.1:4317/api/desktop/hub/status");
    expect(calls[0]?.init?.method).toBe("GET");
    expect(calls[0]?.init?.body).toBeUndefined();
  });

  it("reads the linked computers' usage with a GET and no body", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({ members: [] }));
    expect(await sendHubAdministrationOperation(controls, "usage", undefined)).toEqual({
      status: 200,
      body: { members: [] },
    });
    expect(calls[0]?.url).toBe("http://127.0.0.1:4317/api/desktop/hub/usage");
    expect(calls[0]?.init?.method).toBe("GET");
    expect(calls[0]?.init?.body).toBeUndefined();
  });

  it("sends the certificate choice to its fixed route and refuses a body that names anything else", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({ status: "enabled" }));
    await sendHubAdministrationOperation(controls, "certificate", {
      action: "enable",
      acknowledgedCertificateTransparency: true,
    });
    expect(calls[0]?.url).toBe("http://127.0.0.1:4317/api/desktop/hub/certificate");
    expect(calls[0]?.init?.method).toBe("POST");

    expect(
      await sendHubAdministrationOperation(controls, "certificate", {
        action: "enable",
        path: "/",
      }),
    ).toMatchObject({ status: 400 });
    expect(calls).toHaveLength(1);

    await sendHubAdministrationOperation(controls, "certificate-status", undefined);
    expect(calls[1]?.init?.method).toBe("GET");
  });

  it("refuses an operation it does not name or a path in its place, sending nothing", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({}));
    for (const operation of ["../desktop/remote/pairing-tickets", "__proto__", "toString", 7]) {
      expect(await sendHubAdministrationOperation(controls, operation, {})).toMatchObject({
        status: 400,
        body: { category: "invalid" },
      });
    }
    expect(calls).toEqual([]);
  });

  it("refuses a body that fails its schema, sending nothing", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({}));
    const refused: ReadonlyArray<readonly [string, unknown]> = [
      ["provision-dismiss", { offerId: "not-a-uuid" }],
      ["provision-dismiss", { offerId: OFFER_ID, extra: true }],
      ["provision-dismiss", undefined],
      ["public", { enabled: "yes" }],
      ["status", { anything: true }],
      ["usage", {}],
    ];
    for (const [operation, body] of refused) {
      expect(await sendHubAdministrationOperation(controls, operation, body)).toMatchObject({
        status: 400,
      });
    }
    expect(calls).toEqual([]);
  });

  it("sends the device relay switch and one device's choice only with their decoded bodies", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({ status: "changed" }));

    await sendHubAdministrationOperation(controls, "relay", { enabled: true });
    await sendHubAdministrationOperation(controls, "relay-device", {
      deviceId: "device-1",
      allowed: false,
    });
    expect(calls.map((call) => call.url)).toEqual([
      "http://127.0.0.1:4317/api/desktop/hub/relay",
      "http://127.0.0.1:4317/api/desktop/hub/relay/devices",
    ]);

    for (const [operation, body] of [
      ["relay", { enabled: true, devices: [] }],
      ["relay-device", { deviceId: "", allowed: true }],
      ["relay-device", { deviceId: "device-1" }],
    ] as const) {
      expect(await sendHubAdministrationOperation(controls, operation, body)).toMatchObject({
        status: 400,
      });
    }
    expect(calls).toHaveLength(2);
  });

  it("forwards a pasted Stripe secret only with a body that names one endpoint and the secret", async () => {
    const { calls, runtime: controls } = runtime(() =>
      Response.json({ status: "set", published: true }),
    );
    const endpointId = "A".repeat(22);
    await sendHubAdministrationOperation(controls, "webhook-secret", {
      endpointId,
      secret: "whsec_pasted-from-stripe",
    });
    expect(calls.map((call) => call.url)).toEqual([
      "http://127.0.0.1:4317/api/desktop/hub/webhooks/secret",
    ]);
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      endpointId,
      secret: "whsec_pasted-from-stripe",
    });
    for (const body of [
      { endpointId: "../admin", secret: "whsec_x" },
      { endpointId, secret: "whsec_x", scheme: "github" },
      { endpointId, secret: "x".repeat(257) },
    ]) {
      expect(await sendHubAdministrationOperation(controls, "webhook-secret", body)).toMatchObject({
        status: 400,
      });
    }
    expect(calls).toHaveLength(1);
  });

  it("shares, stops and answers visitor links only with bodies that name one thread, link or comment", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({ status: "changed" }));
    const linkId = "A".repeat(22);
    await sendHubAdministrationOperation(controls, "visitors", { enabled: true });
    await sendHubAdministrationOperation(controls, "visitor-share", {
      mode: "code",
      threadId: "thread-1",
      scope: "read",
      lifetimeMs: 3_600_000,
    });
    await sendHubAdministrationOperation(controls, "visitor-stop", { linkId });
    expect(calls.map((call) => call.url)).toEqual([
      "http://127.0.0.1:4317/api/desktop/hub/visitors",
      "http://127.0.0.1:4317/api/desktop/hub/visitors/share",
      "http://127.0.0.1:4317/api/desktop/hub/visitors/stop",
    ]);

    for (const [operation, body] of [
      ["visitor-share", { mode: "code", threadId: "thread-1", scope: "write" }],
      ["visitor-share", { mode: "code", threadId: "thread-1", scope: "read", lifetimeMs: 1 }],
      ["visitor-stop", { linkId: "../admin" }],
    ] as const) {
      expect(await sendHubAdministrationOperation(controls, operation, body)).toMatchObject({
        status: 400,
      });
    }
    expect(calls).toHaveLength(3);
  });

  it("reads this host's visitor links alone with a bodiless GET", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({}));
    await sendHubAdministrationOperation(controls, "visitor-list", undefined);
    expect(calls.map((call) => [call.init?.method, call.url])).toEqual([
      ["GET", "http://127.0.0.1:4317/api/desktop/hub/visitors"],
    ]);
    expect(calls[0]?.init?.body).toBeUndefined();
    expect(
      await sendHubAdministrationOperation(controls, "visitor-list", { enabled: true }),
    ).toMatchObject({ status: 400 });
    expect(calls).toHaveLength(1);
  });

  it("sends the receiving-device operations only for one device named by id", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({ devices: [] }));
    const deviceId = "22222222-2222-4222-8222-222222222222";
    await sendHubAdministrationOperation(controls, "push-sender-deliveries", undefined);
    await sendHubAdministrationOperation(controls, "push-sender-device-stop", { deviceId });
    await sendHubAdministrationOperation(controls, "push-sender-test", { deviceId });
    expect(calls.map((call) => call.url)).toEqual([
      "http://127.0.0.1:4317/api/desktop/push-sender/deliveries",
      "http://127.0.0.1:4317/api/desktop/push-sender/devices/stop",
      "http://127.0.0.1:4317/api/desktop/push-sender/test",
    ]);
    for (const body of [{ deviceId: "not-an-id" }, { deviceId, all: true }, {}]) {
      expect(
        await sendHubAdministrationOperation(controls, "push-sender-test", body),
      ).toMatchObject({ status: 400 });
    }
    expect(calls).toHaveLength(3);
  });

  it("sends the direct sending operations only with their decoded bodies", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({ status: "changed" }));

    await sendHubAdministrationOperation(controls, "push-sender-status", undefined);
    await sendHubAdministrationOperation(controls, "direct-push", { enabled: true });
    await sendHubAdministrationOperation(controls, "direct-push-environment", {
      environment: "development",
    });
    await sendHubAdministrationOperation(controls, "direct-push-credential-remove", {
      platform: "ios",
    });
    await sendHubAdministrationOperation(controls, "push-sender-route", {
      route: "service",
      address: "https://connect.example",
    });
    expect(calls.map((call) => call.url)).toEqual([
      "http://127.0.0.1:4317/api/desktop/push-sender",
      "http://127.0.0.1:4317/api/desktop/push-sender",
      "http://127.0.0.1:4317/api/desktop/push-sender/environment",
      "http://127.0.0.1:4317/api/desktop/push-sender/credential/remove",
      "http://127.0.0.1:4317/api/desktop/push-sender/route",
    ]);

    for (const [operation, body] of [
      ["direct-push", { enabled: "yes" }],
      ["direct-push-environment", { environment: "staging" }],
      ["push-sender-route", { route: "hub" }],
      ["push-sender-route", { route: "service", address: "http://connect.example" }],
      ["push-sender-route", { route: "own-key", address: "https://connect.example" }],
      ["direct-push-credential", { platform: "android" }],
      ["direct-push-credential", { platform: "android", serviceAccount: "{}", extra: 1 }],
      ["direct-push-credential", { platform: "ios", keyId: "x", teamId: "x", bundleId: "x" }],
      ["direct-push-credential-remove", { platform: "web" }],
    ] as const) {
      expect(await sendHubAdministrationOperation(controls, operation, body)).toMatchObject({
        status: 400,
      });
    }
    expect(calls).toHaveLength(5);
  });

  it("sends an offer, and a proposal's apply, only with a body that carries no secret", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({ status: "offered" }));
    const offer = {
      kind: "plugin",
      catalogId: "octant",
      entryId: "review-helper",
      expectedDigest: `sha256:${"a".repeat(64)}`,
    };

    await sendHubAdministrationOperation(controls, "provision-offer", {
      offer,
      computerId: MEMBER_ID,
    });
    await sendHubAdministrationOperation(controls, "provision-apply", { offerId: OFFER_ID });
    expect(calls.map((call) => call.url)).toEqual([
      "http://127.0.0.1:4317/api/desktop/hub/provision/offers",
      "http://127.0.0.1:4317/api/desktop/hub/provision/apply",
    ]);

    for (const [operation, body] of [
      ["provision-offer", { offer: { ...offer, apiKey: "x" }, computerId: MEMBER_ID }],
      ["provision-offer", { offer }],
      ["provision-apply", { offerId: "not-an-id" }],
      ["provision", { enabled: "yes" }],
    ] as const) {
      expect(await sendHubAdministrationOperation(controls, operation, body)).toMatchObject({
        status: 400,
      });
    }
    expect(calls).toHaveLength(2);
  });

  it("sends a sign-in request and its answers only with a body that names nothing but the kind and the request", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({ status: "asked" }));
    const memberId = "11111111-1111-4111-8111-111111111111";
    const requestId = "22222222-2222-4222-8222-222222222222";

    await sendHubAdministrationOperation(controls, "sign-in-ask", {
      memberId,
      kind: "claude-subscription",
    });
    await sendHubAdministrationOperation(controls, "sign-in-accept", { requestId });
    expect(calls.map((call) => call.url)).toEqual([
      "http://127.0.0.1:4317/api/desktop/hub/sign-in/ask",
      "http://127.0.0.1:4317/api/desktop/hub/sign-in/accept",
    ]);

    for (const [operation, body] of [
      ["sign-in-ask", { memberId, kind: "claude-subscription", token: "x" }],
      ["sign-in-ask", { memberId, kind: "openai-compatible" }],
      ["sign-in-decline", { requestId, outcome: "signed-in" }],
      ["sign-in-check", {}],
    ] as const) {
      expect(await sendHubAdministrationOperation(controls, operation, body)).toMatchObject({
        status: 400,
      });
    }
    expect(calls).toHaveLength(2);
  });

  it("refuses retired thread-move, handover, delegation, visitor-comment and group operations without calling the host", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({ status: "ok" }));
    const thread = { mode: "code", threadId: "77777777-7777-4777-8777-777777777777" };
    const destinationMemberId = "11111111-1111-4111-8111-111111111111";

    for (const [operation, body] of [
      ["delegation-accepting", { accepting: false }],
      ["accept-moved-threads", { enabled: false }],
      ["visitor-comment", { commentId: "C".repeat(22), action: "dismiss" }],
      ["thread-move-destinations", { thread }],
      ["thread-move-start", { thread, destinationMemberId, timing: "now" }],
      ["shutdown-listing", undefined],
      ["handovers-list", undefined],
      ["enable", undefined],
      ["join-code", { owner: false }],
      ["join", { code: "code" }],
      ["grant", { items: [], actProjects: [] }],
      ["leave", undefined],
      ["promote", { confirmed: true }],
      ["owners-remove", { memberId: MEMBER_ID }],
      ["window-guest", {}],
    ] as const) {
      expect(await sendHubAdministrationOperation(controls, operation, body)).toMatchObject({
        status: 400,
      });
    }
    expect(calls).toEqual([]);
  });

  it("carries Octant Connect commands, and never a request to open a connection", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({ status: "ok" }));
    await sendHubAdministrationOperation(controls, "connect-status", undefined);
    await sendHubAdministrationOperation(controls, "connect-look", {
      address: "https://octant.example.com",
    });
    await sendHubAdministrationOperation(controls, "connect-command", {
      kind: "reach",
      reachable: true,
    });
    await sendHubAdministrationOperation(controls, "connect-account", undefined);
    await sendHubAdministrationOperation(controls, "connect-library", undefined);
    await sendHubAdministrationOperation(controls, "connect-library-command", {
      kind: "turn-on",
      send: "new",
    });
    expect(calls.map(({ init, url }) => `${init?.method} ${new URL(url).pathname}`)).toEqual([
      "GET /api/desktop/connect/status",
      "POST /api/desktop/connect/look",
      "POST /api/desktop/connect/command",
      "GET /api/desktop/connect/account",
      "GET /api/desktop/connect/library",
      "POST /api/desktop/connect/library/command",
    ]);
    const refused: ReadonlyArray<readonly [string, unknown]> = [
      ["connect-open", { hostId: MEMBER_ID }],
      ["connect-look", { address: "http://octant.example.com" }],
      ["connect-look", { address: "https://octant.example.com/path" }],
      ["connect-command", { kind: "pair" }],
      ["connect-command", { kind: "reach", reachable: true, deviceId: MEMBER_ID }],
      ["connect-library-command", { kind: "turn-on" }],
    ];
    for (const [operation, body] of refused) {
      expect(await sendHubAdministrationOperation(controls, operation, body)).toMatchObject({
        status: 400,
      });
    }
    expect(calls).toHaveLength(6);
  });

  it("carries shared artifact operations and accepts larger edit payloads up to 8 MiB", async () => {
    const share = "a".repeat(32);
    const canvasId = "22222222-2222-4222-8222-222222222222";
    const versionId = "33333333-3333-4333-8333-333333333333";
    const blockId = "11111111-1111-4111-8111-111111111111";
    const { calls, runtime: controls } = runtime(() => Response.json({ status: "ok" }));
    await sendHubAdministrationOperation(controls, "connect-shares", undefined);
    await sendHubAdministrationOperation(controls, "connect-shares-command", {
      kind: "leave",
      share,
    });
    await sendHubAdministrationOperation(controls, "connect-shares-page-get", {
      kind: "share",
      share,
    });
    await sendHubAdministrationOperation(controls, "connect-shares-page-history", { share });
    await sendHubAdministrationOperation(controls, "connect-shares-page-design-assets", {
      target: { kind: "share", share },
      blockId,
    });
    await sendHubAdministrationOperation(controls, "connect-shares-page-look-fonts", {
      target: { kind: "share", share },
    });
    await sendHubAdministrationOperation(controls, "connect-shares-page-design-run", {
      target: { kind: "share", share },
      blockId,
    });
    await sendHubAdministrationOperation(controls, "connect-shares-page-video-ticket", {
      target: { kind: "share", share },
      blockId,
    });
    const largeEdit = await sendHubAdministrationOperation(controls, "connect-shares-page-edit", {
      share,
      edit: {
        kind: "document",
        command: {
          kind: "canvas-document-revise",
          canvasId,
          versionId,
          blocks: Array.from({ length: 10 }, (_, index) => ({
            kind: "rich-text",
            blockId: `block-${String(index)}`,
            schemaVersion: 1,
            text: "x".repeat(8_000),
          })),
          actor: { kind: "local-user", actorId: "44444444-4444-4444-8444-444444444444" },
          expectedSequence: 1,
          schemaVersion: 1,
          issuedAt: "2026-04-01T10:00:00.000Z",
        },
      },
    });
    expect(largeEdit.status).toBe(200);
    // Large `begin-anew` reviewed payloads (> 64 KiB, e.g. 400 guests with two cards each) also succeed.
    const largeBeginAnew = await sendHubAdministrationOperation(
      controls,
      "connect-shares-command",
      {
        kind: "begin-anew",
        shares: [share],
        reviewed: [
          {
            share,
            people: Array.from({ length: 400 }, (_, index) => ({
              person: index + 1,
              may: "view",
              cards: [
                String(index * 2 + 1).padStart(64, "a"),
                String(index * 2 + 2).padStart(64, "b"),
              ],
            })),
          },
        ],
      },
    );
    expect(largeBeginAnew.status).toBe(200);
    expect(calls.map(({ init, url }) => `${init?.method} ${new URL(url).pathname}`)).toEqual([
      "GET /api/desktop/connect/shares",
      "POST /api/desktop/connect/shares/command",
      "POST /api/desktop/connect/shares/page/get",
      "POST /api/desktop/connect/shares/page/history",
      "POST /api/desktop/connect/shares/page/design-assets",
      "POST /api/desktop/connect/shares/page/look-fonts",
      "POST /api/desktop/connect/shares/page/design-run",
      "POST /api/desktop/connect/shares/page/video-ticket",
      "POST /api/desktop/connect/shares/page/edit",
      "POST /api/desktop/connect/shares/command",
    ]);
    expect(
      await sendHubAdministrationOperation(controls, "connect-shares-command", { kind: "leave" }),
    ).toMatchObject({ status: 400 });
    expect(calls).toHaveLength(10);
  });

  it("throws when the host cannot be reached", async () => {
    const { runtime: controls } = runtime(() => {
      throw new Error("connection refused");
    });
    await expect(
      sendHubAdministrationOperation(controls, "status", undefined),
    ).rejects.toBeInstanceOf(HubAdministrationControlFailure);
  });
});
