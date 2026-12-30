import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeShellBootstrap, type ShellSettings } from "@octant/contracts";
import { Effect } from "effect";
import { expect, it } from "vitest";
import { makePersistenceLive } from "./persistence/persistenceService";
import { startOctantServer } from "./server";

const token = () => randomBytes(32).toString("base64url");
const base = "http://127.0.0.1:13774";
const origin = "octant-worktree://" + "53".repeat(24);
const broker = { "x-octant-desktop-secret": token() };
const windowId = randomUUID();
const registration = { windowId, capability: token(), rendererIdentity: token() };
const rotation = {
  windowId,
  expectedGeneration: 0,
  newCapability: token(),
  newRendererIdentity: token(),
  newExpectedOrigin: origin,
  previewProfile: true,
};
const bundled = {
  "x-octant-window-capability": registration.capability,
  "x-octant-renderer-identity": registration.rendererIdentity,
};
const headers = {
  origin,
  "x-octant-window-capability": rotation.newCapability,
  "x-octant-renderer-identity": rotation.newRendererIdentity,
};
const names = "Content-Type, X-Octant-Window-Capability, x-octant-renderer-identity";
const changes = "/api/machine/changes?afterSequence=0";
const bootstrapPath = "/api/shell/bootstrap";

function denied(response: Response): void {
  expect(response.status).toBe(403);
  expect(response.headers.has("access-control-allow-origin")).toBe(false);
}

function allowed(response: Response, status: number): void {
  expect(response.status).toBe(status);
  expect(response.headers.get("access-control-allow-origin")).toBe(origin);
  expect(response.headers.get("vary")).toContain("Origin");
}

function client(route: (request: Request) => Response | Promise<Response>) {
  const call = async (path: string, init: RequestInit = {}) =>
    route(new Request(base + path, { headers, ...init }));
  const manage = async (method: string, body: unknown) => {
    const response = await call("/api/desktop/window-authorities", {
      method,
      headers: broker,
      body: JSON.stringify(body),
    });
    expect(response.status).toBe(204);
  };
  const preflight = (method: string, requested = names, path = bootstrapPath) =>
    call(path, {
      method: "OPTIONS",
      headers: {
        origin,
        "access-control-request-method": method,
        "access-control-request-headers": requested,
      },
    });
  const openStream = async (requestHeaders: HeadersInit) => {
    const response = await call(changes, { headers: requestHeaders });
    expect(response.status).toBe(200);
    if (response.body === null) throw new Error("Missing machine changes.");
    const reader = response.body.getReader();
    expect((await reader.read()).done).toBe(false);
    return reader;
  };
  return { call, manage, preflight, openStream };
}

// Exercise the real loopback listener, including its administrator dispatch
// and the shared product dispatcher, against a disposable test store.
async function withHost(test: (api: ReturnType<typeof client>) => Promise<void>) {
  const dataDirectory = mkdtempSync(join(tmpdir(), "octant-worktree-preview-"));
  try {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          let api: ReturnType<typeof client> | undefined;
          yield* startOctantServer({
            hostname: "127.0.0.1",
            port: 13774,
            serviceMode: "desktop",
            desktopBridgeSecret: broker["x-octant-desktop-secret"],
            nightlyWorktreePreview: true,
            allowedRendererHttpOrigin: null,
            serve: (options) => {
              api = client(options.fetch);
              return { url: new URL(base), stop: () => undefined };
            },
          });
          const running = api;
          if (!running) throw new Error("Host did not start.");
          yield* Effect.promise(async () => {
            await running.manage("POST", registration);
            await test(running);
          });
        }),
      ).pipe(Effect.provide(makePersistenceLive({ dataDirectory }))),
    );
  } finally {
    rmSync(dataDirectory, { recursive: true, force: true });
  }
}

it("cuts off real machine changes on each switch and admits only the live origin's preflight", () =>
  withHost(async ({ call, manage, preflight, openStream }) => {
    denied(await preflight("POST"));
    expect((await call(bootstrapPath, { headers: bundled, method: "POST" })).status).toBe(200);
    const old = await openStream(bundled);
    await manage("PUT", rotation);
    await expect(old.read()).rejects.toMatchObject({ name: "AbortError" });
    // A desktop recovering a lost acknowledgement checks its proposed proofs
    // against the existing workspace without bootstrapping a second window.
    allowed(await call(bootstrapPath), 200);
    const preview = await openStream(headers);
    const standard = await preflight("POST");
    allowed(standard, 204);
    expect(standard.headers.has("access-control-allow-private-network")).toBe(false);
    const local = await call(bootstrapPath, {
      method: "OPTIONS",
      headers: {
        origin,
        "access-control-request-method": "POST",
        "access-control-request-private-network": "true",
      },
    });
    allowed(local, 204);
    expect(local.headers.get("access-control-allow-private-network")).toBe("true");
    allowed(await preflight("GET", "x-octant-window-capability", changes), 204);
    for (const [method, name] of [
      ["DELETE", "content-type"],
      ["GET", "x-octant-desktop-secret"],
      ["GET", "authorization"],
      ["TRACE", "content-type"],
    ] as const)
      denied(await preflight(method, name));
    const restored = {
      "x-octant-window-capability": token(),
      "x-octant-renderer-identity": token(),
    };
    await manage("PUT", {
      windowId,
      expectedGeneration: 1,
      newCapability: restored["x-octant-window-capability"],
      newRendererIdentity: restored["x-octant-renderer-identity"],
      newExpectedOrigin: null,
      previewProfile: false,
    });
    await expect(preview.read()).rejects.toMatchObject({ name: "AbortError" });
    expect((await call(bootstrapPath, { headers: restored })).status).toBe(200);
    denied(await preflight("POST"));
    denied(await call("/api/hosts"));
  }));

