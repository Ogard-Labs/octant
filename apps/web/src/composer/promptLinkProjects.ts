import type { ProjectSummary } from "@octant/contracts/projects";
import type { ProviderInstance } from "@octant/contracts/providers";
import { createContext } from "react";

/**
 * What a composer's Copy prompt link with Project and model reads: the
 * window's Projects, so a Project with a repository is written as that
 * repository and the link opens on another computer, and the provider
 * instances, so a provider is written as its kind.
 */
export interface PromptLinkScope {
  readonly projects: ReadonlyArray<ProjectSummary>;
  readonly instances?: ReadonlyArray<ProviderInstance> | undefined;
}

export const PromptLinkScopeContext = createContext<PromptLinkScope>({ projects: [] });
