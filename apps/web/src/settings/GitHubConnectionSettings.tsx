import { useCallback, useEffect, useRef, useState } from "react";
import type { GithubClient } from "@octant/client-runtime/github-client";
import type {
  GithubAuthenticationCommand,
  GithubAuthenticationSnapshot,
  GithubAuthenticationState,
  GithubCapabilityKind,
  GithubConnectedProfile,
} from "@octant/contracts";
import { MaskedIdentity } from "../privacy/MaskedIdentity";
import { ChevronDown } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { SettingRow, SettingsFactList, SettingsSection, SettingsState } from "./primitives";

/**
 * The compact Settings connection card for one host's
 * GitHub account. It renders only what the server-authoritative snapshot
 * returned — account, honest per-capability state, setup/refresh/logout
 * commands, and clearly separated GitHub-side revocation guidance. No token,
 * credential path, or raw CLI output ever reaches this component; advanced
 * scope and storage diagnostics stay behind an explicit disclosure.
 */

export interface GitHubConnectionSettingsProps {
  readonly client: GithubClient;
  readonly focusedSetting?: string | undefined;
}

type SnapshotState =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly snapshot: GithubAuthenticationSnapshot };

const STATE_LABELS: Readonly<Record<GithubAuthenticationState, string>> = {
  ready: "Connected",
  "scope-limited": "Connected (limited scopes)",
  unauthorized: "Not connected",
  "insecure-storage": "Blocked: insecure credential storage",
  "external-token": "Blocked: ambient token detected",
  "rate-limited": "Rate limited",
  unavailable: "Unavailable",
};

const CAPABILITY_LABELS: Readonly<Record<GithubCapabilityKind, string>> = {
  "repository-catalogue": "Repositories",
  "issues-read": "Issues",
  "pull-requests-read": "Pull requests",
  "projects-read": "Projects",
};

const GITHUB_APPLICATIONS_URL = "https://github.com/settings/applications";

