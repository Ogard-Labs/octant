import { Schema } from "effect";
import {
  decodeExtensionLifecycleEvent,
  type ExtensionLifecycleEvent,
  type ExtensionToolGrantRevocationReason,
} from "@octant/contracts/extension-events";
import {
  decodeExtensionPackageManifest,
  type ExtensionActivationState,
  type ExtensionDiagnostic,
  type ExtensionFailedStart,
  type ExtensionPackageManifest,
  type ExtensionPackageState,
  type ExtensionPublisherKeyFingerprint,
} from "@octant/contracts/extensions";
import { decodeExtensionSnapshot, type ExtensionSnapshot } from "@octant/contracts/extension-rpc";
import { AggregateVersion, UtcTimestamp, type EventEnvelope } from "@octant/contracts/events";
import {
  extensionPublisherStanding,
  updateAwaitsPublisherTrust,
} from "@octant/domain/extension-publisher-policy";
import {
  isRetiredStoredComponent,
  resolveExtensionActivation,
} from "@octant/plugin-host/activation";
import type { Projection } from "./projection";
import type { SqliteConnection } from "./sqlitePort";

export const EXTENSION_PROJECTION_NAME = "extensions";
export const EXTENSION_LIFECYCLE_EVENT = "extension.lifecycle-recorded@1";
export const EXTENSION_AGGREGATE_TYPE = "extension-package";

export interface ProjectedExtensionVersion {
  readonly manifest: ExtensionPackageManifest;
  readonly verified: boolean;
  readonly quarantined: boolean;
  /**
   * The run of updates this unsigned version belongs to, each one taken from
   * the source the person trusted: the version and digest the run began at.
   * An approval given to any version of a run holds for the others.
   */
  readonly updateLine?: string;
}

/** The update an Updated notice reports: what was replaced, by what, and when. */
export interface ProjectedExtensionSourceUpdate {
  readonly previousVersion: string;
  readonly previousDigest: string;
  readonly version: string;
  readonly digest: string;
  readonly at: string;
}

export interface ProjectedExtensionPending {
  readonly transactionId: string;
  readonly operation: "install" | "update";
  readonly target: {
    readonly extensionId: string;
    readonly packageId: string;
    readonly version: string;
    readonly digest: string;
  };
}

export interface ProjectedExtensionRecord {
  readonly schemaVersion: 1;
  readonly extensionId: string;
  readonly packageId: string;
  readonly lifecycleState:
    | "prepared"
    | "installed"
    | "disabled"
    | "draining"
    | "waiting"
    | "interrupted"
    | "quarantined"
    | "broken"
    | "unavailable"
    | "uninstalled";
  readonly current?: ExtensionPackageManifest;
  readonly versions: ReadonlyArray<ProjectedExtensionVersion>;
  readonly pending?: ProjectedExtensionPending;
  readonly trusted: boolean;
  readonly pluginDesired: boolean;
  readonly componentDesired: Readonly<Record<string, boolean>>;
  readonly quarantined: boolean;
  /**
   * An outside provider driver held until its source is trusted at the
   * selected digest. It is apart from `quarantined`, which a failed integrity
   * check or the supervisor sets and which trust never lifts. Absent in a
   * record written before admission existed, which reads as not held: such a
   * record's `quarantined` is already set.
   */
  readonly awaitingAdmission?: boolean;
  /**
   * The publisher key pinned for this package name and source, set when the
   * person first trusts a signed version. It outlives an uninstall, since the
   * record's identity is derived from the source and the name; only the
   * person's forget or new-publisher action changes it.
   */
  readonly publisherPin?: ExtensionPublisherKeyFingerprint;
  /**
   * The selected version is signed by a key other than the pin, or by none.
   * Trust does not lift this hold; re-trusting the new publisher or
   * forgetting the pin does.
   */
  readonly publisherChanged?: boolean;
  /**
   * Set while the selected version is an unsigned update that kept the
   * package's trust and approvals because it came from the same source.
   */
  readonly sourceUpdate?: ProjectedExtensionSourceUpdate;
  readonly draining: boolean;
  readonly broken: boolean;
  /**
   * Set while `quarantined` and `broken` both stand only because an MCP server
   * did not start, took too long or ended by itself. A person may lift that
   * hold to try again. Any other cause drops this, and the hold then stays.
   */
  readonly failedStart?: ExtensionFailedStart;
  readonly unavailable: boolean;
  readonly interrupted: boolean;
  readonly waiting: boolean;
  readonly diagnostics: ReadonlyArray<ExtensionDiagnostic>;
  readonly tombstoned: boolean;
  /**
   * The latest lifecycle commit that ends the remembered tool approvals given
   * before it: an uninstall, a rollback, or withdrawn source trust. A grant
   * journaled before `sequence` no longer stands, whether or not its
   * revocation was ever appended.
   */
  readonly grantsEnded?: {
    readonly sequence: number;
    readonly reason: Exclude<ExtensionToolGrantRevocationReason, "person">;
  };
  /**
   * Monotonic count of `install-committed` events for this extension aggregate,
   * distinguishing a fresh installation that reused a deterministic
   * `extensionId` after uninstall from an earlier installation.
   */
  readonly installGeneration?: number;
  /** Timestamp of the latest `install-committed` event. */
  readonly installedAt?: string;
  /** Global journal sequence of the latest `install-committed` event. */
  readonly installedSequence?: number;
  /**
   * Timestamp and journal sequence of the latest `install-committed` that
   * followed an uninstall (`package-uninstalled`), so pre-reinstall threads do
   * not silently reactivate historical `offeredExtensionIds`.
   */
  readonly reinstalledAt?: string;
  readonly reinstalledSequence?: number;
  /**
   * Global journal sequence of the latest `package-uninstalled` event, kept
   * across subsequent trust revocations and reinstalls so standing Project
   * overrides and new-thread marks recorded before an uninstall never
   * reactivate for a later installation even when an older build left a
   * tombstone without forgetting them.
   */
  readonly uninstalledSequence?: number;
  readonly aggregateVersion: number;
  /** Last admission-changing lifecycle event, rebuilt from the authoritative journal. */
  readonly activationVersion?: number;
  readonly lastSequence: number;
}

