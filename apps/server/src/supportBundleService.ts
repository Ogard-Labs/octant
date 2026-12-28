import { randomUUID } from "node:crypto";
import { arch, cpus, homedir, release, totalmem } from "node:os";
import {
  decodeSupportBundleExported,
  SUPPORT_BUNDLE_EXPORTED_EVENT,
  type CheckoutSettings,
  type CorrelationId,
  type DiagnosticHostHealth,
  type EventActor,
  type ProviderInstance,
  type ProviderObservedState,
  type SupportBundleExportRequest,
  type SupportBundleFile,
  type SupportBundleOutcome,
  type SupportBundlePreview,
  type TriageBuild,
  type TriagePreview,
} from "@octant/contracts";
import {
  buildSupportBundleFiles,
  describeSupportBundle,
  diagnosticBuild,
  diagnosticSystem,
  diagnosticCrashes,
  SUPPORT_BUNDLE_JOURNAL_EVENT_LIMIT,
  SUPPORT_BUNDLE_LOG_LINE_LIMIT,
  type SupportBundleCrashRecord,
  type SupportBundleFacts,
  type SupportBundleProviderFact,
} from "@octant/domain";
import { redactHostRuntimeText, type HostRuntimeDiagnostics } from "@octant/host-runtime";
import type { LanguageServerDiagnosticsSnapshot } from "./checkout/codeLanguageService";
import type { Journal } from "./persistence/journal";
import type { SqliteConnection } from "./persistence/sqlitePort";
import { OCTANT_LOCAL_ACTOR_ID } from "./shellService";
import { redactHostSecrets } from "./process/secretRedaction";

/**
 * Where the support bundle reads each fact. A source that is missing or
 * throws leaves its section marked not available instead of failing the
 * bundle: a host in trouble is when a person most needs the rest of it.
 */
export interface SupportBundleSources {
  readonly connection: SqliteConnection;
  readonly journal: Pick<Journal, "append">;
  readonly octantVersion: string;
  readonly wireVersion?: string;
  readonly providers: () => {
    readonly instances: ReadonlyArray<ProviderInstance>;
    readonly observed: ReadonlyArray<ProviderObservedState>;
  };
  readonly readHostLog?: () => Promise<
    ReadonlyArray<{
      readonly timestamp: string;
      readonly level: string;
      readonly event: string;
      readonly message: string;
    }>
  >;
  /** Local crash records the desktop kept, newest first. */
  readonly readCrashRecords?: () => Promise<ReadonlyArray<SupportBundleCrashRecord>>;
  readonly checkoutSettings: () => CheckoutSettings | undefined;
  readonly checkoutThreadPolicies: () => ReadonlyArray<string>;
  readonly platformCapabilities: ReadonlyArray<string>;
  /** A fresh inspection; its integrity check runs off the host thread where it can. */
  readonly hostDiagnostics: () => HostRuntimeDiagnostics | Promise<HostRuntimeDiagnostics>;
  readonly hostHealth: () => DiagnosticHostHealth;
  /** In-memory language-server lifecycle counts and bounded `window/logMessage` ring buffer. */
  readonly languageServerDiagnostics?: () => LanguageServerDiagnosticsSnapshot | undefined;
  /** Folders to show as `~`; defaults to the account's home folder. */
  readonly homeDirectories?: ReadonlyArray<string>;
  readonly clock?: () => string;
  readonly idGenerator?: () => string;
  readonly eventIdGenerator?: () => string;
}

const MB = 1024 * 1024;
const EVENT_NAME_SHAPE = /^[a-z0-9][a-z0-9._:@-]{0,127}$/i;

function attempt<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch {
    return undefined;
  }
}

function runtimeLabel(): string {
  const bun = process.versions.bun;
  return bun === undefined ? `node ${process.version}` : `bun ${bun}`;
}

/** Leaf capability support, flattened: `sessionCompaction.chat` and the like. */
function flattenCapabilities(capabilities: object): Record<string, string> {
  const flat: Record<string, string> = {};
  for (const [name, value] of Object.entries(capabilities)) {
    if (typeof value === "string") {
      flat[name] = value;
    } else if (typeof value === "object" && value !== null) {
      for (const [inner, leaf] of Object.entries(value)) {
        if (typeof leaf === "string") flat[`${name}.${inner}`] = leaf;
      }
    }
  }
  return flat;
}

