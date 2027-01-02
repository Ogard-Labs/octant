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
  folderlessProviderServesTurn,
} from "./folderlessProviderFallbackPolicy";
import { poolCandidateCostRank } from "./localUsagePricing";
import {
  resolveMultiModelRoute,
  type MultiModelCandidateRuntimeFacts,
} from "./multiModelPoolPolicy";
import { reportedProviderRunsThreads } from "./octantHarnessPolicy";
import { resolveResearchBackend } from "./researchPolicy";

/** The model that answers in the place of a conversation's own, and the account it is on. */
export interface FolderlessStandIn {
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
}

interface StandInFacts {
  readonly snapshot: ProviderRegistrySnapshot;
  readonly thread: Pick<
    ThreadWithoutFolder,
    "providerInstanceId" | "modelId" | "multiModelPool" | "researchEnabled" | "researchRouting"
  >;
  readonly providerFallback: FolderlessProviderFallback | undefined;
  /** Whether the host has a search service to search with for a model that takes tools. */
  readonly webSearchReady: boolean;
}

/**
 * Which model answers the next message of a conversation whose own account runs
 * no thread now, by the rules the host routes that message with: the thread's
 * pool where it has one, and Chat's fallback without a pool or where the
 * pool's model can't take the message. Undefined when none does, so the host
 * refuses the message.
 *
 * It goes by what the accounts last reported, and counts on one that hasn't
 * answered yet: the host checks each account itself as the message goes. Only
 * the host knows whether the thread's connectors may be shared with the
 * fallback, and it refuses the message when they may not.
 */
export function folderlessStandIn(
  input: Omit<StandInFacts, "snapshot"> & {
    readonly snapshot: ProviderRegistrySnapshot | undefined;
  },
): FolderlessStandIn | undefined {
  const { snapshot, thread } = input;
  if (snapshot === undefined) return undefined;
  const facts = { ...input, snapshot };
  if (thread.multiModelPool === undefined) return fallbackStandIn(facts, thread);
  const pooled = poolStandIn(snapshot, thread, thread.multiModelPool);
  if (pooled === undefined || takesMessage(facts, pooled)) return pooled;
  return fallbackStandIn(facts, pooled) ?? pooled;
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

/** Chat's fallback, which is no way on from a model on the same account. */
function fallbackStandIn(
  facts: StandInFacts,
  from: Pick<FolderlessStandIn, "providerInstanceId">,
): FolderlessStandIn | undefined {
  if (facts.providerFallback === undefined) return undefined;
  const { providerInstanceId, modelId } = facts.providerFallback;
  const { instance, observed } = account(facts.snapshot, providerInstanceId);
  const standIn = { providerInstanceId, modelId };
  return String(providerInstanceId) !== String(from.providerInstanceId) &&
    instance !== undefined &&
    mayStandIn(facts.snapshot, instance, observed) &&
    takesMessage(facts, standIn)
    ? standIn
    : undefined;
}

/**
 * Whether the model can take the message: its account is ready and lists it,
 * and it can do the thread's search.
 */
function takesMessage(
  { snapshot, thread, webSearchReady }: StandInFacts,
  { providerInstanceId, modelId }: FolderlessStandIn,
): boolean {
  const { observed } = account(snapshot, providerInstanceId);
  if (!hasAnswered(observed)) return true;
  const { capabilities, models, readiness, verifiedToolModelIds } = observed;
  const serves = folderlessProviderServesTurn(
    { readiness, models: models.map(({ id }) => id), capabilities },
    { modelId, requiredCapabilities: FOLDERLESS_TURN_REQUIRED_CAPABILITIES },
  );
  const toolsVerified = verifiedToolModelIds?.some((id) => String(id) === String(modelId)) === true;
  const search = resolveResearchBackend({
    researchEnabled: thread.researchEnabled,
    routing: thread.researchRouting,
    webSearchReady,
    appManagedTools: toolsVerified ? "supported" : capabilities.appManagedTools,
    nativeResearch: capabilities.nativeWebResearch,
  });
  return serves.kind === "serves" && search.kind !== "unavailable";
}

/** What the composer shows of a candidate, with the two facts only a route asks for. */
function routingFacts(
  candidate: MultiModelPoolCandidate,
  snapshot: ProviderRegistrySnapshot,
): MultiModelCandidateRuntimeFacts {
  const facts = composerPoolCandidateFacts(candidate, snapshot, THREAD_ROUTE.text);
  const { instance, observed } = account(snapshot, candidate.providerInstanceId);
  if (instance === undefined) return facts;
  const authorityAllowed = mayStandIn(snapshot, instance, observed);
  // The host asks no account it may not use, so it prices that one's model by
  // its name and not by what the endpoint said it serves.
  const served = authorityAllowed
    ? observed?.models.find(({ id }) => String(id) === String(candidate.modelId))?.servedModelId
    : undefined;
  const costRank = poolCandidateCostRank(instance.driverKind, served ?? String(candidate.modelId));
  return {
    ...facts,
    ...(hasAnswered(observed)
      ? {}
      : {
          readiness: "ready" as const,
          modelAvailable: true,
          compatibleModes: [THREAD_ROUTE.text],
        }),
    authorityAllowed,
    ...(costRank === undefined ? {} : { costRank }),
  };
}

/** Whether the account has been checked since the host started, and isn't being checked now. */
function hasAnswered(
  observed: ProviderObservedState | undefined,
): observed is ProviderObservedState {
  return observed !== undefined && observed.readiness !== "checking";
}

/**
 * Whether the account may take a message from another account's thread: it is
 * on, Octant Harness doesn't keep it back, and its sign-in covers that use.
 */
function mayStandIn(
  snapshot: ProviderRegistrySnapshot,
  instance: ProviderInstance,
  observed: ProviderObservedState | undefined,
): boolean {
  return (
    reportedProviderRunsThreads(instance, observed) &&
    // Names an account the harness keeps back before its first check too.
    snapshot.threadsOffInstanceIds?.some((id) => String(id) === String(instance.id)) !== true &&
    personalSignInRefusals(instance)?.refusesAutomaticCrossModelRouting === undefined
  );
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
