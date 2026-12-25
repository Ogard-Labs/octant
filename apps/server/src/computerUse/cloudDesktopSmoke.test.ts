import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  decodeDesktopCredentialRef,
  decodeDesktopHostTag,
  decodeDesktopLeaseId,
  decodeEventActor,
  decodeUtcTimestamp,
  type DesktopRecipe,
} from "@octant/contracts";
import type { DesktopProvider } from "@octant/plugin-host/ports/desktop-provider";
import { createFakeDesktopProvider } from "../../../../packages/plugin-host/src/ports/fakeDesktopProvider";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { catchUpProjection } from "../persistence/projection";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { createDesktopLeaseService } from "./desktopLeaseService";
import {
  buildSmokeAcquireInput,
  buildSmokeRecipe,
  CLOUD_DESKTOP_SMOKE_TARGETS,
  prepareSmokeSpendCap,
  recordSmokeKillMarker,
  resolveSmokeTarget,
  smokeKillMarkerPath,
  verifySmokeRestartRecovery,
} from "./cloudDesktopHelpers.smoke";

const directories: Array<string> = [];
afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function createSmokeHost(options: {
  readonly stateDirectory: string;
  readonly hostTag: ReturnType<typeof decodeDesktopHostTag>;
  readonly provider: ReturnType<typeof createFakeDesktopProvider>["provider"];
  readonly recipe: DesktopRecipe;
}) {
  const connection = openSqlite(join(options.stateDirectory, "journal.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => new Date().toISOString());
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => new Date().toISOString(),
  });
  for (const projection of runtime.projections.all()) {
    catchUpProjection({ connection, journal, projection, clock: () => new Date().toISOString() });
  }
  const projection = runtime.desktopLeaseProjection;
  const service = createDesktopLeaseService({
    journal,
    projection,
    hostTag: options.hostTag,
    platform: process.platform,
    hasScreen: false,
    providers: () => [{ provider: options.provider, effective: true }],
    recipe: () => options.recipe,
    thread: () => ({ active: true, executionPolicy: "approval-gated" }),
    callerMayOpen: () => true,
    computerUseEnabled: () => true,
    confirm: async () => "declined",
    threadRoot: async () => options.stateDirectory,
    confirmTransfer: async () => "approved",
    systemActor: decodeEventActor({ kind: "system", actorId: randomUUID() }),
    now: () => Date.now(),
    uuid: randomUUID,
  });
  return { connection, journal, projection, service };
}

