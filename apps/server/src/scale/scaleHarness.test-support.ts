import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { Effect } from "effect";
import { expect, vi } from "vitest";
import {
  createInMemoryDeviceKeyStore,
  createMachineChangeClient,
  createRemoteProductFetch,
  createRemoteSessionBridge,
  createShellClient,
  type ShellClient,
  type MachineChangeClient,
  openAppPairingCode,
} from "@octant/client-runtime";
import { buildPairingCode } from "@octant/domain";
import {
  makePersistenceLive,
  Persistence,
  type PersistenceService,
} from "../persistence/persistenceService";
import { openSqlite } from "../persistence/sqlitePort";
import { resolvePrivateListenerHostIdentity } from "../remote/privateListenerHostIdentity";
import { createSelfMadeListenerCertificateStore } from "../remote/selfMadeListenerCertificate";
import { startOctantServer, type ServeOptions } from "../server";
import {
  seedScaleStore,
  SCALE_FIXTURE,
  type ScaleFixtureOptions,
  type ScaleFixtureSummary,
} from "./scaleFixture";
import type { StatementCounter } from "./statementCounter.test-support";

const address = "100.101.102.103";
const build = "0.1.0";
const localOrigin = "http://127.0.0.1";
const desktopBridgeSecret = "disposable-scale-host";

/** The desktop lists, the paired phone's list and its open-thread reads, by name. */
export function scaleReads(
  seeded: ScaleFixtureSummary,
): ReadonlyArray<{ readonly name: string; readonly path: string }> {
  return [
    { name: "code-bootstrap", path: "/api/code/bootstrap" },
    { name: "code-navigation", path: "/api/code/navigation" },
    { name: "work-navigation", path: "/api/work/navigation" },
    { name: "chat-navigation", path: "/api/chat/navigation" },
    { name: "code-archived-page", path: "/api/code/archived?limit=50" },
    { name: "work-archived-page", path: "/api/work/threads/archived?limit=50" },
    { name: "thread.checkout", path: `/api/code/threads/${seeded.sampledCode.threadId}` },
    {
      name: "code-conversation-window",
      path: `/api/code/threads/${seeded.sampledCode.threadId}/conversation/window?limit=30`,
    },
    {
      name: "code-operation-events",
      path: `/api/code/threads/${seeded.liveCode.threadId}/operations/${seeded.liveCode.operationId}/events?afterCursor=0`,
    },
    { name: "thread.folder", path: `/api/work/threads/${seeded.firstThreadIds.work}` },
    {
      name: "work-turns-window",
      path: `/api/work/turns/window/${seeded.firstThreadIds.work}?limit=30`,
    },
    { name: "chat-bootstrap", path: "/api/chat/bootstrap" },
    { name: "work-bootstrap", path: "/api/work/threads/bootstrap" },
    { name: "thread-list", path: "/api/thread-list" },
    { name: "thread.text", path: `/api/chat/threads/${seeded.firstThreadIds.chat}` },
    {
      name: "chat-window",
      path: `/api/chat/threads/${seeded.firstThreadIds.chat}/window?limit=30`,
    },
  ];
}

export interface ScaleHost {
  readonly persistence: PersistenceService;
  readonly summary: ScaleFixtureSummary;
  readonly databasePath: string;
  /** A GET as the host's own person's paired phone sends it. */
  readonly get: (path: string) => Promise<Response>;
  readonly windowShell: ShellClient;
  readonly renderer: {
    readonly origin: string;
    readonly windowId: string;
    readonly capability: string;
    readonly fetch: typeof globalThis.fetch;
  };
  readonly windowGet: (path: string) => Promise<Response>;
  readonly windowChanges: MachineChangeClient;
  readonly phoneChanges: MachineChangeClient;
  /**
   * Runs `body` with `Date.now` held still, so host caches that expire by age
   * answer every read in it alike however slow the machine is. The Projects
   * bootstrap is kept for one second: a run where that second ran out between
   * a warm read and the measured one counted 17 more statements.
   */
  readonly withClockHeld: <T>(body: () => Promise<T>) => Promise<T>;
}

