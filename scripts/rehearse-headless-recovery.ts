import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { ReplayCursor } from "@octant/contracts";
import {
  HEADLESS_ARTIFACT_MANIFEST_FILENAME,
  decodeHeadlessArtifactManifest,
  type ReleaseFeedVerifier,
} from "@octant/host-runtime";
import { Schema } from "effect";
import { AggregateHeadsProjection } from "../apps/server/src/persistence/aggregateHeadsProjection";
import { EventRegistry } from "../apps/server/src/persistence/eventRegistry";
import { initializeFreshHostIdentity } from "../apps/server/src/persistence/hostIdentityMigration";
import { Journal } from "../apps/server/src/persistence/journal";
import { migrateStoreWithBackup } from "../apps/server/src/persistence/migrationBackup";
import { applyMigrations, MIGRATIONS } from "../apps/server/src/persistence/migrations";
import { ProjectionRegistry } from "../apps/server/src/persistence/projection";
import { openSqlite, type SqliteConnection } from "../apps/server/src/persistence/sqlitePort";
import { backupPathFor, createStoreBackup } from "../apps/server/src/persistence/storeBackup";
import { createLocalHeadlessUpgradePorts } from "../packages/cli/src/artifactCommand";
import {
  installHeadlessArtifact,
  upgradeHeadlessArtifact,
} from "../packages/cli/src/artifactInstall";

const clock = () => "2026-12-18T12:00:00.000Z";
const previous = "0.1.0";
const candidate = "0.2.0";
const baseline = MIGRATIONS.slice(0, -1);

function journal(connection: SqliteConnection) {
  return new Journal({
    connection,
    clock,
    registry: new EventRegistry().register(
      "fixture.recorded",
      1,
      Schema.Struct({ value: Schema.String }),
    ),
    projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
  });
}

async function seed(connection: SqliteConnection) {
  applyMigrations(connection, baseline, clock);
  const hostId = randomUUID();
  await initializeFreshHostIdentity({
    connection,
    hostId,
    clock,
    displayName: "Private rehearsal host",
    keyStore: { ensureKey: async () => ({ fingerprint: "a".repeat(64) }) },
  });
  const values = ["first", "private-rehearsal-payload", "last"];
  const aggregateId = randomUUID();
  if (!usesStreamColumn(connection)) {
    // The simulated previous host writes the schema it actually shipped.
    // Constructing today's Journal would prepare queries for a missing column.
    const insert = connection.prepare(`INSERT INTO event_journal (
      event_id, aggregate_type, aggregate_id, aggregate_version, event_name, event_version,
      host_id, correlation_id, actor_kind, actor_id, occurred_at, payload_json
    ) VALUES (?, 'fixture', ?, ?, 'fixture.recorded', 1, ?, ?, 'system', ?, ?, ?)`);
    connection.transaction(() => {
      for (const [index, value] of values.entries()) {
        insert.run(
          randomUUID(),
          aggregateId,
          index + 1,
          hostId,
          randomUUID(),
          randomUUID(),
          clock(),
          JSON.stringify({ value }),
        );
      }
      connection
        .prepare(`INSERT INTO aggregate_heads (aggregate_type, aggregate_id, aggregate_version, last_sequence)
        SELECT aggregate_type, aggregate_id, aggregate_version, global_sequence
        FROM event_journal ORDER BY global_sequence DESC LIMIT 1`)
        .run();
    })();
    return;
  }
  journal(connection).append({
    aggregate: { aggregateType: "fixture", aggregateId },
    expectedVersion: 0,
    events: values.map((value) => ({
      eventId: randomUUID(),
      eventName: "fixture.recorded",
      eventVersion: 1,
      hostId,
      correlationId: randomUUID(),
      actor: { kind: "system", actorId: randomUUID() },
      occurredAt: clock(),
      payload: { value },
    })),
  });
}

function usesStreamColumn(connection: SqliteConnection): boolean {
  return (
    connection
      .prepare("SELECT 1 FROM pragma_table_info('event_journal') WHERE name = 'stream'")
      .get() !== undefined
  );
}

