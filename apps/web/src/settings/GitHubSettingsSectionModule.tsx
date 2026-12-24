import type { GithubClient } from "@octant/client-runtime/github-client";
import { GitHubConnectionSettings } from "./GitHubConnectionSettings";
import { SettingsSection, SettingsState } from "./primitives";

export interface GitHubSettingsSectionModuleProps {
  readonly githubClient?: GithubClient | undefined;
  readonly focusedSetting?: string | undefined;
}

/**
 * Adapter that exposes the host-compiled GitHub connection settings as a
 * plugin-loadable settings-section module. The entry point is declared in the
 * bundled GitHub integration manifest; this adapter keeps the concrete client
 * dependency inside the host module registry rather than leaking it into the
 * generic plugin seam.
 */
export default function GitHubSettingsSectionModule(props: GitHubSettingsSectionModuleProps) {
  if (props.githubClient === undefined) {
    return (
      <SettingsSection id="settings-github" title="GitHub">
        <SettingsState kind="empty">
          GitHub is set up on the computer running Octant. Open Settings there.
        </SettingsState>
      </SettingsSection>
    );
  }
  return (
    <GitHubConnectionSettings client={props.githubClient} focusedSetting={props.focusedSetting} />
  );
}
