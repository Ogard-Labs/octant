import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import {
  decodeLocalUsageHistoryResponse,
  decodeProviderInstance,
  type UsageHistoryDriver,
} from "@octant/contracts";
import type { ProviderLocalUsageHistorySource } from "@octant/provider-sdk";
import { createLocalUsageHistoryRouteHandler } from "./localUsageHistoryRoutes";
import { createRemoteDevicePrincipal } from "./clientPrincipal";
import { bindPrincipalRouteContext } from "./principalRouteContext";
import { createCodexLocalUsageHistorySource } from "./providers/codexUsageHistory";
import { configuredUsageHistorySources } from "./providers/providerUsageHistorySources";
import { createLocalUsageHistoryLastReadStore } from "./persistence/localUsageHistoryLastReadStore";
import { WindowAuthorityStore } from "./windowAuthorityStore";

const windowId = "10000000-0000-4000-8000-000000000001" as never;
const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

function source(
  sourceKind = "codex",
  sourceInstallationId = "install-1",
): ProviderLocalUsageHistorySource {
  return {
    sourceKind,
    read: () =>
      Effect.succeed({
        records: [],
        coverage: {
          sourceKind,
          sourceInstallationId,
          status: "ready",
          scannedFileCount: 0,
          acceptedRecordCount: 0,
          omittedRecordCount: 0,
          truncated: false,
          hasMore: false,
          detail: "synthetic",
        },
      } as never),
  };
}