interface ProjectionRow {
  readonly record_json: string;
  readonly aggregate_version: number;
  readonly last_sequence: number;
}

export class ExtensionProjection implements Projection {
  readonly name = EXTENSION_PROJECTION_NAME;
  readonly dependencies: ReadonlyArray<string> = ["aggregate-heads"];

  reset(connection: SqliteConnection): void {
    connection.exec("DELETE FROM extension_package_projection;");
  }

  apply(connection: SqliteConnection, envelope: EventEnvelope): void {
    if (envelope.eventName !== EXTENSION_LIFECYCLE_EVENT) return;
    assertEnvelope(
      envelope.eventVersion === 1 && envelope.aggregateType === EXTENSION_AGGREGATE_TYPE,
    );
    const event = decodeExtensionLifecycleEvent(envelope.payload);
    assertEnvelope(String(event.extensionId) === String(envelope.aggregateId));
    const existing = readExtensionRecord(connection, event.extensionId);
    if (existing !== undefined && envelope.aggregateVersion <= existing.aggregateVersion) return;
    const next = applyLifecycle(
      existing,
      event,
      envelope.aggregateVersion,
      envelope.globalSequence,
      envelope.occurredAt,
    );
    upsertRecord(connection, next);
  }
}

export function readExtensionRecord(
  connection: SqliteConnection,
  extensionId: string,
): ProjectedExtensionRecord | undefined {
  const row = connection
    .prepare(
      `SELECT record_json, aggregate_version, last_sequence
       FROM extension_package_projection WHERE extension_id = ?`,
    )
    .get(extensionId) as ProjectionRow | undefined;
  return row === undefined ? undefined : decodeRecord(row);
}

export function readExtensionRecords(
  connection: SqliteConnection,
): ReadonlyArray<ProjectedExtensionRecord> {
  return (
    connection
      .prepare(
        `SELECT record_json, aggregate_version, last_sequence
         FROM extension_package_projection ORDER BY extension_id`,
      )
      .all() as ReadonlyArray<ProjectionRow>
  ).map(decodeRecord);
}

export function readExtensionSnapshot(
  connection: SqliteConnection,
  snapshotAt: string,
): ExtensionSnapshot {
  const head = connection
    .prepare("SELECT coalesce(max(global_sequence), 0) AS sequence FROM event_journal")
    .get() as { readonly sequence: number };
  const packages = readExtensionRecords(connection)
    .filter((record) => record.current !== undefined)
    .map(projectPackageState);
  return decodeExtensionSnapshot({ sequence: head.sequence, snapshotAt, packages, collisions: [] });
}

function observesCanvasExportInvocation(
  record: ProjectedExtensionRecord | undefined,
  payload: ExtensionLifecycleEvent["payload"],
): boolean {
  return (
    payload.kind === "runtime-state-observed" &&
    ["starting", "ready", "stopping", "stopped", "disable-pending", "crashed"].includes(
      payload.state,
    ) &&
    record?.current?.components.some(
      (component) =>
        String(component.id) === String(payload.componentId) &&
        (component.kind === "canvas-export-target" ||
          component.kind === "cloud-machine-target" ||
          component.kind === "media-tool"),
    ) === true
  );
}

