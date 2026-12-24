import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MOBILE_PRODUCT_BASE_URL,
  createMobileProductFetch,
  createRemoteProductFetch,
} from "@octant/client-runtime";
import { createHostUpdateClient } from "@octant/client-runtime/host-update-client";
import {
  AggregateId,
  HOST_UPDATE_AGGREGATE_TYPE,
  HOST_UPDATE_REQUESTED_EVENT_NAME,
  LOCAL_HOST_ID,
  decodeEventActor,
  decodeUtcTimestamp,
} from "@octant/contracts";
import {
  DEFAULT_FOLDER_ENVIRONMENT,
  writeHostUpdatePendingFile,
  writeHostUpdateResultFile,
} from "@octant/host-runtime";
import { Effect, Schema } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { HostUpdateService } from "../hostUpdateService";
import {
  makePersistenceLive,
  Persistence,
  type PersistenceService,
} from "../persistence/persistenceService";
import { startPairedTestHost } from "./pairedTestHost.test-support";

type Host = Effect.Success<ReturnType<typeof startPairedTestHost>>;
type Device = Awaited<ReturnType<Host["pair"]>>;

const requestId = () => Schema.decodeUnknownSync(AggregateId)(randomUUID());
const now = () => decodeUtcTimestamp(new Date().toISOString());

function fixture() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "octant-paired-updates-")));
  vi.stubEnv("HOME", home);
  vi.stubEnv(DEFAULT_FOLDER_ENVIRONMENT, join(home, "Octant"));
  vi.stubEnv("OCTANT_DATA_DIR", join(home, "data"));
  vi.stubEnv("OCTANT_INSTALL_ROOT", undefined);
  vi.stubEnv("OCTANT_UPDATE_FEED_BASE_URL", "https://updates.example.invalid");
  const fetchRelease = vi.fn(async () => new Response(null, { status: 503 }));
  vi.stubGlobal("fetch", fetchRelease);
  onTestFinished(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    rmSync(home, { recursive: true, force: true });
  });
  return { home, fetchRelease };
}

function withHost<T>(
  directory: string,
  tls: boolean,
  run: (host: Host, journal: PersistenceService["journal"]) => Promise<T>,
) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { journal } = yield* Persistence;
        const host = yield* startPairedTestHost(directory, tls);
        return yield* Effect.promise(() => run(host, journal));
      }),
    ).pipe(Effect.provide(makePersistenceLive({ dataDirectory: directory }))),
  );
}

async function withClient<T>(
  host: Host,
  device: Device,
  kind: "phone" | "browser",
  run: (client: ReturnType<typeof createHostUpdateClient>) => Promise<T>,
) {
  const { bridge, connect } = host.session(device);
  try {
    await connect();
    const phone = kind === "phone";
    const client = createHostUpdateClient({
      baseUrl: phone ? MOBILE_PRODUCT_BASE_URL : "http://127.0.0.1",
      windowCapability: "",
      fetch: phone
        ? createMobileProductFetch({
            hostId: device.approval.hostId,
            authenticatedFetch(request) {
              const connection = bridge.connection();
              if (!connection) throw new Error("Phone disconnected");
              return connection.authenticatedFetch(request);
            },
          })
        : createRemoteProductFetch({ bridge }),
    });
    return await run(client);
  } finally {
    bridge.disconnect();
  }
}

it(
  "rejects restricted phone updates over pinned TLS before any feed or install work",
  { timeout: 60_000 },
  async () => {
    const { home, fetchRelease } = fixture();
    const handle = vi.spyOn(HostUpdateService.prototype, "handle");
    await withHost(join(home, "data"), true, async (host) => {
      for (const level of ["read-only", "approve-and-steer"] as const) {
        const phone = await host.pair("phone", level);
        await withClient(host, phone, "phone", async (client) => {
          const intent = { requestId: requestId(), expectedCurrentVersion: "0.1.0" };
          const denied = { statusCode: 403 };
          await expect(client.inspect()).rejects.toMatchObject(denied);
          await expect(client.setPolicy({ mode: "manual" })).rejects.toMatchObject(denied);
          await expect(client.update({ action: "prepare", ...intent })).rejects.toMatchObject(
            denied,
          );
          await expect(
            client.update({ action: "start", ...intent, drain: { kind: "stop-now" } }),
          ).rejects.toMatchObject(denied);
        });
        host.nextPeer();
      }
      expect(handle).not.toHaveBeenCalled();
      expect(fetchRelease).not.toHaveBeenCalled();
      const owner = await host.pair("phone", "full");
      await withClient(host, owner, "phone", async (client) => {
        expect((await client.inspect()).history).toEqual([]);
        expect(await client.update({ action: "status", requestId: requestId() })).toMatchObject({
          state: "idle",
        });
        expect(handle).toHaveBeenCalledTimes(1);
      });
    });
  },
);

