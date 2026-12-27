import { CONNECTOR_APP_CALL_PAYLOAD_MAX_BYTES } from "@octant/contracts/connector-apps";
import { describe, expect, it, vi } from "vitest";
import {
  HELD_STREAM_MEDIA_TYPE,
  REMOTE_SERVER_PROXY_RELAYED,
  REMOTE_SERVER_PROXY_RELAYED_HEADER,
  SPEECH_SYNTHESIS_MAX_AUDIO_BYTES,
} from "@octant/contracts";
import { REPOSITORY_BOOTSTRAP_LAND_FILES_MAX_BODY_BYTES } from "@octant/contracts/repository-bootstrap";
import { AGENT_SIGN_IN_PAGE_POLICY } from "./agentAccess/agentSignInPage";
import { classifyProductAction } from "./authenticatedProductRoutes";
import { HUB_LINK_HEADER } from "./hub/hubLink";
import {
  createRemoteRouteHandler,
  createRemoteRoutePolicy,
  HUB_HANDBACK_MAX_BODY_BYTES,
  HUB_WAKE_COPY_MAX_BODY_BYTES,
  listDefaultRemoteAuthenticatedRoutes,
  type RemoteRouteDefinition,
  type RemoteRouteResponse,
} from "./remoteRoutePolicy";

const origin = "https://octant.example:8443";
const authority = "octant.example:8443";

function request(path: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers);
  if (!headers.has("host")) headers.set("host", authority);
  return new Request(`${origin}${path}`, { ...init, headers });
}

function policy(overrides: Partial<Parameters<typeof createRemoteRoutePolicy>[0]> = {}) {
  return createRemoteRoutePolicy({
    origin,
    maxBodyBytes: 16,
    maxResponseBytes: 32,
    maxConcurrentRequests: 2,
    ...overrides,
  });
}

function handler(overrides: Partial<Parameters<typeof createRemoteRouteHandler>[0]> = {}) {
  const webAssets = vi.fn(async () => Response.json({ asset: true }));
  const preAuth = vi.fn(async () => Response.json({ hello: true }));
  const authenticatedProduct = vi.fn(async () => Response.json({ product: true }));
  const route = createRemoteRouteHandler({
    policy: policy(),
    webAssets,
    preAuth,
    authenticatedProduct,
    ...overrides,
  });
  return { route, webAssets, preAuth, authenticatedProduct };
}

