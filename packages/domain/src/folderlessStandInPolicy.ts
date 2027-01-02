import { personalSignInRefusals } from "@octant/contracts/acp-agent-profiles";
import type {
  FolderlessProviderFallback,
  ThreadWithoutFolder,
} from "@octant/contracts/folderless-threads";
import type {
  ProviderInstance,
  ProviderInstanceId,
  ProviderModelId,
  ProviderObservedState,
  ProviderRegistrySnapshot,
} from "@octant/contracts/providers";
import {
  FOLDERLESS_TURN_REQUIRED_CAPABILITIES,
  folderlessProviderServesTurn,
} from "./folderlessProviderFallbackPolicy";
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

interface StandInFacts {
  readonly snapshot: AccountsReported;
  readonly thread: Pick<
    ThreadWithoutFolder,
    "providerInstanceId" | "researchEnabled" | "researchRouting"
  >;
  readonly providerFallback: FolderlessProviderFallback | undefined;
  /** Whether the host has a search service to search with for a model that takes tools. */
  readonly webSearchReady: boolean;
}

/** Where a conversation's next message goes while Octant Harness is off. */
export type FolderlessHarnessStanding =
  /** Nowhere: the host refuses it while the conversation's own account waits. */
  | { readonly kind: "held" }
  /** To another model than the one the conversation shows, whose account waits. */
  | { readonly kind: "answered"; readonly standIn: FolderlessStandIn }
  /** Where it would go with the harness on. */
  | { readonly kind: "unaffected" };

/**
 * What Octant Harness being off means for a conversation's next message, by the
 * rules the host routes that message with: the thread's own account, and the
 * provider fallback where that account waits.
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
  const { accountWaits, snapshot } = input;
  if (!accountWaits) return { kind: "unaffected" };
  const standIn = snapshot === undefined ? undefined : fallbackStandIn({ ...input, snapshot });
  return standIn === undefined ? { kind: "held" } : { kind: "answered", standIn };
}

/** The provider fallback, which is no way on from a model on the same account. */
function fallbackStandIn(facts: StandInFacts): FolderlessStandIn | undefined {
  if (facts.providerFallback === undefined) return undefined;
  const { providerInstanceId, modelId } = facts.providerFallback;
  const { instance, observed } = account(facts.snapshot, providerInstanceId);
  const standIn = { providerInstanceId, modelId };
  return String(providerInstanceId) !== String(facts.thread.providerInstanceId) &&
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