export function GitHubConnectionSettings({
  client,
  focusedSetting,
}: GitHubConnectionSettingsProps) {
  const [snapshotState, setSnapshotState] = useState<SnapshotState>({ kind: "loading" });
  const [connectedProfiles, setConnectedProfiles] = useState<ReadonlyArray<GithubConnectedProfile>>(
    [],
  );
  const [commandBusy, setCommandBusy] = useState(false);
  const [commandError, setCommandError] = useState<string>();
  const [logoutArmed, setLogoutArmed] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const requestGenRef = useRef(0);

  const loadProfiles = useCallback(
    (generation: number) => {
      if (typeof client.listProfiles !== "function") {
        setConnectedProfiles([]);
        return;
      }
      void client
        .listProfiles()
        .then((list) => {
          if (generation !== requestGenRef.current) return;
          setConnectedProfiles(list.status === "ready" ? list.profiles : []);
        })
        .catch(() => {
          if (generation === requestGenRef.current) setConnectedProfiles([]);
        });
    },
    [client],
  );

  const refresh = useCallback(async () => {
    const generation = ++requestGenRef.current;
    try {
      const snapshot = await client.authenticationSnapshot();
      if (generation !== requestGenRef.current) return;
      setSnapshotState({ kind: "ready", snapshot });
      loadProfiles(generation);
    } catch (error) {
      if (generation !== requestGenRef.current) return;
      setSnapshotState({
        kind: "error",
        message: error instanceof Error ? error.message : "GitHub status is unavailable.",
      });
    }
  }, [client, loadProfiles]);

  useEffect(() => {
    setSnapshotState({ kind: "loading" });
    setConnectedProfiles([]);
    void refresh();
    return () => {
      requestGenRef.current += 1;
    };
  }, [refresh]);

  const runCommand = async (command: GithubAuthenticationCommand) => {
    const generation = ++requestGenRef.current;
    setCommandBusy(true);
    setCommandError(undefined);
    try {
      const snapshot = await client.executeAuthenticationCommand(command);
      if (generation !== requestGenRef.current) return;
      setSnapshotState({ kind: "ready", snapshot });
      loadProfiles(generation);
    } catch (error) {
      if (generation !== requestGenRef.current) return;
      setCommandError(
        error instanceof Error ? error.message : "The GitHub command could not be delivered.",
      );
    } finally {
      if (generation === requestGenRef.current) {
        setCommandBusy(false);
        setLogoutArmed(false);
      }
    }
  };

  if (snapshotState.kind === "loading") {
    return (
      <section aria-label="GitHub" className="github-settings" id="settings-github">
        <SettingsState kind="loading">Loading GitHub status…</SettingsState>
      </section>
    );
  }

  if (snapshotState.kind === "error") {
    return (
      <section aria-label="GitHub" className="github-settings" id="settings-github">
        <SettingsState kind="error">{snapshotState.message}</SettingsState>
        <OctantButton
          onClick={() => {
            setSnapshotState({ kind: "loading" });
            void refresh();
          }}
          type="button"
          variant="secondary"
        >
          Retry
        </OctantButton>
      </section>
    );
  }

  const { snapshot } = snapshotState;
  const account = snapshot.account;
  const connected = snapshot.state === "ready" || snapshot.state === "scope-limited";
  const credentialRemovable = connected || snapshot.state === "insecure-storage";

  return (
    <section aria-label="GitHub" className="github-settings" id="settings-github">
      <SettingsSection
        description="GitHub authentication on the selected computer."
        title="GitHub account"
      >
        <SettingsFactList
          facts={[
            { label: "State", value: STATE_LABELS[snapshot.state] },
            ...(account === undefined
              ? []
              : [
                  {
                    label: "Account",
                    value: (
                      <MaskedIdentity
                        className="oct-meta--mono"
                        kind="username"
                        value={account.login}
                      />
                    ),
                  },
                ]),
          ]}
        />
        {snapshot.remediation === undefined ? null : (
          <p className="settings-section-line">{snapshot.remediation}</p>
        )}
        {snapshot.interaction === undefined ? null : (
          <div aria-live="polite" className="github-settings__device-flow settings-section-line">
            <p className="github-settings__note">
              Enter this one-time code at{" "}
              <a href={snapshot.interaction.verificationUri} rel="noreferrer" target="_blank">
                github.com/login/device
              </a>
              , then refresh the status.
            </p>
            <code className="github-settings__device-code">{snapshot.interaction.userCode}</code>
          </div>
        )}
      </SettingsSection>

      {connectedProfiles.length > 1 ||
      connectedProfiles.some((profile) => profile.host !== "github.com") ? (
        <SettingsSection
          description="Signed-in GitHub CLI profiles on this computer available for multi-repository cloning."
          title="Signed-in Git profiles"
        >
          <ul className="setgroup github-settings__capabilities">
            {connectedProfiles.map((profile) => (
              <li key={`${profile.host}:${profile.login}`}>
                <span className="oct-row-label oct-meta--mono">
                  <MaskedIdentity kind="username" value={profile.login} />
                  {profile.host === "github.com" ? null : ` · ${profile.host}`}
                </span>
                <span
                  className={
                    profile.state === "ready"
                      ? "github-settings__capability-state github-settings__capability-state--available"
                      : "github-settings__capability-state github-settings__capability-state--unavailable"
                  }
                >
                  {profile.state === "ready"
                    ? profile.active
                      ? "Ready (active)"
                      : "Ready"
                    : profile.state === "non-https"
                      ? "Needs HTTPS"
                      : profile.state === "insecure-storage"
                        ? "Insecure storage"
                        : "Unavailable"}
                </span>
                {profile.remediation === undefined ? null : (
                  <span className="github-settings__note">{profile.remediation}</span>
                )}
              </li>
            ))}
          </ul>
        </SettingsSection>
      ) : null}

      {snapshot.capabilities.length === 0 ? null : (
        <SettingsSection description="GitHub data available to Octant." title="GitHub capabilities">
          <ul className="setgroup github-settings__capabilities">
            {snapshot.capabilities.map((capability) => (
              <li key={capability.kind}>
                <span className="oct-row-label">{CAPABILITY_LABELS[capability.kind]}</span>
                <span
                  className={
                    capability.available
                      ? "github-settings__capability-state github-settings__capability-state--available"
                      : "github-settings__capability-state github-settings__capability-state--unavailable"
                  }
                >
                  {capability.available ? "Available" : "Unavailable"}
                </span>
                {capability.remediation === undefined ? null : (
                  <span className="github-settings__note">{capability.remediation}</span>
                )}
              </li>
            ))}
          </ul>
        </SettingsSection>
      )}

      <SettingsSection
        {...(snapshot.state === "insecure-storage"
          ? {
              description:
                "This computer's GitHub token is stored in gh's plaintext config file, so Octant blocks GitHub until it moves. Moving it keeps the same token and account; Octant writes it to this computer's secure credential store and only then lets gh drop the plaintext copy. If the secure store is unavailable the credential is left untouched.",
            }
          : {})}
        title="GitHub connection"
      >
        <div className="setgroup">
          <SettingRow
            description="Set up, refresh access, or move the sign-in to secure storage."
            focused={focusedSetting === "github-connection"}
            label="Connection"
            labelledBySection
            scope="host"
            settingId="github-connection"
          >
            <div className="github-settings__controls">
              {snapshot.state === "insecure-storage" ? (
                <OctantButton
                  disabled={commandBusy}
                  onClick={() =>
                    void runCommand({
                      kind: "migrate-storage",
                      confirmation: "confirm-github-storage-migration",
                    })
                  }
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Move credential to secure storage
                </OctantButton>
              ) : null}
              {snapshot.state === "unauthorized" ? (
                <OctantButton
                  disabled={commandBusy}
                  onClick={() =>
                    void runCommand({ kind: "setup", confirmation: "confirm-github-setup" })
                  }
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Set up GitHub
                </OctantButton>
              ) : null}
              <OctantButton
                disabled={commandBusy}
                onClick={() => void refresh()}
                size="sm"
                type="button"
                variant="secondary"
              >
                Refresh status
              </OctantButton>
              {connected ? (
                <OctantButton
                  disabled={commandBusy}
                  onClick={() =>
                    void runCommand({
                      kind: "refresh",
                      confirmation: "confirm-github-refresh",
                      scopes: ["read:project"],
                    })
                  }
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Enable Projects metadata
                </OctantButton>
              ) : null}
            </div>
          </SettingRow>
        </div>
        <OctantDialogPresence>
          {credentialRemovable && logoutArmed ? (
            <OctantConfirmDialog
              confirmLabel={
                snapshot.state === "insecure-storage"
                  ? "Confirm credential removal"
                  : "Confirm local logout"
              }
              destructive
              onCancel={() => setLogoutArmed(false)}
              onConfirm={() => {
                setLogoutArmed(false);
                void runCommand({
                  kind: "logout",
                  confirmation: "confirm-github-local-logout",
                });
              }}
              title={
                snapshot.state === "insecure-storage"
                  ? "Remove GitHub credential?"
                  : "Log out of GitHub?"
              }
            >
              Logging out removes the sign-in from this computer only. It does not revoke
              Octant&apos;s GitHub authorization.
            </OctantConfirmDialog>
          ) : null}
        </OctantDialogPresence>
        {commandError === undefined ? null : (
          <SettingsState kind="error">{commandError}</SettingsState>
        )}
      </SettingsSection>

      {/* The disclosure sits on the section's label line: the label names the
          group and the control opens it. */}
      <SettingsSection
        actions={
          <OctantButton
            aria-expanded={diagnosticsOpen}
            className="github-settings__diagnostics-trigger"
            onClick={() => setDiagnosticsOpen((open) => !open)}
            size="sm"
            type="button"
            variant="ghost"
          >
            Advanced diagnostics
            <ChevronDown aria-hidden="true" size={16} />
          </OctantButton>
        }
        title="GitHub diagnostics"
      >
        {diagnosticsOpen ? (
          <SettingsFactList
            facts={[
              {
                label: "Git protocol",
                value: <span className="oct-meta--mono">{account?.gitProtocol ?? "Unknown"}</span>,
              },
              {
                label: "Granted scopes",
                value:
                  account === undefined || account.scopes.length === 0 ? (
                    "None reported"
                  ) : (
                    <ul className="github-settings__scopes oct-meta--mono">
                      {account.scopes.map((scope) => (
                        <li key={scope}>{scope}</li>
                      ))}
                    </ul>
                  ),
              },
            ]}
          />
        ) : null}
      </SettingsSection>

      {/* Logging out and GitHub-side revocation are the page's destructive
          group, so they sit last, after the connection and diagnostics. */}
      <SettingsSection
        description={
          <>
            Logging out removes the credential from this computer only; it does not revoke Octant's
            GitHub authorization. To revoke it, open your{" "}
            <a href={GITHUB_APPLICATIONS_URL} rel="noreferrer" target="_blank">
              GitHub application settings
            </a>{" "}
            and remove the GitHub CLI authorization.
          </>
        }
        tone="danger"
        title="Revoke access on GitHub"
      >
        {credentialRemovable ? (
          <div className="setgroup">
            <SettingRow
              description="Removes the sign-in from this computer, which stays authorized on GitHub until you revoke it there."
              focused={focusedSetting === "github-logout"}
              label="Log out"
              labelledBySection
              scope="host"
              settingId="github-logout"
            >
              <div className="github-settings__controls">
                {credentialRemovable ? (
                  <OctantButton
                    aria-expanded={logoutArmed}
                    aria-haspopup="dialog"
                    disabled={commandBusy}
                    onClick={() => setLogoutArmed(true)}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    {snapshot.state === "insecure-storage"
                      ? "Remove insecure credential"
                      : "Log out on this computer"}
                  </OctantButton>
                ) : null}
              </div>
            </SettingRow>
          </div>
        ) : null}
      </SettingsSection>
    </section>
  );
}
