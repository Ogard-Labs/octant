import type { GitlabClient } from "@octant/client-runtime/gitlab-client";
import { GitLabConnectionSettings } from "./GitLabConnectionSettings";
import { IntegrationServiceCard } from "./IntegrationServiceCard";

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
      <section aria-label="GitLab" id="settings-gitlab">
        <p>
          GitLab sign-in is read on the computer that runs Octant. Open Settings there to see which
          GitLab addresses are signed in.
        </p>
      </section>
    );
  }
  // The connection's own sections are wrapped as they are, behind Manage: the
  // card says only where the sign-in comes from.
  return (
    <IntegrationServiceCard
      account="Uses glab on this computer"
      attention={props.focusedSetting?.startsWith("gitlab") === true}
      detail="Octant reads the GitLab sign-in that glab holds; it stays with glab."
      id="settings-gitlab-card"
      logo="gitlab"
      name="GitLab"
    >
      <GitLabConnectionSettings client={props.gitlabClient} focusedSetting={props.focusedSetting} />
    </IntegrationServiceCard>
  );
}
