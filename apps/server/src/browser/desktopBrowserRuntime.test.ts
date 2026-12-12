import { decodeBrowserPageScriptNativeCommand } from "@octant/contracts/browser-page-script";
import { describe, expect, it, vi } from "vitest";
import { DesktopBrowserRuntime } from "./desktopBrowserRuntime";
import {
  decodePersistentBrowserLeaseBinding,
  decodePersistentBrowserContextCreated,
} from "@octant/contracts/persistent-browser-owner";

const contextId = "60000000-0000-4000-8000-000000000001" as never;
const policy = {
  profileMode: "isolated" as const,
  allowedOrigins: ["https://example.com"],
  credentialFieldProtection: true,
  maxConcurrentTabs: 1,
  sessionTimeoutMs: 300_000,
};

describe("DesktopBrowserRuntime", () => {
  it("releases exact execution receipts on cancellation and removes listeners when native expiry ends them", async () => {
    const binding = decodePersistentBrowserLeaseBinding({
      ownerId: "10000000-0000-4000-8000-000000000001",
      grantId: "10000000-0000-4000-8000-000000000002",
      executionId: "execution",
      threadId: "10000000-0000-4000-8000-000000000004",
      mode: "code",
      projectId: "10000000-0000-4000-8000-000000000005",
      providerId: "provider",
      modelId: "model",
      authorityRevision: "revision",
      profile: { kind: "personal" },
      origins: ["https://example.com"],
      expiresAt: "2026-11-07T20:30:00.000Z",
    });
    const receipt = decodePersistentBrowserContextCreated({
      status: "created",
      ownerId: binding.ownerId,
      leaseId: binding.grantId,
    });
    const paths: string[] = [];
    const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      paths.push(path);
      if (path.endsWith("/create")) {
        expect(JSON.parse(String(init?.body))).toEqual({
          contextId,
          policy: { ...policy, profile: binding.profile },
          binding,
        });
        return Response.json(receipt);
      }
      return Response.json(
        path.endsWith("/gone") ? { contextIds: [contextId] } : { status: "closed" },
      );
    });
    const runtime = new DesktopBrowserRuntime({
      brokerUrl: "http://127.0.0.1:41234/",
      token: "broker-token",
      fetch,
      eventPollIntervalMs: 10,
    });
    const first = new AbortController();
    await runtime.persistentOwner.createContext(
      contextId,
      { ...policy, profile: binding.profile },
      first.signal,
      binding,
    );
    first.abort();
    await vi.waitFor(() =>
      expect(paths.filter((path) => path.endsWith("/release"))).toHaveLength(1),
    );
    const second = new AbortController();
    await runtime.persistentOwner.createContext(
      contextId,
      { ...policy, profile: binding.profile },
      second.signal,
      binding,
    );
    const exited = vi.fn();
    const remove = runtime.onProcessExit(exited);
    try {
      await vi.waitFor(() => expect(exited).toHaveBeenCalledWith([contextId]));
      second.abort();
      expect(paths.filter((path) => path.endsWith("/release"))).toHaveLength(1);
    } finally {
      remove();
      await runtime.closeAll();
    }
  });

  it("cleans a lost execution-create response only with its exact host binding", async () => {
    const binding = decodePersistentBrowserLeaseBinding({
      ownerId: "10000000-0000-4000-8000-000000000001",
      grantId: "10000000-0000-4000-8000-000000000002",
      executionId: "execution",
      threadId: "10000000-0000-4000-8000-000000000004",
      mode: "code",
      projectId: "10000000-0000-4000-8000-000000000005",
      providerId: "provider",
      modelId: "model",
      authorityRevision: "revision",
      profile: { kind: "personal" },
      origins: ["https://example.com"],
      expiresAt: "2026-11-07T20:30:00.000Z",
    });
    const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).endsWith("/create")) throw new Error("Lost reply");
      expect(String(input)).toContain("/v1/persistent-owner/release-context");
      expect(JSON.parse(String(init?.body))).toEqual({ contextId, binding });
      return Response.json({ status: "closed" });
    });
    const runtime = new DesktopBrowserRuntime({
      brokerUrl: "http://127.0.0.1:41234/",
      token: "broker-token",
      fetch,
    });
    expect(
      await runtime.persistentOwner.createContext(
        contextId,
        { ...policy, profile: binding.profile },
        new AbortController().signal,
        binding,
      ),
    ).toEqual({ status: "unavailable" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("sends pinned script source only during preparation and rejects malformed native replies without their contents", async () => {
    const sent: unknown[] = [];
    let malformed = false;
    const runtime = new DesktopBrowserRuntime({
      brokerUrl: "http://127.0.0.1:41234/",
      token: "broker-token",
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init?.body));
        sent.push(body);
        return Response.json(
          malformed
            ? {
                status: "completed",
                effect: "possible",
                valueJson: "private-marker" + "x".repeat(65_537),
              }
            : body.operation === "prepare"
              ? { status: "prepared", planId: contextId }
              : { status: "completed", effect: "possible", valueJson: "42" },
        );
      },
    });
    const base = { contextId, owner: { windowId: contextId, threadId: contextId } };
    const prepare = decodeBrowserPageScriptNativeCommand({
      ...base,
      operation: "prepare",
      source: "42",
      expectedUrl: "https://example.com/",
    });
    const execute = decodeBrowserPageScriptNativeCommand({
      ...base,
      operation: "execute",
      planId: contextId,
    });
    expect((await runtime.runPageScript(prepare, new AbortController().signal)).status).toBe(
      "prepared",
    );
    expect((await runtime.runPageScript(execute, new AbortController().signal)).status).toBe(
      "completed",
    );
    expect(sent).toEqual([prepare, execute]);
    malformed = true;
    const error = await runtime
      .runPageScript(execute, new AbortController().signal)
      .catch((error) => error);
    expect(String(error)).toContain("rejected the page script reply");
    expect(String(error)).not.toContain("private-marker");
  });

  it("sends only scoped form references and the finite deadline to native credential operations", async () => {
    const sent: Array<Readonly<Record<string, unknown>>> = [];
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      sent.push(body);
      return Response.json(
        body.kind === "prepare"
          ? {
              status: "prepared",
              planId: contextId,
              usernameLabel: "Email",
              passwordLabel: "Password",
              submissionOrigin: "https://example.com",
              expiresAt: "2026-11-03T10:03:00.000Z",
            }
          : { status: "authentication-required", effect: "completed" },
      );
    });
    const runtime = new DesktopBrowserRuntime({
      brokerUrl: "http://127.0.0.1:41234/",
      token: "broker-token",
      fetch,
    });
    const owner = { windowId: contextId, threadId: contextId };
    const expiresAt = "2026-11-03T10:03:00.000Z";
    expect(
      await runtime.prepareCredentialFill(contextId, owner, "https://example.com"),
    ).toMatchObject({ status: "prepared" });
    expect(await runtime.submitCredentialFill(contextId, owner, contextId, expiresAt)).toEqual({
      status: "authentication-required",
      effect: "completed",
    });
    expect(sent).toEqual([
      { kind: "prepare", contextId, owner, origin: "https://example.com" },
      { kind: "submit", contextId, owner, planId: contextId, expiresAt },
    ]);
    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:41234/v1/contexts/credential-fill",
      expect.objectContaining({
        headers: expect.objectContaining({ "x-octant-browser-broker-token": "broker-token" }),
      }),
    );
  });

  it("authenticates every loopback broker request and forwards the exact context owner", async () => {
    const fetch = vi.fn(async () => Response.json({ ok: true }));
    const runtime = new DesktopBrowserRuntime({
      brokerUrl: "http://127.0.0.1:41234/",
      token: "broker-token",
      fetch,
    });

    await runtime.createContext(contextId, policy, new AbortController().signal, {
      windowId: "window-a" as never,
      threadId: "10000000-0000-4000-8000-000000000001" as never,
    });

    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:41234/v1/contexts/create",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "content-type": "application/json",
          "x-octant-browser-broker-token": "broker-token",
        }),
      }),
    );
    const request = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(request[1].body))).toMatchObject({
      contextId,
      owner: { windowId: "window-a" },
      policy,
    });
  });

  it("forwards the person-started mark on a navigation", async () => {
    const fetch = vi.fn(async () => Response.json({}));
    const runtime = new DesktopBrowserRuntime({
      brokerUrl: "http://127.0.0.1:41234/",
      token: "broker-token",
      fetch,
    });
    await runtime.act(
      contextId,
      { kind: "navigate", target: "https://example.com/", startedBy: "person" },
      new AbortController().signal,
    );
    const sent = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(sent[1].body)).request).toEqual({
      kind: "navigate",
      target: "https://example.com/",
      startedBy: "person",
    });
  });

  it("forwards mouse button, clickCount, pixelPoint, clear, and multi-select values to the desktop broker", async () => {
    const sentRequests: Array<Record<string, unknown>> = [];
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      sentRequests.push(JSON.parse(String(init?.body)).request as Record<string, unknown>);
      return Response.json({ url: "https://example.com/" });
    });
    const runtime = new DesktopBrowserRuntime({
      brokerUrl: "http://127.0.0.1:41234/",
      token: "broker-token",
      fetch,
    });

    await runtime.act(
      contextId,
      { kind: "click", pixelPoint: { x: 120, y: 240 }, button: "right", clickCount: 2 },
      new AbortController().signal,
    );
    await runtime.act(
      contextId,
      { kind: "type", target: "#notes", value: " appended", clear: false },
      new AbortController().signal,
    );
    await runtime.act(
      contextId,
      { kind: "select", target: "#tags", values: ["alpha", "beta"] },
      new AbortController().signal,
    );

    expect(sentRequests).toEqual([
      { kind: "click", pixelPoint: { x: 120, y: 240 }, button: "right", clickCount: 2 },
      { kind: "type", target: "#notes", value: " appended", clear: false },
      { kind: "select", target: "#tags", values: ["alpha", "beta"] },
    ]);
  });

  it("forwards the hold flag and claims or discards a held download by id", async () => {
    const fetch = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith("download-claim")
        ? Response.json({ path: "/tmp/octant-browser-downloads-1/desktop/d-x/file" })
        : Response.json({ ok: true }),
    );
    const runtime = new DesktopBrowserRuntime({
      brokerUrl: "http://127.0.0.1:41234/",
      token: "broker-token",
      fetch,
    });
    await runtime.act(
      contextId,
      { kind: "click", target: "#get", downloads: "hold" },
      new AbortController().signal,
    );
    const sent = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(sent[1].body)).request).toMatchObject({ downloads: "hold" });
    await expect(runtime.claimDownload(contextId, "d1")).resolves.toBe(
      "/tmp/octant-browser-downloads-1/desktop/d-x/file",
    );
    await runtime.discardDownload(contextId, "d1");
    expect(fetch.mock.calls.map((call) => String(call[0]))).toEqual([
      "http://127.0.0.1:41234/v1/contexts/act",
      "http://127.0.0.1:41234/v1/contexts/download-claim",
      "http://127.0.0.1:41234/v1/contexts/download-discard",
    ]);
  });

  it("fails closed when the desktop broker is unavailable", async () => {
    const runtime = new DesktopBrowserRuntime({
      brokerUrl: "http://127.0.0.1:41234/",
      token: "broker-token",
      fetch: vi.fn(async () => new Response(null, { status: 503 })),
    });

    await expect(runtime.available()).resolves.toBe(false);
    await expect(
      runtime.createContext(contextId, policy, new AbortController().signal, {
        windowId: "window-a" as never,
        threadId: "10000000-0000-4000-8000-000000000001" as never,
      }),
    ).rejects.toThrow("desktop Browser broker");
  });

  it("surfaces the broker's refused redirect target as a typed navigation block", async () => {
    const runtime = new DesktopBrowserRuntime({
      brokerUrl: "http://127.0.0.1:41234/",
      token: "broker-token",
      fetch: vi.fn(async () =>
        Response.json(
          { error: "navigation-blocked", url: "https://www.example.com/" },
          { status: 422 },
        ),
      ),
    });

    await expect(
      runtime.act(
        contextId,
        { kind: "navigate", target: "https://example.com/" } as never,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({
      name: "BrowserNavigationBlockedError",
      url: "https://www.example.com/",
    });
  });

  it("reports a ref whose element changed as stale rather than as a broker failure", async () => {
    const runtime = new DesktopBrowserRuntime({
      brokerUrl: "http://127.0.0.1:41234/",
      token: "broker-token",
      fetch: vi.fn(async () => Response.json({ error: "target-stale" }, { status: 422 })),
    });

    await expect(
      runtime.act(
        contextId,
        {
          kind: "click",
          target: "#save",
          expected: { role: "button", name: "Save", url: "https://example.com/" },
        },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ name: "BrowserTargetStaleError" });
  });

  it("reports a page the desktop Browser cannot record as that refusal, not a broker failure", async () => {
    const runtime = new DesktopBrowserRuntime({
      brokerUrl: "http://127.0.0.1:41234/",
      token: "broker-token",
      fetch: vi.fn(async () => Response.json({ error: "recording-unavailable" }, { status: 422 })),
    });
    await expect(
      runtime.act(contextId, { kind: "record-start" }, new AbortController().signal),
    ).rejects.toMatchObject({ name: "BrowserRecordingUnavailableError" });
  });

  it("reports a timed-out wait with the conditions that never held", async () => {
    const runtime = new DesktopBrowserRuntime({
      brokerUrl: "http://127.0.0.1:41234/",
      token: "broker-token",
      fetch: vi.fn(async () =>
        Response.json(
          { error: "wait-timed-out", message: "The wait timed out after 300 ms. Not met: x." },
          { status: 422 },
        ),
      ),
    });

    await expect(
      runtime.act(contextId, { kind: "wait", target: "#x" }, new AbortController().signal),
    ).rejects.toMatchObject({
      name: "BrowserWaitTimedOutError",
      message: "The wait timed out after 300 ms. Not met: x.",
    });
  });

  it("reports only native contexts whose renderer process disappeared", async () => {
    vi.useFakeTimers();
    try {
      const fetch = vi.fn(async (input: string | URL | Request) =>
        Response.json(
          String(input).endsWith("/v1/contexts/gone") ? { contextIds: [contextId] } : { ok: true },
        ),
      );
      const runtime = new DesktopBrowserRuntime({
        brokerUrl: "http://127.0.0.1:41234/",
        token: "broker-token",
        fetch,
        eventPollIntervalMs: 10,
      });
      const exited = vi.fn();
      const remove = runtime.onProcessExit(exited);

      await vi.advanceTimersByTimeAsync(10);

      expect(exited).toHaveBeenCalledWith([contextId]);
      remove();
    } finally {
      vi.useRealTimers();
    }
  });

  it("tells the service which pages the person typed or clicked in, and stops asking with no listener", async () => {
    vi.useFakeTimers();
    try {
      const fetch = vi.fn(async (input: string | URL | Request) =>
        Response.json(
          String(input).endsWith("/v1/contexts/person-input")
            ? { contextIds: [contextId, "not-a-context"] }
            : { ok: true },
        ),
      );
      const runtime = new DesktopBrowserRuntime({
        brokerUrl: "http://127.0.0.1:41234/",
        token: "broker-token",
        fetch,
        eventPollIntervalMs: 10,
      });
      const typed = vi.fn();
      const remove = runtime.onPersonInput(typed);

      await vi.advanceTimersByTimeAsync(10);

      expect(typed).toHaveBeenCalledExactlyOnceWith(contextId);
      remove();
      fetch.mockClear();
      await vi.advanceTimersByTimeAsync(50);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  describe("profile stores", () => {
    const cookie = {
      domain: ".example.com",
      hostOnly: false,
      name: "sid",
      value: "SENTINEL-cookie-value-7f3a9c",
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "lax" as const,
    };

    it("sends a cookie batch to the authenticated loopback broker and reads back counts", async () => {
      const fetch = vi.fn(async () => Response.json({ imported: 1, skipped: 0 }));
      const runtime = new DesktopBrowserRuntime({
        brokerUrl: "http://127.0.0.1:41234/",
        token: "broker-token",
        fetch,
      });

      const result = await runtime.profiles.importCookies({ kind: "personal" }, [cookie]);

      expect(result).toEqual({ imported: 1, skipped: 0 });
      const call = fetch.mock.calls[0] as unknown as [string, RequestInit];
      expect(call[0]).toBe("http://127.0.0.1:41234/v1/profiles/import-cookies");
      expect(JSON.parse(String(call[1].body))).toEqual({
        profile: { kind: "personal" },
        cookies: [cookie],
      });
    });

    it("fails with a fixed sentence that carries no cookie when the broker refuses or answers oddly", async () => {
      for (const respond of [
        () => new Response(JSON.stringify({ echoed: cookie.value }), { status: 400 }),
        () => Response.json({ imported: "many" }),
      ]) {
        const runtime = new DesktopBrowserRuntime({
          brokerUrl: "http://127.0.0.1:41234/",
          token: "broker-token",
          fetch: vi.fn(async () => respond()),
        });

        const failure = await runtime.profiles.importCookies({ kind: "personal" }, [cookie]).then(
          () => undefined,
          (error: unknown) => error,
        );

        expect(String(failure)).toContain("rejected the request");
        expect(String(failure)).not.toContain(cookie.value);
      }
    });

    it("queries Safari cookie access and imports Safari cookies through the desktop broker", async () => {
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(Response.json({ status: "full-disk-access-required" }))
        .mockResolvedValueOnce(Response.json({ status: "imported", imported: 3, skipped: 1 }));
      const runtime = new DesktopBrowserRuntime({
        brokerUrl: "http://127.0.0.1:41234/",
        token: "broker-token",
        fetch,
      });

      expect(await runtime.profiles.safariCookieAccess?.()).toBe("full-disk-access-required");
      expect(
        await runtime.profiles.importSafariCookies?.({ kind: "personal" }, "github.com"),
      ).toEqual({ status: "imported", imported: 3, skipped: 1 });
      const secondCall = fetch.mock.calls[1] as unknown as [string, RequestInit];
      expect(secondCall[0]).toBe("http://127.0.0.1:41234/v1/profiles/import-safari-cookies");
      expect(JSON.parse(String(secondCall[1].body))).toEqual({
        profile: { kind: "personal" },
        site: "github.com",
      });
    });
  });
});