function readProviders(sources: SupportBundleSources): SupportBundleFacts["providers"] {
  const { instances, observed } = sources.providers();
  const stateById = new Map(observed.map((state) => [String(state.instanceId), state]));
  const perKind = new Map<string, number>();
  const enabled: SupportBundleProviderFact[] = [];
  for (const instance of instances) {
    if (!instance.enabled) continue;
    const position = (perKind.get(instance.driverKind) ?? 0) + 1;
    perKind.set(instance.driverKind, position);
    const state = stateById.get(String(instance.id));
    enabled.push({
      ref: `${instance.driverKind}-${position}`,
      driverKind: instance.driverKind,
      readiness: state?.readiness ?? "unknown",
      processState: state?.processState ?? "unknown",
      ...(state?.accountAuthentication === undefined
        ? {}
        : { accountAuthentication: state.accountAuthentication }),
      ...(state?.credentialStatus === undefined
        ? {}
        : { credentialStatus: state.credentialStatus }),
      ...(state?.unauthenticatedReason === undefined
        ? {}
        : { unauthenticatedReason: state.unauthenticatedReason }),
      ...(state?.reason === undefined ? {} : { refusalReason: state.reason }),
      ...(state?.detectedVersion === undefined ? {} : { detectedVersion: state.detectedVersion }),
      ...(state?.lastSuccessfulProbeAt === undefined
        ? {}
        : { lastSuccessfulProbeAt: state.lastSuccessfulProbeAt }),
      modelCount: state?.models.length ?? 0,
      capabilities: state === undefined ? {} : flattenCapabilities(state.capabilities),
    });
  }
  return { enabled, disabledCount: instances.length - enabled.length };
}

async function readHostLog(sources: SupportBundleSources): Promise<SupportBundleFacts["hostLog"]> {
  const hostLines = sources.readHostLog === undefined ? undefined : await sources.readHostLog();
  const lspLogs = attempt(() => sources.languageServerDiagnostics?.()?.logs);
  if (hostLines === undefined && (lspLogs === undefined || lspLogs.length === 0)) {
    return undefined;
  }
  const combined = [
    ...(hostLines ?? []).map((line) => ({
      timestamp: line.timestamp,
      level: line.level,
      event: line.event,
      // The log store already redacts on write; a second pass costs nothing
      // and covers a line written by an older build.
      message: redactHostSecrets(redactHostRuntimeText(line.message)),
    })),
    ...(lspLogs ?? []).map((entry) => ({
      timestamp: entry.timestamp,
      level: entry.level,
      event: `language-server.${entry.launchClass}.log`,
      message: redactHostSecrets(redactHostRuntimeText(entry.message)),
    })),
  ];
  return {
    lines: combined.slice(-SUPPORT_BUNDLE_LOG_LINE_LIMIT),
  };
}

/** Event names and times only: the payload column is never selected. */
function readJournalEvents(connection: SqliteConnection): SupportBundleFacts["journalEvents"] {
  const rows = connection
    .prepare(
      `SELECT global_sequence AS sequence, event_name AS name, occurred_at AS occurredAt
       FROM event_journal ORDER BY global_sequence DESC LIMIT ?`,
    )
    .all(SUPPORT_BUNDLE_JOURNAL_EVENT_LIMIT) as ReadonlyArray<{
    readonly sequence: number;
    readonly name: string;
    readonly occurredAt: string;
  }>;
  return {
    head: rows[0]?.sequence ?? 0,
    events: rows.map((row) => ({
      sequence: row.sequence,
      name: EVENT_NAME_SHAPE.test(row.name) ? row.name : "unrecognised",
      occurredAt: row.occurredAt,
    })),
  };
}

function readConfinement(
  sources: SupportBundleSources,
  diagnostics: HostRuntimeDiagnostics | undefined,
): SupportBundleFacts["confinement"] {
  if (diagnostics === undefined) throw new Error("Host diagnostics are unavailable.");
  const settings = sources.checkoutSettings();
  const threadsByExecutionPolicy: Record<string, number> = {};
  for (const policy of sources.checkoutThreadPolicies()) {
    threadsByExecutionPolicy[policy] = (threadsByExecutionPolicy[policy] ?? 0) + 1;
  }
  return {
    ...(settings === undefined
      ? {}
      : {
          defaultExecutionPolicy: settings.defaultExecutionPolicy,
          defaultPermissionPersistence: settings.defaultPermissionPersistence,
        }),
    threadsByExecutionPolicy,
    platformCapabilities: sources.platformCapabilities,
    remoteListenerEnabled: diagnostics.capabilities.includes("private-listener"),
  };
}

