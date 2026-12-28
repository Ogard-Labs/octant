import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AGENT_ACCESS_ORIGIN, createRemoteDevicePrincipal } from "./clientPrincipal";
import { Journal } from "./persistence/journal";
import { applyMigrations, MIGRATIONS } from "./persistence/migrations";
import { createPhase1RuntimeRegistries } from "./persistence/runtimeRegistry";
import { openSqlite } from "./persistence/sqlitePort";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import {
  createLoopbackSupportBundleRouteHandler,
  createSupportBundleRouteHandler,
  createSupportBundleSaveRouteHandler,
} from "./supportBundleRoutes";
import { categorizeSupportBundleDestination } from "@octant/domain";
import { WindowAuthorityStore } from "./windowAuthorityStore";

const NOW = "2026-10-31T10:00:00.000Z";
const nowMs = new Date(NOW).getTime();
const windowId = "70000000-0000-4000-8000-000000000001";
const BRIDGE_SECRET = "bridge-secret-for-the-save-route";
const capability = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnop0";

const directories: Array<string> = [];
afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function setup(options: { readonly whileGathering?: () => void } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "octant-support-bundle-routes-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "octant.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => NOW);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => NOW,
  });
  const windowAuthorityStore = new WindowAuthorityStore();
  windowAuthorityStore.register({ windowId: windowId as never, capability, now: nowMs });
  let built = 0;
  const dependencies = {
    windowAuthorityStore,
    desktopBridgeSecret: BRIDGE_SECRET,
    now: () => nowMs,
    sources: () => {
      built += 1;
      return {
        connection,
        journal,
        octantVersion: "0.9.0-test",
        clock: () => NOW,
        providers: () => ({ instances: [], observed: [] }),
        readCrashRecords: async () => {
          options.whileGathering?.();
          return [];
        },
        checkoutSettings: () => undefined,
        checkoutThreadPolicies: () => [],
        platformCapabilities: [],
        hostDiagnostics: () => ({
          identity: { hostId: "h", instanceId: "i", endpoint: "e", serviceMode: "foreground" },
          version: { server: "0.9.0-test", wire: "1" },
          store: { state: "ready", integrity: "ok" },
          replay: { journalHead: 0, projections: 0 },
          clients: { connected: 1 },
          capabilities: [],
          work: { active: 0, attentionRequired: false },
        }),
        hostHealth: () => ({
          slowStatementCount: 0,
          slowStatementWorstMs: 0,
          eventLoopLagCount: 0,
          eventLoopLagWorstMs: 0,
        }),
      };
    },
  };
  // The loopback chain is the host's own composition of the two.
  const deviceRoutes = createSupportBundleRouteHandler(dependencies);
  const saveRoutes = createSupportBundleSaveRouteHandler(dependencies);
  const handler = createLoopbackSupportBundleRouteHandler(dependencies);
  return {
    handler,
    deviceRoutes,
    saveRoutes,
    connection,
    directory,
    windowAuthorityStore,
    builds: () => built,
  };
}

