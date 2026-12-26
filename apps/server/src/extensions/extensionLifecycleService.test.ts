import { ExtensionActivationScope } from "@octant/contracts/extensions";
import { randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ExtensionPackageManifest } from "@octant/contracts/extensions";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { rebuildProjection } from "../persistence/projection";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import {
  EXTENSION_AGGREGATE_TYPE,
  EXTENSION_LIFECYCLE_EVENT,
  readExtensionRecord,
  readUpdateLine,
  readVerifiedPublisherKey,
} from "../persistence/extensionProjection";
import {
  calculateExtensionPackageDigest,
  inspectExtensionPackage,
  type ExtensionArchiveEntry,
} from "./packageInspector";
import { ExtensionPackageStore, type ExtensionVersionReference } from "./extensionPackageStore";
import {
  ExtensionLifecycleService,
  NOOP_EXTENSION_SUPERVISOR,
  type ExtensionLifecycleFaultPoint,
  type ExtensionSupervisorPort,
} from "./extensionLifecycleService";
import { ExtensionSupervisor, type ExtensionRuntimeEvidence } from "./extensionSupervisor";
import {
  ExtensionActivationService,
  LOCAL_EXTENSION_ACTIVATION_POLICY,
} from "./extensionActivationService";

const directories: Array<string> = [];
const extensionId = "43000000-0000-4000-8000-000000000001";
const packageId = "43000000-0000-4000-8000-000000000002";
const now = "2026-07-28T12:00:00.000Z";

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map(async (directory) => {
      await makeWritable(directory);
      await rm(directory, { recursive: true, force: true });
    }),
  );
});

async function makeWritable(directory: string): Promise<void> {
  await chmod(directory, 0o700).catch(() => undefined);
  for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory()) await makeWritable(join(directory, entry.name));
    else await chmod(join(directory, entry.name), 0o600).catch(() => undefined);
  }
}

function inspection(
  version = "1.0.0",
  body = version,
  capabilities: ReadonlyArray<"mcp" | "shell" | "network" | "credentials"> = ["mcp"],
  component: Record<string, unknown> = {
    id: "server",
    kind: "mcp-server",
    displayName: "Server",
    declaredCapabilities: capabilities,
    entryPoint: "runtime/main.mjs",
  },
  modes: ReadonlyArray<"chat" | "work" | "code"> = ["code"],
  /** The publisher key the host verified for this version, when it is signed. */
  signedBy?: string,
) {
  const executable =
    component.entryPoint !== undefined &&
    component.kind !== "canvas-export-target" &&
    component.kind !== "provider-driver" &&
    component.kind !== "cloud-machine-target" &&
    component.kind !== "media-tool";
  const entries: ReadonlyArray<ExtensionArchiveEntry> = [
    {
      path: "runtime/main.mjs",
      kind: "file",
      content: new TextEncoder().encode(body),
      executable,
    },
  ];
  const manifest = {
    manifestVersion: 1,
    extensionId,
    packageId,
    slug: "lifecycle-fixture",
    displayName: "Lifecycle fixture",
    version,
    digest: `sha256:${"0".repeat(64)}`,
    source: { kind: "catalog", catalogId: "octant", entryId: "lifecycle-fixture" },
    provenance: {
      canonicalUrl: "https://example.com/lifecycle-fixture",
      publisher: "Example Publisher",
      ...(signedBy === undefined ? {} : { publisherKey: signedBy }),
      reviewed: false,
    },
    license: { kind: "spdx", identifier: "MIT" },
    compatibility: { platforms: ["macos"], modes, providerFamilies: [] },
    declaredCapabilities: capabilities,
    components: [component],
  };
  manifest.digest = calculateExtensionPackageDigest(manifest, entries);
  return inspectExtensionPackage({
    format: "zip",
    archiveBytes: 512,
    manifest,
    entries,
    expectedDigest: manifest.digest as never,
    appVersion: "1.0.0",
    platform: "darwin",
  });
}

const publisherKey = `ed25519:${"a".repeat(64)}`;