function readProcess(
  sources: SupportBundleSources,
  diagnostics: HostRuntimeDiagnostics | undefined,
): SupportBundleFacts["process"] {
  if (diagnostics === undefined) throw new Error("Host diagnostics are unavailable.");
  const health = sources.hostHealth();
  const memory = process.memoryUsage();
  const cpu = process.cpuUsage();
  const database = attempt(
    () =>
      sources.connection
        .prepare(
          "SELECT page_count * page_size AS bytes FROM pragma_page_count(), pragma_page_size()",
        )
        .get() as { readonly bytes: number },
  );
  const languageServers = attempt(() => {
    const snapshot = sources.languageServerDiagnostics?.();
    if (snapshot === undefined) return undefined;
    if (
      snapshot.running === 0 &&
      snapshot.starts === 0 &&
      snapshot.crashes === 0 &&
      snapshot.refusals.length === 0
    ) {
      return undefined;
    }
    const refusals: Record<string, number> = {};
    for (const entry of snapshot.refusals) refusals[entry.reason] = entry.count;
    return {
      running: snapshot.running,
      starts: snapshot.starts,
      crashes: snapshot.crashes,
      refusals,
    };
  });
  return {
    uptimeSeconds: diagnostics.uptimeSeconds ?? Math.floor(process.uptime()),
    memoryMb: {
      rss: Math.round(memory.rss / MB),
      heapUsed: Math.round(memory.heapUsed / MB),
      heapTotal: Math.round(memory.heapTotal / MB),
      external: Math.round(memory.external / MB),
    },
    cpuMs: { user: Math.round(cpu.user / 1_000), system: Math.round(cpu.system / 1_000) },
    eventLoopLagCount: health.eventLoopLagCount,
    eventLoopLagWorstMs: health.eventLoopLagWorstMs,
    slowStatementCount: health.slowStatementCount,
    slowStatementWorstMs: health.slowStatementWorstMs,
    connectedClients: diagnostics.clients.connected,
    activeSessions: diagnostics.work.active,
    storeState: diagnostics.store.state,
    storeIntegrity: diagnostics.store.integrity,
    ...(database === undefined ? {} : { databaseBytes: database.bytes }),
    ...(languageServers === undefined ? {} : { languageServers }),
  };
}

function homeDirectoriesFor(sources: SupportBundleSources): ReadonlyArray<string> {
  return sources.homeDirectories ?? [homedir()];
}

export async function gatherSupportBundleFacts(
  sources: SupportBundleSources,
  bundleId: string,
): Promise<SupportBundleFacts> {
  const generatedAt = (sources.clock ?? (() => new Date().toISOString()))();
  const providers = attempt(() => readProviders(sources));
  const hostLog = await readHostLog(sources).catch(() => undefined);
  const crashRecords =
    sources.readCrashRecords === undefined
      ? undefined
      : await sources
          .readCrashRecords()
          .then((records) => ({
            records: records.map((record) => ({
              ...record,
              exitReason: redactHostSecrets(redactHostRuntimeText(record.exitReason)),
              lastLines: record.lastLines.map((line) =>
                redactHostSecrets(redactHostRuntimeText(line)),
              ),
            })),
          }))
          .catch(() => undefined);
  const journalEvents = attempt(() => readJournalEvents(sources.connection));
  // One fresh inspection serves both sections.
  const diagnostics = await Promise.resolve()
    .then(() => sources.hostDiagnostics())
    .catch(() => undefined);
  const confinement = attempt(() => readConfinement(sources, diagnostics));
  const processFacts = attempt(() => readProcess(sources, diagnostics));
  return {
    bundleId,
    generatedAt,
    versions: {
      octant: sources.octantVersion,
      wire: sources.wireVersion ?? "1",
      runtime: runtimeLabel(),
    },
    system: {
      platform: process.platform,
      osRelease: release(),
      architecture: arch(),
      cpuCount: cpus().length,
      totalMemoryMb: Math.round(totalmem() / MB),
    },
    ...(providers === undefined ? {} : { providers }),
    ...(hostLog === undefined ? {} : { hostLog }),
    ...(crashRecords === undefined ? {} : { crashRecords }),
    ...(journalEvents === undefined ? {} : { journalEvents }),
    ...(confinement === undefined ? {} : { confinement }),
    ...(processFacts === undefined ? {} : { process: processFacts }),
  };
}

declare const __OCTANT_RELEASE_SOURCE__: TriageBuild | null;