function applyLifecycle(
  existing: ProjectedExtensionRecord | undefined,
  event: ExtensionLifecycleEvent,
  aggregateVersion: number,
  lastSequence: number,
  occurredAt: string,
): ProjectedExtensionRecord {
  const payload = event.payload;
  const packageId = "packageId" in payload ? payload.packageId : existing?.packageId;
  assertEnvelope(packageId !== undefined);
  let next: ProjectedExtensionRecord = existing ?? {
    schemaVersion: 1,
    extensionId: event.extensionId,
    packageId,
    lifecycleState: "prepared",
    versions: [],
    trusted: false,
    pluginDesired: false,
    componentDesired: {},
    quarantined: false,
    draining: false,
    broken: false,
    unavailable: false,
    interrupted: false,
    waiting: false,
    diagnostics: [],
    tombstoned: false,
    aggregateVersion,
    lastSequence,
  };
  assertEnvelope(next.packageId === packageId);
  next = {
    ...next,
    aggregateVersion,
    lastSequence,
    activationVersion: observesCanvasExportInvocation(existing, payload)
      ? (existing?.activationVersion ?? existing?.aggregateVersion ?? aggregateVersion)
      : aggregateVersion,
  };

  switch (payload.kind) {
    case "install-prepared":
    case "update-prepared":
      return {
        ...withoutPending(next),
        lifecycleState: next.current === undefined ? "prepared" : next.lifecycleState,
        pending: {
          transactionId: payload.transactionId,
          operation: payload.kind === "install-prepared" ? "install" : "update",
          target: target(event.extensionId, payload),
        },
      };
    case "install-committed":
    case "update-committed": {
      const expanded =
        payload.kind === "update-committed" &&
        next.current !== undefined &&
        hasCapabilityExpansion(next.current, payload.manifest);
      const outsideDriver = holdsProviderDriver(payload.manifest);
      // An update whose version the pinned publisher did not sign is held
      // for that publisher below and loses its trust here, as a driver does.
      // So does the first signed update of a package trusted unsigned: no
      // key is pinned, so nothing holds it, and without this it would keep
      // running with a key nobody accepted and none ever pinned. Trusting
      // it again is the person's confirmation and pins the key.
      const awaitsPublisherTrust =
        payload.kind === "update-committed" &&
        next.current !== undefined &&
        updateAwaitsPublisherTrust(next.publisherPin, payload.manifest.provenance.publisherKey);
      const held = expanded || outsideDriver || awaitsPublisherTrust;
      // An outside driver's review is trusting it, so a widened component is
      // held for that admission rather than for a review nothing else lifts.
      const reviewHeld = expanded && !outsideDriver;
      const versions = selectVersion(next.versions, payload.manifest);
      const componentDesired =
        payload.kind === "update-committed" && next.current !== undefined
          ? preserveUnchangedComponentDesired(next.current, payload.manifest, next.componentDesired)
          : {};
      const diagnostics = expanded
        ? appendDiagnostic(next.diagnostics, {
            code: "capability-review-required",
            message: "Updated package capabilities require review.",
          })
        : next.diagnostics;
      const isInstall = payload.kind === "install-committed";
      const wasUninstalled =
        isInstall &&
        (next.tombstoned ||
          next.grantsEnded?.reason === "plugin-uninstalled" ||
          next.uninstalledSequence !== undefined ||
          (next.installGeneration ?? 0) > 0);
      const installMeta = isInstall
        ? {
            installGeneration: (next.installGeneration ?? 0) + 1,
            installedAt: occurredAt,
            installedSequence: lastSequence,
            ...(wasUninstalled
              ? { reinstalledAt: occurredAt, reinstalledSequence: lastSequence }
              : {}),
          }
        : {};
      return withPublisherStanding({
        ...withoutFailedStart(withoutSourceUpdate(withoutPending(next))),
        ...installMeta,
        // Lost trust is the whole hold for a publisher's key; the state
        // says quarantined only where a review or an admission is owed.
        lifecycleState: expanded || outsideDriver ? "quarantined" : "installed",
        current: payload.manifest,
        versions,
        trusted: held ? false : next.trusted,
        pluginDesired: held ? false : next.pluginDesired,
        componentDesired,
        quarantined: reviewHeld,
        awaitingAdmission: outsideDriver,
        draining: false,
        broken: false,
        unavailable: false,
        interrupted: false,
        waiting: false,
        tombstoned: false,
        diagnostics: outsideDriver
          ? appendDiagnostic(diagnostics, OUTSIDE_DRIVER_QUARANTINE)
          : diagnostics,
      });
    }
    case "update-kept-from-source": {
      const previous = next.versions.find(
        (version) =>
          version.manifest.version === payload.previousVersion &&
          version.manifest.digest === payload.previousDigest,
      );
      if (
        previous === undefined ||
        next.current?.version !== payload.version ||
        next.current.digest !== payload.digest
      ) {
        return next;
      }
      const updateLine =
        previous.updateLine ?? `${payload.previousVersion}:${payload.previousDigest}`;
      return {
        ...next,
        versions: next.versions.map((version) =>
          version === previous ||
          (version.manifest.version === payload.version &&
            version.manifest.digest === payload.digest)
            ? { ...version, updateLine }
            : version,
        ),
        sourceUpdate: {
          previousVersion: payload.previousVersion,
          previousDigest: payload.previousDigest,
          version: payload.version,
          digest: payload.digest,
          at: occurredAt,
        },
      };
    }
    case "rollback-selected":
      return withPublisherStanding({
        ...withoutFailedStart(withoutSourceUpdate(withoutPending(next))),
        grantsEnded: { sequence: lastSequence, reason: "rolled-back" },
        lifecycleState: holdsProviderDriver(payload.manifest) ? "quarantined" : "installed",
        current: payload.manifest,
        // Every approval ends here, so no run of updates outlives it.
        versions: selectVersion(next.versions.map(withoutUpdateLine), payload.manifest),
        trusted: false,
        pluginDesired: false,
        componentDesired: {},
        quarantined: false,
        awaitingAdmission: holdsProviderDriver(payload.manifest),
        draining: false,
        broken: false,
        unavailable: false,
        interrupted: false,
        waiting: false,
        tombstoned: false,
      });
    case "transaction-interrupted":
      if (next.pending?.transactionId !== payload.transactionId) return next;
      return {
        ...withoutPending(next),
        lifecycleState: next.current === undefined ? "interrupted" : next.lifecycleState,
        interrupted: next.current === undefined || next.interrupted,
        diagnostics: appendDiagnostic(next.diagnostics, payload.reason),
      };
    case "source-trust-changed": {
      const trusted = {
        ...next,
        trusted: payload.trusted,
        ...(payload.trusted
          ? {}
          : { grantsEnded: { sequence: lastSequence, reason: "trust-revoked" as const } }),
      };
      return next.current !== undefined && !next.tombstoned && holdsProviderDriver(next.current)
        ? replayDriverTrust(trusted, payload.trusted)
        : trusted;
    }
    case "publisher-pinned":
      return withPublisherStanding({ ...next, publisherPin: payload.publisherKey });
    case "publisher-replaced": {
      // The new key is pinned and the package stays held until the person
      // trusts it, which is still the review step for its digest.
      const pinned = { ...next, publisherPin: payload.publisherKey, trusted: false };
      return withPublisherStanding(
        next.current !== undefined && !next.tombstoned && holdsProviderDriver(next.current)
          ? replayDriverTrust(pinned, false)
          : pinned,
      );
    }
    case "publisher-forgotten": {
      const { publisherPin: _forgotten, ...unpinned } = next;
      return withPublisherStanding(unpinned);
    }
    case "plugin-desired-state-changed":
      return { ...next, pluginDesired: payload.desired };
    case "component-desired-state-changed":
      return {
        ...next,
        componentDesired: { ...next.componentDesired, [payload.componentId]: payload.desired },
      };
    case "disable-requested":
    case "uninstall-requested":
      return {
        ...next,
        lifecycleState: "draining",
        pluginDesired: false,
        draining: true,
        waiting: false,
      };
    case "disable-waiting":
    case "uninstall-waiting":
      return {
        ...next,
        lifecycleState: "waiting",
        pluginDesired: false,
        draining: true,
        waiting: true,
        diagnostics: appendDiagnostic(next.diagnostics, payload.reason),
      };
    case "package-disabled":
      return {
        ...next,
        lifecycleState: "disabled",
        pluginDesired: false,
        draining: false,
        waiting: false,
      };
    case "package-uninstalled":
      return {
        ...withoutSourceUpdate(next),
        lifecycleState: "uninstalled",
        grantsEnded: { sequence: lastSequence, reason: "plugin-uninstalled" },
        uninstalledSequence: lastSequence,
        trusted: false,
        pluginDesired: false,
        componentDesired: {},
        draining: false,
        waiting: false,
        tombstoned: true,
        versions: next.versions.map((version) => ({
          ...withoutUpdateLine(version),
          verified: false,
        })),
      };
    case "package-quarantined": {
      const selected =
        next.current?.version === payload.version && next.current.digest === payload.digest;
      return {
        ...(selected ? withoutFailedStart(next) : next),
        lifecycleState: selected ? "broken" : next.lifecycleState,
        versions: next.versions.map((version) =>
          version.manifest.version === payload.version && version.manifest.digest === payload.digest
            ? { ...version, verified: false, quarantined: true }
            : version,
        ),
        quarantined: selected || next.quarantined,
        broken: selected || next.broken,
        pluginDesired: selected ? false : next.pluginDesired,
        diagnostics: appendDiagnostic(next.diagnostics, payload.reason),
      };
    }
    case "runtime-state-observed":
      // Export invocations are finite, separately supervised processes. One
      // invocation stopping must not drain another or revoke its own approval.
      // Integrity and explicit activation events retain their ordinary gates.
      if (observesCanvasExportInvocation(existing, payload)) {
        return payload.reason === undefined
          ? next
          : { ...next, diagnostics: appendDiagnostic(next.diagnostics, payload.reason) };
      }

      // Historical driver crashes belonged to a single instance. Preserve
      // the recorded package state when replaying its diagnostic.
      if (payload.state === "crashed" && isProviderDriverComponent(next, payload.componentId)) {
        return payload.reason === undefined
          ? next
          : { ...next, diagnostics: appendDiagnostic(next.diagnostics, payload.reason) };
      }
      return applyRuntimeState(
        next,
        payload.state,
        payload.reason,
        failedStartOf(next, payload.componentId, payload.reason?.code),
      );
    case "failed-start-cleared":
      return next.failedStart === undefined
        ? next
        : {
            ...withoutFailedStart(next),
            quarantined: false,
            broken: false,
            lifecycleState:
              next.lifecycleState === "quarantined" || next.lifecycleState === "broken"
                ? "installed"
                : next.lifecycleState,
          };
    case "package-inspected":
    case "install-requested":
    case "update-requested":
    case "rollback-requested":
      return next;
  }
}

