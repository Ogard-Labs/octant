import type { ExtensionSnapshot } from "@octant/contracts/extension-rpc";
import { resolveExtensionActivation } from "@octant/plugin-host/activation";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";

const GITHUB_INTEGRATION_COMPONENT_ID = "github-integration";
const GITLAB_INTEGRATION_COMPONENT_ID = "gitlab-integration";
const LINEAR_INTEGRATION_COMPONENT_ID = "linear-integration";
const THREAD_BOARD_COMPONENT_ID = "board";

const emptyGithubReadToolSet: AppManagedToolSet = {
  definitions: [],
  execute: async () => ({ result: { error: "tool-unavailable" }, isError: true }),
};

export type FirstPartyIntegrationMissingRow = "effective" | "ineffective";

/**
 * First-party integrations share the activation ladder. A missing store row
 * is the bundled default: both are on.
 */
export function isFirstPartyIntegrationEffective(
  snapshot: Pick<ExtensionSnapshot, "packages" | "bundledFeatureSwitches">,
  componentId: string,
  options: { readonly missingRow: FirstPartyIntegrationMissingRow },
): boolean {
  const featureSwitch = snapshot.bundledFeatureSwitches?.find(
    (entry) => String(entry.componentId) === componentId,
  );
  if (featureSwitch !== undefined) return featureSwitch.desired;
  const component = snapshot.packages
    .flatMap((pkg) => pkg.components)
    .find((entry) => String(entry.component.id) === componentId);
  if (component === undefined) return options.missingRow === "effective";
  return (
    resolveExtensionActivation({
      ...component.activation,
      hostAllowed: true,
      modeAllowed: true,
      projectAllowed: true,
      threadAllowed: true,
      catalogCurrent: true,
    }).kind === "effective"
  );
}

/**
 * Bundled GitHub is enabled by default. A missing extension-store row must
 * keep today's routes and tools; a stored disable, untrusted, or not-desired
 * row is not effective.
 */
export function isGithubIntegrationEffective(
  snapshot: Pick<ExtensionSnapshot, "packages" | "bundledFeatureSwitches">,
): boolean {
  return isFirstPartyIntegrationEffective(snapshot, GITHUB_INTEGRATION_COMPONENT_ID, {
    missingRow: "effective",
  });
}

/**
 * Bundled GitLab is enabled by default. It makes no call until a Project's
 * remote names a GitLab host; a stored disable, untrusted, or not-desired row
 * withholds its forge adapter before any `glab` run or request.
 */
export function isGitlabIntegrationEffective(
  snapshot: Pick<ExtensionSnapshot, "packages" | "bundledFeatureSwitches">,
): boolean {
  return isFirstPartyIntegrationEffective(snapshot, GITLAB_INTEGRATION_COMPONENT_ID, {
    missingRow: "effective",
  });
}

/**
 * Bundled Linear is enabled by default, like GitHub. Enabling only offers the
 * Settings card and issue browse: nothing reaches Linear until the person
 * connects an account, and a stored disable, untrusted, or not-desired row
 * still constructs no GraphQL, OAuth, or issue-context.
 */
export function isLinearIntegrationEffective(
  snapshot: Pick<ExtensionSnapshot, "packages" | "bundledFeatureSwitches">,
): boolean {
  return isFirstPartyIntegrationEffective(snapshot, LINEAR_INTEGRATION_COMPONENT_ID, {
    missingRow: "effective",
  });
}

/**
 * Bundled Thread Board is enabled by default. Switching it off hides board
 * views and openers while preserving thread projections and data underneath.
 */
export function isThreadBoardPluginEffective(
  snapshot: Pick<ExtensionSnapshot, "packages" | "bundledFeatureSwitches">,
): boolean {
  return isFirstPartyIntegrationEffective(snapshot, THREAD_BOARD_COMPONENT_ID, {
    missingRow: "effective",
  });
}

export function githubReadToolSetIfEffective(
  snapshot: Pick<ExtensionSnapshot, "packages" | "bundledFeatureSwitches">,
  create: () => AppManagedToolSet,
): AppManagedToolSet {
  return isGithubIntegrationEffective(snapshot) ? create() : emptyGithubReadToolSet;
}

export function linearReadToolSetIfEffective(
  snapshot: Pick<ExtensionSnapshot, "packages" | "bundledFeatureSwitches">,
  create: () => AppManagedToolSet,
): AppManagedToolSet {
  return isLinearIntegrationEffective(snapshot) ? create() : emptyGithubReadToolSet;
}
