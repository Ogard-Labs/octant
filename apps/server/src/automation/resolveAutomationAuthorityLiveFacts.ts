import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  AutomationAuthorPrincipal,
  AutomationDefinition,
  AutomationThreadDefinition,
  AutomationThreadRun,
  Project,
  ProviderInstance,
  ProviderModelId,
} from "@octant/contracts";
import {
  buildAutomationAuthorityFactsFromHost,
  type AutomationAuthorityLiveFacts,
} from "./automationAuthorityRevalidation";

/**
 * A Project on a registered server as a routine's revalidation reads it: the
 * binding its threads are created against (derived from the Project, server,
 * and folder alone), whether its server is still in the registry, or that the
 * person removed it.
 */
export type AutomationServerProjectBinding =
  | {
      readonly kind: "bound";
      readonly mode: typeof THREAD_ROUTE.checkout;
      readonly serverRegistered: boolean;
      readonly bindingRevisionId: string;
      readonly repositoryId: string;
      readonly checkoutId: string;
    }
  | {
      readonly kind: "bound";
      readonly mode: typeof THREAD_ROUTE.folder;
      readonly serverRegistered: boolean;
      readonly bindingRevisionId: string;
    }
  | { readonly kind: "removed" };

export interface ResolveAutomationAuthorityLiveFactsDeps {
  readonly hostId: string;
  readonly readProject: (projectId: string) => Project | undefined;
  /**
   * The server Project with this id, when the local catalog has none. Server
   * Projects are a catalog of their own, so `readProject` never names one.
   */
  readonly readServerProject?: (projectId: string) => AutomationServerProjectBinding | undefined;
  readonly readProviderInstance: (providerInstanceId: string) => ProviderInstance | undefined;
  /** Why an account that is on runs no threads now, in words for the person; absent, none is kept back. */
  readonly providerRefusal?: (instance: ProviderInstance) => string | undefined;
  /**
   * The same for a run that goes into a conversation. One that uses several
   * models goes by those and not by the account it shows, and by a launch that
   * has just asked their accounts.
   */
  readonly conversationRefusal?: (threadId: string, accountsAsked: boolean) => string | undefined;
  readonly providerSupportsModel: (providerInstanceId: string, modelId: ProviderModelId) => boolean;
  readonly readExecutionProfileVersion: (
    profileId: string,
  ) => { readonly version: number; readonly executionPolicy: string } | undefined;
  readonly readCodeCheckoutAvailable: (input: {
    readonly projectId: string;
    readonly bindingRevisionId: string;
    readonly repositoryId: string;
    readonly checkoutId: string;
  }) => boolean;
  /**
   * Revalidates a remote-device author (e.g. a paired phone that armed a
   * finish wait). Returns false once the device is revoked or narrowed.
   */
  readonly isAuthorDeviceAuthorized?: (
    author: Extract<AutomationAuthorPrincipal, { readonly kind: "remote-device" }>,
  ) => boolean;
}

/**
 * Build live revalidation facts for one Automation dispatch attempt from the
 * host's authoritative Project/provider/profile projections.
 */