function applyRuntimeState(
  record: ProjectedExtensionRecord,
  state:
    | "starting"
    | "ready"
    | "stopping"
    | "stopped"
    | "disable-pending"
    | "crashed"
    | "quarantined"
    | "draining"
    | "effective"
    | "broken"
    | "unavailable"
    | "interrupted"
    | "waiting",
  reason?: ExtensionDiagnostic,
  failedStart?: ExtensionFailedStart,
): ProjectedExtensionRecord {
  const holds = state === "quarantined" || state === "broken" || state === "crashed";
  const heldForAnotherReason =
    (record.quarantined || record.broken) && record.failedStart === undefined;
  return {
    ...(holds ? withoutFailedStart(record) : record),
    ...(holds && failedStart !== undefined && !heldForAnotherReason ? { failedStart } : {}),
    lifecycleState:
      state === "effective" || state === "starting" || state === "ready" || state === "stopped"
        ? "installed"
        : state === "stopping" || state === "disable-pending"
          ? "draining"
          : state === "crashed"
            ? "broken"
            : state,
    quarantined: state === "quarantined" || record.quarantined,
    draining: state === "draining" || state === "stopping" || state === "disable-pending",
    broken: state === "broken" || state === "crashed" || record.broken,
    unavailable: state === "unavailable",
    interrupted: state === "interrupted",
    waiting: state === "waiting",
    diagnostics:
      reason === undefined ? record.diagnostics : appendDiagnostic(record.diagnostics, reason),
  };
}

const FAILED_STARTS: Readonly<Record<string, ExtensionFailedStart>> = {
  "runtime-process-start-failed": "did-not-start",
  "runtime-startup-timeout": "timed-out",
  "runtime-process-crashed": "ended",
};