describe("remote route policy", () => {
  it("forwards the bounded agent mention read outside the restricted device catalogue", () => {
    const path = "/api/thread-mentions/agents";
    const read = { method: "POST", headers: { "content-type": "application/json" } };
    const remote = createRemoteRoutePolicy({ origin });
    expect(remote.inspect(request(path, read))).toMatchObject({
      kind: "allow",
      surface: "authenticated-product",
      maxBodyBytes: 16 * 1_024,
      maxResponseBytes: 1_048_576,
    });
    expect(classifyProductAction(request(path, read))).toBeUndefined();
    for (const denied of [
      request(path),
      request(path + "?member=local", read),
      request(path, { method: "POST", headers: { "content-type": "text/plain" }, body: "wrong" }),
      request("/api/thread-mentions/commands", read),
    ])
      expect(remote.inspect(denied).kind).toBe("reject");
  });

  it("forwards goals, loops and Side Chat by exact path, outside the restricted catalogue", () => {
    const remote = createRemoteRoutePolicy({ origin });
    const write = { method: "POST", headers: { "content-type": "application/json" } };
    for (const [path, init, maxBodyBytes] of [
      ["/api/goals?threadId=1", {}, undefined],
      ["/api/goal-loops?threadId=1", {}, undefined],
      ["/api/goals/commands", write, 64 * 1_024],
      ["/api/goal-loops/commands", write, 16 * 1_024],
      ["/api/side-chats/commands", write, 4 * 1_024],
    ] as const) {
      expect(remote.inspect(request(path, init))).toMatchObject({
        kind: "allow",
        surface: "authenticated-product",
        ...(maxBodyBytes === undefined ? {} : { maxBodyBytes }),
      });
      expect(classifyProductAction(request(path, init))).toBeUndefined();
    }
    for (const denied of [
      request("/api/goals", write),
      request("/api/goals/commands"),
      request("/api/goals/other"),
      request("/api/goal-loops", write),
      request("/api/side-chats", write),
      request("/api/side-chats/commands"),
      request("/api/side-chats/commands?threadId=1", write),
    ])
      expect(remote.inspect(denied).kind).toBe("reject");
  });

  it("forwards only the signed forge account read outside the restricted action catalogue", () => {
    const path = "/api/code/forge-accounts";
    const remote = createRemoteRoutePolicy({ origin });
    expect(remote.inspect(request(path))).toMatchObject({
      kind: "allow",
      surface: "authenticated-product",
      maxResponseBytes: 64 * 1_024,
    });
    expect(classifyProductAction(request(path))).toBeUndefined();
    for (const denied of [
      request(path, { method: "POST" }),
      request(path, { method: "HEAD" }),
      request(path + "?host=gitlab.example"),
      request(path, { headers: { origin: "https://elsewhere.example" } }),
    ])
      expect(remote.inspect(denied).kind).toBe("reject");
  });

  it("forwards the person's issue answers outside the restricted action catalogue", () => {
    const remote = createRemoteRoutePolicy({ origin });
    const post = { method: "POST", headers: { "content-type": "application/json" } };
    for (const [path, maxBodyBytes, maxResponseBytes] of [
      ["/api/issues/action-context", 4_096, 256 * 1_024],
      ["/api/issues/actions", 40 * 1_024, 4_096],
    ] as const) {
      expect(remote.inspect(request(path, post))).toMatchObject({
        kind: "allow",
        surface: "authenticated-product",
        maxBodyBytes,
        maxResponseBytes,
      });
      expect(classifyProductAction(request(path, post))).toBeUndefined();
      for (const denied of [
        request(path),
        request(path + "?owner=acme", post),
        request(path + "/1", post),
        request(path, { method: "POST", headers: { "content-type": "text/plain" }, body: "x" }),
        request(path, {
          ...post,
          headers: { ...post.headers, origin: "https://elsewhere.example" },
        }),
      ])
        expect(remote.inspect(denied).kind).toBe("reject");
    }
    expect(remote.inspect(request("/api/issues", post)).kind).toBe("reject");
  });

  it("forwards only the next-message read and keeps follow-up cards and lineage local", () => {
    const threadId = "00000000-0000-4000-8000-000000000001";
    const path = `/api/thread-next-messages?mode=chat&threadId=${threadId}`;
    const remote = policy();
    expect(remote.inspect(request(path))).toMatchObject({
      kind: "allow",
      surface: "authenticated-product",
    });
    expect(classifyProductAction(request(path))).toBe("project.overview.read");
    expect(classifyProductAction(request(path, { method: "POST" }))).toBeUndefined();
    for (const denied of [
      request(path, { method: "POST" }),
      request("/api/thread-next-messages/lineage"),
      request("/api/follow-up-suggestions/lineage"),
      request(`/api/follow-up-suggestions/${threadId}`),
      request(`/api/follow-up-suggestions/${threadId}/activate`, { method: "POST" }),
    ]) {
      expect(remote.inspect(denied).kind).toBe("reject");
    }
  });

  it("admits paired image-result reads without admitting image job changes or the library controls", () => {
    const remote = createRemoteRoutePolicy({ origin });
    for (const path of [
      "/api/image/jobs?threadKind=chat-thread",
      "/api/image/thread-artifact?offset=0",
    ]) {
      expect(remote.inspect(request(path))).toMatchObject({
        kind: "allow",
        surface: "authenticated-product",
      });
      expect(remote.inspect(request(path, { method: "POST" }))).toMatchObject({ kind: "reject" });
    }
    expect(remote.inspect(request("/api/image/profiles"))).toMatchObject({ kind: "reject" });
  });
  it("admits a paired read of an attachment's picture in each mode, and no removal through it", () => {
    const remote = createRemoteRoutePolicy({ origin });
    for (const path of [
      "/api/chat/attachments/00000000-0000-4000-8000-000000000001/picture?size=small",
      "/api/work/attachments/picture?thread=t&attachment=a&size=small",
      "/api/code/attachments/picture?thread=t&attachment=a&size=large",
      "/api/work/attachments/file?thread=t&attachment=a&byteLength=1&digest=d",
    ]) {
      expect(remote.inspect(request(path))).toMatchObject({
        kind: "allow",
        surface: "authenticated-product",
      });
      expect(remote.inspect(request(path, { method: "DELETE" }))).toMatchObject({
        kind: "reject",
      });
    }
  });
  it("accepts canonical HTTPS default port 443 while rejecting wrong authority", () => {
    const defaultOrigin = "https://octant.example";
    const requestFor = (url: string, host: string, requestOrigin: string) =>
      new Request(url, {
        headers: {
          host,
          origin: requestOrigin,
          "sec-fetch-site": "same-origin",
        },
      });

    expect(() => createRemoteRoutePolicy({ origin: defaultOrigin })).not.toThrow();
    expect(() => createRemoteRoutePolicy({ origin: "https://octant.example:443" })).not.toThrow();
    expect(() => createRemoteRoutePolicy({ origin: "http://octant.example:443" })).toThrow();
    expect(() => createRemoteRoutePolicy({ origin: "https://octant.example/route" })).toThrow();

    const policyFor443 = createRemoteRoutePolicy({ origin: defaultOrigin });
    expect(
      policyFor443.inspect(
        requestFor("https://octant.example/health", "octant.example", defaultOrigin),
      ),
    ).toMatchObject({ kind: "allow", surface: "pre-auth" });
    expect(
      policyFor443.inspect(
        requestFor("https://octant.example:443/health", "octant.example", defaultOrigin),
      ),
    ).toMatchObject({ kind: "allow", surface: "pre-auth" });
    expect(
      policyFor443.inspect(
        requestFor("https://octant.example:8443/health", "octant.example:8443", defaultOrigin),
      ),
    ).toMatchObject({ kind: "reject" });
    expect(
      policyFor443.inspect(
        requestFor("https://octant.example/health", "octant.example:8443", defaultOrigin),
      ),
    ).toMatchObject({ kind: "reject" });
  });

  it("dispatches only the bounded web, pre-auth, and authenticated product surfaces", async () => {
    const fixture = handler();

    const assetResponse = await fixture.route(request("/"));
    const healthResponse = await fixture.route(request("/health"));
    expect(assetResponse.status).toBe(200);
    expect(healthResponse.status).toBe(200);
    await assetResponse.arrayBuffer();
    await healthResponse.arrayBuffer();
    const productResponse = await fixture.route(
      request("/api/chat/bootstrap", {
        headers: { origin, "sec-fetch-site": "same-origin" },
      }),
    );
    expect(productResponse.status).toBe(200);
    await productResponse.arrayBuffer();
    expect(fixture.webAssets).toHaveBeenCalledOnce();
    expect(fixture.preAuth).toHaveBeenCalledOnce();
    expect(fixture.authenticatedProduct).toHaveBeenCalledOnce();
  });

  it("refuses framing of the served document through a response header", async () => {
    // User agents ignore `frame-ancestors` in a `meta` element, so the header
    // is the only thing that actually refuses the frame. Web assets are the
    // surface that serves that document, and the other header cases here cover
    // a preflight and a product route instead.
    const fixture = handler();

    const response = await fixture.route(request("/"));

    expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(fixture.webAssets).toHaveBeenCalledOnce();
    await response.arrayBuffer();
  });

  it("lets the served document connect to each roster member's web origin and nothing else new", async () => {
    let roster: readonly string[] = [];
    const fixture = handler({ policy: policy({ spokeWebOrigins: () => roster }) });

    const bare = await fixture.route(request("/"));
    expect(bare.headers.get("content-security-policy")).toBe(
      `default-src 'self'; img-src 'self' data: blob:; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; media-src 'self' blob:; frame-src ${origin}/api/canvas/design-page`,
    );
    await bare.arrayBuffer();

    roster = ["https://mac.tail1.ts.net", "https://studio.tail1.ts.net:8443"];
    const named = await fixture.route(request("/"));
    expect(named.headers.get("content-security-policy")).toBe(
      `default-src 'self'; img-src 'self' data: blob:; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; media-src 'self' blob:; connect-src 'self' https://mac.tail1.ts.net https://studio.tail1.ts.net:8443; frame-src ${origin}/api/canvas/design-page`,
    );
    await named.arrayBuffer();
  });

  it("frames only a running design's page, which a frame loads by its ticket under the page's own policy", async () => {
    const page = `/api/canvas/design-page?ticket=${"a".repeat(43)}`;
    const preAuth = vi.fn(async () => new Response("<p>page</p>"));
    const fixture = handler({ policy: policy({ maxResponseBytes: 1024 }), preAuth });

    const document = await fixture.route(request("/"));
    const appPolicy = document.headers.get("content-security-policy") ?? "";
    expect(appPolicy).toContain("frame-ancestors 'none'");
    expect(appPolicy).toContain(`frame-src ${origin}/api/canvas/design-page`);
    await document.arrayBuffer();

    // A frame's navigation sends no Origin and none of our headers.
    const served = await fixture.route(
      request(page, { headers: { "sec-fetch-site": "same-origin", "sec-fetch-dest": "iframe" } }),
    );
    expect(served.status).toBe(200);
    expect(preAuth).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: "canvas-design-page" }),
      undefined,
    );
    expect(served.headers.get("content-security-policy")).toBe(
      "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'",
    );
    expect(served.headers.get("referrer-policy")).toBe("no-referrer");
    await served.arrayBuffer();

    // Another site cannot load it, and nothing but a GET reaches it.
    expect(
      (await fixture.route(request(page, { headers: { "sec-fetch-site": "cross-site" } }))).status,
    ).toBe(403);
    expect(
      (
        await fixture.route(
          request(page, { method: "POST", headers: { origin, "content-type": "text/plain" } }),
        )
      ).status,
    ).toBe(405);
    expect(preAuth).toHaveBeenCalledOnce();
  });

  it("hands an app's sign-in to the agent-access handler and keeps only a policy its page writes", async () => {
    const pagePolicy = `${AGENT_SIGN_IN_PAGE_POLICY} http://127.0.0.1:53682`;
    const preAuth = vi.fn(
      async () =>
        new Response("<p>sign in</p>", { headers: { "content-security-policy": pagePolicy } }),
    );
    const fixture = handler({ policy: policy({ maxResponseBytes: 1024 }), preAuth });
    const page = await fixture.route(
      request("/oauth/agent-access/authorize?client_id=c&state=s", {
        headers: { "sec-fetch-site": "none" },
      }),
    );
    expect(page.status).toBe(200);
    expect(page.headers.get("content-security-policy")).toBe(pagePolicy);
    await page.arrayBuffer();
    expect(preAuth).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ id: "agent-oauth-authorize" }),
      undefined,
    );

    // A policy the page did not write is replaced by the page's own base policy.
    preAuth.mockImplementationOnce(
      async () =>
        new Response("<p>sign in</p>", {
          headers: { "content-security-policy": "default-src *" },
        }),
    );
    const widened = await fixture.route(request("/oauth/agent-access/authorize?client_id=c"));
    expect(widened.headers.get("content-security-policy")).toBe(AGENT_SIGN_IN_PAGE_POLICY);
    await widened.arrayBuffer();

    for (const path of [
      "/.well-known/oauth-protected-resource/api/agent-access/mcp",
      "/.well-known/oauth-authorization-server",
    ]) {
      const metadata = await fixture.route(request(path));
      expect(metadata.status).toBe(200);
      await metadata.arrayBuffer();
      expect((await fixture.route(request(`${path}?x=1`))).status).toBe(404);
    }
    const tokenWithQuery = await fixture.route(
      request("/oauth/agent-access/token?code=leaked", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "grant_type=authorization_code",
      }),
    );
    expect(tokenWithQuery.status).toBe(404);
    expect(preAuth).toHaveBeenCalledTimes(4);
  });

  it("admits bounded Code prompt evidence uploads to the authenticated product surface", async () => {
    const fixture = handler();
    const response = await fixture.route(
      request("/api/code/evidence", {
        method: "PUT",
        headers: {
          origin,
          "sec-fetch-site": "same-origin",
          "content-type": "text/plain; charset=utf-8",
          "x-octant-code-thread-id": "60000000-0000-4000-8000-000000000001",
        },
        body: "Start Code",
      }),
    );

    expect(response.status).toBe(200);
    expect(fixture.authenticatedProduct).toHaveBeenCalledOnce();
  });

  it("admits bounded Automation Center reads and commands to the product surface", async () => {
    const fixture = handler();
    const list = await fixture.route(
      request("/api/automations/list?mode=all", {
        headers: { origin, "sec-fetch-site": "same-origin" },
      }),
    );
    const command = await fixture.route(
      request("/api/automations/commands", {
        method: "POST",
        headers: {
          origin,
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
        },
        body: "{}",
      }),
    );
    const deleted = await fixture.route(
      request("/api/automations/commands", {
        method: "DELETE",
        headers: { origin, "sec-fetch-site": "same-origin" },
      }),
    );

    expect(list.status).toBe(200);
    expect(command.status).toBe(200);
    // Non-catalogued methods are rejected before reaching product dispatch.
    expect(deleted.status).toBe(405);
    expect(fixture.authenticatedProduct).toHaveBeenCalledTimes(2);
  });

  it("admits only the bounded GitHub authentication routes to the remote product surface", async () => {
    const fixture = handler();
    const snapshot = await fixture.route(
      request("/api/github/authentication", {
        headers: { origin, "sec-fetch-site": "same-origin" },
      }),
    );
    const command = await fixture.route(
      request("/api/github/authentication/commands", {
        method: "POST",
        headers: {
          origin,
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
        },
        body: "{}",
      }),
    );
    const mutation = await fixture.route(
      request("/api/github/authentication", {
        method: "POST",
        headers: {
          origin,
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
        },
        body: "{}",
      }),
    );
    const unknown = await fixture.route(
      request("/api/github/anything-else", {
        headers: { origin, "sec-fetch-site": "same-origin" },
      }),
    );

    expect(snapshot.status).toBe(200);
    expect(command.status).toBe(200);
    expect(mutation.status).toBe(405);
    expect(unknown.status).toBe(404);
    expect(fixture.authenticatedProduct).toHaveBeenCalledTimes(2);
  });

  it("keeps Settings › GitLab off the remote product surface", async () => {
    const fixture = handler();
    const read = await fixture.route(
      request("/api/gitlab/connection", { headers: { origin, "sec-fetch-site": "same-origin" } }),
    );
    const check = await fixture.route(
      request("/api/gitlab/connection/check", {
        method: "POST",
        headers: { origin, "sec-fetch-site": "same-origin" },
      }),
    );

    expect(read.status).toBe(404);
    expect(check.status).toBe(404);
    expect(fixture.authenticatedProduct).not.toHaveBeenCalled();
  });

  it("keeps development bootstrap, desktop, and unknown API routes before product dispatch", async () => {
    const fixture = handler();

    for (const path of [
      "/api/shell/local-session",
      "/api/shell/launch-session",
      "/api/desktop/launch-sessions",
      "/api/desktop/window-authorities",
      // The host's whole export is bulk data with no bound for a remote
      // caller, so it alone of host control stays on the host.
      "/api/host-control/export",
      "/api/secret-stores/settings",
      "/api/secret-stores/commands",
      // Background stays with a window here.
      "/api/agent-runs/observed/background",
      "/api/missing",
    ]) {
      expect((await fixture.route(request(path, { method: "POST" }))).status).toBe(404);
    }

    expect(fixture.webAssets).not.toHaveBeenCalled();
    expect(fixture.preAuth).not.toHaveBeenCalled();
    expect(fixture.authenticatedProduct).not.toHaveBeenCalled();
  });

  it("forwards person-paired routes for servers, notifications, artifacts, tool records, tooling, sessions, subagents, and replica sync with no remote action for other devices", async () => {
    const cases: ReadonlyArray<{ readonly path: string; readonly method: string }> = [
      { path: "/api/shield/servers?projectId=p1", method: "GET" },
      { path: "/api/shield/servers", method: "POST" },
      { path: "/api/automation-notifications", method: "PUT" },
      { path: "/api/artifacts/tag", method: "POST" },
      { path: "/api/artifacts/claude-snapshot", method: "POST" },
      { path: "/api/artifacts/claude-copy", method: "POST" },
      { path: "/api/artifacts/mirror", method: "POST" },
      { path: "/api/artifacts/synced", method: "POST" },
      { path: "/api/threads/tool-call-records", method: "POST" },
      { path: "/api/provider-tooling/list", method: "POST" },
      { path: "/api/mcp-plan-read-only", method: "GET" },
      { path: "/api/mcp-plan-read-only/commands", method: "POST" },
      { path: "/api/code-live-tasks?threadId=t1", method: "GET" },
      { path: "/api/code-thread-waits?threadId=t1", method: "GET" },
      { path: "/api/code-thread-waits/stop", method: "POST" },
      { path: "/api/thread-waits?mode=work&threadId=t1", method: "GET" },
      { path: "/api/thread-waits/commands", method: "POST" },
      { path: "/api/work-live-tasks?threadId=t1", method: "GET" },
      { path: "/api/code-native-sessions/import", method: "POST" },
      { path: "/api/agent-runs/parent-summary?parentThreadId=t1", method: "GET" },
      { path: "/api/agent-runs/cancel", method: "POST" },
      { path: "/api/agent-runs/observed/stop", method: "POST" },
      { path: "/api/agent-runs/steer", method: "POST" },
      { path: "/api/agent-runs/observed/message", method: "POST" },
      { path: "/api/replica-store/settings", method: "GET" },
      { path: "/api/replica-store/commands", method: "POST" },
      { path: "/api/replica-membership/state", method: "GET" },
      { path: "/api/replica-membership/commands", method: "POST" },
    ];
    for (const entry of cases) {
      const fixture = handler();
      const req = request(entry.path, {
        method: entry.method,
        ...(entry.method === "GET"
          ? {}
          : {
              headers: {
                origin,
                "sec-fetch-site": "same-origin",
                "content-type": "application/json",
              },
              body: "{}",
            }),
      });
      expect((await fixture.route(req)).status).toBe(200);
      expect(classifyProductAction(req)).toBeUndefined();
    }
  });

  it("forwards provider administration, sign-in and scan choices while keeping the native picker and direct probes local", async () => {
    const fixture = handler();
    const bootstrap = await fixture.route(request("/api/providers/bootstrap"));
    const bootstrapMutation = await fixture.route(
      request("/api/providers/bootstrap", {
        method: "POST",
        headers: {
          origin,
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
        },
        body: "{}",
      }),
    );
    await bootstrapMutation.arrayBuffer();
    const forwarded: Response[] = [];
    for (const path of [
      "/api/providers/commands",
      "/api/providers/oauth",
      "/api/providers/thread-native-setup",
      "/api/providers/discovery/use-scanned-binary",
    ]) {
      const response = await fixture.route(
        request(path, {
          method: "POST",
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            "content-type": "application/json",
          },
          body: "{}",
        }),
      );
      await response.arrayBuffer();
      forwarded.push(response);
    }
    const blocked: Response[] = [];
    for (const path of [
      "/api/providers/discovery/locate-binary",
      "/api/providers/discovery/binary-receipts",
      "/api/providers/instance-1/packaged-smoke-turn",
      "/api/providers/instance-1/probe",
      "/api/providers/bootstrap?windowId=forbidden",
    ]) {
      const response = await fixture.route(
        request(path, {
          method: "POST",
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            "content-type": "application/json",
          },
          body: "{}",
        }),
      );
      await response.arrayBuffer();
      blocked.push(response);
    }

    expect(bootstrap.status).toBe(200);
    await bootstrap.arrayBuffer();
    expect(bootstrapMutation.status).toBe(405);
    expect(forwarded.map((response) => response.status)).toEqual([200, 200, 200, 200]);
    expect(blocked.map((response) => response.status)).toEqual([404, 404, 404, 404, 404]);
    expect(fixture.authenticatedProduct).toHaveBeenCalledTimes(5);
  });

  it("forwards your instructions for a device the host's person paired, and names no catalogued action for any other device", async () => {
    const fixture = handler();
    const read = await fixture.route(request("/api/octant-instructions"));
    await read.arrayBuffer();
    const post = await fixture.route(
      request("/api/octant-instructions/commands", {
        method: "POST",
        headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" },
        body: "{}",
      }),
    );
    await post.arrayBuffer();

    expect(read.status).toBe(200);
    expect(post.status).toBe(200);
    expect(fixture.authenticatedProduct).toHaveBeenCalledTimes(2);
    expect(
      classifyProductAction(
        new Request(`${origin}/api/octant-instructions/commands`, { method: "POST" }),
      ),
    ).toBeUndefined();
    expect(classifyProductAction(new Request(`${origin}/api/octant-instructions`))).toBeUndefined();
  });

  it("forwards Safe networks for a device the host's person paired, and names no catalogued action for any other device", async () => {
    const fixture = handler();
    const read = await fixture.route(request("/api/access/safe-networks?projectId=p"));
    await read.arrayBuffer();
    const post = await fixture.route(
      request("/api/access/safe-networks", {
        method: "POST",
        headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" },
        body: "{}",
      }),
    );
    await post.arrayBuffer();
    expect(read.status).toBe(200);
    expect(post.status).toBe(200);
    expect(fixture.authenticatedProduct).toHaveBeenCalledTimes(2);
    expect(
      classifyProductAction(new Request(`${origin}/api/access/safe-networks`, { method: "POST" })),
    ).toBeUndefined();
  });

  it("forwards playbook reads and commands for a device the host's person paired, and names no catalogued action for any other device", async () => {
    const fixture = handler();
    const read = await fixture.route(request("/api/playbooks?threadId=t"));
    await read.arrayBuffer();
    const limits = await fixture.route(request("/api/playbooks/limits"));
    await limits.arrayBuffer();
    const post = await fixture.route(
      request("/api/playbooks/commands", {
        method: "POST",
        headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" },
        body: "{}",
      }),
    );
    await post.arrayBuffer();
    expect([read.status, limits.status, post.status]).toEqual([200, 200, 200]);
    expect(fixture.authenticatedProduct).toHaveBeenCalledTimes(3);
    expect(
      classifyProductAction(new Request(`${origin}/api/playbooks/commands`, { method: "POST" })),
    ).toBeUndefined();
  });

  it("forwards agent grant commands for a device the host's person paired, and names no catalogued action for any other device", async () => {
    const fixture = handler();
    const post = await fixture.route(
      request("/api/agent-grants/commands", {
        method: "POST",
        headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" },
        body: "{}",
      }),
    );
    await post.arrayBuffer();
    expect(post.status).toBe(200);
    expect(fixture.authenticatedProduct).toHaveBeenCalledTimes(1);
    expect(
      classifyProductAction(new Request(`${origin}/api/agent-grants/commands`, { method: "POST" })),
    ).toBeUndefined();
  });

  it("forwards a pending app sign-in to paired devices, cataloguing reading and denying it but not approving it", async () => {
    const fixture = handler();
    for (const action of ["read", "deny", "approve"]) {
      const post = await fixture.route(
        request(`/api/agent-grants/sign-in-requests/${action}`, {
          method: "POST",
          headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" },
          body: "{}",
        }),
      );
      await post.arrayBuffer();
      expect(post.status).toBe(200);
    }
    expect(fixture.authenticatedProduct).toHaveBeenCalledTimes(3);
    const classify = (action: string) =>
      classifyProductAction(
        new Request(`${origin}/api/agent-grants/sign-in-requests/${action}`, { method: "POST" }),
      );
    expect([classify("read"), classify("deny"), classify("approve")]).toEqual([
      "settings.read-non-secret",
      "agent-access.revoke",
      undefined,
    ]);
  });

  it("forwards a thread's wake-ups for a device the host's person paired, and names no catalogued action for any other device", async () => {
    const fixture = handler();
    const read = await fixture.route(
      request("/api/thread-wakeups?mode=code&threadId=93000000-0000-4000-8000-000000000001"),
    );
    await read.arrayBuffer();
    const post = await fixture.route(
      request("/api/thread-wakeups/commands", {
        method: "POST",
        headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" },
        body: "{}",
      }),
    );
    await post.arrayBuffer();

    expect(read.status).toBe(200);
    expect(post.status).toBe(200);
    expect(fixture.authenticatedProduct).toHaveBeenCalledTimes(2);
    expect(
      classifyProductAction(
        new Request(`${origin}/api/thread-wakeups/commands`, { method: "POST" }),
      ),
    ).toBeUndefined();
    expect(classifyProductAction(new Request(`${origin}/api/thread-wakeups`))).toBeUndefined();
  });

  it("forwards a thread's notes and recap for a device the host's person paired, and names no catalogued action for any other device", async () => {
    const fixture = handler();
    const post = await fixture.route(
      request("/api/thread-notes/commands", {
        method: "POST",
        headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" },
        body: "{}",
      }),
    );
    await post.arrayBuffer();
    const read = await fixture.route(request("/api/thread-notes/commands"));
    await read.arrayBuffer();

    expect(post.status).toBe(200);
    expect(read.status).toBe(405);
    expect(fixture.authenticatedProduct).toHaveBeenCalledOnce();
    // A restricted device session is held to the catalogue, which names no
    // action here, so the product dispatch refuses it before the route.
    expect(
      classifyProductAction(new Request(`${origin}/api/thread-notes/commands`, { method: "POST" })),
    ).toBeUndefined();
  });

  it("forwards the person's thread folders and their changes, and keeps the rest of folders at the computer", () => {
    const policy = createRemoteRoutePolicy({ origin });
    const inspect = (path: string, method: "GET" | "POST") =>
      policy.inspect(
        request(path, {
          method,
          headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" },
          ...(method === "POST" ? { body: "{}" } : {}),
        }),
      ).kind;
    expect(inspect("/api/thread-folders?mode=code", "GET")).toBe("allow");
    expect(inspect("/api/thread-folders/commands", "POST")).toBe("allow");
    expect(inspect("/api/thread-folders", "POST")).toBe("reject");
    for (const path of ["rule-preview", "related-suggestions", "proposals/decide", "undo"]) {
      expect(inspect(`/api/thread-folders/${path}`, "POST")).toBe("reject");
    }
    expect(inspect("/api/thread-folders/proposals", "GET")).toBe("reject");
    // A restricted device session is held to the catalogue, which names no
    // folder action, so the product dispatch refuses it before the route.
    expect(
      classifyProductAction(
        new Request(`${origin}/api/thread-folders/commands`, { method: "POST" }),
      ),
    ).toBeUndefined();
  });

  it("rejects authority confusion and forwarded identity before dispatch", async () => {
    const fixture = handler();

    const alternateHost = await fixture.route(
      request("/api/chat/bootstrap", {
        headers: { host: "other.example:8443", origin, "sec-fetch-site": "same-origin" },
      }),
    );
    const forwarded = await fixture.route(
      request("/api/chat/bootstrap", {
        headers: {
          origin,
          "sec-fetch-site": "same-origin",
          forwarded: "host=octant.example:8443",
        },
      }),
    );
    const crossSite = await fixture.route(
      request("/api/chat/bootstrap", {
        headers: { origin: "https://evil.example:8443", "sec-fetch-site": "cross-site" },
      }),
    );

    expect(alternateHost.status).toBe(400);
    expect(forwarded.status).toBe(400);
    expect(crossSite.status).toBe(403);
    expect(fixture.authenticatedProduct).not.toHaveBeenCalled();
  });

  it("allows only exact-origin preflight and never enables credentialed wildcard CORS", async () => {
    const fixture = handler();
    const response = await fixture.route(
      request("/api/chat/bootstrap", {
        method: "OPTIONS",
        headers: {
          origin,
          "sec-fetch-site": "same-origin",
          "access-control-request-method": "POST",
          "access-control-request-headers": "content-type, x-octant-csrf",
        },
      }),
    );

    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(origin);
    expect(response.headers.get("access-control-allow-methods")).toContain("POST");
    expect(response.headers.get("access-control-allow-headers")).toContain("x-octant-csrf");
    expect(response.headers.get("access-control-allow-credentials")).toBeNull();
    expect(response.headers.get("strict-transport-security")).toContain("max-age=");
    expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    expect(fixture.authenticatedProduct).not.toHaveBeenCalled();
  });

  describe("a browser on the hub's own web app page", () => {
    const hubPage = "https://hub.tail1.ts.net";

    const fromHubPage = (
      path: string,
      method: string,
      extra: Record<string, string> = {},
    ): Request =>
      request(path, {
        method,
        headers: { origin: hubPage, "sec-fetch-site": "cross-site", ...extra },
      });

    const fixtureFor = (hubWebOrigin: () => string | undefined) =>
      handler({ policy: policy({ hubWebOrigin }) });

    it("may preflight and make the signed requests that admit it and read alerts, and nothing else", async () => {
      const fixture = fixtureFor(() => hubPage);

      const preflight = await fixture.route(
        fromHubPage("/api/hub/guest", "OPTIONS", {
          "access-control-request-method": "POST",
          "access-control-request-headers": "content-type, x-octant-hub-link",
        }),
      );
      const admit = await fixture.route(
        fromHubPage("/api/hub/guest", "POST", {
          "content-type": "application/json",
          "x-octant-hub-link": "v1.signed",
        }),
      );
      const readAlerts = await fixture.route(
        fromHubPage("/api/hub/owner/alerts", "GET", { "x-octant-hub-link": "v1.signed" }),
      );

      expect(preflight.status).toBe(204);
      expect(preflight.headers.get("access-control-allow-origin")).toBe(hubPage);
      expect(preflight.headers.get("access-control-allow-credentials")).toBeNull();
      expect(admit.status).toBe(200);
      expect(admit.headers.get("access-control-allow-origin")).toBe(hubPage);
      expect(readAlerts.status).toBe(200);
      expect(readAlerts.headers.get("access-control-allow-origin")).toBe(hubPage);
    });

    it("is refused every request that changes something, which an unlock must answer", async () => {
      const fixture = fixtureFor(() => hubPage);

      for (const path of [
        "/api/hub/owner/confirm-member",
        "/api/hub/owner/alerts/dismiss",
        "/api/hub/owner/members/remove",
        "/api/hub/owner/challenge",
      ]) {
        const preflight = await fixture.route(
          fromHubPage(path, "OPTIONS", { "access-control-request-method": "POST" }),
        );
        const post = await fixture.route(
          fromHubPage(path, "POST", { "content-type": "application/json" }),
        );
        expect([path, preflight.status]).toEqual([path, 403]);
        expect([path, post.status]).toEqual([path, 403]);
      }
      expect(
        (
          await fixture.route(
            fromHubPage("/api/hub/roster", "PUT", { "content-type": "application/json" }),
          )
        ).status,
      ).toBe(403);
    });

    it("is refused when the host holds no hub page origin, or the page is some other origin", async () => {
      const none = handler();
      const nothingNamed = fixtureFor(() => undefined);
      const other = fixtureFor(() => "https://other.tail1.ts.net");

      for (const fixture of [none, nothingNamed, other]) {
        const response = await fixture.route(
          fromHubPage("/api/hub/owner/alerts", "GET", { "x-octant-hub-link": "v1.signed" }),
        );
        expect(response.status).toBe(403);
        expect(response.headers.get("access-control-allow-origin")).toBeNull();
      }
    });
  });

  it("routes the exact challenge/session boundary as bounded pre-auth POST routes", async () => {
    const fixture = handler();
    for (const path of ["/api/remote/auth/challenge", "/api/remote/auth/session"]) {
      const response = await fixture.route(
        request(path, {
          method: "POST",
          headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" },
          body: "{}",
        }),
      );
      expect(response.status).toBe(200);
      await response.arrayBuffer();
    }
    expect(fixture.preAuth).toHaveBeenCalledTimes(2);

    const withQuery = await fixture.route(
      request("/api/remote/auth/challenge?ticket=1", {
        method: "POST",
        headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect(withQuery.status).toBe(404);
    const withGet = await fixture.route(
      request("/api/remote/auth/session", { headers: { origin } }),
    );
    expect(withGet.status).toBe(405);
    const withText = await fixture.route(
      request("/api/remote/auth/challenge", {
        method: "POST",
        headers: { origin, "sec-fetch-site": "same-origin", "content-type": "text/plain" },
        body: "x",
      }),
    );
    expect(withText.status).toBe(415);
    expect(fixture.preAuth).toHaveBeenCalledTimes(2);
  });

  it("allows only the single proof envelope header in authenticated preflight", async () => {
    const fixture = handler();
    const response = await fixture.route(
      request("/api/chat/bootstrap", {
        method: "OPTIONS",
        headers: {
          origin,
          "sec-fetch-site": "same-origin",
          "access-control-request-method": "POST",
          "access-control-request-headers":
            "content-type, x-octant-device-proof, x-octant-csrf, x-octant-command-id",
        },
      }),
    );
    expect(response.status).toBe(204);
    const allowed = response.headers.get("access-control-allow-headers") ?? "";
    expect(allowed).toContain("x-octant-device-proof");
    expect(allowed).not.toContain("x-octant-request-nonce");
    expect(allowed).not.toContain("x-octant-request-timestamp");

    for (const legacy of ["x-octant-request-nonce", "x-octant-request-timestamp"]) {
      const rejected = await fixture.route(
        request("/api/chat/bootstrap", {
          method: "OPTIONS",
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            "access-control-request-method": "POST",
            "access-control-request-headers": `content-type, ${legacy}`,
          },
        }),
      );
      expect(rejected.status).toBe(403);
    }
  });

  it("lets a paired client's merge carry an owner unlock, and no other product route", async () => {
    const fixture = handler();
    const preflight = (path: string) =>
      fixture.route(
        request(path, {
          method: "OPTIONS",
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            "access-control-request-method": "POST",
            "access-control-request-headers":
              "content-type, x-octant-device-proof, x-octant-owner-unlock",
          },
        }),
      );

    for (const path of [
      "/api/code/project-pull-requests/merge",
      "/api/code/project-pull-requests/merge-stack",
      "/api/code/project-pull-requests/merge-when-ready",
    ]) {
      expect([path, (await preflight(path)).status]).toEqual([path, 204]);
    }
    expect((await preflight("/api/code/project-pull-requests/auto-fix")).status).toBe(403);
  });

  it("rejects oversized requests and prevents a rejected response from leaking raw headers", async () => {
    const fixture = handler();
    const response = await fixture.route(
      request("/api/chat/bootstrap", {
        method: "POST",
        headers: {
          origin,
          "sec-fetch-site": "same-origin",
          "content-length": "17",
          "x-octant-private-header": "do-not-echo",
        },
      }),
    );

    expect(response.status).toBe(413);
    expect(await response.text()).not.toContain("do-not-echo");
    expect(fixture.authenticatedProduct).not.toHaveBeenCalled();
  });

  it("bounds a Request.body even when Content-Length is absent", async () => {
    const fixture = handler();
    const response = await fixture.route(
      request("/api/chat/bootstrap", {
        method: "POST",
        body: "0123456789abcdef0",
        headers: {
          origin,
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
        },
      }),
    );

    expect(response.status).toBe(413);
    expect(fixture.authenticatedProduct).not.toHaveBeenCalled();
  });

  it("rejects a streamed body when its actual bytes exceed the budget", async () => {
    const fixture = handler();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("0123456789abcdef0"));
        controller.close();
      },
    });
    const response = await fixture.route(
      request("/api/chat/bootstrap", {
        method: "POST",
        body,
        headers: {
          origin,
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
        },
        duplex: "half",
      } as RequestInit & { duplex: "half" }),
    );

    expect(response.status).toBe(413);
    expect(fixture.authenticatedProduct).not.toHaveBeenCalled();
  });

  it("rejects a streamed body that exceeds an under-declared Content-Length", async () => {
    const fixture = handler();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("0123456789abcdef0"));
        controller.close();
      },
    });
    const response = await fixture.route(
      request("/api/chat/bootstrap", {
        method: "POST",
        body,
        headers: {
          origin,
          "sec-fetch-site": "same-origin",
          "content-length": "4",
          "content-type": "application/json",
        },
        duplex: "half",
      } as RequestInit & { duplex: "half" }),
    );

    expect(response.status).toBe(413);
    expect(fixture.authenticatedProduct).not.toHaveBeenCalled();
  });

  it("forwards an exact-boundary body through a bounded Request with security headers intact", async () => {
    const authenticatedProduct = vi.fn(async (received: Request) => {
      expect(received.headers.get("host")).toBe(authority);
      expect(received.headers.get("origin")).toBe(origin);
      expect(received.headers.get("x-octant-csrf")).toBe("csrf-proof");
      expect(received.headers.get("content-length")).toBe("16");
      expect(received.headers.get("transfer-encoding")).toBeNull();
      expect(await received.text()).toBe("0123456789abcdef");
      return Response.json({ product: true });
    });
    const route = createRemoteRouteHandler({
      policy: policy({ maxConcurrentRequests: 1 }),
      webAssets: async () => undefined,
      preAuth: async () => undefined,
      authenticatedProduct,
    });

    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("0123456789abcdef"));
        controller.close();
      },
    });
    const response = await route(
      request("/api/chat/bootstrap", {
        method: "POST",
        body,
        headers: {
          origin,
          "sec-fetch-site": "same-origin",
          "content-length": "4",
          "transfer-encoding": "chunked",
          "content-type": "application/json",
          "x-octant-csrf": "csrf-proof",
        },
        duplex: "half",
      } as RequestInit & { duplex: "half" }),
    );

    expect(response.status).toBe(200);
    expect(authenticatedProduct).toHaveBeenCalledOnce();
    expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  });

  it("delivers an attachment file read's sandbox policy to a paired device beside the app's own", async () => {
    const sandbox = "default-src 'none'; sandbox";
    const authenticatedProduct = vi.fn(
      async () =>
        new Response("%PDF-1.7", {
          headers: {
            "content-type": "application/octet-stream",
            "content-security-policy": sandbox,
            "x-content-type-options": "nosniff",
          },
        }),
    );
    const { route } = handler({ authenticatedProduct });

    for (const path of [
      "/api/chat/attachments/att_1",
      "/api/work/attachments/file?threadId=thread-1&attachmentId=att_1",
    ]) {
      const response = await route(
        request(path, { headers: { origin, "sec-fetch-site": "same-origin" } }),
      );
      expect(response.status).toBe(200);
      const policies = response.headers.get("content-security-policy") ?? "";
      expect(policies).toContain(sandbox);
      expect(policies).toContain("frame-ancestors 'none'");
      expect(await response.text()).toBe("%PDF-1.7");
    }
    expect(authenticatedProduct).toHaveBeenCalledTimes(2);
  });

  it("gives an ordinary paired-device answer the app's policy alone", async () => {
    const { route } = handler();
    const response = await route(
      request("/api/chat/attachments/att_1", {
        headers: { origin, "sec-fetch-site": "same-origin" },
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-security-policy")).toBe(
      "default-src 'self'; img-src 'self' data: blob:; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; media-src 'self' blob:",
    );
    await response.arrayBuffer();
  });

  it("releases the concurrency slot after request-body overflow", async () => {
    const fixture = handler({
      policy: policy({ maxConcurrentRequests: 1 }),
    });
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("0123456789abcdef0"));
        controller.close();
      },
    });
    const rejected = await fixture.route(
      request("/api/chat/bootstrap", {
        method: "POST",
        body,
        headers: {
          origin,
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
        },
        duplex: "half",
      } as RequestInit & { duplex: "half" }),
    );
    const accepted = await fixture.route(request("/api/chat/bootstrap"));

    expect(rejected.status).toBe(413);
    expect(accepted.status).toBe(200);
    expect(fixture.authenticatedProduct).toHaveBeenCalledOnce();
  });

  it("releases the concurrency slot when request-body consumption aborts", async () => {
    const fixture = handler({
      policy: policy({ maxConcurrentRequests: 1 }),
    });
    const body = new ReadableStream<Uint8Array>({
      pull() {
        throw new Error("body aborted");
      },
    });
    const rejected = await fixture.route(
      request("/api/chat/bootstrap", {
        method: "POST",
        body,
        headers: {
          origin,
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
        },
        duplex: "half",
      } as RequestInit & { duplex: "half" }),
    );
    const accepted = await fixture.route(request("/api/chat/bootstrap"));

    expect(rejected.status).toBe(400);
    expect(accepted.status).toBe(200);
  });

  it("forwards a paired device's MCP tool prompts and remembered approvals, and keeps the skill folder picker local", () => {
    const routePolicy = createRemoteRoutePolicy({ origin });
    const inspect = (path: string, method: "GET" | "POST") =>
      routePolicy.inspect(
        request(path, {
          method,
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            ...(method === "POST" ? { "content-type": "application/json" } : {}),
          },
          ...(method === "POST" ? { body: "{}" } : {}),
        }),
      );
    expect(inspect("/api/extensions/tool-approvals", "POST")).toMatchObject({
      kind: "allow",
      surface: "authenticated-product",
      maxBodyBytes: 4_096,
    });
    const withHistory = "/api/extensions/tool-approvals?include=connector-history";
    expect(inspect(withHistory, "POST")).toMatchObject({
      kind: "allow",
      surface: "authenticated-product",
      maxBodyBytes: 4_096,
    });
    expect(inspect(withHistory, "GET")).toMatchObject({ kind: "reject" });
    expect(inspect("/api/extensions/tool-approvals", "GET")).toMatchObject({ kind: "reject" });
    // Remembered approvals, and installing, trusting, and enabling a package,
    // are forwarded for the product dispatch to judge: it admits a device the
    // host's own person paired and holds every other session to the catalogue.
    for (const path of [
      "/api/extensions/tool-grants",
      "/api/extensions/connector-access",
      "/api/extensions/lifecycle",
      "/api/extensions/skills",
      "/api/extensions/user-servers",
      "/api/extensions/sign-in",
      "/api/extensions/mcp-sign-in/relay",
    ]) {
      expect(inspect(path, "POST")).toMatchObject({
        kind: "allow",
        surface: "authenticated-product",
      });
      expect(inspect(path, "GET")).toMatchObject({ kind: "reject" });
    }
    for (const path of ["/api/extensions/npm", "/api/extensions/catalog"]) {
      expect(inspect(path, "POST")).toMatchObject({ kind: "reject" });
      expect(inspect(path, "GET")).toMatchObject({ kind: "reject" });
    }
    // A skill folder is chosen in the host's own native folder picker, which
    // no device is forwarded.
    for (const method of ["GET", "POST"] as const) {
      const decision = inspect("/api/extensions/skill-folder-selection", method);
      expect(decision).toMatchObject({ kind: "reject" });
      if (decision.kind === "reject") expect(decision.response.status).toBe(404);
    }
    expect(() =>
      createRemoteRoutePolicy({
        origin,
        authenticatedRoutes: [
          {
            id: "secret-store-link",
            match: { kind: "exact", path: "/api/secret-stores/commands" },
            surface: "authenticated-product",
            methods: ["GET", "POST"],
          },
        ],
      }),
    ).toThrow("local-only");
    expect(() =>
      createRemoteRoutePolicy({
        origin,
        authenticatedRoutes: [
          {
            id: "secret-store-settings",
            match: { kind: "exact", path: "/api/secret-stores/settings" },
            surface: "authenticated-product",
            methods: ["GET"],
          },
        ],
      }),
    ).toThrow("local-only");
    for (const path of ["/api/credential-requests", "/api/secret-stores/command-bindings"]) {
      expect(inspect(path, "GET")).toMatchObject({
        kind: "allow",
        surface: "authenticated-product",
      });
      expect(inspect(path, "POST")).toMatchObject({
        kind: "allow",
        surface: "authenticated-product",
      });
      expect(classifyProductAction(new Request(`${origin}${path}`, { method: "GET" }))).toBe(
        undefined,
      );
      expect(classifyProductAction(new Request(`${origin}${path}`, { method: "POST" }))).toBe(
        undefined,
      );
    }
  });

  it("forwards folder browse and choice for the product dispatch, which admits only the host's own person", () => {
    const routePolicy = createRemoteRoutePolicy({ origin });
    const inspect = (path: string, method: "GET" | "POST") =>
      routePolicy.inspect(
        request(path, {
          method,
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            ...(method === "POST" ? { "content-type": "application/json" } : {}),
          },
          ...(method === "POST" ? { body: "{}" } : {}),
        }),
      );
    for (const path of ["/api/folders/browse", "/api/folders/select"]) {
      expect(inspect(path, "POST")).toMatchObject({
        kind: "allow",
        surface: "authenticated-product",
      });
      expect(inspect(path, "GET")).toMatchObject({ kind: "reject" });
      // No catalogued action: every session but the host's own person is refused.
      expect(classifyProductAction(new Request(`${origin}${path}`, { method: "POST" }))).toBe(
        undefined,
      );
    }
    for (const path of [
      "/api/projects/repository-bootstrap/clone",
      "/api/projects/repository-bootstrap/clone/status",
      "/api/projects/repository-bootstrap/clone/cancel",
      "/api/projects/repository-bootstrap/land-files",
    ]) {
      expect(inspect(path, "POST")).toMatchObject({
        kind: "allow",
        surface: "authenticated-product",
      });
      expect(inspect(path, "GET")).toMatchObject({ kind: "reject" });
      expect(classifyProductAction(new Request(`${origin}${path}`, { method: "POST" }))).toBe(
        undefined,
      );
    }
    for (const path of [
      "/api/projects/repository-bootstrap/inspect",
      "/api/projects/repository-bootstrap/read-ignored-file",
    ]) {
      expect(inspect(path, "POST")).toMatchObject({ kind: "reject" });
    }
  });

  it("forwards a secret's card on a phone, and keeps the window's own path on the host", () => {
    const routePolicy = createRemoteRoutePolicy({ origin });
    const inspect = (path: string, method: "GET" | "POST") =>
      routePolicy.inspect(
        request(path, {
          method,
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            ...(method === "POST" ? { "content-type": "application/json" } : {}),
          },
          ...(method === "POST" ? { body: "{}" } : {}),
        }),
      );
    expect(inspect("/api/thread-secrets/paired", "POST")).toMatchObject({
      kind: "allow",
      surface: "authenticated-product",
    });
    expect(inspect("/api/thread-secrets/paired", "GET")).toMatchObject({ kind: "reject" });
    for (const method of ["GET", "POST"] as const)
      expect(inspect("/api/thread-secrets", method)).toMatchObject({ kind: "reject" });
    expect(
      classifyProductAction(new Request(`${origin}/api/thread-secrets/paired`, { method: "POST" })),
    ).toBeUndefined();
  });

  it("forwards a provider key on its way to the credential broker, and keeps the desktop bridge's own key routes on the host", () => {
    const routePolicy = createRemoteRoutePolicy({ origin });
    const inspect = (path: string, method: "GET" | "POST") =>
      routePolicy.inspect(
        request(path, {
          method,
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            ...(method === "POST" ? { "content-type": "application/json" } : {}),
          },
          ...(method === "POST" ? { body: "{}" } : {}),
        }),
      );
    for (const path of ["set", "status", "remove", "keys/list", "keys/add", "keys/replace"]) {
      expect(inspect(`/api/providers/credentials/${path}`, "POST")).toMatchObject({
        kind: "allow",
        surface: "authenticated-product",
      });
      expect(inspect(`/api/providers/credentials/${path}`, "GET")).toMatchObject({
        kind: "reject",
      });
      // No catalogued action, so the product dispatch refuses every session
      // but a device the host's own person paired.
      expect(
        classifyProductAction(
          new Request(`${origin}/api/providers/credentials/${path}`, { method: "POST" }),
        ),
      ).toBeUndefined();
    }
    expect(inspect("/api/providers/credentials/remove-provider", "POST")).toMatchObject({
      kind: "reject",
    });
    expect(inspect("/api/desktop/provider-credentials/set", "POST")).toMatchObject({
      kind: "reject",
      facts: { surface: "local-only" },
    });
  });

  it("forwards the paired device and pairing request routes by their own method, and keeps the desktop bridge's on the host", () => {
    const routePolicy = createRemoteRoutePolicy({ origin });
    const inspect = (path: string, method: "GET" | "POST") =>
      routePolicy.inspect(
        request(path, {
          method,
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            ...(method === "POST" ? { "content-type": "application/json" } : {}),
          },
          ...(method === "POST" ? { body: "{}" } : {}),
        }),
      );
    const forwarded = { kind: "allow", surface: "authenticated-product" };
    for (const path of ["/api/remote/devices", "/api/remote/pairing-requests"]) {
      expect(inspect(path, "GET")).toMatchObject(forwarded);
      expect(inspect(path, "POST")).toMatchObject({ kind: "reject" });
    }
    for (const path of [
      "/api/remote/devices/rename",
      "/api/remote/devices/computer-links",
      "/api/remote/devices/revoke",
      "/api/remote/devices/revoke-all",
      "/api/remote/pairing-requests/approve",
      "/api/remote/pairing-requests/deny",
      "/api/remote/pairing-tickets",
    ]) {
      expect(inspect(path, "POST")).toMatchObject(forwarded);
      expect(inspect(path, "GET")).toMatchObject({ kind: "reject" });
      // No catalogued action: the product dispatch refuses every session but
      // a device the host's own person paired.
      expect(classifyProductAction(new Request(`${origin}${path}`, { method: "POST" }))).toBe(
        undefined,
      );
    }
    expect(inspect("/api/desktop/remote/devices", "GET")).toMatchObject({
      kind: "reject",
      facts: { surface: "local-only" },
    });
  });

  it("forwards host control by each route's own method for the product dispatch to judge, and keeps the host export on the host", () => {
    const routePolicy = createRemoteRoutePolicy({ origin });
    const inspect = (path: string, method: "GET" | "POST") =>
      routePolicy.inspect(
        request(path, {
          method,
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            ...(method === "POST" ? { "content-type": "application/json" } : {}),
          },
          ...(method === "POST" ? { body: "{}" } : {}),
        }),
      );
    const forwarded = { kind: "allow", surface: "authenticated-product" };
    for (const path of ["status", "data-map", "thread-retention"]) {
      expect(inspect(`/api/host-control/${path}`, "GET")).toMatchObject(forwarded);
    }
    for (const path of [
      "lifecycle",
      "backup",
      "restore",
      "memory-limits",
      "thread-retention",
      "thread-purge",
    ]) {
      expect(inspect(`/api/host-control/${path}`, "POST")).toMatchObject({
        ...forwarded,
        maxBodyBytes: 8_192,
      });
      // No catalogued action: the product dispatch refuses every session but
      // a device the host's own person paired.
      expect(
        classifyProductAction(
          new Request(`${origin}/api/host-control/${path}`, { method: "POST" }),
        ),
      ).toBeUndefined();
    }
    expect(inspect("/api/host-control/status", "POST")).toMatchObject({ kind: "reject" });
    expect(inspect("/api/host-control/export", "GET")).toMatchObject({
      kind: "reject",
      facts: { surface: "local-only" },
    });
  });

  it("forwards only host model role reads and updates outside the restricted device catalogue", () => {
    const path = "/api/native-harness/routing";
    const remote = createRemoteRoutePolicy({ origin });
    const update = { method: "PUT", headers: { "content-type": "application/json" }, body: "{}" };
    for (const allowed of [request(path), request(path, update)]) {
      expect(remote.inspect(allowed)).toMatchObject({
        kind: "allow",
        surface: "authenticated-product",
        maxBodyBytes: 512 * 1_024,
        maxResponseBytes: 1_048_576,
      });
      expect(classifyProductAction(allowed)).toBeUndefined();
    }
    for (const denied of [
      request(path, { method: "DELETE" }),
      request(path, { ...update, method: "POST" }),
      request(path, { ...update, headers: { "content-type": "text/plain" } }),
      request(path + "?version=1"),
      request(path + "/projects/00000000-0000-4000-8000-0000000000ee", update),
      request(path + "/sees-images"),
    ])
      expect(remote.inspect(denied).kind).toBe("reject");
  });

  it("forwards review flows reads and changes like the host model roles, outside the restricted device catalogue", () => {
    const path = "/api/review-flows";
    const remote = createRemoteRoutePolicy({ origin });
    const change = { method: "PUT", headers: { "content-type": "application/json" }, body: "{}" };
    for (const allowed of [request(path), request(path, change)]) {
      expect(remote.inspect(allowed)).toMatchObject({
        kind: "allow",
        surface: "authenticated-product",
        maxBodyBytes: 512 * 1_024,
        maxResponseBytes: 1_048_576,
      });
      // No catalogued action: the product dispatch refuses every session but
      // a device the host's own person paired.
      expect(classifyProductAction(allowed)).toBeUndefined();
    }
    for (const denied of [
      request(path, { method: "DELETE" }),
      request(path, { ...change, method: "POST" }),
      request(path, { ...change, headers: { "content-type": "text/plain" } }),
      request(path + "?version=1"),
      request(path + "/commands", change),
    ])
      expect(remote.inspect(denied).kind).toBe("reject");
  });

  it("forwards a thread's network access rules and answers for the product dispatch to judge", () => {
    const routePolicy = createRemoteRoutePolicy({ origin });
    const path = "/api/native-harness/egress/threads/00000000-0000-4000-8000-000000000020";
    const inspect = (method: "GET" | "POST") =>
      routePolicy.inspect(
        request(path, {
          method,
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            ...(method === "POST" ? { "content-type": "application/json" } : {}),
          },
          ...(method === "POST" ? { body: "{}" } : {}),
        }),
      );
    expect(inspect("GET")).toMatchObject({ kind: "allow", surface: "authenticated-product" });
    expect(inspect("POST")).toMatchObject({
      kind: "allow",
      surface: "authenticated-product",
      maxBodyBytes: 16 * 1_024,
    });
    // No catalogued action for either method: the product dispatch refuses
    // every session but a device the host's own person paired.
    for (const method of ["GET", "POST"]) {
      expect(classifyProductAction(new Request(`${origin}${path}`, { method }))).toBeUndefined();
    }
  });

  it("forwards the person's own reads and lists for the product dispatch to judge: pending requests, fleet activity, provider limits and protected files", () => {
    const routePolicy = createRemoteRoutePolicy({ origin });
    const inspect = (path: string, method: "GET" | "POST") =>
      routePolicy.inspect(
        request(path, {
          method,
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            ...(method === "POST" ? { "content-type": "application/json" } : {}),
          },
          ...(method === "POST" ? { body: "{}" } : {}),
        }),
      );
    const forwarded = { kind: "allow", surface: "authenticated-product" };
    for (const method of ["GET", "POST"] as const) {
      expect(inspect("/api/threads/continue-on-phone", method)).toMatchObject(forwarded);
      expect(
        classifyProductAction(new Request(origin + "/api/threads/continue-on-phone", { method })),
      ).toBeUndefined();
    }
    expect(inspect("/api/threads/continue-on-desktop/window", "POST")).toMatchObject({
      kind: "reject",
    });
    for (const [path, method] of [
      ["/api/pending-requests", "GET"],
      ["/api/pending-requests/defer", "POST"],
      ["/api/fleet-activity", "GET"],
      ["/api/thread-list", "GET"],
      ["/api/threads/continue-on-desktop", "POST"],
      ["/api/provider-usage-limits", "GET"],
      ["/api/provider-usage-limits/refresh", "POST"],
      ["/api/protected-files", "GET"],
      ["/api/protected-files/commands", "POST"],
    ] as const) {
      expect(inspect(path, method)).toMatchObject(forwarded);
      expect(inspect(path, method === "GET" ? "POST" : "GET")).toMatchObject({ kind: "reject" });
      // No catalogued action: the product dispatch refuses every session but
      // a device the host's own person paired.
      expect(classifyProductAction(new Request(`${origin}${path}`, { method }))).toBeUndefined();
    }
    expect(inspect("/api/pending-requests/defer", "POST")).toMatchObject({ maxBodyBytes: 1_024 });
  });

  it("forwards the active-work read, without a query and never as a change", () => {
    const routePolicy = createRemoteRoutePolicy({ origin });
    const inspect = (path: string, method: "GET" | "POST") =>
      routePolicy.inspect(
        request(path, {
          method,
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            ...(method === "POST" ? { "content-type": "application/json" } : {}),
          },
          ...(method === "POST" ? { body: "{}" } : {}),
        }),
      );
    expect(inspect("/api/active-work", "GET")).toMatchObject({
      kind: "allow",
      surface: "authenticated-product",
    });
    expect(inspect("/api/active-work", "POST")).toMatchObject({ kind: "reject" });
    expect(inspect("/api/active-work?projectId=x", "GET")).toMatchObject({ kind: "reject" });
  });

  it("forwards the cleaned-up worktree list and a restore with a one-thread body, and leaves both without a catalogued action", () => {
    const routePolicy = createRemoteRoutePolicy({ origin });
    const inspect = (path: string, method: "GET" | "POST") =>
      routePolicy.inspect(
        request(path, {
          method,
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            ...(method === "POST" ? { "content-type": "application/json" } : {}),
          },
          ...(method === "POST" ? { body: "{}" } : {}),
        }),
      );
    const forwarded = { kind: "allow", surface: "authenticated-product" };
    expect(inspect("/api/code/cleaned-up-worktrees", "GET")).toMatchObject(forwarded);
    expect(inspect("/api/code/cleaned-up-worktrees/restore", "POST")).toMatchObject({
      ...forwarded,
      maxBodyBytes: 1_024,
    });
    expect(inspect("/api/code/cleaned-up-worktrees/restore", "GET")).toMatchObject({
      kind: "reject",
    });
    // The restore has no catalogued action, so the product dispatch refuses
    // every session but a device the host's own person paired; the list reads
    // as a Code read there, and its route refuses what is not that person too.
    expect(
      classifyProductAction(
        new Request(`${origin}/api/code/cleaned-up-worktrees/restore`, { method: "POST" }),
      ),
    ).toBeUndefined();
  });

  it("forwards the new-device alert read for every device, a hub guest included, as a read", () => {
    const routePolicy = createRemoteRoutePolicy({ origin });
    const inspect = (method: "GET" | "POST") =>
      routePolicy.inspect(
        request("/api/new-device-alerts", {
          method,
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            ...(method === "POST" ? { "content-type": "application/json" } : {}),
          },
          ...(method === "POST" ? { body: "{}" } : {}),
        }),
      );
    expect(inspect("GET")).toMatchObject({ kind: "allow", surface: "authenticated-product" });
    expect(inspect("POST")).toMatchObject({ kind: "reject" });
    // A catalogued read, so the product dispatch admits a hub guest too.
    expect(
      classifyProductAction(new Request(`${origin}/api/new-device-alerts`, { method: "GET" })),
    ).toBe("project.overview.read");
    expect(
      classifyProductAction(new Request(`${origin}/api/new-device-alerts`, { method: "POST" })),
    ).toBeUndefined();
    expect(
      routePolicy.inspect(
        request("/api/new-device-alerts/dismiss", {
          method: "POST",
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            "content-type": "application/json",
          },
          body: JSON.stringify({ alertId: "00000000-0000-4000-8000-000000000b01" }),
        }),
      ),
    ).toMatchObject({ kind: "allow", surface: "authenticated-product" });
    expect(
      classifyProductAction(
        new Request(`${origin}/api/new-device-alerts/dismiss`, { method: "POST" }),
      ),
    ).toBeUndefined();
  });

  it("lets a paired device send the query an exact route declares, and refuses a query on an exact route that declares none", () => {
    const routePolicy = createRemoteRoutePolicy({ origin });
    const inspect = (path: string) =>
      routePolicy.inspect(
        request(path, { method: "GET", headers: { origin, "sec-fetch-site": "same-origin" } }),
      );
    const status = (decision: ReturnType<typeof inspect>) =>
      decision.kind === "reject" ? decision.response.status : decision.kind;

    // The load read takes `?detail=vitals`, and the route itself refuses any
    // other query; the listener has to let the query through to it.
    expect(inspect("/api/host/resources?detail=vitals")).toMatchObject({
      kind: "allow",
      surface: "authenticated-product",
    });
    expect(inspect("/api/search?q=release&scope=all")).toMatchObject({
      kind: "allow",
      surface: "authenticated-product",
    });
    expect(status(inspect("/api/replica-sync/status?x=1"))).not.toBe("allow");
  });

  it("lets a paired device narrow a search by Project under the overview grant", () => {
    const routePolicy = createRemoteRoutePolicy({ origin });
    const decision = routePolicy.inspect(
      request(
        "/api/search?q=release&scope=code&project=86000000-0000-4000-8000-000000000002&project=86000000-0000-4000-8000-000000000009",
        { method: "GET", headers: { origin, "sec-fetch-site": "same-origin" } },
      ),
    );
    expect(decision).toMatchObject({ kind: "allow", surface: "authenticated-product" });
    expect(
      classifyProductAction(
        new Request(`${origin}/api/search?q=release&project=86000000-0000-4000-8000-000000000002`),
      ),
    ).toBe("project.overview.read");
  });

  it("forwards a Files save from a paired device, with its file headers, and catalogues no write for any other device", () => {
    const routePolicy = createRemoteRoutePolicy({ origin });
    const save = request("/api/code/files/content", {
      method: "PUT",
      headers: {
        origin,
        "sec-fetch-site": "same-origin",
        "content-type": "text/plain; charset=utf-8",
        "x-octant-code-thread-id": "00000000-0000-4000-8000-000000000001",
        "x-octant-code-checkout-id": "00000000-0000-4000-8000-000000000002",
        "x-octant-code-relative-path": "src%2Fapp.ts",
        "x-octant-code-file-device": "1",
        "x-octant-code-file-inode": "2",
        "x-octant-code-expected-digest": "a".repeat(64),
      },
      body: "export {};\n",
    });
    expect(routePolicy.inspect(save)).toMatchObject({
      kind: "allow",
      surface: "authenticated-product",
      maxBodyBytes: 5 * 1024 * 1024,
    });
    // Even with a tightened default body cap, `savesFile` keeps its own 5 MiB budget.
    expect(
      createRemoteRoutePolicy({ origin, maxBodyBytes: 64 * 1_024 }).inspect(save),
    ).toMatchObject({
      kind: "allow",
      surface: "authenticated-product",
      maxBodyBytes: 5 * 1024 * 1024,
    });
    // A device below the person is held to the catalogue, which has no write
    // for this route, so the gateway refuses it before the handler.
    expect(classifyProductAction(save)).toBeUndefined();
  });

  it("forwards scoped offer reads and answers without opening the legacy image API to devices", () => {
    const routePolicy = createRemoteRoutePolicy({ origin });
    const listPath = "/api/offers?threadKind=chat-thread&scopeId=thread";
    const listRequest = request(listPath, { headers: { origin, "sec-fetch-site": "same-origin" } });
    expect(routePolicy.inspect(listRequest)).toMatchObject({
      kind: "allow",
      surface: "authenticated-product",
    });
    const answer = request("/api/offers/decide", {
      method: "POST",
      headers: { origin, "sec-fetch-site": "same-origin", "content-type": "application/json" },
      body: "{}",
    });
    expect(routePolicy.inspect(answer)).toMatchObject({
      kind: "allow",
      surface: "authenticated-product",
      maxBodyBytes: 8_192,
    });
    expect(classifyProductAction(listRequest)).toBeUndefined();
    expect(classifyProductAction(answer)).toBeUndefined();
    expect(routePolicy.inspect(request("/api/image/offers"))).toMatchObject({ kind: "reject" });
  });

  it("passes a streamed product answer uncapped and keeps the cap on an ordinary one", async () => {
    let answer = () => new Response("x");
    const fixture = handler({
      policy: policy({ maxResponseBytes: 8_192 }),
      authenticatedProduct: async () => answer(),
    });
    const headers = { origin, "sec-fetch-site": "same-origin" };
    const body = "x".repeat(20_000);

    // A Simulator's frames, as the screen stream answers them.
    answer = () => new Response(body, { headers: { "content-type": "application/octet-stream" } });
    const frames = await fixture.route(
      request("/api/apple/screen-stream", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: "{}",
      }),
    );
    expect((await frames.arrayBuffer()).byteLength).toBe(20_000);

    // A terminal's output, as its live stream answers it.
    answer = () => new Response(body, { headers: { "content-type": "application/x-ndjson" } });
    const output = await fixture.route(request("/api/code/terminals/live", { headers }));
    expect((await output.arrayBuffer()).byteLength).toBe(20_000);

    answer = () => new Response(body, { headers: { "content-type": "application/json" } });
    const ordinary = await fixture.route(request("/api/code/bootstrap", { headers }));
    expect((await ordinary.arrayBuffer()).byteLength).toBe(8_192);

    // A route that names its own budget keeps it, streamed or not.
    answer = () => new Response(body, { headers: { "content-type": "application/octet-stream" } });
    const declared = await fixture.route(request("/api/host/resources", { headers }));
    expect((await declared.arrayBuffer()).byteLength).toBe(4_096);
  });

  it.each([
    ["a Work thread's turns", "/api/work/turns/stream/thread-1?afterSequence=0"],
    ["a Code operation's events", "/api/code/threads/t/operations/o/events?afterCursor=0"],
    ["a Chat thread's events", "/api/chat/threads/t/events?afterSequence=0"],
  ])("hands a paired device the frames of %s as they are written", async (_feed, path) => {
    let write: ReadableStreamDefaultController<Uint8Array> | undefined;
    const ended = vi.fn();
    const asked: Array<string | null> = [];
    const fixture = handler({
      policy: policy({ maxResponseBytes: 8 }),
      authenticatedProduct: async (product) => {
        asked.push(product.headers.get("accept"));
        return new Response(
          new ReadableStream<Uint8Array>({
            start: (controller) => {
              write = controller;
            },
            cancel: ended,
          }),
          { headers: { "content-type": "application/x-ndjson" } },
        );
      },
    });
    const accept = `application/x-ndjson, ${HELD_STREAM_MEDIA_TYPE}`;
    const response = await fixture.route(
      request(path, { headers: { origin, "sec-fetch-site": "same-origin", accept } }),
    );
    expect(response.status).toBe(200);
    // What the reader asked for reaches the route that answers it.
    expect(asked).toEqual([accept]);

    const body = response.body!.getReader();
    const encoder = new TextEncoder();
    for (const line of ['{"sequence":1}\n', "\n", '{"sequence":2}\n']) {
      // The body is still open: each line arrives before the next is written.
      write?.enqueue(encoder.encode(line));
      const { value } = await body.read();
      expect(new TextDecoder().decode(value)).toBe(line);
    }
    await body.cancel();
    expect(ended).toHaveBeenCalledOnce();
  });

  it("applies an exact product route's response budget and keeps the listener default when none is declared", async () => {
    const fixture = handler({
      policy: policy({ maxResponseBytes: 8_192 }),
      authenticatedProduct: async () => new Response("x".repeat(6_000)),
    });
    const headers = { origin, "sec-fetch-site": "same-origin" };

    const capped = await fixture.route(request("/api/host/resources", { headers }));
    expect((await capped.arrayBuffer()).byteLength).toBe(4_096);
    const defaulted = await fixture.route(request("/api/replica-sync/status", { headers }));
    expect((await defaulted.arrayBuffer()).byteLength).toBe(6_000);

    const routePolicy = createRemoteRoutePolicy({ origin });
    for (const [path, method, maxResponseBytes] of [
      ["/api/github/authentication", "GET", 4_096],
      ["/api/github/authentication/commands", "POST", 4_096],
      ["/api/integrations/linear/authentication", "GET", 4_096],
      ["/api/integrations/linear/accounts", "GET", 16 * 1_024],
      ["/api/integrations/linear/authentication/commands", "POST", 4_096],
      ["/api/integrations/linear/operations", "POST", 512 * 1_024],
      // A 200 MiB recording, the largest the size limit allows, as base64
      // inside its JSON answer.
      ["/api/browser/captures/image", "POST", Math.ceil((200 * 1_024 * 1_024) / 3) * 4 + 4_096],
    ] as const) {
      expect(
        routePolicy.inspect(
          request(path, { method, headers: { ...headers, "content-type": "application/json" } }),
        ),
      ).toMatchObject({ kind: "allow", maxResponseBytes });
    }
  });

  it("caps each workflow answer at 2 MiB through an exact entry, so a prefix never drops the cap", () => {
    const routePolicy = createRemoteRoutePolicy({ origin });
    const headers = { origin, "sec-fetch-site": "same-origin" };
    for (const path of [
      "/api/workflows/definitions?projectId=p",
      "/api/workflows/definition?projectId=p&name=triage",
      "/api/workflows/runs?projectId=p&limit=100",
      "/api/workflows/run?runId=r",
      "/api/workflows/step?runId=r&seq=1",
      "/api/workflows/revision?runId=r",
      "/api/workflows/turn-owner?mode=work&threadId=t&turnId=u",
    ]) {
      expect(routePolicy.inspect(request(path, { headers })), path).toMatchObject({
        kind: "allow",
        surface: "authenticated-product",
        maxResponseBytes: 2 * 1_048_576,
      });
    }
    expect(
      routePolicy.inspect(
        request("/api/workflows/commands", {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
        }),
      ),
    ).toMatchObject({ kind: "allow", maxResponseBytes: 2 * 1_048_576 });
    // Not a prefix: a path the table does not list is not forwarded.
    expect(routePolicy.inspect(request("/api/workflows/elsewhere", { headers }))).not.toMatchObject(
      { kind: "allow" },
    );
  });

  it("forwards the thread list with its query", () => {
    const routePolicy = createRemoteRoutePolicy({ origin });
    expect(
      routePolicy.inspect(
        request("/api/thread-list?shelf=settled&before=AAAA", {
          headers: { origin, "sec-fetch-site": "same-origin" },
        }),
      ),
    ).toMatchObject({ kind: "allow", surface: "authenticated-product" });
  });

  it("passes an ordinary answer to a paired device whole at 20 MiB and cuts it at 32 MiB", async () => {
    const mebibyte = 1_024 * 1_024;
    let size = 20 * mebibyte;
    const fixture = handler({
      policy: createRemoteRoutePolicy({ origin }),
      authenticatedProduct: async () =>
        new Response("x".repeat(size), { headers: { "content-type": "application/json" } }),
    });
    const headers = { origin, "sec-fetch-site": "same-origin" };

    const whole = await fixture.route(request("/api/code/bootstrap", { headers }));
    expect((await whole.arrayBuffer()).byteLength).toBe(20 * mebibyte);

    size = 33 * mebibyte;
    const cut = await fixture.route(request("/api/code/bootstrap", { headers }));
    expect((await cut.arrayBuffer()).byteLength).toBe(32 * mebibyte);
  });

  it("admits a paired device's reply detail read and nothing that could change it", () => {
    const routePolicy = createRemoteRoutePolicy({ origin });
    const inspect = (path: string, method: "GET" | "POST") =>
      routePolicy.inspect(
        request(path, {
          method,
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            ...(method === "POST" ? { "content-type": "application/json" } : {}),
          },
          ...(method === "POST" ? { body: "{}" } : {}),
        }),
      );
    const status = (decision: ReturnType<typeof inspect>) =>
      decision.kind === "reject" ? decision.response.status : decision.kind;

    expect(inspect("/api/reply-detail", "GET")).toMatchObject({
      kind: "allow",
      surface: "authenticated-product",
    });
    expect(status(inspect("/api/reply-detail", "POST"))).toBe(405);
    expect(status(inspect("/api/reply-detail?thread=1", "GET"))).not.toBe("allow");
    expect(status(inspect("/api/reply-detail/extra", "GET"))).toBe(404);
  });

  it("admits a paired device's message queue and Needs you reads and the queue's commands on their exact paths", () => {
    const routePolicy = createRemoteRoutePolicy({ origin });
    const inspect = (path: string, method: "GET" | "POST") =>
      routePolicy.inspect(
        request(path, {
          method,
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            ...(method === "POST" ? { "content-type": "application/json" } : {}),
          },
          ...(method === "POST" ? { body: "{}" } : {}),
        }),
      );
    const status = (decision: ReturnType<typeof inspect>) =>
      decision.kind === "reject" ? decision.response.status : decision.kind;
    const allowed = { kind: "allow", surface: "authenticated-product" };

    expect(
      inspect(
        "/api/thread-message-queue?mode=chat&threadId=92000000-0000-4000-8000-000000000001",
        "GET",
      ),
    ).toMatchObject(allowed);
    expect(inspect("/api/thread-message-queue/commands", "POST")).toMatchObject(allowed);
    expect(status(inspect("/api/thread-message-queue", "POST"))).toBe(405);
    expect(status(inspect("/api/thread-message-queue/commands", "GET"))).toBe(405);
    expect(status(inspect("/api/thread-message-queue/commands?x=1", "POST"))).not.toBe("allow");
    expect(status(inspect("/api/thread-message-queue/other", "POST"))).toBe(404);

    // Needs you: a paired device reads what waits on the person, whole or for
    // one thread. The route itself refuses any query but `?threadId=`.
    // Answers go through each ask's own forwarded route.
    expect(inspect("/api/pending-requests", "GET")).toMatchObject(allowed);
    expect(
      inspect("/api/pending-requests?threadId=92000000-0000-4000-8000-000000000001", "GET"),
    ).toMatchObject(allowed);
    expect(status(inspect("/api/pending-requests", "POST"))).toBe(405);
  });

  it("admits a paired device's dictation and voice status", () => {
    const routePolicy = createRemoteRoutePolicy({ origin });
    const inspect = (
      path: string,
      method: "GET" | "POST",
      contentType = "multipart/form-data; boundary=octant",
      body: string | Uint8Array<ArrayBuffer> = "--octant--",
    ) =>
      routePolicy.inspect(
        request(path, {
          method,
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            ...(method === "POST"
              ? { "content-type": contentType, "content-length": String(body.length) }
              : {}),
          },
          ...(method === "POST" ? { body } : {}),
        }),
      );
    const status = (decision: ReturnType<typeof inspect>) =>
      decision.kind === "reject" ? decision.response.status : decision.kind;

    expect(inspect("/api/speech/status", "GET")).toMatchObject({
      kind: "allow",
      surface: "authenticated-product",
    });
    expect(inspect("/api/speech/transcriptions", "POST")).toMatchObject({
      kind: "allow",
      surface: "authenticated-product",
      maxBodyBytes: 1_048_576,
    });
    // Only the multipart clip the desktop route already reads is accepted.
    expect(status(inspect("/api/speech/transcriptions", "POST", "application/json", "{}"))).toBe(
      415,
    );
    expect(status(inspect("/api/speech/transcriptions", "POST", "audio/mp4"))).toBe(415);
    expect(
      status(inspect("/api/speech/transcriptions", "POST", undefined, new Uint8Array(1_048_577))),
    ).toBe(413);
    expect(status(inspect("/api/speech/transcriptions", "GET"))).toBe(405);
    expect(status(inspect("/api/speech/status/extra", "GET"))).toBe(404);
  });

  it("forwards read-aloud as a JSON request within its body bound and allows up to 10 MiB of audio back", () => {
    const routePolicy = createRemoteRoutePolicy({ origin });
    const inspect = (contentType: string, body: string | Uint8Array<ArrayBuffer> = "{}") =>
      routePolicy.inspect(
        request("/api/speech/synthesis", {
          method: "POST",
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            "content-type": contentType,
            "content-length": String(body.length),
          },
          body,
        }),
      );
    const status = (decision: ReturnType<typeof inspect>) =>
      decision.kind === "reject" ? decision.response.status : decision.kind;

    expect(inspect("application/json")).toMatchObject({
      kind: "allow",
      surface: "authenticated-product",
      maxBodyBytes: 65_536,
      maxResponseBytes: SPEECH_SYNTHESIS_MAX_AUDIO_BYTES,
    });
    expect(status(inspect("text/plain"))).toBe(415);
    expect(status(inspect("application/json", new Uint8Array(65_537)))).toBe(413);
  });

  it("dispatches the grant route only to the proxy surface, never as a product route", async () => {
    const serverProxy = vi.fn(async () => Response.json({ proxy: true }));
    const { route, authenticatedProduct } = handler({ serverProxy });
    const response = await route(
      request("/api/server-proxy/grants", {
        method: "POST",
        headers: { "content-type": "application/json", "content-length": "2" },
        body: "{}",
      }),
    );
    expect(response.status).toBe(200);
    expect(serverProxy).toHaveBeenCalledOnce();
    expect(authenticatedProduct).not.toHaveBeenCalled();
    // Every other path under the prefix is the relay, still only the proxy
    // surface's to answer.
    await route(request("/api/server-proxy/anything", { method: "GET" }));
    expect(serverProxy).toHaveBeenCalledTimes(2);
    expect(authenticatedProduct).not.toHaveBeenCalled();
    expect(
      listDefaultRemoteAuthenticatedRoutes().some((candidate) =>
        candidate.match.path.startsWith("/api/server-proxy"),
      ),
    ).toBe(false);
  });

  it("passes a dev server's relayed response with its own headers and no size cap", async () => {
    const page = "x".repeat(1_024);
    const serverProxy = vi.fn(
      async () =>
        new Response(page, {
          headers: {
            "content-security-policy": "script-src 'self'",
            [REMOTE_SERVER_PROXY_RELAYED_HEADER]: REMOTE_SERVER_PROXY_RELAYED,
          },
        }),
    );
    const { route } = handler({ serverProxy });
    const response = await route(request(`/api/server-proxy/rsg_${"ab".repeat(32)}/page`));
    expect(response.headers.get("content-security-policy")).toBe("script-src 'self'");
    expect(response.headers.get("strict-transport-security")).toBeNull();
    expect(await response.text()).toBe(page);
  });

  it("keeps the listener's headers and budget on the host's own answers on the relay route", async () => {
    const serverProxy = vi.fn(async () => new Response("y".repeat(1_024), { status: 404 }));
    const { route } = handler({ serverProxy });
    const response = await route(request(`/api/server-proxy/rsg_${"ab".repeat(32)}/page`));
    expect(response.headers.get("strict-transport-security")).not.toBeNull();
    expect((await response.text()).length).toBe(32);
  });

  it("gives the relay route its own body budget and any media type", async () => {
    const serverProxy = vi.fn(async (relayed: Request) =>
      Response.json({ bytes: (await relayed.arrayBuffer()).byteLength }),
    );
    const { route } = handler({ serverProxy });
    const path = `/api/server-proxy/rsg_${"ab".repeat(32)}/upload`;
    const upload = await route(
      request(path, {
        method: "POST",
        headers: { "content-type": "multipart/form-data; boundary=x" },
        body: "z".repeat(1_024),
      }),
    );
    expect(upload.status).toBe(200);
    expect(serverProxy).toHaveBeenCalledOnce();
    const tooLarge = await route(
      request(path, {
        method: "POST",
        headers: {
          "content-type": "text/plain",
          "content-length": String(8 * 1_024 * 1_024 + 1),
        },
      }),
    );
    expect(tooLarge.status).toBe(413);
    // The grants route keeps its own small JSON budget.
    const grants = await route(
      request("/api/server-proxy/grants", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "{}",
      }),
    );
    expect(grants.status).toBe(415);
  });

  it("gives each mode's attachment upload its own body budget and takes a file of any type in every mode", async () => {
    const { route, authenticatedProduct } = handler();
    const upload = async (path: string, method: string, contentType: string, body: BodyInit) => {
      const response = await route(
        request(path, {
          method,
          headers: { origin, "sec-fetch-site": "same-origin", "content-type": contentType },
          body,
        }),
      );
      // Reading the answer releases its request slot.
      await response.arrayBuffer();
      return response;
    };
    const photo = new Uint8Array(1_024);

    expect((await upload("/api/chat/attachments", "POST", "image/jpeg", photo)).status).toBe(200);
    expect((await upload("/api/chat/attachments", "POST", "application/pdf", photo)).status).toBe(
      200,
    );
    expect((await upload("/api/work/attachments", "PUT", "image/png", photo)).status).toBe(200);
    expect((await upload("/api/code/attachments", "PUT", "image/webp", photo)).status).toBe(200);
    expect(authenticatedProduct).toHaveBeenCalledTimes(4);

    // Every mode takes a file of any type, named as `type/subtype`; a body
    // with no such type is refused, and no other product route takes a file.
    expect((await upload("/api/work/attachments", "PUT", "application/pdf", photo)).status).toBe(
      200,
    );
    expect((await upload("/api/code/attachments", "PUT", "text/plain", photo)).status).toBe(200);
    expect((await upload("/api/chat/attachments", "POST", "application/zip", photo)).status).toBe(
      200,
    );
    expect(authenticatedProduct).toHaveBeenCalledTimes(7);
    expect((await upload("/api/code/attachments", "PUT", "not a type", photo)).status).toBe(415);
    expect((await upload("/api/chat/attachments", "POST", "not a type", photo)).status).toBe(415);
    expect((await upload("/api/chat/commands", "POST", "image/jpeg", "{}")).status).toBe(415);
    expect((await upload("/api/work/turns", "PUT", "image/jpeg", "{}")).status).toBe(405);
    expect(authenticatedProduct).toHaveBeenCalledTimes(7);

    const tooLarge = await route(
      request("/api/chat/attachments", {
        method: "POST",
        headers: {
          origin,
          "sec-fetch-site": "same-origin",
          "content-type": "image/jpeg",
          "content-length": String(10 * 1_024 * 1_024 + 1),
        },
      }),
    );
    expect(tooLarge.status).toBe(413);
  });

  it("counts proxy requests apart from every other surface's", () => {
    const routes = policy({ maxConcurrentRequests: 1, maxConcurrentServerProxyRequests: 1 });
    const product = routes.acquire("authenticated-product");
    expect(product).toBeDefined();
    expect(routes.acquire("authenticated-product")).toBeUndefined();
    const proxy = routes.acquire("server-proxy");
    expect(proxy).toBeDefined();
    expect(routes.acquire("server-proxy")).toBeUndefined();
    product?.();
    expect(routes.acquire("pre-auth")).toBeDefined();
  });

  it("refuses a product route under the proxy prefix and a proxy route outside it", () => {
    expect(() =>
      createRemoteRoutePolicy({
        origin,
        authenticatedRoutes: [
          {
            id: "product-proxy",
            match: { kind: "prefix", path: "/api/server-proxy/" },
            surface: "authenticated-product",
            methods: ["POST"],
          },
        ],
      }),
    ).toThrow();
    expect(() =>
      createRemoteRoutePolicy({
        origin,
        serverProxyRoutes: [
          {
            id: "proxy-chat",
            match: { kind: "prefix", path: "/api/chat/" },
            surface: "server-proxy",
            methods: ["POST"],
          },
        ],
      }),
    ).toThrow();
  });

  it("rejects unsafe route registrations instead of allowing a local route by configuration", () => {
    expect(() =>
      createRemoteRoutePolicy({
        origin,
        authenticatedRoutes: [
          {
            id: "desktop-admin",
            match: { kind: "prefix", path: "/api/desktop/" },
            surface: "authenticated-product",
            methods: ["POST"],
          },
        ],
      }),
    ).toThrow("local-only");
    expect(() =>
      createRemoteRoutePolicy({
        origin,
        authenticatedRoutes: [
          {
            id: "host-control-export",
            match: { kind: "exact", path: "/api/host-control/export" },
            surface: "authenticated-product",
            methods: ["GET"],
          },
        ],
      }),
    ).toThrow("local-only");
  });

  it("rejects invalid route budgets and clamps valid oversized budgets", () => {
    const baseRoute: Omit<RemoteRouteDefinition, "maxBodyBytes" | "maxResponseBytes"> = {
      id: "custom",
      match: { kind: "exact", path: "/api/custom" },
      surface: "authenticated-product",
      methods: ["GET", "POST"],
    };
    for (const field of ["maxBodyBytes", "maxResponseBytes"] as const) {
      for (const value of [Number.NaN, 0, -1]) {
        expect(() =>
          createRemoteRoutePolicy({
            origin,
            authenticatedRoutes: [{ ...baseRoute, [field]: value }],
          }),
        ).toThrow("invalid");
      }
    }

    const boundedPolicy = createRemoteRoutePolicy({
      origin,
      maxBodyBytes: 16,
      maxResponseBytes: 32,
      authenticatedRoutes: [
        {
          ...baseRoute,
          maxBodyBytes: 64,
          maxResponseBytes: 64,
        },
      ],
    });
    const bodyDecision = boundedPolicy.inspect(
      request("/api/custom", {
        method: "POST",
        headers: { "content-length": "17", "content-type": "application/json" },
      }),
    );
    const responseDecision = boundedPolicy.inspect(request("/api/custom"));

    expect(bodyDecision.kind).toBe("reject");
    if (bodyDecision.kind === "reject") expect(bodyDecision.response.status).toBe(413);
    expect(responseDecision.kind).toBe("allow");
    if (responseDecision.kind === "allow") {
      expect(responseDecision.maxBodyBytes).toBe(16);
      expect(responseDecision.maxResponseBytes).toBe(32);
    }
  });

  it("bounds an ordinary answer read as a stream and releases the request slot after completion", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("0123456789"));
        controller.close();
      },
    });
    const product = vi.fn(
      async (): Promise<RemoteRouteResponse> =>
        new Response(stream, { headers: { "content-type": "application/json" } }),
    );
    const route = createRemoteRouteHandler({
      policy: policy({ maxConcurrentRequests: 1, maxResponseBytes: 4 }),
      webAssets: async () => undefined,
      preAuth: async () => undefined,
      authenticatedProduct: product,
    });

    const response = await route(
      request("/api/chat/bootstrap", {
        headers: { origin, "sec-fetch-site": "same-origin" },
      }),
    );
    expect(response.status).toBe(200);
    expect((await response.text()).length).toBeLessThanOrEqual(4);
    expect(product).toHaveBeenCalledOnce();
  });

  it("releases the concurrency slot when the response consumer cancels", async () => {
    let closeSource: (() => void) | undefined;
    const product = vi.fn(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          closeSource = () => controller.close();
        },
      });
      return new Response(stream);
    });
    const route = createRemoteRouteHandler({
      policy: policy({ maxConcurrentRequests: 1 }),
      webAssets: async () => undefined,
      preAuth: async () => undefined,
      authenticatedProduct: product,
    });

    const response = await route(request("/api/chat/bootstrap"));
    await response.body?.cancel();
    const next = await route(request("/api/chat/bootstrap"));
    closeSource?.();

    expect(next.status).toBe(200);
    expect(product).toHaveBeenCalledTimes(2);
  });

  it("allows inline Chat files on the answer route without raising the general command limit", () => {
    const remote = createRemoteRoutePolicy({ origin });
    const inspect = (path: string, bytes: number) =>
      remote.inspect(
        request(path, {
          method: "POST",
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            "content-type": "application/json",
            "content-length": String(bytes),
          },
        }),
      );
    expect(inspect("/api/chat/question-files", 8_100_000)).toMatchObject({ kind: "allow" });
    expect(inspect("/api/chat/question-files", 8_388_609)).toMatchObject({
      kind: "reject",
      response: { status: 413 },
    });
    expect(inspect("/api/chat/commands", 8_100_000)).toMatchObject({
      kind: "reject",
      response: { status: 413 },
    });
  });

  it("admits a full set of inline question files only on a session's question route", () => {
    const remote = createRemoteRoutePolicy({ origin });
    const inspect = (action: string, bytes: number) =>
      remote.inspect(
        request(`/api/native-harness/sessions/thread/${action}`, {
          method: "POST",
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            "content-type": "application/json",
            "content-length": String(bytes),
          },
        }),
      );
    expect(inspect("questions", 8_100_000)).toMatchObject({ kind: "allow" });
    expect(inspect("questions", 8_388_609)).toMatchObject({
      kind: "reject",
      response: { status: 413 },
    });
    for (const action of ["approvals", "commands", "steering", "commands/questions"]) {
      expect(inspect(action, 16_385)).toMatchObject({ kind: "reject", response: { status: 413 } });
    }
  });

  it("carries a connector app's largest call from a paired device as far as the route reads it", () => {
    const policy = createRemoteRoutePolicy({ origin });
    for (const path of ["/api/extensions/app-tool-calls", "/api/extensions/app-requests"]) {
      const appCall = policy.inspect(
        request(path, {
          method: "POST",
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            "content-type": "application/json",
            "content-length": String(1_500_000),
          },
        }),
      );
      expect(appCall).toMatchObject({
        kind: "allow",
        maxBodyBytes: 3 * CONNECTOR_APP_CALL_PAYLOAD_MAX_BYTES,
      });
    }
  });

  it("preserves explicit high body and response budgets and allows queries on sandbox-restrictions and todos/changes", () => {
    const defaultPolicy = createRemoteRoutePolicy({ origin });
    const sameOriginJson = {
      origin,
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
    };
    const hubSignedJson = {
      [HUB_LINK_HEADER]: "v1.stub",
      "content-type": "application/json",
    };

    const handback = defaultPolicy.inspect(
      request("/api/hub/handback", {
        method: "POST",
        headers: { ...hubSignedJson, "content-length": String(1_500_000) },
      }),
    );
    expect(handback).toMatchObject({ kind: "allow", maxBodyBytes: HUB_HANDBACK_MAX_BODY_BYTES });

    const wakeCopy = defaultPolicy.inspect(
      request("/api/hub/wake-copy", {
        method: "PUT",
        headers: hubSignedJson,
      }),
    );
    expect(wakeCopy).toMatchObject({ kind: "allow", maxBodyBytes: HUB_WAKE_COPY_MAX_BODY_BYTES });

    const landFiles = defaultPolicy.inspect(
      request("/api/projects/repository-bootstrap/land-files", {
        method: "POST",
        headers: { ...sameOriginJson, "content-length": String(2 * 1_024 * 1_024) },
      }),
    );
    expect(landFiles).toMatchObject({
      kind: "allow",
      maxBodyBytes: REPOSITORY_BOOTSTRAP_LAND_FILES_MAX_BODY_BYTES,
    });

    const videoClip = defaultPolicy.inspect(
      request("/api/video/clip?ticket=abc", {
        method: "GET",
        headers: { origin, "sec-fetch-site": "same-origin" },
      }),
    );
    expect(videoClip).toMatchObject({ kind: "allow", maxResponseBytes: 10 * 1_024 * 1_024 });

    expect(
      defaultPolicy.inspect(
        request("/api/sandbox-restrictions?projectId=00000000-0000-4000-8000-000000000001", {
          method: "GET",
          headers: { origin, "sec-fetch-site": "same-origin" },
        }),
      ),
    ).toMatchObject({ kind: "allow" });

    expect(
      defaultPolicy.inspect(
        request("/api/todos/changes?after=0", {
          method: "GET",
          headers: { origin, "sec-fetch-site": "same-origin" },
        }),
      ),
    ).toMatchObject({ kind: "allow" });
  });

  it("forwards terminal-session handoff and server-project vitals routes for authenticated product dispatch and rejects invalid methods or queries", () => {
    const routePolicy = createRemoteRoutePolicy({ origin });
    const inspect = (path: string, method: "GET" | "POST") =>
      routePolicy.inspect(
        request(path, {
          method,
          headers: {
            origin,
            "sec-fetch-site": "same-origin",
            ...(method === "POST" ? { "content-type": "application/json" } : {}),
          },
          ...(method === "POST" ? { body: "{}" } : {}),
        }),
      );

    for (const path of ["/api/terminal-sessions/list", "/api/terminal-sessions/history"]) {
      expect(inspect(path, "POST")).toMatchObject({
        kind: "allow",
        surface: "authenticated-product",
      });
      expect(inspect(path, "GET")).toMatchObject({ kind: "reject" });
      expect(inspect(`${path}?projectId=p1`, "POST")).toMatchObject({ kind: "reject" });
      expect(classifyProductAction(new Request(`${origin}${path}`, { method: "POST" }))).toBe(
        undefined,
      );
    }

    const resources =
      "/api/server-projects/resources?projectId=00000000-0000-4000-8000-000000000001";
    expect(inspect(resources, "GET")).toMatchObject({
      kind: "allow",
      surface: "authenticated-product",
    });
    expect(inspect("/api/server-projects/resources", "POST")).toMatchObject({ kind: "reject" });
    expect(classifyProductAction(new Request(`${origin}${resources}`, { method: "GET" }))).toBe(
      undefined,
    );
  });

  it("admits paired organization device-code sign-in POST routes while keeping desktop sign-in routes host-local", () => {
    const defaultPolicy = createRemoteRoutePolicy({ origin });
    const sameOriginJson = {
      origin,
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
    };

    for (const path of [
      "/api/providers/device-sign-in/begin",
      "/api/providers/device-sign-in/poll",
    ]) {
      expect(
        defaultPolicy.inspect(request(path, { method: "POST", headers: sameOriginJson })),
      ).toMatchObject({ kind: "allow", surface: "authenticated-product" });
      expect(
        defaultPolicy.inspect(
          request(path, {
            method: "GET",
            headers: { origin, "sec-fetch-site": "same-origin" },
          }),
        ),
      ).toMatchObject({ kind: "reject" });
      expect(classifyProductAction(request(path, { method: "POST" }))).toBeUndefined();
    }

    expect(
      defaultPolicy.inspect(
        request("/api/desktop/provider-sign-in/begin", {
          method: "POST",
          headers: sameOriginJson,
        }),
      ),
    ).toMatchObject({ kind: "reject" });
  });

  it("allows relayed authenticated Canvas design-page document reads with the sandboxed policy while keeping pre-auth design-page refused over relay", async () => {
    const ticket = "a".repeat(43);
    const authenticatedProduct = vi.fn(
      async () =>
        new Response("<!doctype html><html><body>OK</body></html>", {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
    );
    const preAuth = vi.fn(async () => new Response("<p>pre-auth</p>"));
    const fixture = handler({
      policy: policy({ maxResponseBytes: 4_096 }),
      authenticatedProduct,
      preAuth,
    });
    const relayedFacts = {
      sourceClass: "lan-private" as const,
      sourceKey: "relay:peer-1",
      relayed: true as const,
    };

    const relayedPreAuth = await fixture.route(
      request(`/api/canvas/design-page?ticket=${ticket}`, {
        headers: { "sec-fetch-site": "same-origin", "sec-fetch-dest": "iframe" },
      }),
      relayedFacts,
    );
    expect(relayedPreAuth.status).toBe(403);
    expect(await relayedPreAuth.json()).toEqual({
      status: "refused",
      kind: "relayed-admin-refused",
    });
    expect(preAuth).not.toHaveBeenCalled();

    const relayedAuthenticated = await fixture.route(
      request(`/api/canvas/design-page-document?ticket=${ticket}`, {
        headers: { "sec-fetch-site": "same-origin", "sec-fetch-dest": "empty" },
      }),
      relayedFacts,
    );
    expect(relayedAuthenticated.status).toBe(200);
    expect(relayedAuthenticated.headers.get("content-security-policy")).toBe(
      "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'",
    );
    expect(await relayedAuthenticated.text()).toContain("OK");
    expect(authenticatedProduct).toHaveBeenCalledOnce();

    // Browser navigations or frame loads (`document`, `iframe`) are refused before auth strips headers.
    for (const forbiddenDest of ["document", "iframe", "script"] as const) {
      const refusedDest = await fixture.route(
        request(`/api/canvas/design-page-document?ticket=${ticket}`, {
          headers: { "sec-fetch-site": "same-origin", "sec-fetch-dest": forbiddenDest },
        }),
        relayedFacts,
      );
      expect(refusedDest.status).toBe(403);
    }
    expect(authenticatedProduct).toHaveBeenCalledOnce();
    expect(
      classifyProductAction(
        request(`/api/canvas/design-page-document?ticket=${ticket}`, { method: "GET" }),
      ),
    ).toBe("project.overview.read");
  });
});