describe("local provider usage history route", () => {
  it("serves bounded local aggregates only with a live window capability", async () => {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: Date.now() });
    const handler = createLocalUsageHistoryRouteHandler({
      windowAuthorityStore: store,
      sources: [source()],
      clock: () => "2026-09-09T12:00:00.000Z",
    });
    const response = await handler(
      new Request("http://127.0.0.1/api/usage/local-history", {
        method: "POST",
        headers: {
          origin: "null",
          "content-type": "application/json",
          "x-octant-window-capability": capability,
        },
        body: JSON.stringify({
          from: "2026-09-01T00:00:00.000Z",
          to: "2026-09-09T23:59:59.999Z",
          timeZone: "UTC",
        }),
      }),
    );
    expect(response?.status).toBe(200);
    expect(await response?.json()).toMatchObject({
      source: "local-provider-history",
      totals: { requestCount: 0, sessionCount: 0, totalTokens: 0 },
      coverage: [{ sourceKind: "codex", status: "ready" }],
    });
  });

  it("continues a bounded Codex scan across fresh route source instances", async () => {
    const root = await mkdtemp(join(process.env.TMPDIR ?? "/tmp", "octant-route-resume-"));
    await mkdir(join(root, "sessions"), { recursive: true });
    await mkdir(join(root, "archived_sessions"), { recursive: true });
    const metadata = JSON.stringify({
      type: "session_meta",
      payload: { id: "route-session", base_instructions: { provenance: { model: "gpt-5.6-sol" } } },
    });
    const usage = JSON.stringify({
      timestamp: "2026-09-09T12:00:00.000Z",
      type: "event_msg",
      payload: {
        type: "token_count",
        thread_id: "route-session",
        info: {
          total_token_usage: { input_tokens: 20, output_tokens: 3 },
          last_token_usage: {
            input_tokens: 10,
            cached_input_tokens: 2,
            cache_write_input_tokens: 0,
            output_tokens: 3,
          },
        },
      },
    });
    await writeFile(join(root, "sessions", "rollout.jsonl"), `${metadata}\n${usage}\n`);
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: Date.now() });
    const handler = createLocalUsageHistoryRouteHandler({
      windowAuthorityStore: store,
      sources: () => [
        createCodexLocalUsageHistorySource({
          root,
          maxFileBytes: Buffer.byteLength(`${metadata}\n`),
        }),
      ],
    });
    const body = JSON.stringify({
      from: "2026-09-01T00:00:00.000Z",
      to: "2026-09-09T23:59:59.999Z",
      timeZone: "UTC",
    });
    const request = () =>
      new Request("http://127.0.0.1/api/usage/local-history", {
        method: "POST",
        headers: { "content-type": "application/json", "x-octant-window-capability": capability },
        body,
      });
    const [first, parallel] = await Promise.all([handler(request()), handler(request())]);
    expect(first?.status).toBe(200);
    expect(parallel?.status).toBe(200);
    if (first === undefined) throw new Error("expected the first route response");
    expect((await first.json()).coverage).toEqual(
      expect.arrayContaining([expect.objectContaining({ status: "partial", hasMore: true })]),
    );
    expect(await parallel?.json()).toMatchObject({
      totals: { requestCount: 1 },
      coverage: [expect.objectContaining({ status: "ready", hasMore: false })],
    });
    let latest: unknown;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await handler(request());
      expect(response?.status).toBe(200);
      latest = await response?.json();
      const coverage = (
        latest as { readonly coverage?: ReadonlyArray<{ readonly hasMore?: boolean }> }
      ).coverage;
      if (coverage?.every((entry) => entry.hasMore === false)) break;
    }
    expect(latest).toMatchObject({
      totals: { requestCount: 1, inputTokens: 10 },
      models: [expect.objectContaining({ key: "codex/gpt-5.6-sol" })],
      coverage: [expect.objectContaining({ status: "ready", hasMore: false })],
    });
  });

  it("refuses a bound remote principal even when the URL is loopback", async () => {
    const handler = createLocalUsageHistoryRouteHandler({
      windowAuthorityStore: new WindowAuthorityStore(),
      sources: [source()],
    });
    const request = new Request("http://127.0.0.1/api/usage/local-history", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        from: "2026-09-01T00:00:00.000Z",
        to: "2026-09-09T23:59:59.999Z",
        timeZone: "UTC",
      }),
    });
    const principal = createRemoteDevicePrincipal({
      hostId: "host-remote" as never,
      deviceId: "device-remote" as never,
      credentialGeneration: 1,
      origin: "http://127.0.0.1",
      protocolVersion: 1,
      capabilityDigest: "a".repeat(64),
      sessionId: "session-remote" as never,
    });
    bindPrincipalRouteContext(request, {
      principal,
      scopeId: "10000000-0000-4000-8000-000000000002" as never,
    });
    const response = await handler(request);
    expect(response?.status).toBe(403);
  });

  it("reads the history for a device the host's own person paired", async () => {
    const handler = createLocalUsageHistoryRouteHandler({
      windowAuthorityStore: new WindowAuthorityStore(),
      sources: [source()],
    });
    const request = new Request("http://127.0.0.1/api/usage/local-history", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        from: "2026-09-01T00:00:00.000Z",
        to: "2026-09-09T23:59:59.999Z",
        timeZone: "UTC",
      }),
    });
    bindPrincipalRouteContext(request, {
      principal: createRemoteDevicePrincipal({
        hostId: "host-remote" as never,
        deviceId: "device-remote" as never,
        credentialGeneration: 1,
        origin: "http://127.0.0.1",
        protocolVersion: 1,
        capabilityDigest: "a".repeat(64),
        sessionId: "session-remote" as never,
        admittedBy: "host-person",
      }),
      scopeId: "10000000-0000-4000-8000-000000000002" as never,
    });
    expect((await handler(request))?.status).toBe(200);
  });

  it("rejects inverted ranges and invalid timezones before reading files", async () => {
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: Date.now() });
    let sourceCalls = 0;
    const handler = createLocalUsageHistoryRouteHandler({
      windowAuthorityStore: store,
      sources: () => {
        sourceCalls += 1;
        return [source()];
      },
    });
    const request = (body: string) =>
      new Request("http://127.0.0.1/api/usage/local-history", {
        method: "POST",
        headers: { "content-type": "application/json", "x-octant-window-capability": capability },
        body,
      });
    const inverted = await handler(
      request(
        JSON.stringify({
          from: "2026-09-10T00:00:00.000Z",
          to: "2026-09-09T00:00:00.000Z",
          timeZone: "UTC",
        }),
      ),
    );
    const invalidTimezone = await handler(
      request(
        JSON.stringify({
          from: "2026-09-01T00:00:00.000Z",
          to: "2026-09-09T00:00:00.000Z",
          timeZone: "Not/AZone",
        }),
      ),
    );
    expect(inverted?.status).toBe(400);
    expect(invalidTimezone?.status).toBe(400);
    expect(sourceCalls).toBe(0);
  });

  it("excludes opted-out runtimes before opening their readers and isolates cached account sets", async () => {
    const account = (driverKind: "codex" | "pi", n: number, version = 1) =>
      decodeProviderInstance({
        id: `10000000-0000-4000-8000-00000000000${n}`,
        displayName: `${driverKind} ${n}`,
        driverKind,
        configuration: {
          kind: driverKind === "pi" ? "pi-rpc" : "codex-cli",
          binaryPath: `/bin/${driverKind}`,
        },
        enabled: true,
        environmentPolicy: "inherit-host",
        version,
        createdAt: "2026-09-01T00:00:00.000Z",
        updatedAt: "2026-09-01T00:00:00.000Z",
      });
    const first = account("codex", 1);
    const second = account("codex", 2);
    const pi = account("pi", 3);
    let instances = [first, second, pi];
    let disabled: ReadonlyArray<UsageHistoryDriver> | undefined;
    const opened: string[] = [];
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: Date.now() });
    const cache = new Map<string, string>();
    const handler = createLocalUsageHistoryRouteHandler({
      windowAuthorityStore: store,
      sources: () =>
        configuredUsageHistorySources(instances, disabled, (instance) => {
          opened.push(instance.driverKind);
          return source(instance.driverKind, instance.id);
        }),
      lastReadStore: {
        read: (key) => cache.get(key),
        write: (key, response) => void cache.set(key, response),
      },
    });
    const read = async () => {
      opened.length = 0;
      const response = await handler(
        new Request("http://127.0.0.1/api/usage/local-history", {
          method: "POST",
          headers: { "content-type": "application/json", "x-octant-window-capability": capability },
          body: JSON.stringify({
            from: "2026-09-01T00:00:00.000Z",
            to: "2026-09-09T23:59:59.999Z",
            timeZone: "UTC",
            preferLastRead: true,
          }),
        }),
      );
      expect(response?.status).toBe(200);
      return decodeLocalUsageHistoryResponse(await response?.json());
    };
    expect((await read()).coverage).toHaveLength(3);
    disabled = ["codex"];
    expect((await read()).coverage).toMatchObject([{ sourceKind: "pi" }]);
    expect(opened).toEqual(["pi"]);
    disabled = ["codex", "pi"];
    expect((await read()).coverage).toEqual([]);
    expect(opened).toEqual([]);
    disabled = [];
    instances = [pi, second, first];
    expect(await read()).toMatchObject({ fromLastRead: true });
    instances = [pi, first];
    expect((await read()).coverage).toHaveLength(2);
    instances = [pi, second];
    expect(await read()).not.toMatchObject({ fromLastRead: true });
    instances = [pi, account("codex", 2, 2)];
    expect(await read()).not.toMatchObject({ fromLastRead: true });
  });

  it("opens a repeated view at the host's last completed reading", async () => {
    const directory = await mkdtemp(join(process.env.TMPDIR ?? "/tmp", "octant-last-read-"));
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: Date.now() });
    let sourceCalls = 0;
    const counted: ProviderLocalUsageHistorySource = {
      sourceKind: "codex",
      read: () => {
        sourceCalls += 1;
        return Effect.succeed({
          records: [],
          coverage: {
            sourceKind: "codex",
            sourceInstallationId: "install-1",
            status: "ready",
            scannedFileCount: 0,
            acceptedRecordCount: 0,
            omittedRecordCount: 0,
            truncated: false,
            hasMore: false,
            detail: "synthetic",
          },
        } as never);
      },
    };
    const handler = createLocalUsageHistoryRouteHandler({
      windowAuthorityStore: store,
      sources: [counted],
      lastReadStore: createLocalUsageHistoryLastReadStore(
        join(directory, "local-usage-cache.sqlite3"),
      ),
      clock: () => "2026-09-09T12:00:00.000Z",
    });
    const request = (payload: unknown) =>
      new Request("http://127.0.0.1/api/usage/local-history", {
        method: "POST",
        headers: { "content-type": "application/json", "x-octant-window-capability": capability },
        body: JSON.stringify(payload),
      });
    const first = await handler(
      request({
        from: "2026-08-10T12:00:00.000Z",
        to: "2026-09-09T12:00:00.000Z",
        timeZone: "UTC",
      }),
    );
    expect(await first?.json()).toMatchObject({ queryAt: "2026-09-09T12:00:00.000Z" });
    expect(sourceCalls).toBe(1);

    // The same view a minute later: the window's instants differ, and the
    // answer is the earlier reading until the caller reads for real.
    const repeated = await handler(
      request({
        from: "2026-08-10T12:05:00.000Z",
        to: "2026-09-09T12:05:00.000Z",
        timeZone: "UTC",
        preferLastRead: true,
      }),
    );
    expect(await repeated?.json()).toMatchObject({
      fromLastRead: true,
      from: "2026-08-10T12:00:00.000Z",
      queryAt: "2026-09-09T12:00:00.000Z",
    });
    expect(sourceCalls).toBe(1);

    // A caller that wants the current answer still gets a read.
    const current = await handler(
      request({
        from: "2026-08-10T12:05:00.000Z",
        to: "2026-09-09T12:05:00.000Z",
        timeZone: "UTC",
      }),
    );
    expect(await current?.json()).not.toMatchObject({ fromLastRead: true });
    expect(sourceCalls).toBe(2);
  });

  it("keeps the last completed reading while a later scan still has more to do", async () => {
    const directory = await mkdtemp(join(process.env.TMPDIR ?? "/tmp", "octant-last-read-scan-"));
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: Date.now() });
    let sourceCalls = 0;
    let hasMore = false;
    const handler = createLocalUsageHistoryRouteHandler({
      windowAuthorityStore: store,
      sources: [
        {
          sourceKind: "codex",
          read: () => {
            sourceCalls += 1;
            return Effect.succeed({
              records: [],
              coverage: {
                sourceKind: "codex",
                sourceInstallationId: "install-1",
                status: hasMore ? "partial" : "ready",
                scannedFileCount: 1,
                acceptedRecordCount: 0,
                omittedRecordCount: 0,
                truncated: false,
                hasMore,
                detail: hasMore ? "synthetic partial scan" : "synthetic",
              },
            } as never);
          },
        },
      ],
      lastReadStore: createLocalUsageHistoryLastReadStore(
        join(directory, "local-usage-cache.sqlite3"),
      ),
      clock: () => "2026-09-09T12:00:00.000Z",
    });
    const request = (payload: unknown) =>
      new Request("http://127.0.0.1/api/usage/local-history", {
        method: "POST",
        headers: { "content-type": "application/json", "x-octant-window-capability": capability },
        body: JSON.stringify(payload),
      });
    const body = {
      from: "2026-08-10T12:00:00.000Z",
      to: "2026-09-09T12:00:00.000Z",
      timeZone: "UTC",
    };
    await handler(request(body));

    // The view is asked again while a scan is still incomplete. An interrupted
    // scan is not a total, so the surface keeps the reading that finished.
    hasMore = true;
    const interrupted = await handler(
      request({
        from: "2026-08-10T12:05:00.000Z",
        to: "2026-09-09T12:05:00.000Z",
        timeZone: "UTC",
        preferLastRead: true,
      }),
    );
    expect(await interrupted?.json()).toMatchObject({ fromLastRead: true });
    expect(sourceCalls).toBe(1);

    const scanned = await handler(
      request({
        from: "2026-08-10T12:05:00.000Z",
        to: "2026-09-09T12:05:00.000Z",
        timeZone: "UTC",
      }),
    );
    expect(await scanned?.json()).toMatchObject({
      coverage: [expect.objectContaining({ hasMore: true })],
    });
    const afterInterrupt = await handler(
      request({
        from: "2026-08-10T12:06:00.000Z",
        to: "2026-09-09T12:06:00.000Z",
        timeZone: "UTC",
        preferLastRead: true,
      }),
    );
    expect(await afterInterrupt?.json()).toMatchObject({
      fromLastRead: true,
      from: "2026-08-10T12:00:00.000Z",
    });
    expect(sourceCalls).toBe(2);
  });

  it("answers a repeated view from an unfinished reading when nothing has finished", async () => {
    const directory = await mkdtemp(join(process.env.TMPDIR ?? "/tmp", "octant-last-read-open-"));
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: Date.now() });
    let sourceCalls = 0;
    const handler = createLocalUsageHistoryRouteHandler({
      windowAuthorityStore: store,
      sources: [
        {
          sourceKind: "codex",
          read: () => {
            sourceCalls += 1;
            return Effect.succeed({
              records: [],
              coverage: {
                sourceKind: "codex",
                sourceInstallationId: "install-1",
                status: "partial",
                scannedFileCount: 1,
                acceptedRecordCount: 12,
                omittedRecordCount: 0,
                truncated: false,
                hasMore: true,
                detail: "synthetic unfinished scan",
              },
            } as never);
          },
        },
      ],
      lastReadStore: createLocalUsageHistoryLastReadStore(
        join(directory, "local-usage-cache.sqlite3"),
      ),
      clock: () => "2026-09-09T12:00:00.000Z",
    });
    const open = (offsetMinutes: number, preferLastRead = false) =>
      new Request("http://127.0.0.1/api/usage/local-history", {
        method: "POST",
        headers: { "content-type": "application/json", "x-octant-window-capability": capability },
        body: JSON.stringify({
          from: new Date(
            Date.parse("2026-09-09T12:00:00.000Z") - 30 * 86400000 + offsetMinutes * 60000,
          ).toISOString(),
          to: new Date(
            Date.parse("2026-09-09T12:00:00.000Z") + offsetMinutes * 60000,
          ).toISOString(),
          timeZone: "UTC",
          ...(preferLastRead ? { preferLastRead: true } : {}),
        }),
      });

    const first = await handler(open(0));
    expect(await first?.json()).toMatchObject({
      coverage: [expect.objectContaining({ hasMore: true })],
    });
    expect(sourceCalls).toBe(1);

    // The view is opened again while that reading is still unfinished. On a
    // large provider history that is the normal case, and the earlier reading
    // is the only answer the surface can paint at once.
    const repeated = await handler(open(5, true));
    expect(await repeated?.json()).toMatchObject({
      fromLastRead: true,
      queryAt: "2026-09-09T12:00:00.000Z",
    });
    expect(sourceCalls).toBe(1);
  });

  it("does not answer one window length from another window's last read", async () => {
    const directory = await mkdtemp(join(process.env.TMPDIR ?? "/tmp", "octant-last-read-window-"));
    const store = new WindowAuthorityStore();
    store.register({ windowId, capability, now: Date.now() });
    let sourceCalls = 0;
    const handler = createLocalUsageHistoryRouteHandler({
      windowAuthorityStore: store,
      sources: [
        {
          sourceKind: "codex",
          read: () => {
            sourceCalls += 1;
            return Effect.succeed({
              records: [],
              coverage: {
                sourceKind: "codex",
                sourceInstallationId: "install-1",
                status: "ready",
                scannedFileCount: 0,
                acceptedRecordCount: 0,
                omittedRecordCount: 0,
                truncated: false,
                hasMore: false,
                detail: "synthetic",
              },
            } as never);
          },
        },
      ],
      lastReadStore: createLocalUsageHistoryLastReadStore(
        join(directory, "local-usage-cache.sqlite3"),
      ),
      clock: () => "2026-09-09T12:00:00.000Z",
    });
    const request = (payload: unknown) =>
      new Request("http://127.0.0.1/api/usage/local-history", {
        method: "POST",
        headers: { "content-type": "application/json", "x-octant-window-capability": capability },
        body: JSON.stringify(payload),
      });
    await handler(
      request({
        from: "2026-08-10T12:00:00.000Z",
        to: "2026-09-09T12:00:00.000Z",
        timeZone: "UTC",
      }),
    );
    // Same view a minute later, but the window is five minutes longer. The
    // rounded day count is still 30, so a key over days would answer the
    // shorter window's totals for the longer one.
    const longer = await handler(
      request({
        from: "2026-08-10T12:00:00.000Z",
        to: "2026-09-09T12:05:00.000Z",
        timeZone: "UTC",
        preferLastRead: true,
      }),
    );
    expect(await longer?.json()).not.toMatchObject({ fromLastRead: true });
    expect(sourceCalls).toBe(2);
  });

  it("keeps the newer reading when an older one lands out of order", async () => {
    const directory = await mkdtemp(join(process.env.TMPDIR ?? "/tmp", "octant-last-read-order-"));
    const lastRead = createLocalUsageHistoryLastReadStore(
      join(directory, "local-usage-cache.sqlite3"),
    );
    // An interrupted scan finishes after the surface has already opened the
    // view again. Its reading is the older one and must not overwrite.
    lastRead.write("view", JSON.stringify({ queryAt: "2026-09-09T12:05:00.000Z" }), false);
    lastRead.write("view", JSON.stringify({ queryAt: "2026-09-09T12:00:00.000Z" }), false);
    expect(JSON.parse(lastRead.read("view") ?? "{}")).toMatchObject({
      queryAt: "2026-09-09T12:05:00.000Z",
    });
  });

  it("does not expose local history without window authority", async () => {
    const handler = createLocalUsageHistoryRouteHandler({
      windowAuthorityStore: new WindowAuthorityStore(),
      sources: [source()],
    });
    const response = await handler(
      new Request("http://127.0.0.1/api/usage/local-history", {
        method: "POST",
        body: JSON.stringify({
          from: "2026-09-01T00:00:00.000Z",
          to: "2026-09-09T23:59:59.999Z",
          timeZone: "UTC",
        }),
      }),
    );
    expect(response?.status).toBe(401);
  });
});