/**
 * Which of an MCP server's own failures a runtime reason records. A refused
 * launch (`runtime-startup-failed`) is not one: it also covers a package whose
 * files or owner no longer match, which no retry may lift.
 */
function failedStartOf(
  record: ProjectedExtensionRecord,
  componentId: string,
  code: string | undefined,
): ExtensionFailedStart | undefined {
  if (code === undefined || !Object.hasOwn(FAILED_STARTS, code)) return undefined;
  return record.current?.components.some(
    (component) => String(component.id) === String(componentId) && component.kind === "mcp-server",
  )
    ? FAILED_STARTS[code]
    : undefined;
}

function withoutFailedStart(record: ProjectedExtensionRecord): ProjectedExtensionRecord {
  const { failedStart: _ended, ...rest } = record;
  return rest;
}

function projectPackageState(record: ProjectedExtensionRecord): ExtensionPackageState {
  const manifest = record.current!;
  const installed = !record.tombstoned;
  const packageActivation = activation(
    record,
    installed,
    false,
    manifest.components.every(isRetiredStoredComponent),
  );
  return {
    extensionId: manifest.extensionId,
    packageId: manifest.packageId,
    slug: manifest.slug,
    displayName: manifest.displayName,
    stateVersion: record.aggregateVersion as never,
    activationVersion: Schema.decodeUnknownSync(AggregateVersion)(
      record.activationVersion ?? record.aggregateVersion,
    ),
    version: manifest.version,
    digest: manifest.digest,
    source: manifest.source,
    compatibility: manifest.compatibility,
    activation: packageActivation,
    ...(manifest.provenance.npm === undefined ? {} : { npm: manifest.provenance.npm }),
    ...(publisherState(record) === undefined ? {} : { publisher: publisherState(record) }),
    ...(updatedState(record) === undefined ? {} : { updated: updatedState(record) }),
    ...(record.failedStart === undefined ? {} : { failedStart: record.failedStart }),
    components: manifest.components.map((component) => {
      const desired = record.componentDesired[component.id] ?? false;
      const componentActivation = activation(
        record,
        installed,
        desired,
        isRetiredStoredComponent(component),
      );
      return {
        component,
        activation: componentActivation,
        effectiveState: blockedState(componentActivation),
      };
    }),
    diagnostics: [...record.diagnostics],
  };
}

function activation(
  record: ProjectedExtensionRecord,
  installed: boolean,
  componentDesired: boolean,
  retired: boolean,
): ExtensionActivationState {
  return {
    installed,
    trusted: installed && record.trusted,
    pluginDesired: installed && record.pluginDesired,
    componentDesired: installed && componentDesired,
    compatible: true,
    policyAllowed: true,
    quarantined: isQuarantined(record),
    draining: record.draining,
    broken: record.broken,
    unavailable: retired || record.unavailable,
    interrupted: record.interrupted,
    waiting: record.waiting,
  };
}

function blockedState(
  state: ExtensionActivationState,
): ExtensionPackageState["components"][number]["effectiveState"] {
  return resolveExtensionActivation({
    ...state,
    hostAllowed: true,
    modeAllowed: true,
    projectAllowed: true,
    threadAllowed: true,
    catalogCurrent: true,
  });
}

function upsertRecord(connection: SqliteConnection, record: ProjectedExtensionRecord): void {
  connection
    .prepare(
      `INSERT INTO extension_package_projection (
         extension_id, package_id, schema_version, lifecycle_state,
         installed, trusted, plugin_desired, quarantined, broken, waiting,
         record_json, aggregate_version, last_sequence
       ) VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (extension_id) DO UPDATE SET
         package_id = excluded.package_id,
         lifecycle_state = excluded.lifecycle_state,
         installed = excluded.installed,
         trusted = excluded.trusted,
         plugin_desired = excluded.plugin_desired,
         quarantined = excluded.quarantined,
         broken = excluded.broken,
         waiting = excluded.waiting,
         record_json = excluded.record_json,
         aggregate_version = excluded.aggregate_version,
         last_sequence = excluded.last_sequence
       WHERE excluded.aggregate_version > extension_package_projection.aggregate_version`,
    )
    .run(
      record.extensionId,
      record.packageId,
      record.lifecycleState,
      record.tombstoned ? 0 : record.current === undefined ? 0 : 1,
      record.trusted ? 1 : 0,
      record.pluginDesired ? 1 : 0,
      isQuarantined(record) ? 1 : 0,
      record.broken ? 1 : 0,
      record.waiting ? 1 : 0,
      JSON.stringify(record),
      record.aggregateVersion,
      record.lastSequence,
    );
}

function decodeRecord(row: ProjectionRow): ProjectedExtensionRecord {
  const parsed = JSON.parse(row.record_json) as ProjectedExtensionRecord;
  assertEnvelope(
    parsed.schemaVersion === 1 &&
      parsed.aggregateVersion === row.aggregate_version &&
      parsed.lastSequence === row.last_sequence &&
      Array.isArray(parsed.versions) &&
      Array.isArray(parsed.diagnostics),
  );
  if (parsed.current !== undefined) decodeExtensionPackageManifest(parsed.current);
  for (const version of parsed.versions) decodeExtensionPackageManifest(version.manifest);
  // Older checkpoints instructed people to trust a driver that can no longer run.
  return {
    ...parsed,
    diagnostics: parsed.diagnostics.map((diagnostic) =>
      diagnostic.code === OUTSIDE_DRIVER_QUARANTINE.code ? OUTSIDE_DRIVER_QUARANTINE : diagnostic,
    ),
  };
}