function snapshot(connection: SqliteConnection) {
  assert.equal(connection.pragma("integrity_check", { simple: true }), "ok");
  const identity = connection
    .prepare("SELECT * FROM host_identity_projection WHERE identity_key = 'host'")
    .get();
  assert.ok(identity);
  // Compare every original field across the upgrade and the rollback.
  const events = connection
    .prepare(`SELECT global_sequence, event_id, aggregate_type,
      aggregate_id, aggregate_version, event_name, event_version, host_id, correlation_id,
      causation_id, actor_kind, actor_id, actor_json, occurred_at, payload_json
    FROM event_journal ORDER BY global_sequence`)
    .all();
  const heads = connection
    .prepare(`SELECT aggregate_type, aggregate_id, aggregate_version, last_sequence
    FROM aggregate_heads ORDER BY aggregate_type, aggregate_id`)
    .all();
  assert.equal(events.length, 3);
  assert.equal(heads.length, 1);
  if (usesStreamColumn(connection)) {
    const replayed = journal(connection).replay(
      Schema.decodeUnknownSync(ReplayCursor)({ afterSequence: 0, limit: 100 }),
    );
    assert.deepEqual(
      replayed.map((event) => event.payload),
      [{ value: "first" }, { value: "private-rehearsal-payload" }, { value: "last" }],
    );
  }
  return { identity, events, heads };
}

