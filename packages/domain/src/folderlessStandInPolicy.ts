import { personalSignInRefusals } from "@octant/contracts/acp-agent-profiles";
import type {
  FolderlessProviderFallback,
  ThreadWithoutFolder,
} from "@octant/contracts/folderless-threads";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { MultiModelPool, MultiModelPoolCandidate } from "@octant/contracts/multi-model-pool";
import type {
  ProviderInstance,
  ProviderInstanceId,
  ProviderModelId,
  ProviderObservedState,
  ProviderRegistrySnapshot,
} from "@octant/contracts/providers";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { composerPoolCandidateFacts } from "./composerPoolPolicy";
import {
  FOLDERLESS_TURN_REQUIRED_CAPABILITIES,
  selectFolderlessProviderFallback,
} from "./folderlessProviderFallbackPolicy";
import { poolCandidateCostRank } from "./localUsagePricing";
import {
  resolveMultiModelRoute,
  type MultiModelCandidateRuntimeFacts,
} from "./multiModelPoolPolicy";
import { reportedProviderRunsThreads } from "./octantHarnessPolicy";

/** The model that answers in the place of a conversation's own, and the account it is on. */
export interface FolderlessStandIn {
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
}

/**
 * Which model answers the next message of a conversation whose own account runs
 * no thread now, by the rules the host routes that message with: the thread's
 * pool where it has one, otherwise Chat's fallback. Undefined when none does,
 * so the host refuses the message.
 *
 * It answers for the accounts as they were last reported. The host also asks
 * whether the thread's search and its connectors allow the fallback, and
 * refuses with the reason of the thread's own account when they don't.
 */
export function folderlessStandIn(input: {
  readonly snapshot: ProviderRegistrySnapshot | undefined;
  readonly thread: Pick<ThreadWithoutFolder, "providerInstanceId" | "modelId" | "multiModelPool">;
  readonly providerFallback: FolderlessProviderFallback | undefined;
}): FolderlessStandIn | undefined {
  const { snapshot, thread, providerFallback } = input;
  if (snapshot === undefined) return undefined;
  return thread.multiModelPool === undefined
    ? fallbackStandIn(snapshot, thread, providerFallback)
    : poolStandIn(snapshot, thread, thread.multiModelPool);
}

function poolStandIn(
  snapshot: ProviderRegistrySnapshot,
  thread: Pick<ThreadWithoutFolder, "providerInstanceId" | "modelId">,
  pool: MultiModelPool,
): FolderlessStandIn | undefined {
  // Without leave to cross vendors a pool keeps to the thread's own model.
  if (!pool.mixedVendorEnabled) return undefined;
  const runtimeFacts = pool.candidates.map((candidate) => routingFacts(candidate, snapshot));
  const parent =
    runtimeFacts.find(
      ({ candidate }) =>
        candidate.hostId === LOCAL_HOST_ID &&
        String(candidate.providerInstanceId) === String(thread.providerInstanceId) &&
        String(candidate.modelId) === String(thread.modelId),
    ) ?? runtimeFacts[0];
  if (parent === undefined) return undefined;
  const route = resolveMultiModelRoute({
    request: { pool, requiredCapabilities: [] },
    activeHostId: LOCAL_HOST_ID,
    mode: THREAD_ROUTE.text,
    parentRoutingVendorId: parent.routingVendorId,
    parentCandidate: parent.candidate,
    runtimeFacts,
  });
  if (route.kind !== "selected") return undefined;
  const { providerInstanceId, modelId } = route.selectedCandidate;
  return { providerInstanceId, modelId };
}

function fallbackStandIn(
  snapshot: ProviderRegistrySnapshot,
  thread: Pick<ThreadWithoutFolder, "providerInstanceId">,
  preference: FolderlessProviderFallback | undefined,
): FolderlessStandIn | undefined {
  if (preference === undefined) return undefined;
  const { instance, observed } = account(snapshot, preference.providerInstanceId);
  if (
    instance === undefined ||
    observed === undefined ||
    !reportedProviderRunsThreads(instance, observed) ||
    refusesRouting(instance)
  ) {
    return undefined;
  }
  const decision = selectFolderlessProviderFallback({
    preference,
    activeProviderInstanceId: thread.providerInstanceId,
    requiredCapabilities: FOLDERLESS_TURN_REQUIRED_CAPABILITIES,
    candidate: {
      readiness: observed.readiness,
      models: observed.models.map((model) => model.id),
      capabilities: observed.capabilities,
    },
  });
  return decision.kind === "selected"
    ? { providerInstanceId: decision.providerInstanceId, modelId: decision.modelId }
    : undefined;
}

/** What the composer shows of a candidate, with the two facts only a route asks for. */
function routingFacts(
  candidate: MultiModelPoolCandidate,
  snapshot: ProviderRegistrySnapshot,
): MultiModelCandidateRuntimeFacts {
  const facts = composerPoolCandidateFacts(candidate, snapshot, THREAD_ROUTE.text);
  const { instance, observed } = account(snapshot, candidate.providerInstanceId);
  if (instance === undefined) return facts;
  const authorityAllowed = facts.authorityAllowed && !refusesRouting(instance);
  // The host asks no account it may not use, so it prices that one's model by
  // its name and not by what the endpoint said it serves.
  const served = authorityAllowed
    ? observed?.models.find(({ id }) => String(id) === String(candidate.modelId))?.servedModelId
    : undefined;
  const costRank = poolCandidateCostRank(instance.driverKind, served ?? String(candidate.modelId));
  return { ...facts, authorityAllowed, ...(costRank === undefined ? {} : { costRank }) };
}

/** A personal sign-in may not cover a message another account's thread sends it. */
function refusesRouting(instance: ProviderInstance): boolean {
  return personalSignInRefusals(instance)?.refusesAutomaticCrossModelRouting !== undefined;
}

function account(
  snapshot: ProviderRegistrySnapshot,
  id: ProviderInstanceId,
): {
  readonly instance: ProviderInstance | undefined;
  readonly observed: ProviderObservedState | undefined;
} {
  return {
    instance: snapshot.instances.find((entry) => String(entry.id) === String(id)),
    observed: snapshot.observedStates.find((entry) => String(entry.instanceId) === String(id)),
  };
}
