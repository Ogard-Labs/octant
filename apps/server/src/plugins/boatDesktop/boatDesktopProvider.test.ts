import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  decodeDesktopHostTag,
  decodeDesktopLeaseId,
  decodeDesktopRecipe,
  decodeEventActor,
  decodeUtcTimestamp,
  type DesktopRecipe,
} from "@octant/contracts";
import { decodeComputerControlCommand } from "@octant/contracts/computer-use-plugin";
import {
  DESKTOP_CREDENTIAL_REJECTED,
  type DesktopProvider,
} from "@octant/plugin-host/ports/desktop-provider";
import { runDesktopProviderConformance } from "@octant/plugin-host/ports/desktop-provider-conformance";
import { createDesktopHttpsPort } from "../../computerUse/desktopHttpsPort";
import { createDesktopLeaseService } from "../../computerUse/desktopLeaseService";
import { Journal } from "../../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../../persistence/migrations";
import { catchUpProjection } from "../../persistence/projection";
import { createPhase1RuntimeRegistries } from "../../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../../persistence/sqlitePort";
import {
  BOAT_DESKTOP_HOSTS,
  BOAT_HOST_LABEL_KEY,
  BOAT_LEASE_LABEL_KEY,
  createBoatDesktopProvider,
} from "./boatDesktopProvider";
import {
  RECORDED_BOAT_API_KEY,
  RecordedBoat,
  type RecordedBoatScenario,
} from "./boatRecordedApi.test-support";

const START = Date.parse("2026-12-11T09:00:00.000Z");
const MINUTE = 60_000;
const credentialRef = "b4000000-0000-4000-8000-0000000000c1";
const recipe: DesktopRecipe = decodeDesktopRecipe({
  providerId: "boat",
  credentialRef,
  hourlyCostUsdCents: 4,
  screen: { width: 1280, height: 800 },
  network: "none",
  leaseMinutes: 30,
  maximumLeaseMinutes: 240,
  idleMinutes: 15,
});
const hostTag = decodeDesktopHostTag("b4000000-0000-4000-8000-0000000000aa");
const ELEMENT_CLICK = decodeComputerControlCommand({
  operation: "click",
  observationId: randomUUID(),
  elementIndex: 0,
});

function driverOver(
  boat: RecordedBoat,
  clock: () => number = () => Date.now(),
  key = RECORDED_BOAT_API_KEY,
): DesktopProvider {
  const port = createDesktopHttpsPort({
    hosts: () => BOAT_DESKTOP_HOSTS,
    credentialPermitted: (ref) => String(ref) === credentialRef,
    credential: async () => key,
    fetch: boat.fetch,
  });
  return createBoatDesktopProvider(port, {
    now: clock,
    pollDelayMs: 0,
    deletePollDelayMs: 0,
    maxDeletePolls: 5,
  });
}

function harness(scenario: RecordedBoatScenario = {}, key = RECORDED_BOAT_API_KEY) {
  const clock = { now: START };
  const boat = new RecordedBoat(scenario, () => clock.now);
  return { clock, boat, provider: driverOver(boat, () => clock.now, key) };
}

async function acquired(
  provider: DesktopProvider,
  overrideRecipe: DesktopRecipe = recipe,
  minutes = 30,
) {
  const leaseId = decodeDesktopLeaseId(randomUUID());
  const result = await provider.acquire({
    leaseId,
    hostTag,
    recipe: overrideRecipe,
    expiresAt: decodeUtcTimestamp(new Date(START + minutes * MINUTE).toISOString()),
    signal: new AbortController().signal,
  });
  if (result.status !== "acquired") throw new Error(`not acquired: ${JSON.stringify(result)}`);
  return { leaseId, result };
}

