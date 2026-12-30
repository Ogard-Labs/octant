import type { GitlabClient } from "@octant/client-runtime/gitlab-client";
import { useState } from "react";
import {
  GitLabConnectionSettings,
  glabNeeded,
  type SnapshotState,
} from "./GitLabConnectionSettings";
import { IntegrationServiceCard, type IntegrationServiceCardProps } from "./IntegrationServiceCard";
import { SettingsSection, SettingsState } from "./primitives";

export interface GitLabSettingsSectionModuleProps {
  readonly gitlabClient?: GitlabClient | undefined;
  readonly focusedSetting?: string | undefined;
}

/** What the closed card says: whose login it is, and whether glab can be read at all. */
function cardStatus(
  status: SnapshotState,
): Pick<IntegrationServiceCardProps, "account" | "detail" | "state"> {
  if (status.kind === "loading") return { state: { tone: "off", label: "Checking…" } };
  if (status.kind === "error") {
    return {
      state: { tone: "attention", label: "Could not check" },
      detail: "Open Manage to try again.",
    };
  }
  const { glab, hosts, minimumGlabVersion } = status.snapshot;
  if (glab.status !== "installed") {
    return {
      state: {
        tone: glab.status === "missing" ? "off" : "attention",
        label: "Not connected",
      },
      detail: glabNeeded(glab, minimumGlabVersion),
    };
  }
  const connected = hosts.some((host) => host.state === "connected");
  const trouble = hosts.some((host) => host.state === "signed-out" || host.state === "too-old");
  return {
    account: "Uses the login in glab, GitLab's command line tool",
    detail:
      hosts.length === 0
        ? "Connects once one of your Projects uses GitLab."
        : "The login stays with glab.",
    ...(hosts.length === 0
      ? {}
      : {
          state: trouble
            ? ({ tone: "attention", label: "Needs attention" } as const)
            : connected
              ? ({ tone: "ok", label: "Connected" } as const)
              : ({ tone: "off", label: "Not connected" } as const),
        }),
  };
}

/**
 * Exposes the host-compiled GitLab connection settings as a plugin-loadable
 * settings-section module, keeping the concrete client inside the host module
 * registry.
 */
export default function GitLabSettingsSectionModule(props: GitLabSettingsSectionModuleProps) {
  const [status, setStatus] = useState<SnapshotState>({ kind: "loading" });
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
  // card says where the sign-in comes from and how it is doing.
  return (
    <IntegrationServiceCard
      {...cardStatus(status)}
      attention={props.focusedSetting?.startsWith("gitlab") === true}
      id="settings-gitlab-card"
      mark="gitlab"
      name="GitLab"
    >
      <GitLabConnectionSettings
        client={props.gitlabClient}
        focusedSetting={props.focusedSetting}
        onStatus={setStatus}
      />
    </IntegrationServiceCard>
  );
}
