import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createHash } from "node:crypto";
import {
  automationIsFollowUp,
  type AutomationBlockReason,
  type AutomationDefinition,
  type AutomationDigest,
  type AutomationThreadRun,
  type Project,
  type ProviderInstance,
} from "@octant/contracts";

/**
 * Live host facts the dispatcher revalidates against the immutable definition
 * and authority snapshots before creating a thread. Every check fails closed
 * with a typed {@link AutomationBlockReason}.
 */
export interface AutomationAuthorityLiveFacts {
  readonly hostId: string;
  readonly project: Project | undefined;
  /**
   * The routine's Project when it is one on a registered server, which the
   * local catalog never names. Absent for a local Project.
   */
  readonly serverProject?: AutomationServerProjectFacts;
  readonly providerInstance: ProviderInstance | undefined;
  /**
   * Why nothing runs the thread's turn now though its account is on, in words
   * for the person. Only the dispatch of a due run asks it: the automation
   * itself is as sound as before, and goes on watching its files and events.
   */
  readonly providerRefusal?: string;
  readonly providerSupportsModel: boolean;
  readonly executionProfileMatches: boolean;
  readonly authorityDigestMatches: boolean;
  readonly extensionTrustMatches: boolean;
  /** False when the paired device that last changed this routine was later revoked or narrowed. */
  readonly authorAuthorized?: boolean;
  /** False when the paired device that armed the finish wait this run came from was. */
  readonly waitAuthorAuthorized?: boolean;
  /** Code checkout/worktree still available at the bound revision. */
  readonly codeBindingMatches: boolean;
  /** Work binding receipt still matches the Project root revision. */
  readonly workBindingMatches: boolean;
}

export type AutomationServerProjectFacts =
  | {
      readonly kind: "bound";
      readonly mode: FolderBoundRoute;
      readonly serverRegistered: boolean;
    }
  | { readonly kind: "removed" };

export type AutomationAuthorityRevalidationResult =
  | { readonly kind: "ok" }
  | { readonly kind: "blocked"; readonly reason: AutomationBlockReason; readonly message: string };

/**
 * Revalidate every due-occurrence authority fact server-side before thread
 * creation (design §4.2). A stale definition never silently adopts replacement
 * authority. A routine runs at the level it was given, Full access included.
 */
export function revalidateAutomationAuthority(input: {
  readonly definition: Pick<AutomationDefinition, "hostId">;
  readonly run: Pick<AutomationThreadRun, "definitionSnapshot" | "authoritySnapshot"> & {
    readonly occurrence?: AutomationThreadRun["occurrence"];
  };
  readonly facts: AutomationAuthorityLiveFacts;
}): AutomationAuthorityRevalidationResult {
  const snapshot = input.run.definitionSnapshot;
  if (String(snapshot.hostId) !== input.facts.hostId) {
    return blocked("host-mismatch", "Automation host identity no longer matches this host.");
  }
  if (String(input.definition.hostId) !== input.facts.hostId) {
    return blocked("host-mismatch", "Automation definition host identity no longer matches.");
  }
  if (input.facts.waitAuthorAuthorized === false) {
    return blocked(
      "authority-mismatch",
      "The device that set up this wait may no longer do so. Resume the automation if it is paused, and set up the wait again, from a window on this computer.",
    );
  }
  if (input.facts.authorAuthorized === false) {
    // A follow-up ends with its one turn instead of pausing, so nothing is left to resume.
    return blocked(
      "authority-mismatch",
      automationIsFollowUp(snapshot)
        ? "The device that last changed this automation may no longer do so. Set it up again from a window on this computer."
        : "The device that last changed this automation may no longer do so. Resume it from a window on this computer.",
    );
  }
  const server = input.facts.serverProject;
  if (server !== undefined) {
    const refusal = serverProjectRefusal(server, snapshot);
    if (refusal !== undefined) return refusal;
  } else if (
    input.facts.project === undefined ||
    input.facts.project.lifecycle !== "active" ||
    input.facts.project.type !== snapshot.mode ||
    String(input.facts.project.id) !== String(snapshot.projectId) ||
    input.facts.project.version !== snapshot.projectVersion
  ) {
    return blocked(
      "project-mismatch",
      "Automation Project is missing, inactive, or no longer matches the definition.",
    );
  }
  if (snapshot.mode === THREAD_ROUTE.checkout && !input.facts.codeBindingMatches) {
    return blocked(
      "binding-mismatch",
      "The Project folder, checkout or worktree no longer matches the automation.",
    );
  }
  // Every folder turn holds the shell and Git at its level, and no turn can
  // withhold them. A Work routine captured without them, as every Work
  // routine was before Work shared Code's capability set, would run with
  // authority it was never given, so it does not run until a person saves it
  // again under a profile that grants them, which journals that choice.
  if (
    snapshot.mode === THREAD_ROUTE.folder &&
    !(
      snapshot.authorityProfile.effective.shell &&
      snapshot.authorityProfile.effective.git &&
      input.run.authoritySnapshot.effective.shell &&
      input.run.authoritySnapshot.effective.git
    )
  ) {
    return blocked(
      "authority-mismatch",
      "This automation needs shell and Git access. Edit it and choose a profile that grants both to run it again.",
    );
  }
  if (snapshot.mode === THREAD_ROUTE.folder && !input.facts.workBindingMatches) {
    return blocked("binding-mismatch", "The Project folder no longer matches the automation.");
  }
  if (!input.facts.executionProfileMatches) {
    return blocked(
      "execution-profile-mismatch",
      "Execution profile revision no longer matches the definition.",
    );
  }
  if (
    input.facts.providerInstance === undefined ||
    !input.facts.providerInstance.enabled ||
    String(input.facts.providerInstance.id) !==
      String(snapshot.executionProfile.providerInstanceId) ||
    !input.facts.providerSupportsModel
  ) {
    return blocked(
      "provider-capability-mismatch",
      "Provider or model capability no longer matches the definition.",
    );
  }
  if (!input.facts.authorityDigestMatches) {
    return blocked(
      "authority-mismatch",
      "Authority profile digest no longer matches the captured Automation snapshot.",
    );
  }
  if (
    input.run.authoritySnapshot.effectiveAuthorityDigest !==
    snapshot.authorityProfile.effectiveAuthorityDigest
  ) {
    return blocked(
      "authority-mismatch",
      "Run authority snapshot digests do not match the definition revision.",
    );
  }
  if (!input.facts.extensionTrustMatches) {
    return blocked(
      "authority-mismatch",
      "Extension trust state no longer matches Automation authority.",
    );
  }
  if (
    snapshot.deliveryTarget.confirmed !== true ||
    snapshot.deliveryTarget.mode !== snapshot.mode
  ) {
    return blocked(
      "delivery-target-invalid",
      "The automation confirmation is missing or out of date. Review the settings and confirm again.",
    );
  }
  return { kind: "ok" };
}