describe("cloud desktop smoke configuration and crash recovery", () => {
  it("exposes billed smoke targets for E2B, Boat.dev, and Cua cloud placements", () => {
    expect(Object.keys(CLOUD_DESKTOP_SMOKE_TARGETS)).toEqual([
      "e2b",
      "boat",
      "cua",
      "cua-other-machine",
      "cua-aws",
      "cua-gcp",
      "cua-modal",
    ]);
    expect(resolveSmokeTarget("e2b")?.billed).toBe(true);
    expect(resolveSmokeTarget("boat")?.billed).toBe(true);
    expect(resolveSmokeTarget("cua-aws")).toMatchObject({
      billed: true,
      reach: "daemon",
      billedIfHostStopsMinutes: 480,
    });
    expect(resolveSmokeTarget("cua-gcp")).toMatchObject({
      billed: true,
      reach: "daemon",
      billedIfHostStopsMinutes: 480,
    });
    expect(resolveSmokeTarget("cua-modal")).toMatchObject({
      billed: true,
      reach: "daemon",
      billedIfHostStopsMinutes: 1_440,
    });
  });

  it("refuses billed smoke acquires before calling the provider when hourly rate is missing, cap is unset, or cap is too low, and provisions once configured", async () => {
    const state = mkdtempSync(join(tmpdir(), "octant-cloud-smoke-spend-"));
    directories.push(state);
    const hostTag = decodeDesktopHostTag(randomUUID());
    const credentialRef = decodeDesktopCredentialRef(randomUUID());
    const person = decodeEventActor({ kind: "local-user", actorId: randomUUID() });
    const owner = { mode: "code" as const, threadId: randomUUID() };
    const caller = { owner, actor: person, scopeId: "smoke-window" };
    const target = resolveSmokeTarget("e2b");
    expect(target).toBeDefined();
    if (target === undefined) return;

    const { provider, backend } = createFakeDesktopProvider({
      id: String(target.id),
      locality: "cloud",
      billed: true,
    });

    // 1. Missing hourly cost -> spend-unestimated before calling provider
    const unpricedRecipe = buildSmokeRecipe({
      target,
      credentialRef,
      hourlyCostUsdCents: null,
    });
    const unpriced = createSmokeHost({
      stateDirectory: state,
      hostTag,
      provider,
      recipe: unpricedRecipe,
    });
    await unpriced.service.start();
    const callsAfterStart1 = backend.calls().length;
    await expect(
      unpriced.service.acquire(buildSmokeAcquireInput({ caller, target, recipe: unpricedRecipe })),
    ).resolves.toMatchObject({ status: "refused", reason: "spend-unestimated" });
    expect(backend.calls().slice(callsAfterStart1)).toEqual([]);
    unpriced.connection.close();

    // 2. Priced recipe, unset cap -> spend-cap-unset before calling provider
    const pricedRecipe = buildSmokeRecipe({
      target,
      credentialRef,
      hourlyCostUsdCents: 60,
    });
    const uncapped = createSmokeHost({
      stateDirectory: state,
      hostTag,
      provider,
      recipe: pricedRecipe,
    });
    await uncapped.service.start();
    const callsAfterStart2 = backend.calls().length;
    await expect(
      uncapped.service.acquire(buildSmokeAcquireInput({ caller, target, recipe: pricedRecipe })),
    ).resolves.toMatchObject({ status: "refused", reason: "spend-cap-unset" });
    expect(backend.calls().slice(callsAfterStart2)).toEqual([]);

    // 3. Cap below estimate (60c/hr for 40m = 40c estimate) -> spend-cap-reached before calling provider
    expect(
      prepareSmokeSpendCap({
        service: uncapped.service,
        actor: person,
        target,
        monthlyCapUsdCents: 20,
      }),
    ).toMatchObject({ status: "spend", summary: { monthlyCapUsdCents: 20 } });
    await expect(
      uncapped.service.acquire(buildSmokeAcquireInput({ caller, target, recipe: pricedRecipe })),
    ).resolves.toMatchObject({ status: "refused", reason: "spend-cap-reached" });
    expect(backend.calls().slice(callsAfterStart2)).toEqual([]);

    // 4. Affordable cap -> provisions through the real service checks
    expect(
      prepareSmokeSpendCap({
        service: uncapped.service,
        actor: person,
        target,
        monthlyCapUsdCents: 500,
      }),
    ).toMatchObject({ status: "spend", summary: { monthlyCapUsdCents: 500 } });
    const acquired = await uncapped.service.acquire(
      buildSmokeAcquireInput({ caller, target, recipe: pricedRecipe }),
    );
    expect(acquired.status).toBe("acquired");
    expect(backend.desktops()).toHaveLength(1);
    if (acquired.status === "acquired") {
      await uncapped.service.release({ ...caller, leaseId: acquired.lease.leaseId });
    }
    uncapped.connection.close();
  });

  it("refuses a restart check on fresh state when no kill marker proves a prior crash", async () => {
    const state = mkdtempSync(join(tmpdir(), "octant-cloud-smoke-empty-"));
    directories.push(state);
    const hostTag = decodeDesktopHostTag(randomUUID());
    const credentialRef = decodeDesktopCredentialRef(randomUUID());
    const target = resolveSmokeTarget("e2b");
    expect(target).toBeDefined();
    if (target === undefined) return;
    const { provider } = createFakeDesktopProvider({
      id: String(target.id),
      locality: "cloud",
      billed: true,
    });
    const recipe = buildSmokeRecipe({ target, credentialRef });
    const host = createSmokeHost({ stateDirectory: state, hostTag, provider, recipe });
    try {
      await expect(
        verifySmokeRestartRecovery({
          stateDirectory: state,
          providerName: "e2b",
          target,
          hostTag,
          account: credentialRef,
          driver: provider,
          projection: host.projection,
          service: host.service,
        }),
      ).resolves.toMatchObject({ status: "failed", reason: "missing-kill-marker" });
    } finally {
      host.connection.close();
    }
  });

  it("proves kill-to-restart recovery for the created lease while preserving unrelated resources and rejecting a repeat restart", async () => {
    const state = mkdtempSync(join(tmpdir(), "octant-cloud-smoke-recover-"));
    directories.push(state);
    const hostTag = decodeDesktopHostTag(randomUUID());
    const otherHostTag = decodeDesktopHostTag(randomUUID());
    const credentialRef = decodeDesktopCredentialRef(randomUUID());
    const person = decodeEventActor({ kind: "local-user", actorId: randomUUID() });
    const owner = { mode: "code" as const, threadId: randomUUID() };
    const caller = { owner, actor: person, scopeId: "smoke-window" };
    const target = resolveSmokeTarget("e2b");
    expect(target).toBeDefined();
    if (target === undefined) return;
    const { provider, backend } = createFakeDesktopProvider({
      id: String(target.id),
      locality: "cloud",
      billed: true,
    });
    // Plant an unrelated desktop belonging to another host in the same account.
    backend.plant({
      hostTag: otherHostTag,
      handle: {
        leaseId: decodeDesktopLeaseId(randomUUID()),
        resource: "other-host-vm",
        credentialRef,
      },
      providerExpiresAt: decodeUtcTimestamp(new Date(Date.now() + 3_600_000).toISOString()),
    });

    const recipe = buildSmokeRecipe({ target, credentialRef, hourlyCostUsdCents: 60 });
    const first = createSmokeHost({ stateDirectory: state, hostTag, provider, recipe });
    prepareSmokeSpendCap({
      service: first.service,
      actor: person,
      target,
      monthlyCapUsdCents: 500,
    });
    const acquired = await first.service.acquire(
      buildSmokeAcquireInput({ caller, target, recipe }),
    );
    expect(acquired.status).toBe("acquired");
    if (acquired.status !== "acquired") {
      first.connection.close();
      return;
    }
    const recorded = await recordSmokeKillMarker({
      stateDirectory: state,
      providerName: "e2b",
      target,
      hostTag,
      account: credentialRef,
      leaseId: acquired.lease.leaseId,
      driver: provider,
    });
    expect(recorded.status).toBe("recorded");
    // Simulate SIGKILL: close sqlite without releasing the lease.
    first.connection.close();

    // Restart on the same state directory and provider backend.
    const second = createSmokeHost({ stateDirectory: state, hostTag, provider, recipe });
    const verification = await verifySmokeRestartRecovery({
      stateDirectory: state,
      providerName: "e2b",
      target,
      hostTag,
      account: credentialRef,
      driver: provider,
      projection: second.projection,
      service: second.service,
    });
    expect(verification).toMatchObject({
      status: "passed",
      leaseId: String(acquired.lease.leaseId),
      reconciled: { released: 1, stillRunning: 0 },
    });
    // Unrelated resource on another host tag survives.
    expect(backend.desktops().map((desktop) => desktop.handle.resource)).toEqual(["other-host-vm"]);
    second.connection.close();

    // A second restart without another kill must fail instead of passing vacuously.
    const third = createSmokeHost({ stateDirectory: state, hostTag, provider, recipe });
    await expect(
      verifySmokeRestartRecovery({
        stateDirectory: state,
        providerName: "e2b",
        target,
        hostTag,
        account: credentialRef,
        driver: provider,
        projection: third.projection,
        service: third.service,
      }),
    ).resolves.toMatchObject({ status: "failed", reason: "missing-kill-marker" });
    third.connection.close();
  });

  it("reconciles an interrupted create stuck in provisioning when restart finds its tagged resource", async () => {
    const state = mkdtempSync(join(tmpdir(), "octant-cloud-smoke-interrupted-"));
    directories.push(state);
    const hostTag = decodeDesktopHostTag(randomUUID());
    const credentialRef = decodeDesktopCredentialRef(randomUUID());
    const person = decodeEventActor({ kind: "local-user", actorId: randomUUID() });
    const owner = { mode: "code" as const, threadId: randomUUID() };
    const caller = { owner, actor: person, scopeId: "smoke-window" };
    const target = resolveSmokeTarget("e2b");
    expect(target).toBeDefined();
    if (target === undefined) return;
    const { provider, backend } = createFakeDesktopProvider({
      id: String(target.id),
      locality: "cloud",
      billed: true,
    });
    let createdLeaseId: string | undefined;
    let releaseStalledAcquire: (() => void) | undefined;
    let markPlanted: (() => void) | undefined;
    const planted = new Promise<void>((resolve) => {
      markPlanted = resolve;
    });
    const stallingProvider: DesktopProvider = {
      ...provider,
      acquire: async (request) => {
        createdLeaseId = String(request.leaseId);
        backend.plant({
          hostTag: request.hostTag,
          handle: {
            leaseId: request.leaseId,
            resource: "interrupted-create-vm",
            ...(request.recipe.credentialRef === undefined
              ? {}
              : { credentialRef: request.recipe.credentialRef }),
          },
          providerExpiresAt: request.expiresAt,
        });
        markPlanted?.();
        await new Promise<void>((resolve) => {
          releaseStalledAcquire = resolve;
        });
        return { status: "cancelled" };
      },
    };
    const recipe = buildSmokeRecipe({ target, credentialRef, hourlyCostUsdCents: 60 });
    const first = createSmokeHost({
      stateDirectory: state,
      hostTag,
      provider: stallingProvider,
      recipe,
    });
    prepareSmokeSpendCap({
      service: first.service,
      actor: person,
      target,
      monthlyCapUsdCents: 500,
    });
    const inFlight = first.service.acquire(buildSmokeAcquireInput({ caller, target, recipe }));
    await planted;
    expect(createdLeaseId).toBeDefined();
    if (createdLeaseId === undefined) return;
    expect(first.projection.get(decodeDesktopLeaseId(createdLeaseId))?.lease.state).toBe(
      "provisioning",
    );
    writeFileSync(
      smokeKillMarkerPath(state),
      JSON.stringify({
        runId: randomUUID(),
        providerName: "e2b",
        providerId: String(target.id),
        hostTag: String(hostTag),
        leaseId: createdLeaseId,
        resource: "interrupted-create-vm",
        createdAt: new Date().toISOString(),
      }),
    );
    // Simulate a hard host crash mid-create: open a fresh host against the persisted journal.
    const restarted = createSmokeHost({ stateDirectory: state, hostTag, provider, recipe });
    try {
      await expect(
        verifySmokeRestartRecovery({
          stateDirectory: state,
          providerName: "e2b",
          target,
          hostTag,
          account: credentialRef,
          driver: provider,
          projection: restarted.projection,
          service: restarted.service,
        }),
      ).resolves.toMatchObject({
        status: "passed",
        leaseId: createdLeaseId,
        reconciled: { released: 1, stillRunning: 0 },
      });
      expect(backend.desktops()).toHaveLength(0);
    } finally {
      restarted.connection.close();
      first.connection.close();
      releaseStalledAcquire?.();
      await inFlight.catch(() => undefined);
    }
  });
});
