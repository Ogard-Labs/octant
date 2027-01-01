import { randomUUID } from "node:crypto";
import type { DiagnosticLanguageServers } from "@octant/contracts";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { createUsageRouteHandler } from "../usageRoutes";
import { SpendCeilingService } from "../spendCeilingService";
import { createSpendCeilingRouteHandler } from "../spendCeilingRoutes";
import { createUsageDashboardRouteHandler } from "../usageDashboardRoutes";
import {
  resolveUsageProjectScope,
  type UsageProjectScope,
  type UsageReader,
} from "../usageProjectScope";
import { createDiagnosticsExportRouteHandler } from "../diagnosticsExportRoutes";
import { ValidationEventStore } from "../validation/validationEventStore";
import { ZenEventStore } from "../zen/zenEventStore";
import { MAX_JSON_REQUEST_BODY_SIZE, type ServerStart } from "./serverShape";
import type { AuthorityWiring } from "./authority";
import type { AgentRunsWiring } from "./agentRuns";
import type { IntegrationsWiring } from "./integrations";
import type { HostHealthRecorder } from "../metrics/hostHealthRecorder";

export type UsageDependencies = Pick<ServerStart, "latencyStats" | "persistence" | "version"> &
  Pick<AuthorityWiring, "windowAuthorityStore"> &
  Pick<AgentRunsWiring, "spendCeilingHolder" | "turnMetrics"> &
  Pick<IntegrationsWiring, "cacheStats"> & {
    /** Host-health samples over time; absent leaves the history route unanswered. */
    readonly hostHealth?: Pick<HostHealthRecorder, "read">;
    /** Language-server lifecycle counts for redacted diagnostics exports. */
    readonly languageServers?: () => DiagnosticLanguageServers | undefined;
  };

export function wireUsage(deps: UsageDependencies) {
  const {
    cacheStats,
    hostHealth,
    languageServers,
    latencyStats,
    persistence,
    spendCeilingHolder,
    turnMetrics,
    version,
    windowAuthorityStore,
  } = deps;

  const zenEventStore = new ZenEventStore({
    journal: persistence.journal,
    uuid: randomUUID,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
    clock: () => new Date().toISOString(),
  });
  // From who asks and the workspace the host keeps for them, never a scope the
  // caller supplied. Every usage surface — dashboard, query, turn diagnostics
  // and export — shares this one resolver so they cannot disagree about what a
  // reader may see.
  const readUsageProjectScope = ({ principal, scopeId }: UsageReader): UsageProjectScope =>
    resolveUsageProjectScope(
      principal,
      () => persistence.readWindowWorkspace(scopeId)?.workspace,
    );
  const spendCeilingRoutes = createSpendCeilingRouteHandler({
    service: {
      snapshot: (input) => spendCeilingHolder.service!.snapshot(input),
      execute: (principal, command) => spendCeilingHolder.service!.execute(principal, command),
    } as SpendCeilingService,
    windowAuthorityStore,
  });
  const usageDashboardRoutes = createUsageDashboardRouteHandler({
    connection: persistence.connection,
    windowAuthorityStore,
    readUsageProjectScope,
    cacheStats,
    latencyStats: () => latencyStats.read(),
  });
  const usageRoutes = createUsageRouteHandler({
    connection: persistence.connection,
    windowAuthorityStore,
    readUsageProjectScope,
    maxRequestBodySize: MAX_JSON_REQUEST_BODY_SIZE,
    latencyStats: () => latencyStats.read(),
    turnMetrics,
    ...(hostHealth === undefined ? {} : { hostHealth }),
  });
  const diagnosticsExportRoutes = createDiagnosticsExportRouteHandler({
    connection: persistence.connection,
    journal: persistence.journal,
    windowAuthorityStore,
    octantVersion: version,
    ...(languageServers === undefined ? {} : { languageServers }),
  });
  const validationEventStore = new ValidationEventStore({
    journal: persistence.journal,
    uuid: randomUUID,
    actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
  });
  return {
    diagnosticsExportRoutes,
    spendCeilingRoutes,
    usageDashboardRoutes,
    usageRoutes,
    validationEventStore,
    zenEventStore,
  };
}

export type UsageWiring = ReturnType<typeof wireUsage>;
