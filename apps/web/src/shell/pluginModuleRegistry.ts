import { createElement, type ComponentType, type ReactElement } from "react";
import type { GithubClient } from "@octant/client-runtime/github-client";
import type { GitlabClient } from "@octant/client-runtime/gitlab-client";
import type { IntegrationClient } from "@octant/client-runtime/integration-client";
import type {
  ProjectId,
  ProjectLinearTarget,
  ProjectSummary,
  SettingsSettingId,
} from "@octant/contracts";
import GitHubSettingsSectionModule from "../settings/GitHubSettingsSectionModule";
import GitLabSettingsSectionModule from "../settings/GitLabSettingsSectionModule";
import LinearSettingsSectionModule from "../settings/LinearSettingsSectionModule";

/**
 * Host surface props passed to every plugin-loaded settings section. A section
 * module pulls only the clients it needs; unknown props are ignored.
 */
export interface PluginSettingsSectionProps {
  readonly githubClient?: GithubClient | undefined;
  readonly gitlabClient?: GitlabClient | undefined;
  readonly integrationClient?: IntegrationClient | undefined;
  readonly linearProjects?: ReadonlyArray<ProjectSummary> | undefined;
  readonly onProjectLinearTargetChange?:
    | ((projectId: ProjectId, target: ProjectLinearTarget | null) => Promise<boolean>)
    | undefined;
  readonly focusedSetting?: SettingsSettingId | undefined;
}

export type PluginSettingsSectionModule = ComponentType<PluginSettingsSectionProps>;

export type PluginSettingsSectionModuleResult =
  | { readonly kind: "ready"; readonly module: PluginSettingsSectionModule }
  | { readonly kind: "unknown"; readonly entryPoint: string };

function GitHubSettingsAdapter(props: PluginSettingsSectionProps): ReactElement {
  return createElement(GitHubSettingsSectionModule, {
    ...(props.githubClient === undefined ? {} : { githubClient: props.githubClient }),
    ...(props.focusedSetting === undefined ? {} : { focusedSetting: props.focusedSetting }),
  });
}

function GitLabSettingsAdapter(props: PluginSettingsSectionProps): ReactElement {
  return createElement(GitLabSettingsSectionModule, {
    ...(props.gitlabClient === undefined ? {} : { gitlabClient: props.gitlabClient }),
    ...(props.focusedSetting === undefined ? {} : { focusedSetting: props.focusedSetting }),
  });
}

function LinearSettingsAdapter(props: PluginSettingsSectionProps): ReactElement {
  return createElement(LinearSettingsSectionModule, {
    ...(props.integrationClient === undefined
      ? {}
      : { integrationClient: props.integrationClient }),
    ...(props.linearProjects === undefined ? {} : { projects: props.linearProjects }),
    ...(props.onProjectLinearTargetChange === undefined
      ? {}
      : { onProjectLinearTargetChange: props.onProjectLinearTargetChange }),
    ...(props.focusedSetting === undefined ? {} : { focusedSetting: props.focusedSetting }),
  });
}

const builtInSettingsSectionModules = new Map<string, PluginSettingsSectionModule>([
  ["builtin:github/settings", GitHubSettingsAdapter],
  ["builtin:gitlab/settings", GitLabSettingsAdapter],
  ["builtin:linear/settings", LinearSettingsAdapter],
]);

/**
 * Returns a plugin settings-section module by its entry point. Unknown entry
 * points are reported as a discriminated result so the renderer can show an
 * error state rather than a blank panel.
 */
export function loadPluginSettingsSectionModule(
  entryPoint: string,
): PluginSettingsSectionModuleResult {
  const module = builtInSettingsSectionModules.get(entryPoint);
  if (module === undefined) {
    return { kind: "unknown", entryPoint };
  }
  return { kind: "ready", module };
}

/**
 * Returns whether the given string is a registered plugin settings-section
 * entry point. Only own keys of the registry are considered.
 */
export function isPluginSettingsSectionEntryPoint(entryPoint: string): boolean {
  return builtInSettingsSectionModules.has(entryPoint);
}