const directories: Array<string> = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function hostProcess(connection: SqliteConnection, provider: DesktopProvider) {
  const runtime = createPhase1RuntimeRegistries();
  const clock = () => new Date(START).toISOString();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock,
  });
  for (const projection of runtime.projections.all()) {
    catchUpProjection({ connection, journal, projection, clock });
  }
  const service = createDesktopLeaseService({
    journal,
    projection: runtime.desktopLeaseProjection,
    hostTag,
    platform: "linux",
    hasScreen: false,
    providers: () => [{ provider, effective: true }],
    recipe: () => recipe,
    thread: () => ({ active: true, executionPolicy: "full-access" }),
    callerMayOpen: () => true,
    computerUseEnabled: () => true,
    confirm: async () => "declined",
    threadRoot: async () => undefined,
    confirmTransfer: async () => "declined",
    systemActor: decodeEventActor({
      kind: "system",
      actorId: "b4000000-0000-4000-8000-0000000000b4",
    }),
    now: () => START,
    uuid: randomUUID,
    teardownTimeoutMs: 2_000,
  });
  service.setSpendCap({
    actor: decodeEventActor({
      kind: "local-user",
      actorId: "b4000000-0000-4000-8000-0000000000b5",
    }),
    monthlyCapUsdCents: 1_000_000,
  });
  return service;
}