/** A troubleshooting draft never needs the log, journal, or full store inspection. */
export async function previewDiagnosticTriage(
  sources: SupportBundleSources,
): Promise<TriagePreview> {
  const stamp =
    typeof __OCTANT_RELEASE_SOURCE__ === "undefined"
      ? undefined
      : (__OCTANT_RELEASE_SOURCE__ ?? undefined);
  const enabled = attempt(() => readProviders(sources)?.enabled);
  const records = await sources.readCrashRecords?.().catch(() => undefined);
  return {
    host: diagnosticBuild(sources.octantVersion, stamp, { allowSourceOnly: true }),
    ...diagnosticSystem(process.platform, process.arch),
    ...(enabled === undefined
      ? {}
      : {
          providers: {
            enabled: enabled.length,
            unavailable: enabled.filter((provider) => provider.readiness === "unavailable").length,
            unauthenticated: enabled.filter((provider) => provider.readiness === "unauthenticated")
              .length,
            stopped: enabled.filter((provider) => provider.processState === "stopped").length,
            unknown: enabled.filter((provider) => provider.readiness === "unknown").length,
          },
        }),
    // The reader also returns an empty list for missing or unreadable records.
    ...(!records?.length ? {} : { crashes: diagnosticCrashes(records) }),
  };
}

/** The plain list shown before saving. Reads the same facts a save would. */
export async function previewSupportBundle(
  sources: SupportBundleSources,
): Promise<SupportBundlePreview> {
  const facts = await gatherSupportBundleFacts(sources, (sources.idGenerator ?? randomUUID)());
  return describeSupportBundle(facts);
}

/**
 * Builds the bundle and journals that it was handed over: the time, the
 * number of files and bytes, and the category of place it goes, never a path
 * and never any of its content. The host sends the bundle to no one; the
 * caller writes it where the person chose.
 */
/**
 * A write the host makes itself, in two steps so the record comes first: stage
 * the file beside its destination, and put it in place only once the export is
 * journaled. Staging throws when the place cannot be written.
 */
export type StageSupportBundleDelivery = (files: ReadonlyArray<SupportBundleFile>) => {
  readonly commit: () => void;
  readonly abort: () => void;
};

export async function exportSupportBundle(
  request: SupportBundleExportRequest,
  sources: SupportBundleSources,
  stage?: StageSupportBundleDelivery,
  /** Who asked: the local person or the paired device; absent, the local person. */
  actor?: EventActor,
  /** Ends when the caller is gone or no longer admitted; nothing is recorded after. */
  signal?: AbortSignal,
): Promise<SupportBundleOutcome> {
  const bundleId = (sources.idGenerator ?? randomUUID)();
  const facts = await gatherSupportBundleFacts(sources, bundleId);
  const files = buildSupportBundleFiles(facts, homeDirectoriesFor(sources));
  // Gathering takes a while: a device lowered or revoked meanwhile is handed
  // nothing, so no hand-over is journaled for it.
  if (signal?.aborted === true) {
    return { kind: "failed", message: "The request ended before the bundle was handed over." };
  }
  const byteCount = files.reduce((sum, file) => sum + Buffer.byteLength(file.contents), 0);
  let staged: ReturnType<StageSupportBundleDelivery> | undefined;
  if (stage !== undefined) {
    try {
      staged = stage(files);
    } catch {
      return {
        kind: "failed",
        message: "Octant could not write the support bundle there. Nothing was saved.",
      };
    }
  }
  try {
    const payload = decodeSupportBundleExported({
      receipt: {
        bundleId,
        exportedAt: facts.generatedAt,
        destinationCategory: request.destinationCategory,
        sections: describeSupportBundle(facts)
          .sections.filter((section) => section.available)
          .map((section) => section.id),
        fileCount: files.length,
        byteCount,
      },
    });
    sources.journal.append({
      aggregate: { aggregateType: "diagnostics-support-bundle", aggregateId: bundleId },
      expectedVersion: 0,
      events: [
        {
          eventId: (sources.eventIdGenerator ?? randomUUID)(),
          eventName: SUPPORT_BUNDLE_EXPORTED_EVENT,
          eventVersion: 1,
          correlationId: randomUUID() as CorrelationId,
          actor: actor ?? { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
          occurredAt: facts.generatedAt,
          payload,
        },
      ],
    });
    try {
      staged?.commit();
    } catch {
      staged?.abort();
      return {
        kind: "failed",
        message: "Octant could not write the support bundle there. Nothing was saved.",
      };
    }
    return { kind: "exported", files, receipt: payload.receipt };
  } catch {
    // An export nobody recorded is not offered: the record is part of the promise.
    staged?.abort();
    return {
      kind: "failed",
      message: "The support bundle could not be recorded, so nothing was saved.",
    };
  }
}