function call(
  path: string,
  options: { method?: string; body?: unknown; capability?: string; hostname?: string } = {},
): Request {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (options.capability !== undefined) {
    headers["x-octant-window-capability"] = options.capability;
  }
  return new Request(`http://${options.hostname ?? "127.0.0.1"}:3100${path}`, {
    method: options.method ?? "POST",
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

describe("support bundle routes", () => {
  it("ignores paths that are not the bundle's", async () => {
    expect(await setup().handler(call("/api/other"))).toBeUndefined();
  });

  it("answers a preflight with an empty 204 that names the allowed headers", async () => {
    const { handler, builds } = setup();
    const request = new Request("http://127.0.0.1:3100/api/diagnostics/bundle", {
      method: "OPTIONS",
      headers: { origin: "http://localhost:5173" },
    });
    const response = await handler(request);
    expect(response?.status).toBe(204);
    expect(await response!.text()).toBe("");
    expect(response!.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
    expect(response!.headers.get("access-control-allow-headers")).toContain(
      "x-octant-window-capability",
    );
    expect(builds()).toBe(0);
  });

  it("lists what a bundle holds for a local window, without recording anything", async () => {
    const { handler, connection } = setup();
    const response = await handler(
      call("/api/diagnostics/bundle/preview", { method: "GET", capability }),
    );
    expect(response?.status).toBe(200);
    const body = (await response!.json()) as { sections: Array<{ id: string }> };
    expect(body.sections.map((section) => section.id)).toContain("host-log");
    const rows = connection.prepare("SELECT count(*) AS n FROM event_journal").get() as {
      n: number;
    };
    expect(rows.n).toBe(0);
  });

  it("previews only local diagnostic facts without exporting or recording a hand-over", async () => {
    const { handler, connection } = setup();
    const response = await handler(call("/api/diagnostics/triage", { method: "GET", capability }));
    expect(response?.status).toBe(200);
    expect(await response?.json()).toEqual({
      host: { version: "0.9.0-test" },
      system: { platform: process.platform, architecture: process.arch },
      providers: { enabled: 0, unavailable: 0, unauthenticated: 0, stopped: 0, unknown: 0 },
    });
    expect(connection.prepare("SELECT count(*) AS n FROM event_journal").get()).toEqual({ n: 0 });
  });

  it("withholds unavailable crash counts and does not fall back to the broad preview", async () => {
    const { handler, builds } = setup({
      whileGathering: () => {
        throw new Error("crash folder unavailable");
      },
    });
    const response = await handler(call("/api/diagnostics/triage", { method: "GET", capability }));
    expect(response?.status).toBe(200);
    expect(await response?.json()).not.toHaveProperty("crashes");
    expect(builds()).toBe(1);
  });

  it("hands a local window the bundle files and journals the category", async () => {
    const { handler, connection } = setup();
    const response = await handler(
      call("/api/diagnostics/bundle", { capability, body: { destinationCategory: "desktop" } }),
    );
    expect(response?.status).toBe(200);
    const body = (await response!.json()) as { kind: string; files: Array<{ path: string }> };
    expect(body.kind).toBe("exported");
    expect(body.files.map((file) => file.path)).toContain("readme.txt");
    const row = connection
      .prepare("SELECT payload_json AS payload FROM event_journal WHERE event_name = ?")
      .get("diagnostics.support-bundle-exported@1") as { payload: string };
    expect(JSON.parse(row.payload).receipt.destinationCategory).toBe("desktop");
  });

  it("still serves `octant diagnostics export` on the loopback chain: the list, then the files under the category it names for its target", async () => {
    const { handler, connection } = setup();
    const listing = await handler(
      call("/api/diagnostics/bundle/preview", { method: "GET", capability }),
    );
    expect(listing?.status).toBe(200);
    const target = join(tmpdir(), "support", "bundle.zip");
    const category = categorizeSupportBundleDestination(target, "/Users/someone-else");
    const exported = await handler(
      call("/api/diagnostics/bundle", { capability, body: { destinationCategory: category } }),
    );
    expect(exported?.status).toBe(200);
    expect(((await exported!.json()) as { kind: string }).kind).toBe("exported");
    const row = connection
      .prepare("SELECT payload_json AS payload FROM event_journal WHERE event_name = ?")
      .get("diagnostics.support-bundle-exported@1") as { payload: string };
    expect(JSON.parse(row.payload).receipt.destinationCategory).toBe(category);
  });

  it("refuses a destination that is a path rather than a category", async () => {
    const { handler, builds } = setup();
    const response = await handler(
      call("/api/diagnostics/bundle", {
        capability,
        body: { destinationCategory: "/Users/ada/Desktop" },
      }),
    );
    expect(response?.status).toBe(400);
    expect(builds()).toBe(0);
  });

  const deviceId = "22222222-2222-4222-8222-222222222222";
  const devicePrincipal = (
    extra: Partial<Parameters<typeof createRemoteDevicePrincipal>[0]> = {},
  ) =>
    createRemoteDevicePrincipal({
      hostId: "11111111-1111-4111-8111-111111111111" as never,
      deviceId: deviceId as never,
      credentialGeneration: 1,
      origin: "https://octant.example",
      protocolVersion: 1,
      capabilityDigest: "b".repeat(64),
      sessionId: "33333333-3333-4333-8333-333333333333" as never,
      ...extra,
    });
  const asDevice = (request: Request, principal: ReturnType<typeof devicePrincipal>) => {
    bindPrincipalRouteContext(request, { principal, scopeId: windowId as never });
    return request;
  };

  it("hands a device the host's own person paired the list and the files, journaled as that device", async () => {
    const { deviceRoutes, connection } = setup();
    const person = devicePrincipal({ admittedBy: "host-person" });
    const preview = await deviceRoutes(
      asDevice(call("/api/diagnostics/bundle/preview", { method: "GET" }), person),
    );
    expect(preview?.status).toBe(200);
    const response = await deviceRoutes(
      asDevice(
        call("/api/diagnostics/bundle", { body: { destinationCategory: "browser-download" } }),
        person,
      ),
    );
    expect(response?.status).toBe(200);
    expect(((await response!.json()) as { kind: string }).kind).toBe("exported");
    const row = connection
      .prepare("SELECT actor_json AS actor FROM event_journal WHERE event_name = ?")
      .get("diagnostics.support-bundle-exported@1") as { actor: string };
    expect(JSON.parse(row.actor)).toMatchObject({ kind: "remote-device", deviceId });
  });

  it("journals no hand-over when the device's request ended while the bundle was built", async () => {
    const ended = new AbortController();
    // The gateway ends a device's open requests when its level is lowered.
    const { deviceRoutes, connection } = setup({ whileGathering: () => ended.abort() });
    const request = new Request(
      call("/api/diagnostics/bundle", { body: { destinationCategory: "browser-download" } }),
      { signal: ended.signal },
    );
    const answered = await deviceRoutes(
      asDevice(request, devicePrincipal({ admittedBy: "host-person" })),
    );
    expect(answered?.status).toBe(422);
    expect(
      connection
        .prepare("SELECT count(*) AS count FROM event_journal WHERE event_name = ?")
        .get("diagnostics.support-bundle-exported@1"),
    ).toMatchObject({ count: 0 });
  });

  it("refuses a restricted device, a hub-introduced device, a device below Full and an agent grant", async () => {
    const { deviceRoutes, builds } = setup();
    const refused = [
      devicePrincipal(),
      devicePrincipal({ admittedBy: "hub-roster" }),
      devicePrincipal({ admittedBy: "host-person", accessLevel: "approve-and-steer" }),
      devicePrincipal({ origin: AGENT_ACCESS_ORIGIN }),
    ];
    for (const principal of refused) {
      for (const request of [
        call("/api/diagnostics/bundle/preview", { method: "GET" }),
        call("/api/diagnostics/bundle", { body: { destinationCategory: "browser-download" } }),
      ]) {
        expect((await deviceRoutes(asDevice(request, principal)))?.status).toBe(403);
      }
    }
    expect(builds()).toBe(0);
  });

  it("denies troubleshooting to paired clients and agent grants before gathering facts", async () => {
    const { deviceRoutes, builds } = setup();
    for (const principal of [
      devicePrincipal({ admittedBy: "host-person" }),
      devicePrincipal({ origin: AGENT_ACCESS_ORIGIN }),
    ]) {
      const request = asDevice(call("/api/diagnostics/triage", { method: "GET" }), principal);
      expect((await deviceRoutes(request))?.status).toBe(403);
    }
    expect(builds()).toBe(0);
  });

  it("never serves the desktop save to the routes a device reaches", async () => {
    const { deviceRoutes, builds } = setup();
    const request = call("/api/diagnostics/bundle/save", { body: { absolutePath: "/tmp/x.zip" } });
    expect(
      await deviceRoutes(asDevice(request, devicePrincipal({ admittedBy: "host-person" }))),
    ).toBeUndefined();
    expect(builds()).toBe(0);
  });

  it("refuses a request that is not loopback, has no capability, or has the wrong method", async () => {
    const { handler, builds } = setup();
    expect(
      (
        await handler(
          call("/api/diagnostics/bundle/preview", {
            method: "GET",
            capability,
            hostname: "octant.example.com",
          }),
        )
      )?.status,
    ).toBe(400);
    expect(
      (await handler(call("/api/diagnostics/bundle/preview", { method: "GET" })))?.status,
    ).toBe(401);
    expect(
      (await handler(call("/api/diagnostics/bundle", { method: "GET", capability })))?.status,
    ).toBe(405);
    expect(builds()).toBe(0);
  });

  describe("save to the path the person chose in the native dialog", () => {
    const save = (path: string, body: unknown, headers: Record<string, string> = {}) =>
      new Request(`http://127.0.0.1:3100${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      });
    const secret = { "x-octant-desktop-secret": BRIDGE_SECRET };

    it("writes a zip there, journals only the category, and answers with the file name", async () => {
      const { handler, connection, directory } = setup();
      const target = join(directory, "octant-diagnostics.zip");
      const response = await handler(
        save("/api/diagnostics/bundle/save", { absolutePath: target }, secret),
      );
      expect(response?.status).toBe(200);
      const text = await response!.text();
      expect(JSON.parse(text)).toMatchObject({ kind: "saved", fileName: "octant-diagnostics.zip" });
      expect(text).not.toContain(directory);
      expect(readFileSync(target).readUInt32LE(0)).toBe(0x04034b50);
      expect(readdirSync(directory).filter((name) => name.endsWith(".tmp"))).toEqual([]);
      const row = connection
        .prepare("SELECT payload_json AS payload FROM event_journal WHERE event_name = ?")
        .get("diagnostics.support-bundle-exported@1") as { payload: string };
      expect(JSON.parse(row.payload).receipt.destinationCategory).toBe("chosen-by-person");
      expect(row.payload).not.toContain(directory);
    });

    it("refuses a caller without the desktop secret, with an origin, or with a relative path", async () => {
      const { handler, directory } = setup();
      const target = join(directory, "never.zip");
      const refusals = [
        await handler(save("/api/diagnostics/bundle/save", { absolutePath: target })),
        await handler(
          save(
            "/api/diagnostics/bundle/save",
            { absolutePath: target },
            { "x-octant-desktop-secret": "wrong" },
          ),
        ),
        await handler(
          save(
            "/api/diagnostics/bundle/save",
            { absolutePath: target },
            { ...secret, origin: "http://localhost:5173" },
          ),
        ),
        await handler(save("/api/diagnostics/bundle/save", { absolutePath: "never.zip" }, secret)),
        await handler(
          save("/api/diagnostics/bundle/save", { absolutePath: target, extra: 1 }, secret),
        ),
      ];
      expect(refusals.map((response) => response?.status)).toEqual([401, 401, 401, 400, 400]);
      expect(existsSync(target)).toBe(false);
    });

    it("lets a native main create a new file there but never replace one", async () => {
      const { handler, directory, windowAuthorityStore } = setup();
      const token = () => randomBytes(32).toString("base64url");
      const native = { capability: token(), nativeMainToken: token() };
      windowAuthorityStore.registerNative({
        windowId: "70000000-0000-4000-8000-000000000002" as never,
        ...native,
        rendererIdentity: token(),
        source: {
          kind: "native-nightly",
          processRegistration: token(),
          incarnation: "6".repeat(64),
          generation: 1,
        },
        now: nowMs,
      });
      const headers = {
        "x-octant-window-capability": native.capability,
        "x-octant-native-main-authority": native.nativeMainToken,
      };
      const fresh = join(directory, "new.zip");
      const created = await handler(
        save("/api/diagnostics/bundle/save", { absolutePath: fresh }, headers),
      );
      expect(created?.status).toBe(200);
      expect(readFileSync(fresh).readUInt32LE(0)).toBe(0x04034b50);

      const existing = join(directory, "keep.txt");
      writeFileSync(existing, "keep me");
      const refused = await handler(
        save("/api/diagnostics/bundle/save", { absolutePath: existing }, headers),
      );
      expect(refused?.status).toBe(409);
      expect(readFileSync(existing, "utf8")).toBe("keep me");
      expect(readdirSync(directory).filter((name) => name.endsWith(".tmp"))).toEqual([]);

      // Stable's main keeps replacing the file its own save dialog confirmed.
      const replaced = await handler(
        save("/api/diagnostics/bundle/save", { absolutePath: existing }, secret),
      );
      expect(replaced?.status).toBe(200);
      expect(readFileSync(existing).readUInt32LE(0)).toBe(0x04034b50);
    });

    it("saves nothing and records nothing when the place cannot be written", async () => {
      const { handler, connection, directory } = setup();
      const response = await handler(
        save(
          "/api/diagnostics/bundle/save",
          { absolutePath: join(directory, "missing-folder", "x.zip") },
          secret,
        ),
      );
      expect(response?.status).toBe(422);
      expect(await response!.json()).toMatchObject({ kind: "failed" });
      const rows = connection
        .prepare("SELECT count(*) AS n FROM event_journal WHERE event_name = ?")
        .get("diagnostics.support-bundle-exported@1") as { n: number };
      expect(rows.n).toBe(0);
    });
  });
});