function selectVersion(
  versions: ReadonlyArray<ProjectedExtensionVersion>,
  manifest: ExtensionPackageManifest,
): ReadonlyArray<ProjectedExtensionVersion> {
  const remaining = versions.filter(
    (version) =>
      version.manifest.version !== manifest.version || version.manifest.digest !== manifest.digest,
  );
  return [...remaining, { manifest, verified: true, quarantined: false }].sort((left, right) =>
    `${left.manifest.version}:${left.manifest.digest}`.localeCompare(
      `${right.manifest.version}:${right.manifest.digest}`,
    ),
  );
}

/**
 * Bundled provider drivers are never stored as packages, so a stored package
 * that holds one is an outside driver. It is held for admission whenever its
 * selected version changes (install, update, rollback), and switches and
 * runtime evidence leave that hold in place.
 */
function holdsProviderDriver(manifest: ExtensionPackageManifest): boolean {
  return manifest.components.some((component) => component.kind === "provider-driver");
}

/**
 * The publisher key whose signature of one retained version the host
 * verified, when it is the key the person pinned for the package. Every
 * package kind that can carry a signature file has it checked on the way in,
 * and no author can state a key: a manifest the host builds takes it from
 * the verified signature alone, and one an author writes is refused if it
 * names one.
 */
export function readVerifiedPublisherKey(
  connection: SqliteConnection,
  target: {
    readonly extensionId: string;
    readonly version: string;
    readonly digest: string;
  },
): ExtensionPublisherKeyFingerprint | undefined {
  const record = readExtensionRecord(connection, target.extensionId);
  if (record === undefined || record.tombstoned || record.publisherPin === undefined) {
    return undefined;
  }
  const retained = record.versions.find(
    (version) =>
      version.verified &&
      !version.quarantined &&
      version.manifest.version === target.version &&
      version.manifest.digest === target.digest,
  );
  const key = retained?.manifest.provenance.publisherKey;
  return key === record.publisherPin ? key : undefined;
}

/**
 * The run of same-source updates one retained, unsigned version belongs to,
 * or `undefined` outside any. A package with a pinned key has none: there the
 * key decides whether an approval holds.
 */
export function readUpdateLine(
  connection: SqliteConnection,
  target: {
    readonly extensionId: string;
    readonly version: string;
    readonly digest: string;
  },
): string | undefined {
  const record = readExtensionRecord(connection, target.extensionId);
  if (record === undefined || record.tombstoned || record.publisherPin !== undefined) {
    return undefined;
  }
  const retained = record.versions.find(
    (version) =>
      version.verified &&
      !version.quarantined &&
      version.manifest.version === target.version &&
      version.manifest.digest === target.digest,
  );
  return retained?.manifest.provenance.publisherKey === undefined
    ? retained?.updateLine
    : undefined;
}

function withoutSourceUpdate(record: ProjectedExtensionRecord): ProjectedExtensionRecord {
  const { sourceUpdate: _ended, ...rest } = record;
  return rest;
}

function withoutUpdateLine(version: ProjectedExtensionVersion): ProjectedExtensionVersion {
  const { updateLine: _ended, ...rest } = version;
  return rest;
}

const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

/** The Updated notice of the selected version, when it is such an update. */
function updatedState(record: ProjectedExtensionRecord): ExtensionPackageState["updated"] {
  const update = record.sourceUpdate;
  if (
    update === undefined ||
    record.tombstoned ||
    record.current?.version !== update.version ||
    record.current.digest !== update.digest
  ) {
    return undefined;
  }
  const previous = record.versions.find(
    (version) =>
      version.manifest.version === update.previousVersion &&
      version.manifest.digest === update.previousDigest,
  );
  if (previous === undefined) return undefined;
  return {
    previousVersion: previous.manifest.version,
    previousDigest: previous.manifest.digest,
    at: decodeTimestamp(update.at),
    rollbackAvailable: previous.verified && !previous.quarantined,
  };
}

function isProviderDriverComponent(record: ProjectedExtensionRecord, componentId: string): boolean {
  return (
    record.current?.components.some(
      (component) => component.id === componentId && component.kind === "provider-driver",
    ) === true
  );
}

function isQuarantined(record: ProjectedExtensionRecord): boolean {
  return (
    record.quarantined || record.awaitingAdmission === true || record.publisherChanged === true
  );
}

/**
 * Sets the publisher hold from the pin and the key that signed the selected
 * version. A package nobody pinned a key for has no publisher standing.
 */
function withPublisherStanding(record: ProjectedExtensionRecord): ProjectedExtensionRecord {
  const { publisherChanged: _previous, ...rest } = record;
  const changed =
    record.current !== undefined &&
    extensionPublisherStanding(record.publisherPin, record.current.provenance.publisherKey).kind ===
      "publisher-changed";
  const diagnostics = changed
    ? appendDiagnostic(record.diagnostics, OUTSIDE_DRIVER_PUBLISHER_CHANGED)
    : record.diagnostics.filter(
        (diagnostic) => diagnostic.code !== OUTSIDE_DRIVER_PUBLISHER_CHANGED.code,
      );
  return changed ? { ...rest, publisherChanged: true, diagnostics } : { ...rest, diagnostics };
}

const OUTSIDE_DRIVER_PUBLISHER_CHANGED: ExtensionDiagnostic = {
  code: "outside-driver-publisher-changed",
  message:
    "Another publisher signed this package, or nobody did. It stays held until you trust the new publisher or forget the old one.",
};

