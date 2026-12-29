import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeAgentRunParentThreadId,
  decodeProjectId,
  type HiddenProviderModelRef,
  type ThreadRoute,
  type PeerCapabilityTarget,
  type ProjectId,
  type WindowId,
  type FolderThreadAccess,
} from "@octant/contracts";
import {
  AGENT_MENTION_MAX_RESPONSE_BYTES,
  type AgentMentionCatalog,
  type AgentMentionRequest,
} from "@octant/contracts/agent-mentions";
import {
  readThreadsScopeAllowsProject,
  windowAdmitsProject,
  folderThreadAccessOfPosture,
  folderThreadAccessWithin,
} from "@octant/domain";
import {
  agentMentionModelId,
  agentMentionProviderId,
  agentMentionReasoning,
} from "@octant/domain/agent-mentions";
import type { WindowReachReader } from "../windowReach";
import type { PersistenceService } from "../persistence/persistenceService";
import type { AgentRunControlAdmissionDependencies } from "./agentRunControlAdmission";
import { filterCapabilityTargets } from "./agentRunDelegation";
import type { RemoteAgentRunDelegationPort } from "./agentRunRemoteDelegation";

interface Source {
  readonly projectId?: ProjectId;
  readonly ceiling: FolderThreadAccess;
}

type MentionLinks = Pick<RemoteAgentRunDelegationPort, "mayReachMembers"> & {
  readonly remote: Pick<
    RemoteAgentRunDelegationPort["remote"],
    "members" | "grant" | "captureLink" | "capabilities"
  >;
};

interface AgentMentionDependencies {
  readonly admission: Pick<AgentRunControlAdmissionDependencies, "authorizeCreation" | "settings">;
  readonly persistence: Pick<PersistenceService, "readProject">;
  readonly readWindowReach: WindowReachReader;
  readonly isPersonDevice: (scope: WindowId) => boolean;
  readonly modeEnabled: (mode: ThreadRoute) => boolean;
  readonly parentTools: (
    id: string,
    mode: ThreadRoute,
  ) =>
    | {
        readonly carriesTools: boolean;
        readonly inPlan: boolean;
      }
    | undefined;
  readonly localTargets: (
    input: Source & { readonly search?: string },
  ) => ReadonlyArray<PeerCapabilityTarget>;
  readonly linked: () => MentionLinks | undefined;
}

export type AgentMentionSearch = (
  request: AgentMentionRequest,
  context: { readonly windowId: WindowId; readonly device: boolean; readonly signal: AbortSignal },
) => Promise<AgentMentionCatalog | undefined>;

/**
 * The tool normally prints detailed options for the first 25 models. The
 * picker searches locally, so keep all eligible IDs and labels up to the wire
 * limit and only the reasoning choices a mention can actually express.
 */
export function agentMentionTargets(
  targets: ReadonlyArray<PeerCapabilityTarget>,
  search?: string,
  hiddenModels?: ReadonlyArray<HiddenProviderModelRef>,
): ReadonlyArray<PeerCapabilityTarget> {
  // Visibility belongs to the host offering the models. It does not change
  // an existing binding or the agent tool's own capability inspection.
  const hidden = new Set(
    hiddenModels?.map(({ providerInstanceId, modelId }) => `${providerInstanceId}:${modelId}`),
  );
  const filtered =
    search === undefined ? targets : filterCapabilityTargets(targets, [], search).targets;
  const visible = filtered.flatMap((target) => {
    if (!agentMentionProviderId(target.providerInstanceId) || target.driverKind.length > 128)
      return [];
    const modelIds = [
      ...new Set(
        target.modelIds.filter(
          (id) => agentMentionModelId(id) && !hidden.has(`${target.providerInstanceId}:${id}`),
        ),
      ),
    ];
    return modelIds.length === 0 ? [] : [{ ...target, modelIds }];
  });
  const compact = (limit: number) =>
    visible.slice(0, 256).map((target) => {
      const modelIds = target.modelIds.slice(0, limit);
      const ids = new Set(modelIds);
      const models = target.models
        ?.filter(({ id }) => ids.has(id))
        .slice(0, limit)
        .map(({ id, label }) => ({ id, label: label.slice(0, 256).trim() || id }));
      const reasoning = Object.entries(target.reasoningByModel ?? {}).flatMap(([id, choices]) => {
        if (!ids.has(id)) return [];
        const values = [...new Set(choices.filter(agentMentionReasoning))].slice(0, 32);
        return values.length > 0 ? [[id, values] as const] : [];
      });
      // Earlier peers omitted only detailed rows past 25, retaining their IDs.
      const omittedModels =
        target.modelIds.length -
        modelIds.length +
        (target.models?.length === target.modelIds.length ? (target.omittedModels ?? 0) : 0);
      return {
        providerInstanceId: target.providerInstanceId,
        displayName: target.displayName.slice(0, 256).trim() || target.providerInstanceId,
        driverKind: target.driverKind,
        modelIds,
        ...(models === undefined ? {} : { models }),
        ...(reasoning.length === 0 ? {} : { reasoningByModel: Object.fromEntries(reasoning) }),
        ...(omittedModels > 0 ? { omittedModels } : {}),
      };
    });
  // Leave room for the computer or Project list in the same reply. A large
  // profile should not make the whole list disappear on the paired listener.
  let limit = 512;
  let result = compact(limit);
  while (
    limit > 1 &&
    Buffer.byteLength(JSON.stringify(result)) > AGENT_MENTION_MAX_RESPONSE_BYTES * 0.75
  ) {
    limit /= 2;
    result = compact(limit);
  }
  return result;
}

