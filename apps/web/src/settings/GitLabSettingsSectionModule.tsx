import type { GitlabClient } from "@octant/client-runtime/gitlab-client";
import { GitLabConnectionSettings } from "./GitLabConnectionSettings";
import { IntegrationServiceCard } from "./IntegrationServiceCard";
import { SettingsSection, SettingsState } from "./primitives";

export interface GitLabSettingsSectionModuleProps {
  readonly gitlabClient?: GitlabClient | undefined;
  readonly focusedSetting?: string | undefined;
}

/**
 * Exposes the host-compiled GitLab connection settings as a plugin-loadable
 * settings-section module, keeping the concrete client inside the host module
 * registry.
 */
export default function GitLabSettingsSectionModule(props: GitLabSettingsSectionModuleProps) {
  if (props.gitlabClient === undefined) {
    return (
      <SettingsSection id="settings-gitlab" title="GitLab">
        <SettingsState kind="empty">
          GitLab sign-in is read on the computer running Octant. Open Settings there.
        </SettingsState>
      </SettingsSection>
    );
  }
  // The connection's own sections are wrapped as they are, behind Manage: the
  // card says only where the sign-in comes from.
  return (
    <IntegrationServiceCard
      account="Uses glab on this computer"
      attention={props.focusedSetting?.startsWith("gitlab") === true}
      detail="The sign-in stays with glab."
      id="settings-gitlab-card"
      mark="gitlab"
      name="GitLab"
    >
      <GitLabConnectionSettings client={props.gitlabClient} focusedSetting={props.focusedSetting} />
    </IntegrationServiceCard>
  );
}