describe("Boat.dev desktop provider", () => {
  it("keeps the desktop-provider seam's promises against a recorded Boat.dev API", async () => {
    const backends = new WeakMap<DesktopProvider, RecordedBoat>();
    await expect(
      runDesktopProviderConformance({
        create: (scenario) => {
          const boat = new RecordedBoat({
            ...(scenario.providerDeclinesExtension ? { holdsTimeoutAtMs: 45 * MINUTE } : {}),
            ...(scenario.desktopOutlivesDestroy ? { outlivesDelete: true } : {}),
          });
          const provider = driverOver(boat);
          backends.set(provider, boat);
          return provider;
        },
        restarted: (previous) => {
          const boat = backends.get(previous);
          if (boat === undefined) throw new Error("no recorded Boat for that driver");
          return driverOver(boat);
        },
        recipe,
        unsupportedCommand: ELEMENT_CLICK,
      }),
    ).resolves.toEqual({
      stoppedWhenCancelled: true,
      taggedWhatItCreated: true,
      setProviderExpiryWhenBilled: true,
      extendedOnlyWhenConfirmed: true,
      reportedAbsenceOnlyWhenAbsent: true,
      refusedUnsupportedCommand: true,
      foundAfterRestart: true,
    });
  });

  it("creates an isolated tagged Boat VM with noEnv, snapshots off, monitoring off, and offline network policy", async () => {
    const { boat, provider } = harness();
    const { leaseId, result } = await acquired(provider);
    const [sandbox] = boat.sandboxes();
    expect(sandbox?.labels).toEqual({
      [BOAT_LEASE_LABEL_KEY]: String(leaseId),
      [BOAT_HOST_LABEL_KEY]: String(hostTag),
    });
    expect(sandbox?.createBody).toEqual({
      type: "default",
      ttlSeconds: 30 * 60 + 120,
      snapshots: false,
      monitoring: false,
      noEnv: true,
      labels: {
        [BOAT_LEASE_LABEL_KEY]: String(leaseId),
        [BOAT_HOST_LABEL_KEY]: String(hostTag),
      },
      network: {
        mode: "deny",
        inbound: "boat-only",
      },
    });
    expect(result.providerExpiresAt).toBe(new Date(START + 32 * MINUTE).toISOString());
    const createRequest = boat
      .requests()
      .find((entry) => entry.method === "POST" && entry.path === "/api/v1/sandboxes");
    expect(createRequest?.headers["idempotency-key"]).toBe(String(leaseId).toLowerCase());
  });

  it("refuses explicitly when Boat's plan gates network controls instead of falling back to open network", async () => {
    const { boat, provider } = harness({ planRefusesNetworkPolicy: true });
    const result = await provider.acquire({
      leaseId: decodeDesktopLeaseId(randomUUID()),
      hostTag,
      recipe,
      expiresAt: decodeUtcTimestamp(new Date(START + 30 * MINUTE).toISOString()),
      signal: new AbortController().signal,
    });
    expect(result).toEqual({ status: "refused", reason: "network-policy-plan-required" });
    expect(boat.sandboxes()).toEqual([]);
  });

  it("reports credential-rejected when Boat answers 401", async () => {
    const { provider } = harness({}, "boat_wrong_key");
    const result = await provider.acquire({
      leaseId: decodeDesktopLeaseId(randomUUID()),
      hostTag,
      recipe,
      expiresAt: decodeUtcTimestamp(new Date(START + 30 * MINUTE).toISOString()),
      signal: new AbortController().signal,
    });
    expect(result).toEqual({ status: "refused", reason: DESKTOP_CREDENTIAL_REJECTED });
  });

  it("transfers an app, launches it, captures PNG frames, delivers input, and verifies async 202 deletion", async () => {
    const { boat, provider } = harness({ asyncDeletePolls: 2 });
    const { result } = await acquired(provider);

    await expect(
      provider.deliver(result.handle, "demo-app", new TextEncoder().encode("#!/bin/sh\necho hi\n")),
    ).resolves.toEqual({ status: "delivered" });

    const launched = await provider.control(
      result.handle,
      decodeComputerControlCommand({ operation: "launch", appId: "demo-app" }),
    );
    expect(launched.kind).toBe("windows");

    const screen = await provider.screen(result.handle);
    expect(screen.status).toBe("ready");
    if (screen.status !== "ready") return;
    const frame = await screen.screen.frame();
    expect(frame.status).toBe("frame");
    if (frame.status === "frame") {
      expect(frame.frame.mediaType).toBe("image/png");
      expect(frame.frame.width).toBe(2);
      expect(frame.frame.height).toBe(2);
    }
    await expect(
      screen.screen.input({ kind: "pointer", action: "down", button: "left", x: 10, y: 20 }),
    ).resolves.toEqual({ status: "delivered" });
    await expect(screen.screen.input({ kind: "text", text: "ok" })).resolves.toEqual({
      status: "delivered",
    });

    await expect(provider.release(result.handle)).resolves.toEqual({ status: "released" });
    const deleteReq = boat.requests().find((entry) => entry.method === "DELETE");
    expect(deleteReq?.headers["x-ascii-confirm-delete"]).toBe(result.handle.resource);
    await expect(provider.verifyGone(result.handle)).resolves.toEqual({ status: "gone" });
    expect(boat.sandboxes()).toEqual([]);
  });

  it("paginates tagged sandboxes and destroys orphans after a simulated host crash", async () => {
    const boat = new RecordedBoat({ pageSize: 1 });
    const dir = mkdtempSync(join(tmpdir(), "octant-boat-crash-"));
    directories.push(dir);
    const connection = openSqlite(join(dir, "octant.sqlite3"));
    applyMigrations(connection, MIGRATIONS, () => new Date(START).toISOString());

    const before = hostProcess(
      connection,
      driverOver(boat, () => START),
    );
    const person = decodeEventActor({
      kind: "local-user",
      actorId: "b4000000-0000-4000-8000-0000000000b1",
    });
    const first = await before.acquire({
      owner: { mode: "code", threadId: "b4000000-0000-4000-8000-000000000001" },
      actor: person,
      confirmedProvider: recipe.providerId,
      confirmedEstimateUsdCents: 16,
    });
    expect(first.status).toBe("acquired");
    expect(boat.sandboxes()).toHaveLength(1);

    // Restart with a fresh driver holding no in-memory state.
    const after = hostProcess(
      connection,
      driverOver(boat, () => START),
    );
    await expect(after.start()).resolves.toEqual({
      released: 1,
      stillRunning: 0,
      orphansDestroyed: 0,
    });
    expect(boat.sandboxes()).toEqual([]);
    connection.close();
  });

  it("keeps to the imports a third-party desktop plugin could make", () => {
    const files = readdirSync(import.meta.dirname).filter(
      (name) =>
        name.endsWith(".ts") && !name.endsWith(".test.ts") && !name.endsWith(".test-support.ts"),
    );
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const source = readFileSync(join(import.meta.dirname, file), "utf8");
      for (const match of source.matchAll(
        /\bfrom\s+"([^"]+)"|\bimport\s*\(\s*"([^"]+)"|^\s*import\s+"([^"]+)"|\brequire\(\s*"([^"]+)"/gm,
      )) {
        const specifier = match[1] ?? match[2] ?? match[3] ?? match[4] ?? "";
        const allowed =
          specifier.startsWith("./") ||
          specifier === "@octant/contracts" ||
          specifier.startsWith("@octant/contracts/") ||
          specifier === "@octant/plugin-host/ports/desktop-provider";
        expect(allowed, `${file} imports ${specifier}`).toBe(true);
      }
      expect(source, `${file} reaches the network itself`).not.toMatch(/\bfetch\s*\(/);
    }
  });
});