function publisherState(record: ProjectedExtensionRecord): ExtensionPackageState["publisher"] {
  const selected = record.current?.provenance.publisherKey;
  if (record.publisherPin === undefined && selected === undefined) return undefined;
  return {
    ...(record.publisherPin === undefined ? {} : { pinned: record.publisherPin }),
    ...(selected === undefined ? {} : { selected }),
    ...(record.publisherChanged === true ? { held: "publisher-changed" as const } : {}),
  };
}

/**
 * Trusting an outside driver's source is its admission: it lifts the hold for
 * the version and digest selected now. Any later change of selection holds it
 * again and clears trust, so trust never outlives the digest it was given
 * for. Withdrawing trust holds it again, so trusting stays the review step. A
 * quarantine from a failed integrity check or the supervisor is not this hold
 * and stays.
 */
function replayDriverTrust(
  record: ProjectedExtensionRecord,
  trusted: boolean,
): ProjectedExtensionRecord {
  if (!trusted) {
    return {
      ...record,
      awaitingAdmission: true,
      lifecycleState: "quarantined",
      diagnostics: appendDiagnostic(record.diagnostics, OUTSIDE_DRIVER_QUARANTINE),
    };
  }
  // A publisher hold is not lifted by trust: only re-trusting the new
  // publisher or forgetting the pin does.
  if (record.awaitingAdmission !== true || record.publisherChanged === true) return record;
  return {
    ...record,
    awaitingAdmission: false,
    lifecycleState:
      record.lifecycleState === "quarantined" && !record.quarantined
        ? "installed"
        : record.lifecycleState,
    diagnostics: record.diagnostics.filter(
      (diagnostic) => diagnostic.code !== OUTSIDE_DRIVER_QUARANTINE.code,
    ),
  };
}

const OUTSIDE_DRIVER_QUARANTINE: ExtensionDiagnostic = {
  code: "outside-driver-quarantined",
  message: "This provider driver is no longer supported.",
};

export function hasCapabilityExpansion(
  previous: ExtensionPackageManifest,
  next: ExtensionPackageManifest,
): boolean {
  const oldCapabilities = new Set(previous.declaredCapabilities);
  if (next.declaredCapabilities.some((capability) => !oldCapabilities.has(capability))) return true;
  const oldComponents = new Map(previous.components.map((component) => [component.id, component]));
  return next.components.some((component) =>
    componentWidened(oldComponents.get(component.id), component),
  );
}

/**
 * Whether an updated component may do more than the one a person reviewed.
 * A language server's launch class is part of its grant: moving to
 * `repo-tooling` lets it write the checkout, run tooling, and reach the
 * network with the same kind and the same declared capabilities. A debug
 * adapter's `launch` body decides how the program it runs is started, a debug
 * port opens loopback, debugging children opens a connection into the capsule,
 * and an `attach` body runs unconfined against a running process at Full
 * access, so adding or changing any of them requires re-review.
 */
function componentWidened(
  prior: ExtensionPackageManifest["components"][number] | undefined,
  component: ExtensionPackageManifest["components"][number],
): boolean {
  return (
    prior === undefined ||
    prior.kind !== component.kind ||
    component.declaredCapabilities.some(
      (capability) => !prior.declaredCapabilities.includes(capability),
    ) ||
    (component.languageServer?.launchClass === "repo-tooling" &&
      prior.languageServer?.launchClass !== "repo-tooling") ||
    (component.debugAdapter !== undefined &&
      (prior.debugAdapter === undefined ||
        component.debugAdapter.debugPorts > prior.debugAdapter.debugPorts ||
        // Debugging children opens a connection into the capsule and, on
        // macOS, loopback ports; announcing them differently is a new grant.
        (component.debugAdapter.childSessions ?? 0) > (prior.debugAdapter.childSessions ?? 0) ||
        canonicalJson(component.debugAdapter.childAnnouncement ?? null) !==
          canonicalJson(prior.debugAdapter.childAnnouncement ?? null) ||
        canonicalJson(component.debugAdapter.launchArguments) !==
          canonicalJson(prior.debugAdapter.launchArguments) ||
        // Adding, widening, or editing `attach` bodies changes what the
        // adapter may attach to outside the capsule, so it requires re-review.
        canonicalJson(component.debugAdapter.attach ?? null) !==
          canonicalJson(prior.debugAdapter.attach ?? null)))
  );
}

/** JSON with every object's keys sorted, so key order alone is not a change. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    return `{${Object.entries(value)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function preserveUnchangedComponentDesired(
  previous: ExtensionPackageManifest,
  next: ExtensionPackageManifest,
  desired: Readonly<Record<string, boolean>>,
): Readonly<Record<string, boolean>> {
  const previousComponents = new Map(
    previous.components.map((component) => [component.id, component]),
  );
  return Object.fromEntries(
    next.components.flatMap((component) => {
      if (componentWidened(previousComponents.get(component.id), component)) return [];
      const value = desired[component.id];
      return value === undefined ? [] : [[component.id, value]];
    }),
  );
}

function appendDiagnostic(
  diagnostics: ReadonlyArray<ExtensionDiagnostic>,
  diagnostic: ExtensionDiagnostic,
): ReadonlyArray<ExtensionDiagnostic> {
  if (
    diagnostics.some(
      (entry) => entry.code === diagnostic.code && entry.message === diagnostic.message,
    )
  ) {
    return diagnostics;
  }
  return [...diagnostics, diagnostic].slice(-128);
}

function withoutPending(
  record: ProjectedExtensionRecord,
): Omit<ProjectedExtensionRecord, "pending"> {
  const { pending: _pending, ...remaining } = record;
  return remaining;
}

function target(
  extensionId: string,
  payload: { packageId: string; version: string; digest: string },
) {
  return {
    extensionId,
    packageId: payload.packageId,
    version: payload.version,
    digest: payload.digest,
  };
}

export interface ExtensionInstallInfo {
  readonly installGeneration: number;
  readonly installedAt?: string;
  readonly installedSequence?: number;
  readonly reinstalledAt?: string;
  readonly reinstalledSequence?: number;
}

/**
 * Reinstall generation metadata for an installed extension, rebuilt from the
 * authoritative extension lifecycle journal. Migration 155 rewinds the
 * extension projection on upgrade so historical reinstallations replay cleanly
 * with the same generation and reinstall sequence as a full rebuild.
 */
