import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute, WindowId } from "@octant/contracts";
import type { ThreadMcpDiagnosticsView } from "@octant/contracts/extension-rpc";
import type {
  PlatformConnectorsHostPort,
  PlatformToolHostPort,
} from "@octant/plugin-host/ports/platform-tools";
import {
  builtinConnectorsToolPlugin,
  composeBuiltinPlatformToolSet,
  CONNECTORS_READ_ONLY_TOOL_DEFINITION,
  CONNECTORS_TOOL_DEFINITION,
  CONNECTORS_TOOL_NAME,
} from "@octant/plugin-host/platform-tools";
import type { AppManagedToolSet } from "../folderless/folderlessTurnRunner";
import { isRoutineHostScope } from "../routineHostScope";
import type { ConnectorOfferProposalService } from "./connectorOfferProposalService";

export { CONNECTORS_READ_ONLY_TOOL_DEFINITION, CONNECTORS_TOOL_DEFINITION, CONNECTORS_TOOL_NAME };

export interface ConnectorsAgentToolsInput {
  readonly mode: ThreadRoute;
  readonly threadId: string;
  readonly projectId: string | null;
  readonly windowId: WindowId;
  readonly isHostRun?: boolean;
  readonly isRestrictedDevice: boolean;
  readonly allowed: () => boolean;
  readonly inPlan: () => boolean;
  readonly fullAccess: () => boolean;
  readonly inspectThread: () => Promise<ThreadMcpDiagnosticsView | undefined>;
  readonly proposals?: Pick<ConnectorOfferProposalService, "propose">;
}

/**
 * Formats a thread diagnostics view into the strictly redacted, thread-relevant
 * payload visible to an attended agent turn. Exposes no unrelated connectors,
 * no disabled/untrusted/Agent-access-Off installations that weren't offered or
 * attached on this thread, no other Projects, no sibling threads, and no raw
 * commands, paths, URLs, headers, secrets, or unfiltered error strings.
 */
function redactDiagnosticsForAgent(
  view: ThreadMcpDiagnosticsView,
): Readonly<Record<string, unknown>> {
  const activeIds = new Set(
    view.activeTurn?.servers.map((server) => String(server.extensionId)) ?? [],
  );
  const relevantNextTurn = view.nextTurn.filter((item) => {
    // Keep everything explicitly mentioned, attached, inherited on this thread,
    // or pinned; for a Project-suppressed item not captured on this thread,
    // keep it only if it is not disabled/untrusted/Agent-access-Off.
    if (
      item.source === "explicit" ||
      item.source === "inherited" ||
      item.source === "project-pin" ||
      item.offeredInThisThread ||
      activeIds.has(String(item.extensionId))
    ) {
      return true;
    }
    if (item.hiddenFromAgent === true) return false;
    return (
      item.reasonCode !== "plugin-disabled" &&
      item.reasonCode !== "component-disabled" &&
      item.reasonCode !== "untrusted" &&
      item.reasonCode !== "agent-access-off"
    );
  });

  return {
    mode: view.mode,
    providerCarriesTools: view.providerCarriesTools,
    fixedToolContinuation: view.fixedToolContinuation,
    ...(view.activeTurn === undefined
      ? {}
      : {
          activeTurn: {
            turnStartedAt: view.activeTurn.turnStartedAt,
            servers: view.activeTurn.servers.map((server) => ({
              extensionId: String(server.extensionId),
              label:
                server.serverName === server.packageName
                  ? server.serverName
                  : `${server.packageName} · ${server.serverName}`,
              source: server.source,
              runtimeAtStart: server.runtimeAtStart,
              currentRuntimeState: server.currentRuntimeState,
              toolNames: server.toolNames,
            })),
          },
        }),
    nextTurn: relevantNextTurn.map((item) => ({
      extensionId: String(item.extensionId),
      label:
        item.serverName === item.packageName
          ? item.serverName
          : `${item.packageName} · ${item.serverName}`,
      transport: item.transport,
      source: item.source,
      projectOverride: item.projectOverride,
      offeredInThisThread: item.offeredInThisThread,
      eligible: item.eligible,
      reasonCode: item.reasonCode,
      reason: item.reason,
      runtimeState: item.runtimeState,
      toolsKnown: item.toolsKnown,
      toolsSource: item.toolsSource,
      toolNames: item.toolNames,
      needsSignIn: item.needsSignIn,
    })),
  };
}

/**
 * Capability-scoped host adapter for `octant_connectors`.
 * Returns `undefined` for host-owned/routine turns and restricted devices so
 * those turns neither receive nor execute the tool.
 */
export function createConnectorsHostPort(
  input: ConnectorsAgentToolsInput,
): PlatformConnectorsHostPort | undefined {
  if (input.isHostRun === true || isRoutineHostScope(input.windowId) || input.isRestrictedDevice) {
    return undefined;
  }
  const canSuggest =
    input.mode !== THREAD_ROUTE.text && input.projectId !== null && input.proposals !== undefined;

  return {
    canSuggest,
    inspect: async () => {
      if (!input.allowed()) {
        return {
          status: "refused",
          error: "unauthorized",
          message: "Thread authority is no longer active.",
        };
      }
      const view = await input.inspectThread();
      if (view === undefined) {
        return {
          status: "refused",
          error: "unavailable",
          message: "Connector diagnostics are unavailable for this thread.",
        };
      }
      return { status: "ok", result: redactDiagnosticsForAgent(view) };
    },
    ...(canSuggest
      ? {
          suggest: async ({ changes, reason }) => {
            if (!input.allowed()) {
              return {
                status: "refused",
                error: "unauthorized",
                message: "Thread authority is no longer active.",
              };
            }
            const proposals = input.proposals;
            const projectId = input.projectId;
            if (proposals === undefined || projectId === undefined || projectId === null) {
              return {
                status: "refused",
                error: "unsupported",
                message: "Project connector suggestions are unavailable for this thread.",
              };
            }
            const outcome = await proposals.propose({
              scopeId: input.windowId,
              mode: input.mode as "work" | "code",
              threadId: input.threadId,
              projectId,
              changes,
              reason,
            });
            if (outcome.status !== "proposed") {
              return outcome;
            }
            return {
              status: "proposed",
              proposalId: outcome.proposal.proposalId,
              summary: outcome.proposal.summary,
              expiresAt: outcome.proposal.expiresAt,
            };
          },
        }
      : {}),
  };
}

/**
 * Composes `octant_connectors` strictly through `@octant/plugin-host/platform-tools`.
 */
export function createConnectorsAgentTools(
  input: ConnectorsAgentToolsInput,
): AppManagedToolSet | undefined {
  const connectors = createConnectorsHostPort(input);
  if (connectors === undefined) return undefined;
  const port: PlatformToolHostPort = {
    turn: {
      mode: input.mode,
      inPlan: input.inPlan,
      fullAccess: input.fullAccess,
      allowed: input.allowed,
    },
    connectors,
  };
  const set = composeBuiltinPlatformToolSet({
    plugins: [builtinConnectorsToolPlugin],
    port,
  });
  if (set.definitions.length === 0) return undefined;
  return {
    definitions: set.definitions,
    close: async () => {
      await set.close();
    },
    execute: async ({ name, inputJson, signal }) => {
      const outcome = await set.execute({
        name,
        inputJson,
        ...(signal === undefined ? {} : { signal }),
      });
      return outcome.isError === true
        ? { result: outcome.result, isError: true }
        : { result: outcome.result };
    },
  };
}