it("binds even pre-auth routes to the presenting window without granting authority to a sibling", () =>
  withHost(async ({ call, manage }) => {
    const sibling = { windowId: randomUUID(), capability: token(), rendererIdentity: token() };
    await manage("POST", sibling);
    const siblingHeaders = {
      "x-octant-window-capability": sibling.capability,
      "x-octant-renderer-identity": sibling.rendererIdentity,
    };
    await manage("PUT", rotation);
    for (const invalid of [
      { origin },
      { ...bundled, origin },
      { ...siblingHeaders, origin },
      { ...headers, origin: "null" },
      { ...headers, origin: "file://" },
      { ...headers, origin: base },
      { ...headers, origin: origin + "/" },
      { ...headers, origin: origin.replace("53", "54") },
      { ...headers, "x-octant-renderer-identity": registration.rendererIdentity },
      { ...headers, ...broker },
      { ...headers, upgrade: "websocket" },
      { ...headers, "sec-websocket-key": "present" },
      {
        "x-octant-window-capability": rotation.newCapability,
        "x-octant-renderer-identity": rotation.newRendererIdentity,
      },
    ])
      denied(await call("/api/hosts", { headers: invalid }));
    expect((await call(bootstrapPath, { headers: siblingHeaders, method: "POST" })).status).toBe(
      200,
    );
    const otherOrigin = "octant-worktree://" + "b1".repeat(24);
    await manage("PUT", {
      ...rotation,
      windowId: sibling.windowId,
      newCapability: token(),
      newRendererIdentity: token(),
      newExpectedOrigin: otherOrigin,
    });
    denied(await call("/api/hosts", { headers: { ...headers, origin: otherOrigin } }));
    allowed(await call("/api/hosts"), 200);
  }));

it("keeps administrative routes closed even to a valid renderer, with separate native workspace brokers", () =>
  withHost(async ({ call, manage, preflight }) => {
    await manage("PUT", rotation);
    for (const path of [
      "/api/desktop/private-listener/status",
      "/api/host-control/restore",
      "/api/desktop/window-authorities",
      "/api/host-control/lifecycle",
      "/api/desktop/hub/status",
      "/api/remote/devices",
      "/api/secret-stores/settings",
      "/api/shell/local-session",
      "/api/providers/credentials/set",
      "/api/desktop/provider-credentials/status",
      "/api/shell/launch-session",
      "/api/server-proxy/grants",
      "/api/not-classified",
    ]) {
      denied(await call(path));
      denied(await preflight("POST", names, path));
    }
    denied(await call("/api/host-control/thread-retention", { method: "POST" }));
    denied(await call("/api/server-projects", { method: "POST" }));
    const nativeCall = (path: string) =>
      call(path, {
        method: "POST",
        headers: { ...broker, "x-octant-window-capability": rotation.newCapability },
        body: "{}",
      });
    // Malformed requests reached the broker's own validation, without making any changes.
    expect((await nativeCall("/api/desktop/code-operation-approval-challenges")).status).toBe(400);
    expect((await nativeCall("/api/desktop/provider-credentials/set")).status).toBe(400);
    denied(await nativeCall("/api/desktop/provider-sign-in/begin"));
    denied(await nativeCall("/api/desktop/hub/webhooks/secret"));
  }));

it("preserves workspace access and ordinary settings without enabling pairing, host credentials or updates", () =>
  withHost(async ({ call, manage, preflight }) => {
    await manage("PUT", rotation);
    const bootstrap = await call(bootstrapPath, { method: "POST" });
    allowed(bootstrap, 200);
    const state = decodeShellBootstrap(await bootstrap.json());
    const changeSetting = (settings: Partial<ShellSettings>) =>
      call("/api/shell/commands", {
        method: "POST",
        body: JSON.stringify({
          kind: "replace-settings",
          windowId,
          expectedVersion: state.settingsVersion,
          settings: { ...state.settings, ...settings },
        }),
      });
    for (const path of [
      "/api/hosts",
      "/api/projects/bootstrap",
      "/api/server-projects",
      "/api/thread-list",
      "/api/providers/bootstrap",
      "/api/agent-grants/threads",
      "/api/host-control/thread-retention",
      "/api/canvas/inventory?projectId=" + randomUUID(),
    ]) {
      allowed(await call(path), 200);
    }
    allowed(await preflight("GET", names, "/api/server-projects"), 204);
    allowed(await preflight("GET", "x-octant-window-capability", "/api/canvas/inventory"), 204);
    allowed(await preflight("POST", names, "/api/browser/profiles"), 204);
    allowed(
      await call("/api/browser/profiles", {
        method: "POST",
        body: JSON.stringify({ kind: "list" }),
      }),
      200,
    );
    expect(
      (await changeSetting({ automaticUpdateChecks: !state.settings.automaticUpdateChecks }))
        .status,
    ).toBe(403);
    expect((await changeSetting({ pairedDeviceLifetime: "7-days" })).status).toBe(403);
    expect(
      (
        await changeSetting({
          computerUse: {
            ...state.settings.computerUse,
            automaticUpdates: false,
            automaticUpdatesChosen: true,
          },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await changeSetting({
          computerUse: { ...state.settings.computerUse, automaticUpdatesChosen: true },
        })
      ).status,
    ).toBe(403);
    expect(
      (await changeSetting({ providerCredentialPassThrough: { example: ["EXAMPLE_KEY"] } })).status,
    ).toBe(403);
    allowed(await changeSetting({ transcriptTextSize: "large" }), 200);
  }));
