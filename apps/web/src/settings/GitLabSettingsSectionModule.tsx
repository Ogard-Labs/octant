import type { GitlabClient } from "@octant/client-runtime/gitlab-client";
import { GitLabConnectionSettings } from "./GitLabConnectionSettings";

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
          GitLab is read on the computer that owns the login. Open Settings there to see which hosts
          are signed in.
        </p>
      </section>
    );
  }
  return (
    <GitLabConnectionSettings client={props.gitlabClient} focusedSetting={props.focusedSetting} />
  );
}
