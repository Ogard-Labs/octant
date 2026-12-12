import { describe, expect, it, vi } from "vitest";
import {
  HubAdministrationControlFailure,
  sendHubAdministrationOperation,
} from "./hubAdministrationControls";

const MEMBER_ID = "77777777-7777-4777-8777-777777777777";
const ALERT_ID = "88888888-8888-4888-8888-888888888888";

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
      Response.json({ status: "refused", kind: "not-a-member" }, { status: 409 }),
    );
    expect(
      await sendHubAdministrationOperation(controls, "remove", { memberId: MEMBER_ID }),
    ).toEqual({ status: 409, body: { status: "refused", kind: "not-a-member" } });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://127.0.0.1:4317/api/desktop/hub/members/remove");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(calls[0]?.init?.body).toBe(JSON.stringify({ memberId: MEMBER_ID }));
    expect(calls[0]?.init?.headers).toEqual({
      "x-octant-desktop-secret": "bridge-secret",
      "x-octant-window-capability": "A".repeat(43),
      "content-type": "application/json",
    });
  });

  it("reads the hub status with a GET and no body", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({ hub: {}, spoke: {} }));
    expect(await sendHubAdministrationOperation(controls, "status", undefined)).toEqual({
      status: 200,
      body: { hub: {}, spoke: {} },
    });
    expect(calls[0]?.url).toBe("http://127.0.0.1:4317/api/desktop/hub/status");
    expect(calls[0]?.init?.method).toBe("GET");
    expect(calls[0]?.init?.body).toBeUndefined();
  });

  it("reads combined hub member usage with a GET and no body", async () => {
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

  it("finishes a join with or without the unlock public key, and refuses anything else in the body", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({ status: "joined" }));
    await sendHubAdministrationOperation(controls, "join-finish", undefined);
    await sendHubAdministrationOperation(controls, "join-finish", { unlockPublicKey: "a_b-c" });
    expect(calls.map((call) => call.init?.body)).toEqual([
      undefined,
      '{"unlockPublicKey":"a_b-c"}',
    ]);

    for (const body of [
      { unlockPublicKey: "not base64url!" },
      { unlockPublicKey: "a", x: 1 },
      {},
    ]) {
      expect(await sendHubAdministrationOperation(controls, "join-finish", body)).toMatchObject({
        status: 400,
      });
    }
    expect(calls).toHaveLength(2);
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
      ["remove", { memberId: "not-a-uuid" }],
      ["remove", { memberId: MEMBER_ID, extra: true }],
      ["join-code", { owner: "yes" }],
      ["join-code", undefined],
      ["join", { code: 7 }],
      ["join", { code: "x".repeat(4_097) }],
      ["grant", { items: ["shell"], actProjects: [] }],
      ["grant", { items: ["status"], actProjects: ["99999999-9999-4999-8999-999999999999"] }],
      ["enable", { anything: true }],
      ["leave", {}],
    ];
    for (const [operation, body] of refused) {
      expect(await sendHubAdministrationOperation(controls, operation, body)).toMatchObject({
        status: 400,
      });
    }
    expect(calls).toEqual([]);
  });

  it("sends each owner operation to its fixed route with the decoded body", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({ status: "changed" }));
    const added = {
      owners: [
        {
          memberId: MEMBER_ID,
          identityKeyFingerprint: "a".repeat(64),
          unlockKeyFingerprint: "b".repeat(64),
        },
      ],
    };
    const sent: ReadonlyArray<readonly [string, unknown, string]> = [
      ["owners-add", added, "/api/desktop/hub/owners/add"],
      ["owners-remove", { memberId: MEMBER_ID }, "/api/desktop/hub/owners/remove"],
      [
        "owners-unlock-requirement",
        { memberId: MEMBER_ID, required: true },
        "/api/desktop/hub/owners/unlock-requirement",
      ],
      ["confirm-new-members", { enabled: true }, "/api/desktop/hub/confirm-new-members"],
      ["paired-merge-unlock", { enabled: true }, "/api/desktop/hub/paired-merge-unlock"],
      [
        "owner-approval-answer-unlock",
        { enabled: true },
        "/api/desktop/hub/owner-approval-answer-unlock",
      ],
      ["confirm-member", { memberId: MEMBER_ID }, "/api/desktop/hub/members/confirm"],
      ["alert-dismiss", { alertId: ALERT_ID }, "/api/desktop/hub/alerts/dismiss"],
      ["alert-remove", { alertId: ALERT_ID }, "/api/desktop/hub/alerts/remove"],
    ];
    for (const [operation, body, path] of sent) {
      await sendHubAdministrationOperation(controls, operation, body);
      expect(calls.at(-1)?.url).toBe(`http://127.0.0.1:4317${path}`);
      expect(calls.at(-1)?.init?.method).toBe("POST");
      expect(calls.at(-1)?.init?.body).toBe(JSON.stringify(body));
    }
    expect(calls).toHaveLength(sent.length);
  });

  it("sends the standby order and the promotion only with their decoded bodies", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({ status: "ordered" }));

    await sendHubAdministrationOperation(controls, "standby-order", { memberIds: [MEMBER_ID] });
    await sendHubAdministrationOperation(controls, "promote", { confirmed: true });
    expect(calls.map((call) => call.url)).toEqual([
      "http://127.0.0.1:4317/api/desktop/hub/standby-order",
      "http://127.0.0.1:4317/api/desktop/hub/promote",
    ]);

    for (const [operation, body] of [
      ["standby-order", { memberIds: [MEMBER_ID, MEMBER_ID] }],
      ["standby-order", { memberIds: ["not-a-uuid"] }],
      ["standby-order", undefined],
      ["promote", {}],
      ["promote", { confirmed: false }],
      ["promote", undefined],
    ] as const) {
      expect(await sendHubAdministrationOperation(controls, operation, body)).toMatchObject({
        status: 400,
      });
    }
    expect(calls).toHaveLength(2);
  });

  it("sends the push switch only with its decoded body", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({ status: "changed" }));

    await sendHubAdministrationOperation(controls, "push", { enabled: true });
    expect(calls.map((call) => call.url)).toEqual(["http://127.0.0.1:4317/api/desktop/hub/push"]);

    for (const body of [{}, { enabled: "yes" }, { enabled: true, extra: 1 }, undefined]) {
      expect(await sendHubAdministrationOperation(controls, "push", body)).toMatchObject({
        status: 400,
      });
    }
    expect(calls).toHaveLength(1);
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

  it("sends a standby's choice to serve the public entrance only with its decoded body", async () => {
    const { calls, runtime: controls } = runtime(() =>
      Response.json({ status: "changed", enabled: true }),
    );
    await sendHubAdministrationOperation(controls, "public-standby", { enabled: true });
    expect(calls.map((call) => call.url)).toEqual([
      "http://127.0.0.1:4317/api/desktop/hub/public/standby",
    ]);
    expect(
      await sendHubAdministrationOperation(controls, "public-standby", { enabled: "on" }),
    ).toMatchObject({ status: 400 });
    expect(calls).toHaveLength(1);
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
      scope: "comment",
      lifetimeMs: 3_600_000,
    });
    await sendHubAdministrationOperation(controls, "visitor-stop", { linkId });
    await sendHubAdministrationOperation(controls, "visitor-comment", {
      commentId: linkId,
      action: "send",
    });
    expect(calls.map((call) => call.url)).toEqual([
      "http://127.0.0.1:4317/api/desktop/hub/visitors",
      "http://127.0.0.1:4317/api/desktop/hub/visitors/share",
      "http://127.0.0.1:4317/api/desktop/hub/visitors/stop",
      "http://127.0.0.1:4317/api/desktop/hub/visitors/comment",
    ]);

    for (const [operation, body] of [
      ["visitor-share", { mode: "code", threadId: "thread-1", scope: "write" }],
      ["visitor-share", { mode: "code", threadId: "thread-1", scope: "read", lifetimeMs: 1 }],
      ["visitor-stop", { linkId: "../admin" }],
      ["visitor-comment", { commentId: linkId, action: "approve" }],
    ] as const) {
      expect(await sendHubAdministrationOperation(controls, operation, body)).toMatchObject({
        status: 400,
      });
    }
    expect(calls).toHaveLength(4);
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
    expect(calls.map((call) => call.url)).toEqual([
      "http://127.0.0.1:4317/api/desktop/push-sender",
      "http://127.0.0.1:4317/api/desktop/push-sender",
      "http://127.0.0.1:4317/api/desktop/push-sender/environment",
      "http://127.0.0.1:4317/api/desktop/push-sender/credential/remove",
    ]);

    for (const [operation, body] of [
      ["direct-push", { enabled: "yes" }],
      ["direct-push-environment", { environment: "staging" }],
      ["direct-push-credential", { platform: "android" }],
      ["direct-push-credential", { platform: "android", serviceAccount: "{}", extra: 1 }],
      ["direct-push-credential", { platform: "ios", keyId: "x", teamId: "x", bundleId: "x" }],
      ["direct-push-credential-remove", { platform: "web" }],
    ] as const) {
      expect(await sendHubAdministrationOperation(controls, operation, body)).toMatchObject({
        status: 400,
      });
    }
    expect(calls).toHaveLength(4);
  });

  it("sends an offer, and a proposal's apply, only with a body that carries no secret", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({ status: "offered" }));
    const offer = {
      kind: "plugin",
      catalogId: "octant",
      entryId: "review-helper",
      expectedDigest: `sha256:${"a".repeat(64)}`,
    };

    await sendHubAdministrationOperation(controls, "provision-offer", { offer });
    await sendHubAdministrationOperation(controls, "provision-auto-apply", {
      kind: "plugin",
      enabled: true,
    });
    expect(calls.map((call) => call.url)).toEqual([
      "http://127.0.0.1:4317/api/desktop/hub/provision/offers",
      "http://127.0.0.1:4317/api/desktop/hub/provision/auto-apply",
    ]);

    for (const [operation, body] of [
      ["provision-offer", { offer: { ...offer, apiKey: "x" } }],
      ["provision-offer", {}],
      ["provision-auto-apply", { kind: "routine", enabled: true }],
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

  it("forwards a thread move only with a body that names exactly the thread, member, and any unlock", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({ status: "started" }));
    const thread = { mode: "code", threadId: "77777777-7777-4777-8777-777777777777" };
    const destinationMemberId = "11111111-1111-4111-8111-111111111111";
    const unlock = { challengeId: "22222222-2222-4222-8222-222222222222", signature: "c2ln" };

    await sendHubAdministrationOperation(controls, "thread-move-destinations", { thread });
    await sendHubAdministrationOperation(controls, "thread-move-start", {
      thread,
      destinationMemberId,
      timing: "now",
      unlock,
    });
    // A move without an unlock goes on the destination's Move in alone.
    await sendHubAdministrationOperation(controls, "thread-move-start", {
      thread,
      destinationMemberId,
      timing: "now",
    });
    await sendHubAdministrationOperation(controls, "thread-move-phone-ask", {
      thread,
      destinationMemberId,
      timing: "now",
    });
    await sendHubAdministrationOperation(controls, "thread-move-sizes", {
      destinationMemberId,
      threads: [thread],
    });
    expect(calls.map((call) => call.url)).toEqual([
      "http://127.0.0.1:4317/api/desktop/hub/thread-moves/destinations",
      "http://127.0.0.1:4317/api/desktop/hub/thread-moves/start",
      "http://127.0.0.1:4317/api/desktop/hub/thread-moves/start",
      "http://127.0.0.1:4317/api/desktop/hub/thread-moves/phone-ask",
      "http://127.0.0.1:4317/api/desktop/hub/thread-moves/sizes",
    ]);

    for (const [operation, body] of [
      ["thread-move-destinations", { thread: { mode: "code" } }],
      // Asking the phone carries no unlock: the phone makes its own on the destination.
      ["thread-move-phone-ask", { thread, destinationMemberId, timing: "now", unlock }],
      ["thread-move-start", { thread, destinationMemberId, timing: "later", unlock }],
      ["thread-move-start", { thread, destinationMemberId, timing: "now", unlock, force: true }],
      ["thread-move-cancel", { moveId: "not-a-move" }],
      ["thread-move-sizes", { destinationMemberId, threads: [] }],
      ["shutdown-sizes", { destinationMemberId, threads: [thread], unlock }],
    ] as const) {
      expect(await sendHubAdministrationOperation(controls, operation, body)).toMatchObject({
        status: 400,
      });
    }
    expect(calls).toHaveLength(5);
  });

  it("forwards a Prepare to shut down handover only with exactly the thread and the head's destination", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({ status: "refused" }));
    const thread = { mode: "code", threadId: "77777777-7777-4777-8777-777777777777" };
    const destinationMemberId = "11111111-1111-4111-8111-111111111111";

    await sendHubAdministrationOperation(controls, "shutdown-handover", {
      thread,
      destinationMemberId,
    });
    expect(calls.map((call) => call.url)).toEqual([
      "http://127.0.0.1:4317/api/desktop/hub/thread-moves/shutdown/handover",
    ]);

    for (const body of [
      { thread },
      { thread, destinationMemberId, summarize: true },
      { thread: { mode: "code" }, destinationMemberId },
    ]) {
      expect(
        await sendHubAdministrationOperation(controls, "shutdown-handover", body),
      ).toMatchObject({ status: 400 });
    }
    expect(calls).toHaveLength(1);
  });

  it("forwards Remove worktree naming only the move, never a folder", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({ status: "removed" }));
    const moveId = "66666666-6666-4666-8666-666666666666";

    await sendHubAdministrationOperation(controls, "thread-move-remove-kept-worktree", { moveId });
    expect(calls.map((call) => call.url)).toEqual([
      "http://127.0.0.1:4317/api/desktop/hub/thread-moves/remove-kept-worktree",
    ]);
    for (const body of [{ moveId, folder: "/" }, { folder: "/" }, { moveId: "not-a-move" }]) {
      expect(
        await sendHubAdministrationOperation(controls, "thread-move-remove-kept-worktree", body),
      ).toMatchObject({ status: 400 });
    }
    expect(calls).toHaveLength(1);
  });

  it("sends the wake switch and the hardware address only with their decoded bodies", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({ status: "changed" }));

    await sendHubAdministrationOperation(controls, "wake", { enabled: true });
    expect(
      await sendHubAdministrationOperation(controls, "accept-moved-threads", { enabled: "no" }),
    ).toMatchObject({ status: 400 });
    await sendHubAdministrationOperation(controls, "wake-hardware-address", {
      address: "aa:bb:cc:00:11:22",
    });
    await sendHubAdministrationOperation(controls, "wake-hardware-address", { address: null });
    expect(calls.map((call) => call.url)).toEqual([
      "http://127.0.0.1:4317/api/desktop/hub/wake",
      "http://127.0.0.1:4317/api/desktop/hub/wake/hardware-address",
      "http://127.0.0.1:4317/api/desktop/hub/wake/hardware-address",
    ]);

    for (const [operation, body] of [
      ["wake", {}],
      ["wake", { enabled: "yes" }],
      ["wake", { enabled: true, extra: 1 }],
      ["wake", undefined],
      ["wake-hardware-address", {}],
      ["wake-hardware-address", { address: 7 }],
    ] as const) {
      expect(await sendHubAdministrationOperation(controls, operation, body)).toMatchObject({
        status: 400,
      });
    }
    expect(calls).toHaveLength(3);
  });

  it("refuses an owner request that fails its schema, sending nothing", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({}));
    const owner = {
      memberId: MEMBER_ID,
      identityKeyFingerprint: "a".repeat(64),
      unlockKeyFingerprint: "b".repeat(64),
    };
    const refused: ReadonlyArray<readonly [string, unknown]> = [
      ["owners-add", { owners: [] }],
      ["owners-add", { owners: [{ ...owner, unlockKeyFingerprint: "not a digest" }] }],
      ["owners-add", { owners: [{ ...owner, unlockPublicKey: "MFkw" }] }],
      ["owners-add", { owners: [{ ...owner, role: "hub" }] }],
      ["owners-add", { owners: [owner], extra: true }],
      ["owners-add", undefined],
      ["owners-remove", { memberId: "not-a-uuid" }],
      ["owners-remove", { memberId: MEMBER_ID, force: true }],
      ["owners-unlock-requirement", { memberId: MEMBER_ID }],
      ["owners-unlock-requirement", { memberId: MEMBER_ID, required: "yes" }],
      ["confirm-new-members", { enabled: "yes" }],
      ["confirm-new-members", {}],
      ["paired-merge-unlock", { enabled: "on" }],
      ["owner-approval-answer-unlock", { enabled: "on" }],
      ["confirm-member", { memberId: MEMBER_ID, signature: "x" }],
      ["alert-dismiss", { alertId: "not-a-uuid" }],
      ["alert-remove", { alertId: ALERT_ID, memberId: MEMBER_ID }],
    ];
    for (const [operation, body] of refused) {
      expect(await sendHubAdministrationOperation(controls, operation, body)).toMatchObject({
        status: 400,
      });
    }
    expect(calls).toEqual([]);
  });

  it("sends the decoded grant, not the window's own object", async () => {
    const { calls, runtime: controls } = runtime(() => Response.json({ status: "granted" }));
    await sendHubAdministrationOperation(controls, "grant", {
      items: ["roster", "introduce"],
      actProjects: [],
    });
    expect(calls[0]?.url).toBe("http://127.0.0.1:4317/api/desktop/hub/grant");
    expect(calls[0]?.init?.body).toBe(
      JSON.stringify({ items: ["roster", "introduce"], actProjects: [] }),
    );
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