export function readExtensionInstallInfo(
  connection: SqliteConnection,
  extensionId: string,
): ExtensionInstallInfo | undefined {
  const record = readExtensionRecord(connection, extensionId);
  if (record === undefined || record.tombstoned || record.current === undefined) return undefined;
  return {
    installGeneration: record.installGeneration ?? 1,
    ...(record.installedAt === undefined ? {} : { installedAt: record.installedAt }),
    ...(record.installedSequence === undefined
      ? {}
      : { installedSequence: record.installedSequence }),
    ...(record.reinstalledAt === undefined ? {} : { reinstalledAt: record.reinstalledAt }),
    ...(record.reinstalledSequence === undefined
      ? {}
      : { reinstalledSequence: record.reinstalledSequence }),
  };
}

interface OfferCutoffRow {
  readonly reinstalled_sequence: number | null;
  readonly uninstalled_sequence: number | null;
  readonly grants_ended_reason: string | null;
  readonly grants_ended_sequence: number | null;
}

function cutoffSequenceFromRow(row: OfferCutoffRow | undefined): number | undefined {
  if (row === undefined) return undefined;
  const reinstalled =
    typeof row.reinstalled_sequence === "number" ? row.reinstalled_sequence : undefined;
  const uninstalled =
    typeof row.uninstalled_sequence === "number"
      ? row.uninstalled_sequence
      : row.grants_ended_reason === "plugin-uninstalled" &&
          typeof row.grants_ended_sequence === "number"
        ? row.grants_ended_sequence
        : undefined;
  if (reinstalled === undefined && uninstalled === undefined) return undefined;
  return Math.max(reinstalled ?? 0, uninstalled ?? 0);
}

/**
 * Latest journal sequence at which standing offer choices (Project overrides
 * and new-thread marks) for an extension ended — either at an uninstall or at
 * a subsequent reinstall. Standing choices recorded at `lastSequence < cutoff`
 * are treated as expired (`inherit` / unmarked) so pre-uninstall choices never
 * silently reactivate a later installation.
 */
export function readExtensionOfferCutoffSequence(
  connection: SqliteConnection,
  extensionId: string,
): number | undefined {
  const row = connection
    .prepare(
      `SELECT
         json_extract(record_json, '$.reinstalledSequence') AS reinstalled_sequence,
         json_extract(record_json, '$.uninstalledSequence') AS uninstalled_sequence,
         json_extract(record_json, '$.grantsEnded.reason') AS grants_ended_reason,
         json_extract(record_json, '$.grantsEnded.sequence') AS grants_ended_sequence
       FROM extension_package_projection
       WHERE extension_id = ?`,
    )
    .get(extensionId) as OfferCutoffRow | undefined;
  return cutoffSequenceFromRow(row);
}

/**
 * Map of `extensionId -> offer cutoff sequence` for every extension that has
 * ever been uninstalled or reinstalled.
 */
export function readExtensionOfferCutoffSequences(
  connection: SqliteConnection,
): ReadonlyMap<string, number> {
  const rows = connection
    .prepare(
      `SELECT
         extension_id,
         json_extract(record_json, '$.reinstalledSequence') AS reinstalled_sequence,
         json_extract(record_json, '$.uninstalledSequence') AS uninstalled_sequence,
         json_extract(record_json, '$.grantsEnded.reason') AS grants_ended_reason,
         json_extract(record_json, '$.grantsEnded.sequence') AS grants_ended_sequence
       FROM extension_package_projection`,
    )
    .all() as ReadonlyArray<OfferCutoffRow & { readonly extension_id: string }>;
  const cutoffs = new Map<string, number>();
  for (const row of rows) {
    const cutoff = cutoffSequenceFromRow(row);
    if (cutoff !== undefined) cutoffs.set(row.extension_id, cutoff);
  }
  return cutoffs;
}

/**
 * First journal sequence recorded for a thread aggregate, so reinstall checks
 * remain deterministic even when two events share the same clock timestamp.
 */
export function readThreadCreatedSequence(
  connection: SqliteConnection,
  threadId: string,
): number | undefined {
  const row = connection
    .prepare(
      `SELECT min(global_sequence) AS seq FROM event_journal
       WHERE aggregate_id = ?
         AND stream IN ('thread.text', 'thread.folder', 'thread.checkout')`,
    )
    .get(threadId) as { readonly seq: number | null } | undefined;
  return typeof row?.seq === "number" ? row.seq : undefined;
}

function assertEnvelope(condition: boolean): asserts condition {
  if (!condition) throw new Error("Extension lifecycle projection event is inconsistent.");
}