/** Use the real upgrade and persistence paths without sockets or service processes. */
export async function rehearseUpgradeRecovery(input: {
  readonly root: string;
  readonly fault: "unhealthy-candidate" | "unhealthy-after-migration" | "unusable-migration-backup";
  readonly verifier: ReleaseFeedVerifier;
  readonly writeArtifact: (version: string, storeVersion: number) => string;
}) {
  const migrate = input.fault !== "unhealthy-candidate";
  const corrupt = input.fault === "unusable-migration-backup";
  const oldSchema = baseline.at(-1)?.version;
  const newSchema = MIGRATIONS.at(-1)?.version;
  assert.ok(oldSchema && newSchema && newSchema > oldSchema);
  const dataDirectory = join(input.root, "data");
  mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  const databasePath = join(dataDirectory, "octant.sqlite3");
  const backupPath = backupPathFor(databasePath, "pre-upgrade");
  const installRoot = join(input.root, "install");
  const current = () => readlinkSync(join(installRoot, "current"));
  const activeBuild = () =>
    decodeHeadlessArtifactManifest(
      readFileSync(join(installRoot, "current", HEADLESS_ARTIFACT_MANIFEST_FILENAME), "utf8"),
    );
  const install = {
    installRoot,
    runtime: { platform: process.platform, arch: process.arch, wireVersion: "1" },
    signature: { kind: "release-keys", verifier: input.verifier },
  } as const;
  await installHeadlessArtifact({
    ...install,
    artifactRoot: input.writeArtifact(previous, oldSchema),
  });
  // The installer writes an absolute target under the canonical installation root.
  const versions = join(realpathSync(installRoot), "versions");
  const versionRoot = (version: string) => join(versions, version);
  assert.equal(current(), versionRoot(previous));

  let owner: SqliteConnection | undefined = openSqlite(databasePath);
  let maintenance = false;
  let stoppedStore: Buffer | undefined;
  const steps: string[] = [];
  try {
    await seed(owner);
    const before = snapshot(owner);
    const ports = createLocalHeadlessUpgradePorts({
      dataDirectory,
      healthAttempts: 1,
      sleep: async () => undefined,
      control: {
        request: async (request) => {
          assert.ok(owner && !maintenance);
          if (request.type === "backup") {
            assert.equal(request.label, "pre-upgrade");
            const receipt = createStoreBackup({ connection: owner, dataDirectory, backupPath });
            assert.equal(receipt.migrationVersion, oldSchema);
            assert.equal(receipt.journalHead, before.events.length);
            steps.push("backup");
            return { ok: true, backup: { outcome: "created", path: backupPath, ...receipt } };
          }
          if (request.type === "stop") {
            owner.close();
            owner = undefined;
            steps.push("stop-previous");
            return { ok: true };
          }
          assert.equal(request.type, "status");
          const { artifactVersion } = activeBuild();
          if (artifactVersion === candidate) {
            steps.push("failed-health");
            return undefined;
          }
          return { ok: true, owner: { serverVersion: artifactVersion } };
        },
      },
      acquireMaintenance: async () => {
        assert.ok(!owner && !maintenance);
        const swapping = current() === versionRoot(previous);
        steps.push(swapping ? "begin-swap" : "begin-rollback");
        maintenance = true;
        return {
          kind: "owner",
          release: async () => {
            assert.equal(current(), versionRoot(swapping || corrupt ? candidate : previous));
            maintenance = false;
          },
        };
      },
      serviceManager: {
        start: async () => {
          assert.ok(!owner && !maintenance);
          const { artifactVersion, storeVersion } = activeBuild();
          const upgrading = artifactVersion === candidate;
          assert.equal(current(), versionRoot(artifactVersion));
          assert.equal(storeVersion, upgrading && migrate ? newSchema : oldSchema);
          const started = migrateStoreWithBackup({
            dataDirectory,
            databasePath,
            clock,
            migrations: MIGRATIONS.filter(({ version }) => version <= storeVersion),
          });
          owner = started.connection;
          assert.equal(started.status.currentVersion, storeVersion);
          assert.deepEqual(started.status.appliedVersions, upgrading && migrate ? [newSchema] : []);
          assert.deepEqual(snapshot(owner), before);
          steps.push(upgrading ? "start-candidate" : "start-previous");
        },
        stop: async () => {
          assert.ok(owner && !maintenance);
          assert.equal(current(), versionRoot(candidate));
          owner.close();
          owner = undefined;
          steps.push("stop-candidate");
          if (corrupt) {
            stoppedStore = readFileSync(databasePath);
            writeFileSync(backupPath, "unusable private rehearsal backup");
          }
        },
      },
    });

    const report = await upgradeHeadlessArtifact({
      ...install,
      artifactRoot: input.writeArtifact(candidate, migrate ? newSchema : oldSchema),
      ports: {
        ...ports,
        restoreStore: async (path) => {
          assert.ok(maintenance && !owner);
          assert.equal(current(), versionRoot(candidate));
          assert.equal(path, backupPath);
          steps.push("restore");
          await ports.restoreStore(path);
        },
      },
    });

    assert.deepEqual(steps, [
      ...(migrate ? ["backup"] : []),
      "stop-previous",
      "begin-swap",
      "start-candidate",
      "failed-health",
      "stop-candidate",
      "begin-rollback",
      ...(migrate ? ["restore"] : []),
      ...(corrupt ? [] : ["start-previous"]),
    ]);
    assert.equal(maintenance, false);
    assert.equal(report.fromVersion, previous);
    assert.equal(report.toVersion, candidate);
    assert.ok(existsSync(versionRoot(previous)));
    if (corrupt) {
      assert.equal(report.outcome, "recovery-required");
      assert.match(report.guidance, /Octant is stopped/);
      assert.match(report.guidance, /Do not use a backup that failed verification/);
      assert.ok(!report.guidance.includes(backupPath));
      assert.equal(report.backupPath, backupPath);
      assert.equal(owner, undefined);
      assert.equal(current(), versionRoot(candidate));
      assert.ok(stoppedStore?.equals(readFileSync(databasePath)));
    } else {
      assert.equal(report.outcome, "rolled-back");
      assert.equal(report.storeRestored, migrate);
      assert.equal(current(), versionRoot(previous));
      assert.equal(existsSync(versionRoot(candidate)), false);
      assert.equal(await ports.observeHealth(previous), "ready");
    }
  } finally {
    owner?.close();
  }
}