it(
  "keeps opposite fleet results separate across phone and browser reconnects and host restarts",
  { timeout: 90_000 },
  async () => {
    const { home, fetchRelease } = fixture();
    const id = requestId();
    const status = { action: "status", requestId: id } as const;
    const actor = decodeEventActor({ kind: "local-user", actorId: randomUUID() });

    // A fleet operation may use the same correlation ID on independent hosts.
    // Supply runner files and use the in-process listener so pairings survive a restart.
    async function prepare(name: string, fromVersion: string, toVersion: string) {
      const directory = join(home, name);
      const request = {
        requestId: id,
        actor,
        hostKind: "headless",
        fromVersion,
        toVersion,
        ring: "stable",
        drain: { kind: "wait", minutes: 1 },
      } as const;
      const devices = await withHost(directory, false, async (host, journal) => {
        const phone = await host.pair("phone", "full");
        const browser = await host.pair("browser", "full");
        const observer = await host.pair("phone", "read-only");
        const requestedAt = now();
        journal.append({
          aggregate: { aggregateType: HOST_UPDATE_AGGREGATE_TYPE, aggregateId: id },
          expectedVersion: 0,
          events: [
            {
              eventId: randomUUID(),
              eventName: HOST_UPDATE_REQUESTED_EVENT_NAME,
              eventVersion: 1,
              hostId: LOCAL_HOST_ID,
              correlationId: randomUUID(),
              actor,
              occurredAt: requestedAt,
              payload: { ...request, requestedAt },
            },
          ],
        });
        return { phone, browser, observer };
      });
      const intent = { ...request, schemaVersion: 1, storeMigration: true } as const;
      await writeHostUpdatePendingFile(join(directory, "state", "host-update-pending.json"), {
        ...intent,
        startedAt: now(),
      });
      return { directory, devices, intent };
    }
    const first = await prepare("first", "0.0.9", "0.1.0");
    const second = await prepare("second", "0.1.0", "0.2.0");
    expect(first.devices.phone.approval.hostId).not.toEqual(second.devices.phone.approval.hostId);

    async function observe(target: typeof first, state: "running" | "updated" | "rolled-back") {
      await withHost(target.directory, false, async (host) => {
        const read = async (kind: "phone" | "browser") =>
          withClient(host, target.devices[kind], kind, async (client) => {
            const step = state === "updated" ? "health-check" : "roll-back";
            const reply = await client.update(status);
            expect(reply).toMatchObject({
              requestId: id,
              state,
              ...(state === "running" ? {} : { step }),
              fromVersion: target.intent.fromVersion,
              toVersion: target.intent.toVersion,
              ...(state === "rolled-back"
                ? { storeRestored: true, failureReason: "health-check-failed" }
                : {}),
            });
            const snapshot = await client.inspect();
            expect(snapshot.history).toMatchObject(
              state === "running"
                ? []
                : [
                    {
                      requestId: id,
                      step,
                      outcome: state === "updated" ? "succeeded" : "rolled-back",
                    },
                  ],
            );
            expect(await client.update({ action: "status", requestId: requestId() })).toMatchObject(
              { state: "idle" },
            );
          });
        await withClient(host, target.devices.observer, "phone", async (client) => {
          await expect(client.update(status)).rejects.toMatchObject({ statusCode: 403 });
        });
        await Promise.all([read("browser"), read("phone")]);
      });
    }

    await observe(first, "running");
    await observe(second, "running");
    await writeHostUpdateResultFile(join(first.directory, "state", "host-update-result.json"), {
      ...first.intent,
      outcome: "updated",
      step: "health-check",
      completedAt: now(),
    });
    await observe(first, "updated");
    await observe(second, "running");
    await writeHostUpdateResultFile(join(second.directory, "state", "host-update-result.json"), {
      ...second.intent,
      outcome: "rolled-back",
      step: "roll-back",
      storeRestored: true,
      failureReason: "health-check-failed",
      completedAt: now(),
    });
    await observe(second, "rolled-back");
    // Verify the final restart has only journal history to read.
    for (const { directory } of [first, second]) {
      expect(existsSync(join(directory, "state", "host-update-result.json"))).toBe(false);
      expect(existsSync(join(directory, "state", "host-update-pending.json"))).toBe(false);
    }
    await observe(first, "updated");
    await observe(second, "rolled-back");
    expect(fetchRelease).not.toHaveBeenCalled();
  },
);
