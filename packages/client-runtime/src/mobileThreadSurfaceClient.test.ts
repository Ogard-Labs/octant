import { describe, expect, it, vi } from "vitest";
import { decodeAppleScreenStreamRequest } from "@octant/contracts/apple-toolchain-rpc";
import { decodeBrowserCredentialCommand } from "@octant/contracts/browser-credential-use";
import { MobileInboxFailure, type MobileRemoteTransport } from "./mobileInboxClient";
import {
  createMobileAppleToolchainClient,
  loadMobileBrowserSurface,
  manageMobileBrowserCredentialUse,
  tapMobileBrowserSurface,
  type MobileBrowserActionHandle,
} from "./mobileThreadSurfaceClient";

const ids = {
  thread: "20000000-0000-4000-8000-000000000001",
  context: "25000000-0000-4000-8000-000000000001",
  action: "70000000-0000-4000-8000-000000000001",
  correlation: "80000000-0000-4000-8000-000000000001",
};

const now = "2026-08-18T09:00:00.000Z";
const screenshot = `data:image/png;base64,${"A".repeat(24)}=`;

const authority = {
  hostId: "30000000-0000-4000-8000-000000000001",
  mode: "code",
  projectId: "40000000-0000-4000-8000-000000000001",
  rootId: "50000000-0000-4000-8000-000000000001",
  providerInstanceId: "60000000-0000-4000-8000-000000000001",
  extension: { kind: "core" },
} as unknown as MobileBrowserActionHandle["authority"];

function context() {
  return {
    contextId: ids.context,
    threadId: ids.thread,
    actionId: ids.action,
    correlationId: ids.correlation,
    authority,
    state: "active",
    presentation: "headless",
    policy: {
      profileMode: "isolated",
      allowedOrigins: ["https://example.com"],
      credentialFieldProtection: true,
      maxConcurrentTabs: 1,
      sessionTimeoutMs: 300_000,
    },
    createdAt: now,
  };
}

function observation(overrides: Record<string, unknown> = {}) {
  return {
    contextId: ids.context,
    actionId: ids.action,
    correlationId: ids.correlation,
    authority,
    url: "https://example.com/",
    title: "Example",
    screenshotDataUrl: screenshot,
    revision: 7,
    observedAt: now,
    stale: false,
    ...overrides,
  };
}

function transport(replies: ReadonlyArray<{ readonly status: number; readonly body?: unknown }>) {
  const queued = [...replies];
  const authenticatedFetch = vi.fn(
    async (_input: Parameters<MobileRemoteTransport["authenticatedFetch"]>[0]) => {
      const next = queued.shift() ?? { status: 500 };
      return new Response(next.body === undefined ? "{}" : JSON.stringify(next.body), {
        status: next.status,
        headers: { "content-type": "application/json" },
      });
    },
  );
  return { transport: { hostId: "local", authenticatedFetch }, authenticatedFetch };
}

describe("watching the host's browser from a phone", () => {
  it("shows the picture the host captured, with a handle for acting in it", async () => {
    const { transport: remote, authenticatedFetch } = transport([
      { status: 200, body: { threadId: ids.thread, authority } },
      {
        status: 200,
        body: {
          status: "running",
          threadId: ids.thread,
          context: context(),
          observation: observation(),
          evidence: [],
        },
      },
    ]);

    const view = await loadMobileBrowserSurface({
      transport: remote,
      threadId: ids.thread,
      mode: "code",
    });

    expect(view.status).toBe("showing");
    expect(view.screenshotDataUrl).toBe(screenshot);
    expect(view.action?.observationRevision).toBe(7);
    // The device asks for its own scope first; it never assumes the authority
    // that comes back.
    expect(authenticatedFetch.mock.calls[0]?.[0]).toMatchObject({
      path: "/api/browser/scope",
      method: "POST",
    });
  });

  it("reports whether the page is headless", async () => {
    const answer = (presentation: string) =>
      transport([
        { status: 200, body: { threadId: ids.thread, authority } },
        {
          status: 200,
          body: {
            status: "running",
            threadId: ids.thread,
            context: { ...context(), presentation },
            observation: observation(),
            evidence: [],
          },
        },
      ]).transport;
    for (const presentation of ["headless", "native-live"] as const) {
      const view = await loadMobileBrowserSurface({
        transport: answer(presentation),
        threadId: ids.thread,
        mode: "code",
      });
      expect(view.presentation).toBe(presentation);
    }
  });

  it("reports the surface as unavailable when the host will not let this device watch", async () => {
    const { transport: remote } = transport([{ status: 403 }]);

    expect(
      await loadMobileBrowserSurface({
        transport: remote,
        threadId: ids.thread,
        mode: "code",
      }),
    ).toEqual({ status: "unavailable", stale: true });
  });

  it("says the thread has no browser running rather than waiting forever", async () => {
    const { transport: remote } = transport([
      { status: 200, body: { threadId: ids.thread, authority } },
      { status: 200, body: { status: "ready", threadId: ids.thread, evidence: [] } },
    ]);

    const view = await loadMobileBrowserSurface({
      transport: remote,
      threadId: ids.thread,
      mode: "code",
    });

    expect(view.status).toBe("idle");
    expect(view.action).toBeUndefined();
  });

  it("offers no handle while the host holds no live context", async () => {
    const { transport: remote } = transport([
      { status: 200, body: { threadId: ids.thread, authority } },
      {
        status: 200,
        body: {
          status: "running",
          threadId: ids.thread,
          observation: observation({ screenshotDataUrl: undefined }),
          evidence: [],
        },
      },
    ]);

    const view = await loadMobileBrowserSurface({
      transport: remote,
      threadId: ids.thread,
      mode: "code",
    });

    expect(view.status).toBe("idle");
    expect(view.action).toBeUndefined();
  });
});