/**
 * True when an authority refusal can clear only after the person edits or
 * replaces the routine definition (never by re-enabling a provider or
 * extension). Routines with a recoverable refusal keep the shared webhook
 * acknowledgement barrier so re-enabling cannot expose >32 fresh deliveries.
 */
export function isPermanentAutomationAuthorityFailure(input: {
  readonly result: AutomationAuthorityRevalidationResult;
  readonly facts: AutomationAuthorityLiveFacts;
}): boolean {
  if (input.result.kind === "ok") return false;
  switch (input.result.reason) {
    case "host-mismatch":
    case "full-access-ineligible":
    case "binding-mismatch":
    case "execution-profile-mismatch":
    case "delivery-target-invalid":
      return true;
    case "project-mismatch":
      return (
        input.facts.serverProject === undefined ||
        input.facts.serverProject.kind === "removed" ||
        input.facts.serverProject.serverRegistered
      );
    case "provider-capability-mismatch":
      return input.facts.providerInstance === undefined;
    case "authority-mismatch":
      return !input.facts.authorityDigestMatches || input.facts.extensionTrustMatches;
    default:
      return false;
  }
}

/**
 * A routine in a Project on a server runs as a person-started turn there
 * would, so it is refused whenever such a turn would be: the person removed
 * the Project, or its server left the registry. Reaching the server is the
 * thread's own first step, which records a run that cannot reach it as failed.
 */
function serverProjectRefusal(
  server: AutomationServerProjectFacts,
  snapshot: AutomationThreadRun["definitionSnapshot"],
): Extract<AutomationAuthorityRevalidationResult, { readonly kind: "blocked" }> | undefined {
  if (server.kind === "removed") {
    return blocked(
      "project-mismatch",
      "This automation's Project on a server was removed, so the automation cannot run. Bind the folder again and set the automation up there.",
    );
  }
  if (server.mode !== snapshot.mode) {
    return blocked(
      "project-mismatch",
      "This automation's Project on a server no longer matches the definition.",
    );
  }
  if (!server.serverRegistered) {
    return blocked(
      "binding-mismatch",
      "This automation's server is no longer registered in Settings › Computers & devices › Your servers, so nothing can run there.",
    );
  }
  // A file routine watches a folder of this host; a server Project has none.
  if (snapshot.trigger.kind === "file-arrival") {
    return blocked(
      "binding-mismatch",
      "A file automation watches a folder on this computer, so it cannot run in a Project on a server.",
    );
  }
  return undefined;
}

export function automationPromptDigest(taskPrompt: string): AutomationDigest {
  return createHash("sha256")
    .update("octant.automation-prompt.v1\0")
    .update(taskPrompt)
    .digest("hex") as AutomationDigest;
}

export function buildAutomationAuthorityFactsFromHost(input: {
  readonly hostId: string;
  readonly project: Project | undefined;
  readonly serverProject?: AutomationServerProjectFacts;
  readonly providerInstance: ProviderInstance | undefined;
  readonly providerRefusal?: string;
  readonly providerSupportsModel: boolean;
  readonly executionProfileMatches: boolean;
  readonly authorityDigestMatches: boolean;
  readonly extensionTrustMatches?: boolean;
  readonly authorAuthorized?: boolean;
  readonly waitAuthorAuthorized?: boolean;
  readonly codeBindingMatches?: boolean;
  readonly workBindingMatches?: boolean;
}): AutomationAuthorityLiveFacts {
  return {
    hostId: input.hostId,
    project: input.project,
    ...(input.serverProject === undefined ? {} : { serverProject: input.serverProject }),
    providerInstance: input.providerInstance,
    ...(input.providerRefusal === undefined ? {} : { providerRefusal: input.providerRefusal }),
    providerSupportsModel: input.providerSupportsModel,
    executionProfileMatches: input.executionProfileMatches,
    authorityDigestMatches: input.authorityDigestMatches,
    extensionTrustMatches: input.extensionTrustMatches ?? true,
    ...(input.authorAuthorized === undefined ? {} : { authorAuthorized: input.authorAuthorized }),
    ...(input.waitAuthorAuthorized === undefined
      ? {}
      : { waitAuthorAuthorized: input.waitAuthorAuthorized }),
    codeBindingMatches: input.codeBindingMatches ?? true,
    workBindingMatches: input.workBindingMatches ?? true,
  };
}

function blocked(
  reason: AutomationBlockReason,
  message: string,
): Extract<AutomationAuthorityRevalidationResult, { readonly kind: "blocked" }> {
  return { kind: "blocked", reason, message };
}
