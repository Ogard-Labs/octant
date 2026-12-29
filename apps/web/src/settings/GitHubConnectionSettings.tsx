import { useSettingsDisplay } from "../privacy/displayMask";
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
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { IntegrationServiceCard, IntegrationServiceStatus } from "./IntegrationServiceCard";
import { SettingRow, SettingsFold, SettingsState, SettingsStateWord } from "./primitives";

/**
 * The compact Settings connection card for one host's
 * GitHub account. It renders only what the server-authoritative snapshot
 * returned — account, honest per-capability state, setup/refresh/logout
 * commands, and clearly separated GitHub-side revocation guidance. No token,
 * credential path, or raw CLI output ever reaches this component; advanced
 * scope and protocol diagnostics stay in a fold until asked for.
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

const STATE_TONES: Readonly<
  Record<GithubAuthenticationState, "ok" | "attention" | "failed" | "off">
> = {
  ready: "ok",
  "scope-limited": "ok",
  unauthorized: "off",
  "insecure-storage": "attention",
  "external-token": "attention",
  "rate-limited": "attention",
  unavailable: "failed",
};

const READS = "Repositories, issues and pull requests.";

/** The line beside the state: what Octant reads, or what brings it back. */
const STATE_DETAILS: Readonly<Record<GithubAuthenticationState, string>> = {
  ready: READS,
  "scope-limited": READS,
  unauthorized: "Connect to read repositories, issues and pull requests.",
  "insecure-storage": "Move the sign-in to secure storage to connect.",
  "external-token": "Start Octant without a GitHub token in its environment to connect.",
  "rate-limited": "GitHub asks Octant to wait. Refresh the status later under Manage.",
  // Also a sign-in over SSH or one kept where Octant does not read it, so it
  // names what is needed, not what went wrong.
  unavailable:
    "Octant needs the GitHub CLI, signed in to github.com over HTTPS. Refresh the status under Manage.",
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
  const display = useSettingsDisplay();
  const [snapshotState, setSnapshotState] = useState<SnapshotState>({ kind: "loading" });
  const [connectedProfiles, setConnectedProfiles] = useState<ReadonlyArray<GithubConnectedProfile>>(
    [],
  );
  const [commandBusy, setCommandBusy] = useState(false);
  const [commandError, setCommandError] = useState<string>();
  const [logoutArmed, setLogoutArmed] = useState(false);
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
      <IntegrationServiceStatus id="settings-github" mark="github" name="GitHub">
        <SettingsState kind="loading">Loading GitHub status…</SettingsState>
      </IntegrationServiceStatus>
    );
  }

  if (snapshotState.kind === "error") {
    return (
      <IntegrationServiceStatus
        action={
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
        }
        id="settings-github"
        mark="github"
        name="GitHub"
      >
        <SettingsState kind="error">{display.text(snapshotState.message)}</SettingsState>
      </IntegrationServiceStatus>
    );
  }

  const { snapshot } = snapshotState;
  const account = snapshot.account;
  const connected = snapshot.state === "ready" || snapshot.state === "scope-limited";
  const credentialRemovable = connected || snapshot.state === "insecure-storage";

  const mainAction =
    snapshot.state === "unauthorized" ? (
      <OctantButton
        disabled={commandBusy}
        onClick={() => void runCommand({ kind: "setup", confirmation: "confirm-github-setup" })}
        size="sm"
        type="button"
        variant="secondary"
      >
        Connect
      </OctantButton>
    ) : snapshot.state === "insecure-storage" ? (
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
    ) : undefined;

  const capabilitiesAvailable = snapshot.capabilities.filter((entry) => entry.available).length;
  const profilesShown =
    connectedProfiles.length > 1 ||
    connectedProfiles.some((profile) => profile.host !== "github.com");

  // Manage opens the account's own rows, in the card's group under it: what
  // Octant can read and the signed-in profiles as folds, Connection as a row,
  // Diagnostics as a fold, and Log out last in a group of its own.
  const rows = (
    <>
      {snapshot.interaction === undefined ? null : (
        <SettingRow
          description={
            <>
              Enter it at{" "}
              <a href={snapshot.interaction.verificationUri} rel="noreferrer" target="_blank">
                github.com/login/device
              </a>
              , then refresh the status.
            </>
          }
          label="One-time code"
          scope="host"
          settingId="github-device-code"
        >
          <code aria-live="polite" className="github-settings__device-code">
            {snapshot.interaction.userCode}
          </code>
        </SettingRow>
      )}

      {snapshot.capabilities.length === 0 ? null : (
        <SettingsFold
          // A read that is not available says why inside, so it opens.
          defaultOpen={capabilitiesAvailable < snapshot.capabilities.length}
          state={
            capabilitiesAvailable === snapshot.capabilities.length
              ? "All available"
              : `${capabilitiesAvailable} of ${snapshot.capabilities.length} available`
          }
          title="What Octant can read"
        >
          {snapshot.capabilities.map((capability) => (
            <SettingRow
              description={capability.remediation}
              key={capability.kind}
              label={CAPABILITY_LABELS[capability.kind]}
              scope="host"
              settingId={`github-read-${capability.kind}`}
            >
              <SettingsStateWord tone={capability.available ? "ok" : "attention"}>
                {capability.available ? "Available" : "Unavailable"}
              </SettingsStateWord>
            </SettingRow>
          ))}
        </SettingsFold>
      )}

      {profilesShown ? (
        <SettingsFold state={`${connectedProfiles.length} profiles`} title="Signed-in profiles">
          <p>Signed-in GitHub CLI profiles on this computer, for multi-repository cloning.</p>
          {connectedProfiles.map((profile, index) => (
            <SettingRow
              // The login stays out of the spoken name and the id, so a
              // masked identity never reaches the page.
              accessibleLabel={
                profile.host === "github.com"
                  ? "Profile"
                  : `Profile on ${display.text(profile.host, "host")}`
              }
              description={
                profile.remediation === undefined ? undefined : display.text(profile.remediation)
              }
              key={`${profile.host}:${profile.login}`}
              label={
                <span className="oct-meta--mono">
                  <MaskedIdentity kind="username" value={display.text(profile.login, "account")} />
                  {profile.host === "github.com"
                    ? null
                    : ` · ${display.text(profile.host, "host")}`}
                </span>
              }
              scope="host"
              settingId={`github-profile-${index + 1}`}
            >
              <SettingsStateWord tone={profile.state === "ready" ? "ok" : "attention"}>
                {profile.state === "ready"
                  ? profile.active
                    ? "Ready (active)"
                    : "Ready"
                  : profile.state === "non-https"
                    ? "Needs HTTPS"
                    : profile.state === "insecure-storage"
                      ? "Insecure storage"
                      : "Unavailable"}
              </SettingsStateWord>
            </SettingRow>
          ))}
        </SettingsFold>
      ) : null}

      <SettingRow
        description={
          snapshot.state === "insecure-storage"
            ? "This computer's GitHub token is stored in gh's plaintext config file, so Octant blocks GitHub until it moves."
            : "Read the account again, or let Octant read GitHub Projects."
        }
        focused={focusedSetting === "github-connection"}
        label="Connection"
        {...(snapshot.state === "insecure-storage"
          ? {
              more: "Moving it keeps the same token and account; Octant writes it to this computer's secure credential store and only then lets gh drop the plaintext copy. If the secure store is unavailable the credential is left untouched.",
            }
          : {})}
        scope="host"
        settingId="github-connection"
      >
        <div className="github-settings__controls">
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

      {/* Advanced facts stay folded until asked for. */}
      <SettingsFold state="Git protocol and granted scopes" title="Diagnostics">
        <SettingRow label="Git protocol" scope="host" settingId="github-git-protocol">
          <span className="oct-meta--mono">{account?.gitProtocol ?? "Unknown"}</span>
        </SettingRow>
        <SettingRow label="Granted scopes" scope="host" settingId="github-granted-scopes">
          {account === undefined || account.scopes.length === 0 ? (
            "None reported"
          ) : (
            <ul className="github-settings__scopes oct-meta--mono">
              {account.scopes.map((scope) => (
                <li key={scope}>{scope}</li>
              ))}
            </ul>
          )}
        </SettingRow>
      </SettingsFold>
    </>
  );

  // Logging out and GitHub-side revocation are the destructive group, last.
  const revoke = (
    <a href={GITHUB_APPLICATIONS_URL} rel="noreferrer" target="_blank">
      GitHub application settings
    </a>
  );
  const danger = credentialRemovable ? (
    <SettingRow
      description={
        <>
          Removes the sign-in from this computer only; it does not revoke Octant's GitHub
          authorization, which you remove in your {revoke}.
        </>
      }
      focused={focusedSetting === "github-logout"}
      label="Log out"
      more="On GitHub it is listed as the GitHub CLI authorization."
      scope="host"
      settingId="github-logout"
    >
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
    </SettingRow>
  ) : (
    <SettingRow
      description={
        <>
          Logging out of this computer does not revoke Octant's GitHub authorization, which you
          remove in your {revoke}.
        </>
      }
      label="GitHub authorization"
      more="On GitHub it is listed as the GitHub CLI authorization."
      scope="host"
      settingId="github-revoke"
    >
      {null}
    </SettingRow>
  );

  return (
    <IntegrationServiceCard
      {...(connected && account !== undefined
        ? {
            account: (
              <MaskedIdentity kind="username" value={display.text(account.login, "account")} />
            ),
          }
        : {})}
      action={mainAction}
      attention={
        snapshot.interaction !== undefined ||
        commandError !== undefined ||
        (focusedSetting !== undefined && focusedSetting.startsWith("github"))
      }
      danger={danger}
      detail={snapshot.remediation ?? STATE_DETAILS[snapshot.state]}
      id="settings-github"
      mark="github"
      name="GitHub"
      state={{ label: STATE_LABELS[snapshot.state], tone: STATE_TONES[snapshot.state] }}
      notice={
        <>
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
        </>
      }
      rows={rows}
    />
  );
}