describe("landing a tap in the page the host is showing", () => {
  const handle: MobileBrowserActionHandle = {
    actionId: ids.action,
    contextId: ids.context,
    correlationId: ids.correlation,
    authority,
    observationRevision: 7,
  };

  it("sends a normalized point against the picture it drew", async () => {
    const { transport: remote, authenticatedFetch } = transport([
      {
        status: 200,
        body: {
          status: "running",
          threadId: ids.thread,
          context: context(),
          observation: observation({ revision: 8 }),
          evidence: [],
        },
      },
    ]);

    const view = await tapMobileBrowserSurface({
      transport: remote,
      threadId: ids.thread,
      handle,
      point: { x: 0.25, y: 0.5 },
    });

    expect(view.action?.observationRevision).toBe(8);
    const body = authenticatedFetch.mock.calls[0]?.[0]?.body;
    const sent = JSON.parse(typeof body === "string" ? body : "{}") as Record<string, unknown>;
    expect(sent).toMatchObject({
      kind: "click",
      point: { x: 0.25, y: 0.5 },
      expectedObservationRevision: 7,
    });
  });

  it("reports the host's refusal as a refusal, not an empty view", async () => {
    const { transport: remote } = transport([{ status: 403 }]);

    await expect(
      tapMobileBrowserSurface({
        transport: remote,
        threadId: ids.thread,
        handle,
        point: { x: 0.5, y: 0.5 },
      }),
    ).rejects.toMatchObject({ category: "rejected" });
  });

  it("says the page moved on when the host refuses a gesture against a stale picture", async () => {
    const { transport: remote } = transport([{ status: 409 }]);

    await expect(
      tapMobileBrowserSurface({
        transport: remote,
        threadId: ids.thread,
        handle,
        point: { x: 0.5, y: 0.5 },
      }),
    ).rejects.toBeInstanceOf(MobileInboxFailure);
  });
});

describe("a thread's Simulator over a phone's paired session", () => {
  const streamRequest = decodeAppleScreenStreamRequest({
    kind: "apple-screen-stream-request",
    authority,
    threadId: ids.thread,
    checkoutId: "a0000000-0000-4000-8000-000000000001",
    simulatorId: "90000000-0000-4000-8000-000000000001",
  });

  it("sends no window capability and reads the live screen's frames as the host sends them", async () => {
    const calls: Array<Parameters<MobileRemoteTransport["authenticatedFetch"]>[0]> = [];
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const framed = new Uint8Array(4 + jpeg.length);
    new DataView(framed.buffer).setUint32(0, jpeg.length);
    framed.set(jpeg, 4);
    const remote: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async (input) => {
        calls.push(input);
        // Network chunks fall anywhere, so the frame arrives split in two.
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(framed.slice(0, 3));
            controller.enqueue(framed.slice(3));
            controller.close();
          },
        });
        return new Response(body, {
          status: 200,
          headers: {
            "content-type": "application/octet-stream",
            "x-octant-simulator-screen": "1179x2556",
          },
        });
      },
    };

    const watch = await createMobileAppleToolchainClient(remote).watchScreen(streamRequest);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: "POST",
      path: "/api/apple/screen-stream",
      contentType: "application/json",
    });
    expect(calls[0]?.headers?.["x-octant-window-capability"]).toBeUndefined();
    expect(JSON.parse(String(calls[0]?.body))).toEqual(streamRequest);
    if (watch.status !== "watching") throw new Error("expected a live view");
    expect(watch.screen).toEqual({ width: 1179, height: 2556 });
    const frames: Uint8Array[] = [];
    for await (const frame of watch.frames) frames.push(frame);
    expect(frames).toEqual([jpeg]);
  });
});

describe("a saved login from the phone", () => {
  const command = decodeBrowserCredentialCommand({
    kind: "list-browser-credential-candidates",
    contextId: ids.context,
    threadId: ids.thread,
    mode: "work",
  });

  it("asks the host for its own held page over the paired session, with no window capability", async () => {
    const calls: Array<Parameters<MobileRemoteTransport["authenticatedFetch"]>[0]> = [];
    const transport: MobileRemoteTransport = {
      hostId: "00000000-0000-4000-8000-0000000000aa",
      authenticatedFetch: async (request) => {
        calls.push(request);
        return Response.json({
          kind: "browser-credential-candidates",
          topOrigin: "https://login.example",
          candidates: [],
          truncated: false,
        });
      },
    };
    expect(await manageMobileBrowserCredentialUse({ transport, command })).toEqual({
      kind: "browser-credential-candidates",
      topOrigin: "https://login.example",
      candidates: [],
      truncated: false,
    });
    expect(calls).toEqual([
      expect.objectContaining({
        method: "POST",
        path: "/api/browser/credential-use",
        contentType: "application/json",
        body: JSON.stringify(command),
      }),
    ]);
    expect(calls[0]?.headers).toBeUndefined();
  });

  it("says plainly when the host refuses this phone or answers in a shape it cannot read", async () => {
    const answering = (response: Response): MobileRemoteTransport => ({
      hostId: "00000000-0000-4000-8000-0000000000aa",
      authenticatedFetch: async () => response,
    });
    await expect(
      manageMobileBrowserCredentialUse({
        transport: answering(Response.json({ category: "unauthorized" }, { status: 403 })),
        command,
      }),
    ).rejects.toMatchObject({ category: "rejected" });
    await expect(
      manageMobileBrowserCredentialUse({
        transport: answering(
          Response.json({ kind: "browser-credential-candidates", password: "fixture" }),
        ),
        command,
      }),
    ).rejects.toBeInstanceOf(MobileInboxFailure);
  });
});