/**
 * Seeds the scale store, starts the host on it, pairs one device, and runs
 * `body`. Reads go through the paired device's session: that is the route the
 * phone's thread reads take, and the one that admits a checkout thread by id.
 */
export async function withScaleHost<A>(input: {
  readonly directory: string;
  readonly counter: StatementCounter;
  readonly fixture?: ScaleFixtureOptions;
  readonly body: (host: ScaleHost) => Promise<A>;
}): Promise<A> {
  const { directory, counter } = input;
  let outcome: { readonly value: A } | undefined;
  // Services keep the `Date.now` they were built with, so the spy goes in before
  // the host starts; it passes through to the real clock except in
  // `withClockHeld`.
  const realNow = Date.now;
  const clock = vi.spyOn(Date, "now");
  const withClockHeld = async <T>(body: () => Promise<T>): Promise<T> => {
    clock.mockReturnValue(realNow());
    try {
      return await body();
    } finally {
      clock.mockImplementation(realNow);
    }
  };
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const persistence = yield* Persistence;
        const summary = seedScaleStore(persistence, input.fixture ?? SCALE_FIXTURE);
        // A host start applies the search views' backlog in catch-up before it
        // serves. Seeding in place skips that start, so the backlog is applied
        // here; left to the timer, its chunks ran between the reads being timed
        // and added about one chunk to each.
        persistence.journal.flushDerivedViews();
        const certificate = createSelfMadeListenerCertificateStore({
          dataDirectory: directory,
        }).ensure(address);
        if (certificate.status !== "ready") throw new Error(certificate.code);
        let localFetch: ServeOptions["fetch"] | undefined;
        let remoteFetch: ServeOptions["fetch"] | undefined;
        const remoteFacts = () =>
          ({
            listenerTrust: "remote",
            sourceClass: "tailscale",
            sourceKey: "scale-budget-fixture",
          }) as const;
        const origin = `https://${address}:8443`;
        yield* startOctantServer({
          hostname: "127.0.0.1",
          port: 0,
          version: build,
          desktopBridgeSecret,
          serve(options) {
            localFetch = options.fetch;
            return { url: new URL(localOrigin), stop() {} };
          },
          remoteServe(options) {
            remoteFetch = options.fetch;
            return { url: new URL(origin), stop() {} };
          },
          remoteListener: {
            config: { hostname: address, port: 8443, origin, tls: certificate.tls },
            services: {
              ...resolvePrivateListenerHostIdentity({
                dataDirectory: directory,
                connection: persistence.connection,
              }),
              connection: persistence.connection,
              journal: persistence.journal,
              serverBuildVersion: build,
              webAssets: async () => new Response(null, { status: 404 }),
            },
          },
        });
        yield* Effect.promise(async () => {
          if (localFetch === undefined || remoteFetch === undefined)
            throw new Error("Host did not bind");
          const dispatchLocal = localFetch;
          const dispatchRemote = remoteFetch;
          const capability = "A".repeat(43);
          const windowId = randomUUID();
          const registered = await dispatchLocal(
            new Request(`${localOrigin}/api/desktop/window-authorities`, {
              method: "POST",
              headers: { "x-octant-desktop-secret": desktopBridgeSecret },
              body: JSON.stringify({ windowId, capability }),
            }),
          );
          expect(registered.ok).toBe(true);
          const admin = (path: string, body: object) =>
            dispatchLocal(
              new Request(`${localOrigin}/api/desktop/remote/${path}`, {
                method: "POST",
                headers: {
                  "content-type": "application/json",
                  "x-octant-desktop-secret": desktopBridgeSecret,
                  "x-octant-window-capability": capability,
                },
                body: JSON.stringify(body),
              }),
            );
          const ticketResponse = await admin("pairing-tickets", { sourceClass: "tailscale" });
          expect(ticketResponse.status).toBe(201);
          const { ticket } = await ticketResponse.json();
          const built = buildPairingCode({
            origin,
            ticketId: ticket.ticketId,
            ticketProof: ticket.ticketProof,
            pin: certificate.tlsPin,
          });
          if (built.status !== "built") throw new Error(built.reason);
          const deviceKeyStore = createInMemoryDeviceKeyStore();
          const dispatchFetch: typeof fetch = Object.assign(
            async (...args: Parameters<typeof fetch>) => {
              const request = new Request(...args);
              request.headers.set("host", new URL(origin).host);
              return await dispatchRemote(request, remoteFacts());
            },
            { preconnect() {} },
          );
          const opened = await openAppPairingCode({
            code: built.code,
            transport: () => ({ status: "available" as const, fetch: dispatchFetch }),
            webBuildVersion: build,
            deviceKeyStore,
          });
          if (opened.status !== "opened") throw new Error(opened.message);
          const claimed = await opened.claim("Scale budget client");
          if (claimed.status !== "claimed") throw new Error(claimed.message);
          expect(
            (await admin("pairing-requests/approve", { ticketId: ticket.ticketId })).status,
          ).toBe(201);
          const status = await opened.client.pollPairingStatus({
            ticket: opened.ticket,
            claim: claimed.claim,
          });
          if (status.kind !== "approved") throw new Error(`Pairing ${status.kind}`);
          const bridge = createRemoteSessionBridge({ fetch: dispatchFetch, deviceKeyStore });
          // Bun's test runner has no vi.waitFor. Follow the bridge until its
          // initial handshake succeeds or fails on either runtime.
          const ready = Promise.withResolvers<void>();
          const unsubscribe = bridge.subscribe(({ kind }) => {
            if (kind === "ready") ready.resolve();
            if (kind === "unauthorized" || kind === "incompatible" || kind === "unavailable")
              ready.reject(new Error(`Scale host pairing failed (${kind})`));
          });
          bridge.connect(status.approval);
          await ready.promise.finally(unsubscribe);
          const get = (path: string) => {
            const connection = bridge.connection();
            if (connection === undefined) throw new Error("Missing paired connection");
            const [pathname = path, query] = path.split("?");
            return connection.authenticatedFetch({
              method: "GET",
              path: pathname,
              ...(query === undefined ? {} : { query: `?${query}` }),
            });
          };
          const windowFetch: typeof fetch = Object.assign(
            async (...args: Parameters<typeof fetch>) => {
              const incoming =
                args.length === 1 && args[0] instanceof Request ? args[0] : new Request(...args);
              const url = new URL(incoming.url);
              if (
                !incoming.headers.has("origin") &&
                (incoming.method === "POST" || url.pathname.startsWith("/api/shell/"))
              ) {
                const headers = new Headers(incoming.headers);
                headers.set("origin", url.origin);
                return dispatchLocal(new Request(incoming, { headers, signal: incoming.signal }));
              }
              return dispatchLocal(incoming);
            },
            { preconnect() {} },
          );
          outcome = {
            value: await input.body({
              persistence,
              summary,
              databasePath: join(directory, "octant.sqlite3"),
              renderer: { origin: localOrigin, windowId, capability, fetch: windowFetch },
              get,
              windowShell: createShellClient({
                baseUrl: localOrigin,
                windowCapability: capability,
                fetch: windowFetch,
              }),
              windowGet: (path) =>
                windowFetch(new URL(path, localOrigin), {
                  headers: { "x-octant-window-capability": capability },
                }),
              windowChanges: createMachineChangeClient({
                baseUrl: localOrigin,
                fetch: windowFetch,
                windowCapability: capability,
              }),
              phoneChanges: createMachineChangeClient({
                baseUrl: localOrigin,
                fetch: createRemoteProductFetch({ bridge }),
                windowCapability: "",
              }),
              withClockHeld,
            }),
          };
        });
      }),
    ).pipe(
      Effect.provide(
        makePersistenceLive({
          dataDirectory: directory,
          openConnection: (path) => counter.wrap(openSqlite(path)),
        }),
      ),
    ),
  ).finally(() => clock.mockRestore());
  if (outcome === undefined) throw new Error("The scale host did not run");
  return outcome.value;
}