export function resolveAutomationAuthorityLiveFacts(
  deps: ResolveAutomationAuthorityLiveFactsDeps,
  input: {
    readonly definition: Pick<AutomationDefinition, "hostId"> &
      Partial<Pick<AutomationDefinition, "createdBy" | "updatedBy">> &
      Partial<Pick<AutomationThreadDefinition, "originThreadId">>;
    readonly run: Pick<AutomationThreadRun, "definitionSnapshot"> &
      Partial<Pick<AutomationThreadRun, "occurrence" | "dispatchIntent">>;
    /** A launch of the run has just asked its conversation's accounts, and none can answer. */
    readonly accountsAsked?: boolean;
  },
): AutomationAuthorityLiveFacts {
  const snapshot = input.run.definitionSnapshot;
  const project = deps.readProject(String(snapshot.projectId));
  const providerInstance = deps.readProviderInstance(
    String(snapshot.executionProfile.providerInstanceId),
  );
  const conversation =
    snapshot.mode === THREAD_ROUTE.text && snapshot.targetPolicy === "same-thread"
      ? (input.run.dispatchIntent?.threadId ?? input.definition.originThreadId)
      : undefined;
  const providerRefusal =
    conversation !== undefined && deps.conversationRefusal !== undefined
      ? deps.conversationRefusal(String(conversation), input.accountsAsked === true)
      : providerInstance === undefined
        ? undefined
        : deps.providerRefusal?.(providerInstance);
  const liveProfile = deps.readExecutionProfileVersion(String(snapshot.executionProfile.profileId));
  const binding = snapshot.binding;
  const latestBindingRevisionId =
    project !== undefined && "bindingHistory" in project
      ? project.bindingHistory.at(-1)?.revisionId
      : undefined;
  const bindingRevisionMatches =
    binding.kind !== THREAD_ROUTE.text &&
    latestBindingRevisionId !== undefined &&
    String(latestBindingRevisionId) === String(binding.bindingRevisionId);
  const codeBindingMatches =
    binding.kind !== THREAD_ROUTE.checkout ||
    (bindingRevisionMatches &&
      deps.readCodeCheckoutAvailable({
        projectId: String(binding.projectId),
        bindingRevisionId: String(binding.bindingRevisionId),
        repositoryId: String(binding.repositoryId),
        checkoutId: String(binding.checkoutId),
      }));
  const workBindingMatches = binding.kind !== THREAD_ROUTE.folder || bindingRevisionMatches;
  const server =
    project === undefined ? deps.readServerProject?.(String(snapshot.projectId)) : undefined;
  const executionProfileMatches =
    liveProfile !== undefined &&
    liveProfile.version === snapshot.executionProfile.profileVersion &&
    liveProfile.executionPolicy === snapshot.executionProfile.executionPolicy;
  // Authority profiles are receipt-bound on the definition revision. Without a
  // separate live authority-profile store, refuse closed when the captured
  // digest is empty.
  const authorityDigestMatches = snapshot.authorityProfile.effectiveAuthorityDigest.length > 0;

  const author = input.definition.updatedBy ?? input.definition.createdBy;
  const authorAuthorized =
    author?.kind === "remote-device" && deps.isAuthorDeviceAuthorized !== undefined
      ? deps.isAuthorDeviceAuthorized(author)
      : true;
  const armedBy =
    input.run.occurrence?.kind === "thread-finished" ? input.run.occurrence.armedBy : undefined;
  const waitAuthorAuthorized =
    armedBy?.kind === "remote-device" && deps.isAuthorDeviceAuthorized !== undefined
      ? deps.isAuthorDeviceAuthorized(armedBy)
      : true;

  return buildAutomationAuthorityFactsFromHost({
    hostId: deps.hostId,
    project,
    providerInstance,
    ...(providerRefusal === undefined ? {} : { providerRefusal }),
    providerSupportsModel: deps.providerSupportsModel(
      String(snapshot.executionProfile.providerInstanceId),
      snapshot.executionProfile.modelId,
    ),
    executionProfileMatches,
    authorityDigestMatches,
    authorAuthorized,
    waitAuthorAuthorized,
    ...(server === undefined
      ? { codeBindingMatches, workBindingMatches }
      : {
          serverProject:
            server.kind === "removed"
              ? server
              : { kind: "bound", mode: server.mode, serverRegistered: server.serverRegistered },
          ...serverBindingMatches(server, binding),
        }),
    extensionTrustMatches: true,
  });
}

/**
 * A server Project's binding is the one its Project derives now: a Code
 * routine's checkout is the Project's own folder, and a Work routine's is its
 * Project's binding, so a rebound folder or another server never matches.
 */
function serverBindingMatches(
  server: AutomationServerProjectBinding,
  binding: AutomationThreadRun["definitionSnapshot"]["binding"],
): { readonly codeBindingMatches: boolean; readonly workBindingMatches: boolean } {
  if (server.kind === "removed") return { codeBindingMatches: false, workBindingMatches: false };
  if (binding.kind === THREAD_ROUTE.text)
    return { codeBindingMatches: false, workBindingMatches: false };
  const revisionMatches = String(binding.bindingRevisionId) === server.bindingRevisionId;
  if (binding.kind === THREAD_ROUTE.folder) {
    return {
      codeBindingMatches: true,
      workBindingMatches: server.mode === THREAD_ROUTE.folder && revisionMatches,
    };
  }
  return {
    codeBindingMatches:
      server.mode === THREAD_ROUTE.checkout &&
      revisionMatches &&
      String(binding.repositoryId) === server.repositoryId &&
      String(binding.checkoutId) === server.checkoutId,
    workBindingMatches: true,
  };
}
