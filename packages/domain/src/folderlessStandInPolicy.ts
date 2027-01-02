import { personalSignInRefusals } from "@octant/contracts/acp-agent-profiles";
import type {
  FolderlessProviderFallback,
  ThreadWithoutFolder,
} from "@octant/contracts/folderless-threads";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type {
  MultiModelCandidateRejectionReason,
  MultiModelPool,
  MultiModelPoolCandidate,
  MultiModelRouteDecisionReceipt,
} from "@octant/contracts/multi-model-pool";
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
import { resolveResearchBackend } from "./researchPolicy";

/** The model that answers in the place of a conversation's own, and the account it is on. */
export interface FolderlessStandIn {
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
}

/** What the accounts last reported, as far as a conversation's next message depends on it. */
type AccountsReported = Pick<
  ProviderRegistrySnapshot,
  "instances" | "observedStates" | "threadsOffInstanceIds"
>;

type PooledThread = Pick<ThreadWithoutFolder, "providerInstanceId" | "modelId" | "multiModelPool">;

interface StandInFacts {
  readonly snapshot: AccountsReported;
  readonly thread: PooledThread & Pick<ThreadWithoutFolder, "researchEnabled" | "researchRouting">;
  readonly providerFallback: FolderlessProviderFallback | undefined;
  /** Whether the host has a search service to search with for a model that takes tools. */
  readonly webSearchReady: boolean;
}

/** Where a conversation's next message goes while Octant Harness is off. */
export type FolderlessHarnessStanding =
  /** Nowhere: the host refuses it while the conversation's own account, or its pool, waits. */
  | { readonly kind: "held"; readonly by: "account" | "pool" }
  /** To another model than the one the conversation shows, whose account waits. */
  | { readonly kind: "answered"; readonly standIn: FolderlessStandIn }
  /** Where it would go with the harness on, or to a refusal the harness has no part in. */
  | { readonly kind: "unaffected" };

/**
 * What Octant Harness being off means for a conversation's next message, by the
 * rules the host routes that message with: the thread's pool where it has one,
 * whichever account the thread shows, and Chat's fallback without a pool or
 * where the pool's model can't take the message.
 *
 * It goes by what the accounts last reported, and counts on one that hasn't
 * answered yet: the host checks each account itself as the message goes. Only
 * the host knows whether the thread's connectors may be shared with the
 * fallback, and it refuses the message when they may not.
 */
export function folderlessHarnessStanding(
  input: Omit<StandInFacts, "snapshot"> & {
    readonly snapshot: AccountsReported | undefined;
    /** Whether the harness keeps back the account the thread shows. */
    readonly accountWaits: boolean;
  },
): FolderlessHarnessStanding {
  const { accountWaits, snapshot, thread } = input;
  const facts = snapshot === undefined ? undefined : { ...input, snapshot };
  if (facts === undefined || thread.multiModelPool === undefined) {
    if (!accountWaits) return { kind: "unaffected" };
    const standIn = facts === undefined ? undefined : fallbackStandIn(facts, thread);
    return standIn === undefined ? { kind: "held", by: "account" } : { kind: "answered", standIn };
  }
  const route = poolRoute(facts.snapshot, thread, thread.multiModelPool);
  if (route?.kind !== "selected")
    return route !== undefined && waitsForHarness(route, facts.snapshot)
      ? { kind: "held", by: "pool" }
      : { kind: "unaffected" };
  if (!accountWaits) return { kind: "unaffected" };
  const { providerInstanceId, modelId } = route.selectedCandidate;
  const pooled = { providerInstanceId, modelId };
  return {
    kind: "answered",
    standIn: takesMessage(facts, pooled) ? pooled : (fallbackStandIn(facts, pooled) ?? pooled),
  };
}

/** Whether a conversation's pool has no model now and would have one with Octant Harness on. */
export function folderlessPoolWaitsForOctantHarness(
  snapshot: AccountsReported,
  thread: PooledThread,
): boolean {
  if (thread.multiModelPool === undefined) return false;
  const route = poolRoute(snapshot, thread, thread.multiModelPool);
  return route !== undefined && waitsForHarness(route, snapshot);
}

/** What an account that runs no thread is rejected for, and no longer is once it does. */
const REJECTED_WITH_THE_ACCOUNT: ReadonlySet<MultiModelCandidateRejectionReason> = new Set([
  "provider-not-ready",
  "model-unavailable",
  "mode-incompatible",
  "authority-incompatible",
]);

/**
 * Whether a route found no model only because Octant Harness is off: it keeps
 * back the account of one of the pool's models, and no rule of the pool's own,
 * such as what a fallback may cost, keeps that model out as well.
 */
export function routeWaitsForOctantHarness(
  route: Pick<MultiModelRouteDecisionReceipt, "kind" | "eligibility">,
  keepsBack: (providerInstanceId: ProviderInstanceId) => boolean,
): boolean {
  return (
    route.kind === "waiting" &&
    route.eligibility.some(
      ({ candidate, reasons }) =>
        keepsBack(candidate.providerInstanceId) &&
        reasons.every((reason) => REJECTED_WITH_THE_ACCOUNT.has(reason)),
    )
  );
}

function waitsForHarness(
  route: MultiModelRouteDecisionReceipt,
  snapshot: AccountsReported,
): boolean {
  return routeWaitsForOctantHarness(route, (id) => {
    const { instance, observed } = account(snapshot, id);
    return instance?.enabled === true && harnessKeepsBack(snapshot, instance, observed);
  });
}

/** How the host would route the message, or undefined where it takes none for the pool it has. */
function poolRoute(
  snapshot: AccountsReported,
  thread: Pick<ThreadWithoutFolder, "providerInstanceId" | "modelId">,
  pool: MultiModelPool,
): MultiModelRouteDecisionReceipt | undefined {
  const runtimeFacts = pool.candidates.map((candidate) => routingFacts(candidate, snapshot));
  const own = runtimeFacts.find(
    ({ candidate }) =>
      candidate.hostId === LOCAL_HOST_ID &&
      String(candidate.providerInstanceId) === String(thread.providerInstanceId) &&
      String(candidate.modelId) === String(thread.modelId),
  );
  // Without leave to cross vendors a pool keeps to the thread's own model.
  const parent = own ?? (pool.mixedVendorEnabled ? runtimeFacts[0] : undefined);
  if (parent === undefined) return undefined;
  return resolveMultiModelRoute({
    request: { pool, requiredCapabilities: [] },
    activeHostId: LOCAL_HOST_ID,
    mode: THREAD_ROUTE.text,
    parentRoutingVendorId: parent.routingVendorId,
    parentCandidate: parent.candidate,
    runtimeFacts,
  });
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
  snapshot: AccountsReported,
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
  snapshot: AccountsReported,
  instance: ProviderInstance,
  observed: ProviderObservedState | undefined,
): boolean {
  return (
    instance.enabled &&
    !harnessKeepsBack(snapshot, instance, observed) &&
    personalSignInRefusals(instance)?.refusesAutomaticCrossModelRouting === undefined
  );
}

function harnessKeepsBack(
  snapshot: AccountsReported,
  instance: ProviderInstance,
  observed: ProviderObservedState | undefined,
): boolean {
  return (
    observed?.threadsOff !== undefined ||
    // Names the account before its first check too.
    snapshot.threadsOffInstanceIds?.some((id) => String(id) === String(instance.id)) === true
  );
}

function account(
  snapshot: AccountsReported,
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