async function setup(
  options: {
    readonly fault?: ((point: ExtensionLifecycleFaultPoint) => void) | undefined;
    readonly supervisor?: ExtensionSupervisorPort;
    readonly isCompatible?: (manifest: ExtensionPackageManifest) => boolean;
  } = {},
) {
  const dataDirectory = await mkdtemp(join(tmpdir(), "octant-extension-lifecycle-"));
  directories.push(dataDirectory);
  const connection = openSqlite(join(dataDirectory, "octant.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
  const store = new ExtensionPackageStore({ dataDirectory, uuid: randomUUID });
  await store.initialize();
  const makeService = (overrides: Parameters<typeof setup>[0] = {}) => {
    const fault = "fault" in overrides ? overrides.fault : options.fault;
    return new ExtensionLifecycleService({
      connection,
      journal,
      store,
      supervisor: overrides.supervisor ?? options.supervisor ?? NOOP_EXTENSION_SUPERVISOR,
      uuid: randomUUID,
      clock: () => now,
      ...(fault === undefined ? {} : { fault }),
      ...((overrides.isCompatible ?? options.isCompatible) === undefined
        ? {}
        : { isCompatible: overrides.isCompatible ?? options.isCompatible }),
    });
  };
  return { dataDirectory, connection, journal, runtime, store, makeService };
}

function targetFor(value: ReturnType<typeof inspection>): ExtensionVersionReference {
  return {
    extensionId: value.manifest.extensionId,
    packageId: value.manifest.packageId,
    version: value.manifest.version,
    digest: value.manifest.digest,
  };
}

function debugAdapterComponent(declaration: Record<string, unknown> = {}) {
  return {
    id: "server",
    kind: "debug-adapter",
    displayName: "Node debugger",
    declaredCapabilities: [],
    entryPoint: "runtime/main.mjs",
    debugAdapter: {
      runtimes: ["node"],
      launchArguments: { program: "{{program}}", args: "{{args}}" },
      importTypes: ["node"],
      debugPorts: 0,
      ...declaration,
    },
  };
}

function lifecycleKinds(context: Awaited<ReturnType<typeof setup>>): ReadonlyArray<string> {
  const rows = context.connection
    .prepare("SELECT payload_json FROM event_journal WHERE event_name = ? ORDER BY global_sequence")
    .all(EXTENSION_LIFECYCLE_EVENT) as ReadonlyArray<{ readonly payload_json: string }>;
  return rows.map(
    (row) => (JSON.parse(row.payload_json) as { payload: { kind: string } }).payload.kind,
  );
}

function appendLifecycle(
  context: Awaited<ReturnType<typeof setup>>,
  payload:
    | {
        readonly kind: "install-committed";
        readonly transactionId: string;
        readonly packageId: string;
        readonly version: string;
        readonly digest: string;
        readonly manifest: unknown;
      }
    | { readonly kind: "source-trust-changed"; readonly trusted: boolean }
    | { readonly kind: "plugin-desired-state-changed"; readonly desired: boolean }
    | {
        readonly kind: "component-desired-state-changed";
        readonly componentId: "server";
        readonly desired: boolean;
      },
): void {
  const current = readExtensionRecord(context.connection, extensionId);
  context.journal.append({
    aggregate: { aggregateType: EXTENSION_AGGREGATE_TYPE, aggregateId: extensionId },
    expectedVersion: current?.aggregateVersion ?? 0,
    events: [
      {
        eventId: randomUUID(),
        eventName: EXTENSION_LIFECYCLE_EVENT,
        eventVersion: 1,
        correlationId: randomUUID(),
        actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
        occurredAt: now,
        payload: { eventVersion: 1, extensionId, payload },
      },
    ],
  });
}

describe("journaled extension lifecycle and startup reconciliation", () => {
  it("retires a stored driver before and after rebuild without disabling its MCP sibling", async () => {
    const context = await setup();
    const original = inspection().manifest;
    const driver = {
      id: "driver" as never,
      kind: "provider-driver" as const,
      displayName: "Old driver",
      entryPoint: "entry:driver",
      declaredCapabilities: [] as const,
    };
    appendLifecycle(context, {
      kind: "install-committed",
      transactionId: randomUUID(),
      packageId,
      version: original.version,
      digest: original.digest,
      manifest: { ...original, components: [...original.components, driver] },
    });
    // A checkpoint from before retirement still has the original trust instructions.
    context.connection
      .prepare(
        "UPDATE extension_package_projection SET record_json = json_set(record_json, '$.diagnostics[0].message', ?) WHERE extension_id = ?",
      )
      .run("An outside provider driver stays quarantined until you trust its source.", extensionId);
    const service = context.makeService();
    const before = service.snapshot();
    expect(before.packages[0]?.diagnostics).toEqual([
      {
        code: "outside-driver-quarantined",
        message: "This provider driver is no longer supported.",
      },
    ]);
    rebuildProjection({
      connection: context.connection,
      journal: context.journal,
      projection: context.runtime.projections.get("extensions")!,
      clock: () => now,
    });
    expect(service.snapshot()).toEqual(before);

    appendLifecycle(context, { kind: "source-trust-changed", trusted: true });
    appendLifecycle(context, { kind: "plugin-desired-state-changed", desired: true });
    appendLifecycle(context, {
      kind: "component-desired-state-changed",
      componentId: "server",
      desired: true,
    });
    expect(service.snapshot().packages[0]).toMatchObject({
      activation: { unavailable: false },
      components: [
        { component: { kind: "mcp-server" }, effectiveState: { kind: "effective" } },
        {
          component: driver,
          activation: { unavailable: true },
          effectiveState: { kind: "blocked" },
        },
      ],
    });
  });

  it.each([
    { kind: "provider-driver", entryPoint: "entry:server" },
    {
      kind: "language-server",
      entryPoint: "runtime/main.mjs",
      languageServer: {
        languages: ["python"],
        launchClass: "static",
      },
    },
    {
      kind: "debug-adapter",
      entryPoint: "runtime/main.mjs",
      debugAdapter: {
        runtimes: ["node"],
        importTypes: ["node"],
        launchArguments: { program: "{{program}}", args: "{{args}}" },
        debugPorts: 0,
      },
    },
    {
      kind: "media-tool",
      entryPoint: "entry:server",
      mediaTool: {
        portCapabilities: ["image-description"],
        tools: [
          {
            name: "caption",
            description: "Caption",
            inputSchema: { type: "object", properties: {} },
          },
        ],
      },
    },
    {
      kind: "canvas-export-target",
      entryPoint: "entry:server",
      canvasExport: {
        contribution: {
          schemaVersion: 1,
          kind: "canvas-export-contribution",
          targetId: "page-export",
          label: "Page",
          formats: ["markdown"],
        },
        allowedOrigins: ["https://example.test"],
      },
    },
    {
      kind: "cloud-machine-target",
      entryPoint: "entry:server",
      cloudMachineTarget: { targetId: "example", hosts: ["example.test"] },
    },
    { kind: "theme", theme: { supportedModes: ["dark"], tokens: { dark: { ink: "#ffffff" } } } },
    { kind: "ground", ground: { characterSet: "·•●", characterDensity: 60 } },
    {
      kind: "home-widget",
      homeWidget: {
        glyph: "list",
        sizes: ["small"],
        defaultSize: "small",
        read: "working-threads",
        view: { piece: "list" },
      },
    },
    {
      kind: "code-tool",
      codeTool: {
        id: "tool",
        label: "Tool",
        description: "Stored tool",
        operationIds: ["read"],
        savedCommandIds: [],
      },
    },
  ])(
    "replays a trusted $kind without activating it and still permits cleanup",
    async (declaration) => {
      const context = await setup();
      const original = inspection().manifest;
      const declaredCapabilities: ReadonlyArray<"credentials"> =
        declaration.kind === "code-tool" ? ["credentials"] : [];
      const component = {
        id: "server",
        displayName: "Stored",
        declaredCapabilities,
        ...declaration,
      };
      const manifest = { ...original, declaredCapabilities, components: [component] };
      // This history predates retirement.
      appendLifecycle(context, {
        kind: "install-committed",
        transactionId: randomUUID(),
        packageId,
        version: original.version,
        digest: original.digest,
        manifest,
      });
      const service = context.makeService();
      const expectedStateVersion = service.snapshot().packages[0]!.stateVersion;
      const target = { extensionId: original.extensionId, expectedStateVersion };
      const head = context.journal.headSequence();
      await expect(service.setSourceTrust({ ...target, trusted: true })).rejects.toMatchObject({
        category: "unavailable",
      });
      await expect(service.setPluginDesired({ ...target, desired: true })).rejects.toMatchObject({
        category: "unavailable",
      });
      await expect(
        service.setComponentDesired({
          ...target,
          componentId: original.components[0]!.id,
          desired: true,
        }),
      ).rejects.toMatchObject({ category: "unavailable" });
      expect(context.journal.headSequence()).toBe(head);

      appendLifecycle(context, { kind: "source-trust-changed", trusted: true });
      appendLifecycle(context, { kind: "plugin-desired-state-changed", desired: true });
      appendLifecycle(context, {
        kind: "component-desired-state-changed",
        componentId: "server",
        desired: true,
      });
      const before = context.makeService().snapshot();
      rebuildProjection({
        connection: context.connection,
        journal: context.journal,
        projection: context.runtime.projections.get("extensions")!,
        clock: () => now,
      });
      const after = context.makeService().snapshot();
      expect(after).toEqual(before);
      expect(readExtensionRecord(context.connection, extensionId)?.current).toEqual(manifest);
      expect(after.packages[0]?.components[0]).toMatchObject({
        component,
        activation: { componentDesired: true, unavailable: true },
        effectiveState: { kind: "blocked", reason: "unavailable" },
      });

      const resolved = new ExtensionActivationService({
        policy: LOCAL_EXTENSION_ACTIVATION_POLICY,
        catalogStatus: () => "available",
      }).resolve(after, {
        scope: {
          hostId: LOCAL_HOST_ID,
          mode: "code",
          projectId: null,
          threadId: null,
          providerFamily: "openai-compatible" as never,
        },
      });
      expect(resolved.packages[0]?.components[0]?.effectiveState).toEqual({
        kind: "blocked",
        reason: "host-prohibited",
      });

      // Cleanup (revoking trust, turning off, and removing) remains available.
      const cleanupService = context.makeService();
      const revoked = await cleanupService.setSourceTrust({
        extensionId: original.extensionId,
        expectedStateVersion: after.packages[0]!.stateVersion,
        trusted: false,
      });
      expect(revoked.packages[0]?.activation.trusted).toBe(false);
      const removed = await cleanupService.uninstall(original.extensionId);
      expect(removed.packages[0]?.activation.installed).toBe(false);
    },
  );

  it.each(["after-prepared", "after-promotion"] as const)(
    "keeps interrupted install at %s invisible and quarantines it idempotently on restart",
    async (faultPoint) => {
      const context = await setup({
        fault: (point) => {
          if (point === faultPoint) throw new Error("simulated crash");
        },
      });
      await expect(context.makeService().install(inspection())).rejects.toThrow("simulated crash");
      expect(context.makeService().snapshot().packages).toEqual([]);

      const restarted = context.makeService({ fault: undefined });
      await restarted.reconcileStartup();
      expect(restarted.snapshot().packages).toEqual([]);
      const inventory = await context.store.inventory();
      expect(inventory.filter((item) => item.kind === "staging")).toHaveLength(0);
      expect(inventory.filter((item) => item.kind === "version")).toHaveLength(0);
      expect(inventory.filter((item) => item.kind === "quarantine")).toHaveLength(1);
      const head = context.journal.headSequence();
      await restarted.reconcileStartup();
      expect(context.journal.headSequence()).toBe(head);
    },
  );

  it("treats crash-after-commit as committed and replay-safe", async () => {
    const context = await setup({
      fault: (point) => {
        if (point === "after-commit") throw new Error("simulated crash");
      },
    });
    await expect(context.makeService().install(inspection())).rejects.toThrow("simulated crash");
    expect(context.makeService().snapshot().packages[0]?.activation.installed).toBe(true);

    const restarted = context.makeService({ fault: undefined });
    await restarted.reconcileStartup();
    expect(restarted.snapshot().packages).toHaveLength(1);
    expect(
      (await context.store.inventory()).filter((item) => item.kind === "version"),
    ).toHaveLength(1);
  });

  it("retains the last-known-good version when an update is interrupted", async () => {
    const context = await setup();
    await context.makeService().install(inspection("1.0.0", "known good"));
    const interrupted = context.makeService({
      fault: (point) => {
        if (point === "after-promotion") throw new Error("simulated update crash");
      },
    });
    await expect(interrupted.update(inspection("2.0.0", "candidate"))).rejects.toThrow(
      "simulated update crash",
    );
    expect(interrupted.snapshot().packages[0]?.version).toBe("1.0.0");

    await context.makeService().reconcileStartup();
    expect(context.makeService().snapshot().packages[0]?.version).toBe("1.0.0");
    expect(
      (await context.store.inventory()).filter((item) => item.kind === "version"),
    ).toHaveLength(1);
  });

  it("preserves desired state only for unchanged components across updates", async () => {
    const context = await setup();
    await context.makeService().install(inspection());
    appendLifecycle(context, { kind: "source-trust-changed", trusted: true });
    appendLifecycle(context, { kind: "plugin-desired-state-changed", desired: true });
    appendLifecycle(context, {
      kind: "component-desired-state-changed",
      componentId: "server",
      desired: true,
    });

    const unchanged = await context.makeService().update(inspection("1.1.0", "unchanged"));
    expect(unchanged.packages[0]?.components[0]?.activation.componentDesired).toBe(true);

    const expanded = await context
      .makeService()
      .update(inspection("2.0.0", "expanded", ["mcp", "shell"]));
    expect(expanded.packages[0]).toMatchObject({
      activation: { trusted: false, pluginDesired: false, quarantined: true },
      components: [{ activation: { componentDesired: false } }],
    });
  });

  it("keeps an unsigned plugin's trust and approvals across an update from the source it was trusted at, and shows the update", async () => {
    const context = await setup();
    const service = context.makeService();
    const first = inspection("1.0.0", "known good");
    await service.install(first, { trust: true, enable: true });
    expect(readUpdateLine(context.connection, targetFor(first))).toBeUndefined();

    const second = inspection("1.1.0", "newer");
    const updated = await service.update(second);

    expect(updated.packages[0]).toMatchObject({
      version: "1.1.0",
      activation: { trusted: true, pluginDesired: true, quarantined: false },
      updated: {
        previousVersion: "1.0.0",
        previousDigest: first.manifest.digest,
        at: now,
        rollbackAvailable: true,
      },
    });
    expect(lifecycleKinds(context).slice(-2)).toEqual([
      "update-committed",
      "update-kept-from-source",
    ]);
    const line = readUpdateLine(context.connection, targetFor(second));
    expect(line).toBeDefined();
    expect(readUpdateLine(context.connection, targetFor(first))).toBe(line);

    // A third version from the same source stays on the line the first began.
    const third = inspection("1.2.0", "newest");
    await service.update(third);
    expect(readUpdateLine(context.connection, targetFor(third))).toBe(line);
    expect(service.snapshot().packages[0]?.updated).toMatchObject({ previousVersion: "1.1.0" });
  });

  it("keeps the Updated notice and the update line when the host stops right after an update kept from the trusted source commits", async () => {
    const context = await setup();
    const first = inspection("1.0.0", "known good");
    await context.makeService().install(first, { trust: true, enable: true });

    const second = inspection("1.1.0", "newer");
    const stopping = context.makeService({
      fault: (point) => {
        if (point === "after-commit") throw new Error("simulated crash");
      },
    });
    await expect(stopping.update(second)).rejects.toThrow("simulated crash");

    const restarted = context.makeService({ fault: undefined });
    await restarted.reconcileStartup();
    expect(restarted.snapshot().packages[0]).toMatchObject({
      version: "1.1.0",
      activation: { trusted: true, pluginDesired: true },
      updated: { previousVersion: "1.0.0", rollbackAvailable: true },
    });
    expect(readUpdateLine(context.connection, targetFor(second))).toBeDefined();
  });

  it("still resolves a scope's effective state after an update kept from the trusted source", async () => {
    const context = await setup();
    const service = context.makeService();
    await service.install(inspection("1.0.0", "known good"), { trust: true, enable: true });
    const updated = await service.update(inspection("1.1.0", "newer"));
    expect(updated.packages[0]?.updated).toMatchObject({ previousVersion: "1.0.0" });

    const effective = new ExtensionActivationService({
      policy: LOCAL_EXTENSION_ACTIVATION_POLICY,
      catalogStatus: () => "available",
    }).resolve(updated, {
      scope: {
        hostId: LOCAL_HOST_ID,
        mode: "code",
        projectId: null,
        threadId: null,
        providerFamily: "openai-compatible" as never,
      },
    });
    expect(effective.packages[0]).toMatchObject({
      version: "1.1.0",
      activation: { trusted: true, pluginDesired: true },
    });
  });

  it("asks again for an unsigned update that may do more, or that follows one nobody trusted", async () => {
    const context = await setup();
    const service = context.makeService();
    await service.install(inspection("1.0.0", "known good"), { trust: true, enable: true });

    const widened = inspection("2.0.0", "expanded", ["mcp", "shell"]);
    const updated = await service.update(widened);
    expect(updated.packages[0]?.activation.trusted).toBe(false);
    expect(updated.packages[0]?.updated).toBeUndefined();
    expect(readUpdateLine(context.connection, targetFor(widened))).toBeUndefined();

    const next = inspection("2.1.0", "after the held one", ["mcp", "shell"]);
    await service.update(next);
    expect(readUpdateLine(context.connection, targetFor(next))).toBeUndefined();
    expect(lifecycleKinds(context)).not.toContain("update-kept-from-source");
  });

  it("rolls an update back to the version the person trusted in one step, trusted and on as it was", async () => {
    const context = await setup();
    const service = context.makeService();
    const first = inspection("1.0.0", "known good");
    await service.install(first, { trust: true, enable: true });
    await service.update(inspection("1.1.0", "suspect"));

    const rolledBack = await service.rollback({ ...targetFor(first), restoreTrust: true });

    expect(rolledBack.packages[0]).toMatchObject({
      version: "1.0.0",
      activation: { trusted: true, pluginDesired: true },
      components: [{ activation: { componentDesired: true } }],
    });
    expect(rolledBack.packages[0]?.updated).toBeUndefined();
    expect(lifecycleKinds(context).slice(-4)).toEqual([
      "rollback-selected",
      "source-trust-changed",
      "plugin-desired-state-changed",
      "component-desired-state-changed",
    ]);
    // The roll back ends every approval, as any roll back does.
    expect(readExtensionRecord(context.connection, extensionId)?.grantsEnded).toMatchObject({
      reason: "rolled-back",
    });
    expect(readUpdateLine(context.connection, targetFor(first))).toBeUndefined();
  });

  it("restores trust only when rolling back the update it kept trust across", async () => {
    const context = await setup();
    const service = context.makeService();
    const first = inspection("1.0.0", "known good");
    await service.install(first);
    await service.update(inspection("1.1.0", "never trusted"));

    const rolledBack = await service.rollback({ ...targetFor(first), restoreTrust: true });
    expect(rolledBack.packages[0]?.activation).toMatchObject({
      trusted: false,
      pluginDesired: false,
    });
  });

  it("pins a signed plugin's key at trust, keeps it across a same-key update, and holds an update with another key or none", async () => {
    for (const signedBy of [`ed25519:${"b".repeat(64)}`, undefined]) {
      const context = await setup();
      const service = context.makeService();
      const first = inspection("1.0.0", "signed", ["mcp"], undefined, ["code"], publisherKey);
      await service.install(first, { trust: true, enable: true });
      expect(readExtensionRecord(context.connection, extensionId)?.publisherPin).toBe(publisherKey);

      const sameKey = inspection("1.1.0", "same key", ["mcp"], undefined, ["code"], publisherKey);
      const kept = await service.update(sameKey);
      expect(kept.packages[0]?.activation).toMatchObject({ trusted: true, quarantined: false });
      expect(readVerifiedPublisherKey(context.connection, targetFor(first))).toBe(publisherKey);
      expect(readVerifiedPublisherKey(context.connection, targetFor(sameKey))).toBe(publisherKey);

      const changed = inspection("1.2.0", "other key", ["mcp"], undefined, ["code"], signedBy);
      const held = await service.update(changed);
      expect(held.packages[0]).toMatchObject({
        activation: { trusted: false, pluginDesired: false, quarantined: true },
        publisher: { pinned: publisherKey, held: "publisher-changed" },
      });
      expect(readVerifiedPublisherKey(context.connection, targetFor(changed))).toBeUndefined();
      expect(readUpdateLine(context.connection, targetFor(changed))).toBeUndefined();
    }
  });

  it("stops a trusted unsigned plugin at its first signed update until the person trusts it, then pins that key", async () => {
    const signed = (version: string, signedBy: string | undefined) =>
      inspection(version, `body ${version}`, ["mcp"], undefined, ["code"], signedBy);
    const context = await setup();
    const service = context.makeService();
    await service.install(inspection("1.0.0", "unsigned"), { trust: true, enable: true });

    // Nobody accepted this key yet, so the version it signed does not run.
    const first = signed("1.1.0", publisherKey);
    const stopped = await service.update(first);
    expect(stopped.packages[0]).toMatchObject({
      activation: { trusted: false, pluginDesired: false },
      publisher: { selected: publisherKey },
    });
    expect(stopped.packages[0]?.publisher?.pinned).toBeUndefined();
    expect(stopped.packages[0]?.updated).toBeUndefined();
    expect(readVerifiedPublisherKey(context.connection, targetFor(first))).toBeUndefined();
    expect(lifecycleKinds(context)).not.toContain("update-kept-from-source");

    // Trusting the source is the person's confirmation, and it pins the key.
    const record = readExtensionRecord(context.connection, extensionId);
    await service.setSourceTrust({
      extensionId: extensionId as never,
      expectedStateVersion: record?.aggregateVersion as never,
      trusted: true,
    });
    expect(lifecycleKinds(context).slice(-2)).toEqual(["source-trust-changed", "publisher-pinned"]);
    expect(readExtensionRecord(context.connection, extensionId)?.publisherPin).toBe(publisherKey);
    expect(readVerifiedPublisherKey(context.connection, targetFor(first))).toBe(publisherKey);

    // From here the key rule holds: the same key keeps trust and approvals.
    const sameKey = signed("1.2.0", publisherKey);
    const kept = await service.update(sameKey);
    expect(kept.packages[0]?.activation).toMatchObject({ trusted: true, quarantined: false });
    expect(readVerifiedPublisherKey(context.connection, targetFor(sameKey))).toBe(publisherKey);

    // Another key is held for its publisher.
    const otherKey = `ed25519:${"b".repeat(64)}`;
    const changed = await service.update(signed("1.3.0", otherKey));
    expect(changed.packages[0]).toMatchObject({
      activation: { trusted: false, pluginDesired: false, quarantined: true },
      publisher: { pinned: publisherKey, selected: otherKey, held: "publisher-changed" },
    });

    // And so is a version whose signature was removed.
    const removed = await service.update(signed("1.4.0", undefined));
    expect(removed.packages[0]).toMatchObject({
      activation: { trusted: false, quarantined: true },
      publisher: { pinned: publisherKey, held: "publisher-changed" },
    });
    expect(removed.packages[0]?.publisher?.selected).toBeUndefined();
  });

  it("journals independent trust and desired state with optimistic replay-safe updates", async () => {
    const context = await setup();
    const service = context.makeService();
    const installed = await service.install(inspection());
    expect(installed.packages[0]).toMatchObject({
      slug: "lifecycle-fixture",
      displayName: "Lifecycle fixture",
    });
    const initialVersion = installed.packages[0]!.stateVersion;

    const trusted = await service.setSourceTrust({
      extensionId: extensionId as never,
      trusted: true,
      expectedStateVersion: initialVersion,
    });
    expect(trusted.packages[0]).toMatchObject({
      stateVersion: Number(initialVersion) + 1,
      activation: { trusted: true, pluginDesired: false },
      components: [{ effectiveState: { kind: "blocked", reason: "plugin-disabled" } }],
    });
    await expect(
      service.setPluginDesired({
        extensionId: extensionId as never,
        desired: true,
        expectedStateVersion: initialVersion,
      }),
    ).rejects.toMatchObject({ category: "conflict" });

    const pluginEnabled = await service.setPluginDesired({
      extensionId: extensionId as never,
      desired: true,
      expectedStateVersion: trusted.packages[0]!.stateVersion,
    });
    const componentEnabled = await service.setComponentDesired({
      extensionId: extensionId as never,
      componentId: "server" as never,
      desired: true,
      expectedStateVersion: pluginEnabled.packages[0]!.stateVersion,
    });
    expect(componentEnabled.packages[0]).toMatchObject({
      activation: { trusted: true, pluginDesired: true },
      components: [
        {
          activation: { componentDesired: true },
          effectiveState: { kind: "effective" },
        },
      ],
    });

    const head = context.journal.headSequence();
    const unchanged = await service.setComponentDesired({
      extensionId: extensionId as never,
      componentId: "server" as never,
      desired: true,
      expectedStateVersion: componentEnabled.packages[0]!.stateVersion,
    });
    expect(context.journal.headSequence()).toBe(head);
    expect(unchanged).toEqual(componentEnabled);

    const projection = context.runtime.projections.get("extensions")!;
    rebuildProjection({
      connection: context.connection,
      journal: context.journal,
      projection,
      clock: () => now,
    });
    expect(context.makeService().snapshot()).toEqual(componentEnabled);
  });

  it("installs and trusts in one step, journaled as both, and leaves enabling off", async () => {
    const context = await setup();
    const service = context.makeService();
    const before = context.journal.headSequence();
    const snapshot = await service.install(inspection(), { trust: true });
    expect(snapshot.packages[0]).toMatchObject({
      activation: { trusted: true, pluginDesired: false },
      components: [{ effectiveState: { kind: "blocked", reason: "plugin-disabled" } }],
    });
    const journaled = JSON.stringify(
      context.journal.replay({ afterSequence: before as never, limit: 100 } as never),
    );
    for (const kind of ["install-prepared", "install-committed", "source-trust-changed"]) {
      expect(journaled).toContain(kind);
    }
    expect(journaled).not.toContain("plugin-desired-changed");
  });

  it("journals a paired device's install, trust, enable and removal with the device as their actor, and a local window's as the local user", async () => {
    const deviceId = "00000000-0000-4000-8000-0000000000d1";
    const device = { kind: "remote-device", actorId: deviceId, deviceId } as never;
    const actorsOf = async (actor?: never) => {
      const context = await setup();
      const service = context.makeService();
      const before = context.journal.headSequence();
      const installed = await service.install(inspection(), { trust: true }, actor);
      const extensionId = installed.packages[0]?.extensionId as never;
      await service.setPluginDesired(
        {
          extensionId,
          expectedStateVersion: installed.packages[0]?.stateVersion as never,
          desired: true,
        } as never,
        actor,
      );
      await service.uninstall(extensionId, actor);
      return context.journal
        .replay({ afterSequence: before as never, limit: 100 } as never)
        .map((event) => event.actor);
    };

    const byDevice = await actorsOf(device);
    expect(byDevice.length).toBeGreaterThanOrEqual(5);
    expect(new Set(byDevice.map((actor) => JSON.stringify(actor)))).toEqual(
      new Set([JSON.stringify(device)]),
    );
    const byWindow = await actorsOf();
    expect(new Set(byWindow.map((actor) => actor.kind))).toEqual(new Set(["local-user"]));
  });

  it("installs, trusts and turns on a plugin and its components in one step, journaled as separate events", async () => {
    const context = await setup();
    const snapshot = await context
      .makeService()
      .install(inspection(), { trust: true, enable: true });
    expect(snapshot.packages[0]).toMatchObject({
      activation: { installed: true, trusted: true, pluginDesired: true },
      components: [{ activation: { componentDesired: true } }],
    });
    expect(lifecycleKinds(context)).toEqual([
      "install-prepared",
      "install-committed",
      "source-trust-changed",
      "plugin-desired-state-changed",
      "component-desired-state-changed",
    ]);
  });

  it("turns nothing on when the one step was not asked to trust", async () => {
    const context = await setup();
    const snapshot = await context.makeService().install(inspection(), { enable: true });
    expect(snapshot.packages[0]).toMatchObject({
      activation: { installed: true, trusted: false, pluginDesired: false },
      components: [{ activation: { componentDesired: false } }],
    });
    expect(lifecycleKinds(context)).toEqual(["install-prepared", "install-committed"]);
  });

  it("installs untrusted when trust is not asked for", async () => {
    const context = await setup();
    const snapshot = await context.makeService().install(inspection());
    expect(snapshot.packages[0]).toMatchObject({ activation: { trusted: false } });
  });

  it("decodes historical language-server extension packages, refuses re-enabling them, and blocks them as host-prohibited", async () => {
    const context = await setup();
    const service = context.makeService();
    const languageServer = inspection(
      "1.0.0",
      "language server",
      [],
      {
        id: "server",
        kind: "language-server",
        displayName: "TypeScript",
        declaredCapabilities: [],
        entryPoint: "runtime/main.mjs",
        languageServer: { languages: ["typescript"], launchClass: "static" },
      },
      ["chat", "work", "code"],
    );
    const installed = await service.install(languageServer);
    const target = {
      extensionId: extensionId as never,
      expectedStateVersion: installed.packages[0]!.stateVersion,
    };
    await expect(service.setSourceTrust({ ...target, trusted: true })).rejects.toMatchObject({
      category: "unavailable",
    });
    await expect(service.setPluginDesired({ ...target, desired: true })).rejects.toMatchObject({
      category: "unavailable",
    });
    await expect(
      service.setComponentDesired({ ...target, componentId: "server" as never, desired: true }),
    ).rejects.toMatchObject({ category: "unavailable" });

    // Pre-upgrade journaled trust and enablement still decode losslessly,
    // allow cleanup (disable / revoke trust), and never activate.
    appendLifecycle(context, { kind: "source-trust-changed", trusted: true });
    appendLifecycle(context, { kind: "plugin-desired-state-changed", desired: true });
    appendLifecycle(context, {
      kind: "component-desired-state-changed",
      componentId: "server",
      desired: true,
    });
    const enabled = service.snapshot();
    expect(enabled.packages[0]?.activation.unavailable).toBe(true);

    // Language servers are retired as extension packages (configured directly
    // via Code toolchains), so historical stored packages resolve host-prohibited.
    const activation = new ExtensionActivationService({
      policy: LOCAL_EXTENSION_ACTIVATION_POLICY,
      catalogStatus: () => "available",
    });
    const resolved = (mode: "chat" | "work" | "code") =>
      activation.resolve(enabled, {
        scope: {
          hostId: LOCAL_HOST_ID,
          mode,
          projectId: null,
          threadId: null,
          providerFamily: "openai-compatible" as never,
        },
      }).packages[0]?.components[0]?.effectiveState;
    expect(resolved("chat")).toEqual({ kind: "blocked", reason: "host-prohibited" });
    expect(resolved("work")).toEqual({ kind: "blocked", reason: "host-prohibited" });
    expect(resolved("code")).toEqual({ kind: "blocked", reason: "host-prohibited" });

    const disabled = await service.setPluginDesired({
      extensionId: extensionId as never,
      desired: false,
      expectedStateVersion: enabled.packages[0]!.stateVersion,
    });
    expect(disabled.packages[0]?.activation.pluginDesired).toBe(false);
    const untrusted = await service.setSourceTrust({
      extensionId: extensionId as never,
      trusted: false,
      expectedStateVersion: disabled.packages[0]!.stateVersion,
    });
    expect(untrusted.packages[0]?.activation.trusted).toBe(false);
  });

  it("asks for review again when an update widens a language server from static to repo-tooling", async () => {
    const languageServer = (version: string, launchClass: "static" | "repo-tooling") =>
      inspection(version, `language server ${version}`, [], {
        id: "server",
        kind: "language-server",
        displayName: "TypeScript",
        declaredCapabilities: [],
        entryPoint: "runtime/main.mjs",
        languageServer: { languages: ["typescript"], launchClass },
      });
    const context = await setup();
    await context.makeService().install(languageServer("1.0.0", "static"));
    appendLifecycle(context, { kind: "source-trust-changed", trusted: true });
    appendLifecycle(context, { kind: "plugin-desired-state-changed", desired: true });
    appendLifecycle(context, {
      kind: "component-desired-state-changed",
      componentId: "server",
      desired: true,
    });

    const unchanged = await context.makeService().update(languageServer("1.1.0", "static"));
    expect(unchanged.packages[0]?.components[0]?.effectiveState).toEqual({
      kind: "blocked",
      reason: "unavailable",
    });

    // Same kind, same declared capabilities: the class alone widens what the
    // server may do, so trust and enablement do not carry over.
    const widened = await context.makeService().update(languageServer("2.0.0", "repo-tooling"));
    expect(widened.packages[0]).toMatchObject({
      activation: { trusted: false, pluginDesired: false, quarantined: true },
      components: [{ activation: { componentDesired: false } }],
    });
  });

  it("decodes historical debug-adapter extension packages and blocks them as host-prohibited", async () => {
    const context = await setup();
    await context
      .makeService()
      .install(
        inspection("1.0.0", "debug adapter", [], debugAdapterComponent(), ["chat", "work", "code"]),
      );
    appendLifecycle(context, { kind: "source-trust-changed", trusted: true });
    appendLifecycle(context, { kind: "plugin-desired-state-changed", desired: true });
    appendLifecycle(context, {
      kind: "component-desired-state-changed",
      componentId: "server",
      desired: true,
    });
    const enabled = context.makeService().snapshot();
    const activation = new ExtensionActivationService({
      policy: LOCAL_EXTENSION_ACTIVATION_POLICY,
      catalogStatus: () => "available",
    });
    const resolved = (mode: "chat" | "work" | "code") =>
      activation.resolve(enabled, {
        scope: {
          hostId: LOCAL_HOST_ID,
          mode,
          projectId: null,
          threadId: null,
          providerFamily: "openai-compatible" as never,
        },
      }).packages[0]?.components[0]?.effectiveState;
    expect(resolved("chat")).toEqual({ kind: "blocked", reason: "host-prohibited" });
    expect(resolved("work")).toEqual({ kind: "blocked", reason: "host-prohibited" });
    expect(resolved("code")).toEqual({ kind: "blocked", reason: "host-prohibited" });
  });

  it("asks for review again when an update changes a debug adapter's launch body or raises its ports", async () => {
    const reviewedAndEnabled = async (component: Record<string, unknown>) => {
      const context = await setup();
      await context.makeService().install(inspection("1.0.0", "adapter 1", [], component));
      appendLifecycle(context, { kind: "source-trust-changed", trusted: true });
      appendLifecycle(context, { kind: "plugin-desired-state-changed", desired: true });
      appendLifecycle(context, {
        kind: "component-desired-state-changed",
        componentId: "server",
        desired: true,
      });
      return context;
    };
    const quarantined = {
      activation: { trusted: false, pluginDesired: false, quarantined: true },
      components: [{ activation: { componentDesired: false } }],
    };

    // Labels and import types choose nothing, and key order is not a change.
    const relabelled = await reviewedAndEnabled(debugAdapterComponent());
    const sameBody = await relabelled.makeService().update(
      inspection(
        "1.1.0",
        "adapter 1.1",
        [],
        debugAdapterComponent({
          runtimes: ["bun", "node"],
          importTypes: ["node", "pwa-node", "node-terminal"],
          launchArguments: { args: "{{args}}", program: "{{program}}" },
        }),
      ),
    );
    expect(sameBody.packages[0]).toMatchObject({
      activation: { trusted: true, quarantined: false, unavailable: true },
      components: [{ effectiveState: { kind: "blocked", reason: "unavailable" } }],
    });

    const changedBody = await reviewedAndEnabled(debugAdapterComponent());
    expect(
      (
        await changedBody.makeService().update(
          inspection(
            "2.0.0",
            "adapter 2",
            [],
            debugAdapterComponent({
              launchArguments: {
                program: "{{program}}",
                args: "{{args}}",
                runtimeExecutable: "/usr/local/bin/node",
              },
            }),
          ),
        )
      ).packages[0],
    ).toMatchObject(quarantined);

    const raisedPorts = await reviewedAndEnabled(debugAdapterComponent());
    expect(
      (
        await raisedPorts.makeService().update(
          inspection(
            "2.0.0",
            "adapter 2",
            [],
            debugAdapterComponent({
              launchArguments: { program: "{{program}}", args: "{{args}}", port: "{{debugPort}}" },
              debugPorts: 1,
            }),
          ),
        )
      ).packages[0],
    ).toMatchObject(quarantined);

    // Debugging the program's children, or announcing them another way, is a
    // new grant too.
    const childrenAdded = await reviewedAndEnabled(debugAdapterComponent());
    expect(
      (
        await childrenAdded.makeService().update(
          inspection(
            "2.0.0",
            "adapter 2",
            [],
            debugAdapterComponent({
              childSessions: 1,
              childAnnouncement: { kind: "event", event: "debugpyAttach" },
            }),
          ),
        )
      ).packages[0],
    ).toMatchObject(quarantined);
    const announcedBefore = await reviewedAndEnabled(
      debugAdapterComponent({
        childSessions: 1,
        childAnnouncement: { kind: "event", event: "debugpyAttach" },
      }),
    );
    expect(
      (
        await announcedBefore.makeService().update(
          inspection(
            "2.0.0",
            "adapter 2",
            [],
            debugAdapterComponent({
              childSessions: 1,
              childAnnouncement: { kind: "start-debugging" },
            }),
          ),
        )
      ).packages[0],
    ).toMatchObject(quarantined);

    // Adding or widening `attach` runs unconfined against running processes,
    // so it requires re-review; key order alone does not.
    const attachAdded = await reviewedAndEnabled(debugAdapterComponent());
    expect(
      (
        await attachAdded.makeService().update(
          inspection(
            "2.0.0",
            "adapter 2",
            [],
            debugAdapterComponent({
              attach: {
                processArguments: { type: "node", processId: "{{processId}}" },
              },
            }),
          ),
        )
      ).packages[0],
    ).toMatchObject(quarantined);

    const attachBefore = await reviewedAndEnabled(
      debugAdapterComponent({
        attach: {
          processArguments: { type: "node", processId: "{{processId}}", cwd: "{{cwd}}" },
        },
      }),
    );
    const attachReordered = await attachBefore.makeService().update(
      inspection(
        "1.1.0",
        "adapter 1.1",
        [],
        debugAdapterComponent({
          attach: {
            processArguments: { cwd: "{{cwd}}", processId: "{{processId}}", type: "node" },
          },
        }),
      ),
    );
    expect(attachReordered.packages[0]).toMatchObject({
      activation: { trusted: true, quarantined: false, unavailable: true },
      components: [{ effectiveState: { kind: "blocked", reason: "unavailable" } }],
    });

    expect(
      (
        await attachBefore.makeService().update(
          inspection(
            "2.0.0",
            "adapter 2",
            [],
            debugAdapterComponent({
              attach: {
                processArguments: { type: "node", processId: "{{processId}}", cwd: "{{cwd}}" },
                portArguments: { type: "node", host: "{{host}}", port: "{{port}}" },
              },
            }),
          ),
        )
      ).packages[0],
    ).toMatchObject(quarantined);
  });

  it("rejects desired state for unknown components without writing an event", async () => {
    const context = await setup();
    const service = context.makeService();
    const installed = await service.install(inspection());
    const head = context.journal.headSequence();

    await expect(
      service.setComponentDesired({
        extensionId: extensionId as never,
        componentId: "unknown" as never,
        desired: true,
        expectedStateVersion: installed.packages[0]!.stateVersion,
      }),
    ).rejects.toMatchObject({ category: "invalid" });
    expect(context.journal.headSequence()).toBe(head);
  });

  it("rolls back only to retained integrity-verified versions without restoring trust or enablement", async () => {
    const context = await setup();
    const first = inspection("1.0.0", "known good");
    await context.makeService().install(first);
    await context.makeService().update(inspection("2.0.0", "new version"));

    const rolledBack = await context.makeService().rollback(targetFor(first));
    expect(rolledBack.packages[0]).toMatchObject({
      version: "1.0.0",
      activation: { installed: true, trusted: false, pluginDesired: false },
    });

    const contentPath = join(
      context.dataDirectory,
      "extensions",
      "versions",
      extensionId,
      packageId,
      `${first.manifest.version}--${first.manifest.digest.slice("sha256:".length)}`,
      "content",
      "runtime",
      "main.mjs",
    );
    await chmod(contentPath, 0o600);
    await writeFile(contentPath, "tampered");
    await context.makeService().update(inspection("3.0.0", "latest"));
    await expect(context.makeService().rollback(targetFor(first))).rejects.toMatchObject({
      category: "invalid",
    });
    expect(context.makeService().snapshot().packages[0]?.version).toBe("3.0.0");
  });

  it("rejects a retained rollback version that is no longer compatible", async () => {
    const context = await setup();
    const first = inspection("1.0.0", "known good");
    await context.makeService().install(first);
    await context.makeService().update(inspection("2.0.0", "new version"));

    await expect(
      context.makeService({ isCompatible: () => false }).rollback(targetFor(first)),
    ).rejects.toMatchObject({ category: "invalid" });
    expect(context.makeService().snapshot().packages[0]?.version).toBe("2.0.0");
  });

  it("blocks, drains, and preserves waiting state without unregistering or deleting uncertain residue", async () => {
    const order: Array<string> = [];
    const supervisor: ExtensionSupervisorPort = {
      blockNewActivation: async () => void order.push("block"),
      drain: async () => {
        order.push("drain");
        return { state: "waiting" };
      },
      unregister: async () => void order.push("unregister"),
      receipts: async () => [],
    };
    const context = await setup({ supervisor });
    await context.makeService().install(inspection());

    const disabled = await context.makeService().disable(extensionId);
    expect(order).toEqual(["block", "drain"]);
    expect(disabled.packages[0]?.activation).toMatchObject({
      pluginDesired: false,
      draining: true,
      waiting: true,
    });
    expect(
      (await context.store.inventory()).filter((item) => item.kind === "version"),
    ).toHaveLength(1);

    order.length = 0;
    await context.makeService().uninstall(extensionId);
    expect(order).toEqual(["block", "drain"]);
    expect(context.makeService().snapshot().packages[0]?.activation.installed).toBe(true);
    expect(
      (await context.store.inventory()).filter((item) => item.kind === "version"),
    ).toHaveLength(1);
  });

  it("unregisters before deleting files and preserves an uninstalled provenance tombstone", async () => {
    const order: Array<string> = [];
    const supervisor: ExtensionSupervisorPort = {
      blockNewActivation: async () => void order.push("block"),
      drain: async () => {
        order.push("drain");
        return { state: "drained" };
      },
      unregister: async () => void order.push("unregister"),
      receipts: async () => [],
    };
    const context = await setup({ supervisor });
    await context.makeService().install(inspection());
    const snapshot = await context.makeService().uninstall(extensionId);

    expect(order).toEqual(["block", "drain", "unregister"]);
    expect(snapshot.packages[0]).toMatchObject({
      extensionId,
      packageId,
      activation: { installed: false, trusted: false, pluginDesired: false },
    });
    expect(
      (await context.store.inventory()).filter((item) => item.kind === "version"),
    ).toHaveLength(0);
  });

  it("records waiting instead of throwing when supervisor cleanup is inconclusive", async () => {
    const context = await setup({
      supervisor: {
        blockNewActivation: async () => {
          throw new Error("private supervisor detail");
        },
        drain: async () => ({ state: "drained" }),
        unregister: async () => undefined,
        receipts: async () => [],
      },
    });
    await context.makeService().install(inspection());

    const snapshot = await context.makeService().disable(extensionId);
    expect(snapshot.packages[0]?.activation).toMatchObject({
      pluginDesired: false,
      draining: true,
      waiting: true,
    });
    expect(JSON.stringify(snapshot)).not.toContain("private supervisor");
  });

  it("persists only redacted runtime lifecycle evidence", async () => {
    const context = await setup();
    await context.makeService().install(inspection());
    const installed = inspection();
    const evidence: ExtensionRuntimeEvidence = {
      kind: "extension-runtime",
      extensionId,
      packageId,
      componentId: "server",
      version: "1.0.0",
      digest: installed.manifest.digest,
      state: "crashed",
      observedAt: now,
      reason: "process-crashed",
    };

    context.makeService().recordRuntimeEvidence(evidence);
    const record = readExtensionRecord(context.connection, extensionId);
    expect(record).toMatchObject({ lifecycleState: "broken", broken: true });
    expect(JSON.stringify(record)).not.toContain("/private");
    expect(JSON.stringify(record)).not.toContain("secret-token");
  });

  it("quarantines unreadable staging residue without creating a visible package", async () => {
    const context = await setup();
    const residue = join(context.dataDirectory, "extensions", "staging", "ambiguous-residue");
    await mkdir(residue, { recursive: true });
    await writeFile(join(residue, "receipt.json"), "not-json");

    await context.makeService().reconcileStartup();
    expect(context.makeService().snapshot().packages).toEqual([]);
    const inventory = await context.store.inventory();
    expect(inventory.filter((item) => item.kind === "staging")).toHaveLength(0);
    expect(inventory.filter((item) => item.kind === "quarantine")).toHaveLength(1);
  });

  it("interrupts a prepared transaction whose staging residue is already absent", async () => {
    const context = await setup({
      fault: (point) => {
        if (point === "after-prepared") throw new Error("simulated crash");
      },
    });
    await expect(context.makeService().install(inspection())).rejects.toThrow("simulated crash");
    const staged = (await context.store.inventory()).find((item) => item.kind === "staging");
    expect(staged).toBeDefined();
    await context.store.quarantineStage(staged!.opaqueId, "external-recovery");

    const restarted = context.makeService({ fault: undefined });
    await restarted.reconcileStartup();
    expect(readExtensionRecord(context.connection, extensionId)).toMatchObject({
      lifecycleState: "interrupted",
      interrupted: true,
      diagnostics: [{ code: "startup-reconciled" }],
    });
    const head = context.journal.headSequence();
    await restarted.reconcileStartup();
    expect(context.journal.headSequence()).toBe(head);
  });

  it("records unknown supervisor residue as waiting and retries without duplicate events", async () => {
    const residueExtensionId = "43000000-0000-4000-8000-000000000011";
    const residuePackageId = "43000000-0000-4000-8000-000000000012";
    const context = await setup({
      supervisor: {
        blockNewActivation: async () => undefined,
        drain: async () => {
          throw new Error("private supervisor failure");
        },
        unregister: async () => undefined,
        receipts: async () => [
          {
            extensionId: residueExtensionId,
            packageId: residuePackageId,
            componentId: "orphan",
            state: "uncertain",
          },
        ],
      },
    });

    await context.makeService().reconcileStartup();
    expect(readExtensionRecord(context.connection, residueExtensionId)).toMatchObject({
      packageId: residuePackageId,
      lifecycleState: "waiting",
      waiting: true,
      diagnostics: [{ code: "runtime-broken" }],
    });
    const head = context.journal.headSequence();
    await context.makeService().reconcileStartup();
    expect(context.journal.headSequence()).toBe(head);
  });

  it("quarantines an immutable version whose private receipt is unreadable", async () => {
    const context = await setup();
    const installed = inspection();
    await context.makeService().install(installed);
    const versionDirectory = join(
      context.dataDirectory,
      "extensions",
      "versions",
      extensionId,
      packageId,
      `${installed.manifest.version}--${installed.manifest.digest.slice("sha256:".length)}`,
    );
    const receipt = join(versionDirectory, "receipt.json");
    await chmod(receipt, 0o600);
    await writeFile(receipt, "not-json");

    await context.makeService().reconcileStartup();
    const inventory = await context.store.inventory();
    expect(inventory.filter((item) => item.kind === "version")).toHaveLength(0);
    expect(inventory.filter((item) => item.kind === "quarantine")).toHaveLength(1);
    expect(context.makeService().snapshot().packages[0]?.activation).toMatchObject({
      quarantined: true,
      broken: true,
    });
  });

  it("quarantines corrupt selected bytes and rebuilds the projection deterministically", async () => {
    const context = await setup();
    const installed = inspection();
    await context.makeService().install(installed);
    const contentPath = join(
      context.dataDirectory,
      "extensions",
      "versions",
      extensionId,
      packageId,
      `${installed.manifest.version}--${installed.manifest.digest.slice("sha256:".length)}`,
      "content",
      "runtime",
      "main.mjs",
    );
    await chmod(contentPath, 0o600);
    await writeFile(contentPath, "tampered");

    await context.makeService().reconcileStartup();
    const quarantined = context.makeService().snapshot();
    expect(quarantined.packages[0]?.activation).toMatchObject({
      quarantined: true,
      broken: true,
    });
    const projection = context.runtime.projections.get("extensions");
    expect(projection).toBeDefined();
    rebuildProjection({
      connection: context.connection,
      journal: context.journal,
      projection: projection!,
      clock: () => now,
    });
    expect(context.makeService().snapshot()).toEqual(quarantined);
  });
});