/** The source level and Project are derived here, never selected by the picker. */
function sourceFor(
  deps: AgentMentionDependencies,
  request: AgentMentionRequest,
  { windowId, device, signal }: Parameters<AgentMentionSearch>[1],
): Source | undefined {
  if (
    signal.aborted ||
    (device && !deps.isPersonDevice(windowId)) ||
    !deps.modeEnabled(request.mode) ||
    deps.admission.settings.current().creationPosture !== "automatic"
  )
    return undefined;
  let projectId = request.projectId === undefined ? undefined : decodeProjectId(request.projectId);
  let ceiling: FolderThreadAccess = "plan";
  if (request.threadId !== undefined) {
    const parent = deps.admission.authorizeCreation({
      parentThreadId: decodeAgentRunParentThreadId(request.threadId),
      windowId,
    });
    if (
      !parent ||
      parent.parentMode !== request.mode ||
      parent.workspaceParent.threadId !== request.threadId ||
      !parent.liveAuthority.subagents ||
      !parent.parentAuthority.subagents ||
      parent.helperRunRefusal !== undefined ||
      parent.newDelegationRefusal !== undefined ||
      (projectId !== undefined && projectId !== parent.parentRoute.projectId)
    )
      return undefined;
    projectId =
      parent.parentRoute.projectId === undefined
        ? undefined
        : decodeProjectId(parent.parentRoute.projectId);
    const tools = deps.parentTools(request.threadId, request.mode);
    if (!tools?.carriesTools) return undefined;
    if (request.mode !== THREAD_ROUTE.text && !tools.inPlan) {
      ceiling = folderThreadAccessOfPosture(parent.liveAuthority.executionPolicy);
    }
  } else if (projectId !== undefined && !device) {
    const reach = deps.readWindowReach(windowId);
    if (!reach || !windowAdmitsProject(reach, request.mode, projectId)) return undefined;
  }
  if (projectId === undefined) return { ceiling };
  const project = deps.persistence.readProject(projectId);
  return project?.lifecycle === "active" && project.type === request.mode
    ? { projectId, ceiling }
    : undefined;
}

/** Listing computers is local. Only a chosen link may be asked about its own offerings. */
export function createAgentMentionSearch(deps: AgentMentionDependencies): AgentMentionSearch {
  return async (request, context) => {
    const source = sourceFor(deps, request, context);
    if (!source) return undefined;
    const link = deps.linked();
    const mayReach = () =>
      request.threadId === undefined || link?.mayReachMembers(request.threadId);
    const computers = link && mayReach() ? link.remote.members() : [];
    if (request.member === undefined) {
      const needle = request.search?.toLowerCase();
      return {
        computers: computers
          .filter(({ name }) => !needle || name.toLowerCase().includes(needle))
          .slice(0, 256)
          .map(({ memberId, name }) => ({
            memberId,
            name: name.slice(0, 400).trim() || "Computer",
          })),
        projects: [],
        targets: deps.localTargets({
          ...source,
          ...(request.search === undefined ? {} : { search: request.search }),
        }),
      };
    }
    const member = computers.find(({ memberId }) => memberId === request.member);
    if (!link || !member) return undefined;
    const { remote } = link;
    const current = remote.captureLink(member.memberId);
    if (!current()) return undefined;
    const stillAdmitted = () => {
      const live = sourceFor(deps, request, context);
      return (
        live?.ceiling === source.ceiling &&
        live.projectId === source.projectId &&
        mayReach() &&
        current()
      );
    };
    const { signal } = context;
    if (request.destinationProjectId === undefined) {
      const grant = await remote.grant(member.memberId, { signal });
      if (grant.status !== "granted" || !stillAdmitted()) return undefined;
      const { readThreads, threadActions, workerProjects } = grant.response;
      const projects =
        workerProjects?.projects.filter(
          ({ projectId }) =>
            readThreadsScopeAllowsProject(readThreads, projectId, "status-and-text") &&
            (threadActions?.projects === "all" || threadActions?.projects.includes(projectId)),
        ) ?? [];
      return {
        computers: [],
        projects: projects
          .slice(0, 256)
          .map((item) => ({ ...item, name: item.name.slice(0, 400).trim() || "Project" })),
        targets: [],
      };
    }
    const projectId = decodeProjectId(request.destinationProjectId);
    const result = await remote.capabilities?.(
      member.memberId,
      {
        projectId,
        callerLevel: source.ceiling,
        forComposer: true,
      },
      { signal },
    );
    if (result?.status !== "capabilities" || !stillAdmitted()) return undefined;
    const { projects, targets, ceiling } = result.response;
    if (
      ceiling === undefined ||
      !folderThreadAccessWithin(ceiling, source.ceiling) ||
      !projects.some((project) => project.projectId === projectId)
    )
      return undefined;
    return { computers: [], projects, targets: agentMentionTargets(targets, request.search) };
  };
}
