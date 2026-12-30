import { useCallback, useEffect, useRef, useState } from "react";
import type { GitlabClient } from "@octant/client-runtime/gitlab-client";
import type {
  GitlabCliState,
  GitlabConnectionSnapshot,
  GitlabHostConnection,
} from "@octant/contracts/gitlab-connection";
import { useHostNames, useSettingsDisplay } from "../privacy/displayMask";
import { OctantButton } from "../ui/base/OctantButton";
import { CopyCommand } from "./CopyCommand";
import {
  SettingRow,
  SettingsEmptyRow,
  SettingsFactList,
  SettingsSection,
  SettingsState,
  SettingsStateWord,
} from "./primitives";

/**
 * Settings › GitLab for one host: the person's `glab` and one row per GitLab
 * host a Project's remote names. The login belongs to `glab`, so there is no
 * sign-in or log-out here, only the command to run and a way to ask again. The
 * server supplies the sentences and commands. No token or glab output ever
 * reaches this component.
 */

export interface GitLabConnectionSettingsProps {
  readonly client: GitlabClient;
  readonly focusedSetting?: string | undefined;
  /** Told what was read, so the closed card can say it too. */
  readonly onStatus?: (status: SnapshotState) => void;
}

export type SnapshotState =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly snapshot: GitlabConnectionSnapshot };

const STATUS_UNAVAILABLE = "GitLab status is unavailable.";

const STATE_LABELS: Readonly<Record<GitlabHostConnection["state"], string>> = {
  connected: "Connected",
  "signed-out": "Signed out",
  unconnected: "Not connected",
  "too-old": "GitLab too old",
};

const STATE_TONES: Readonly<Record<GitlabHostConnection["state"], "ok" | "attention" | "off">> = {
  connected: "ok",
  "signed-out": "attention",
  unconnected: "off",
  "too-old": "attention",
};

/** What the closed card asks for while glab cannot be used, saying what glab is. */
export function glabNeeded(
  glab: Exclude<GitlabCliState, { readonly status: "installed" }>,
  minimum: string,
): string {
  const needed = `${minimum.split(".").slice(0, 2).join(".")} or later`;
  return glab.status === "missing"
    ? `Install glab, GitLab's own command line tool, version ${needed}. Octant signs in through it.`
    : `Update glab, GitLab's own command line tool, from ${glab.version} to ${needed}.`;
}

/** The fact under Manage: the version, or why there is none to use. The card says what to do. */
function glabFact(glab: GitlabCliState): string {
  switch (glab.status) {
    case "installed":
      return glab.version;
    case "too-old":
      return `${glab.version}, too old`;
    case "missing":
      return "Not installed";
  }
}

function hostKey(host: GitlabHostConnection, index: number): string {
  return `${host.state}:${host.host ?? ""}:${index}`;
}

function SignInCommand(props: { readonly command: string; readonly hostName: string }) {
  const display = useSettingsDisplay();
  return (
    <CopyCommand
      command={props.command}
      shown={display.text(props.command, "host")}
      {...(display.enabled ? { label: `Copy GitLab sign-in command for ${props.hostName}` } : {})}
    />
  );
}

function HostRow(props: { readonly host: GitlabHostConnection; readonly hostName: string }) {
  const display = useSettingsDisplay();
  const { host } = props;
  return (
    <li className="gitlab-settings__host" data-state={host.state}>
      <span className="oct-row-label oct-meta--mono">{props.hostName}</span>
      <span className="gitlab-settings__state">
        <SettingsStateWord tone={STATE_TONES[host.state]}>
          {STATE_LABELS[host.state]}
        </SettingsStateWord>
      </span>
      <span className="gitlab-settings__line">
        {/* The sentence can include a login or a second, unlisted API address. */}
        {display.text(host.line, host.state === "connected" ? "account" : "host")}
        {host.state === "connected" && !host.encrypted ? (
          <>
            {" "}
            <span className="gitlab-settings__flag">Not encrypted</span>
          </>
        ) : null}
      </span>
      {host.state === "connected" ? (
        <span className="gitlab-settings__note">
          GitLab {display.text(host.gitlabVersion)} ·{" "}
          {host.tokenKind === "oauth2" ? "OAuth login" : "Access token"}
        </span>
      ) : null}
      {host.state === "signed-out" && host.signInCommand !== undefined ? (
        <SignInCommand command={host.signInCommand} hostName={props.hostName} />
      ) : null}
    </li>
  );
}

export function GitLabConnectionSettings({
  client,
  focusedSetting,
  onStatus,
}: GitLabConnectionSettingsProps) {
  const display = useSettingsDisplay();
  const [snapshotState, setSnapshotState] = useState<SnapshotState>({ kind: "loading" });
  const [checking, setChecking] = useState(false);
  const generationRef = useRef(0);
  const hosts = snapshotState.kind === "ready" ? snapshotState.snapshot.hosts : [];
  const hostName = useHostNames(
    hosts.flatMap(({ host }) => (host === undefined ? [] : [host])),
    "Server",
  );

  const load = useCallback(async (read: () => Promise<GitlabConnectionSnapshot>) => {
    const generation = ++generationRef.current;
    try {
      const snapshot = await read();
      if (generation === generationRef.current) setSnapshotState({ kind: "ready", snapshot });
    } catch (error) {
      if (generation !== generationRef.current) return;
      setSnapshotState({
        kind: "error",
        message: error instanceof Error ? error.message : STATUS_UNAVAILABLE,
      });
    }
  }, []);

  useEffect(() => {
    setSnapshotState({ kind: "loading" });
    void load(() => client.connection());
    return () => {
      generationRef.current += 1;
    };
  }, [client, load]);

  useEffect(() => onStatus?.(snapshotState), [onStatus, snapshotState]);

  const checkAgain = async () => {
    setChecking(true);
    await load(() => client.checkAgain());
    setChecking(false);
  };

  if (snapshotState.kind === "loading") {
    return (
      <section aria-label="GitLab" className="gitlab-settings" id="settings-gitlab">
        <SettingsState kind="loading">Loading GitLab status…</SettingsState>
      </section>
    );
  }

  if (snapshotState.kind === "error") {
    return (
      <section aria-label="GitLab" className="gitlab-settings" id="settings-gitlab">
        <SettingsState kind="error">
          {display.enabled ? STATUS_UNAVAILABLE : snapshotState.message}
        </SettingsState>
        <OctantButton
          onClick={() => {
            setSnapshotState({ kind: "loading" });
            void load(() => client.connection());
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
  return (
    <section aria-label="GitLab" className="gitlab-settings" id="settings-gitlab">
      <SettingsSection
        description="glab is GitLab's own command line tool. Octant uses the login it holds on this computer, and the login stays there."
        title="GitLab connection"
      >
        <SettingsFactList
          facts={[
            {
              label: "glab version",
              value: display.text(glabFact(snapshot.glab)),
            },
            {
              label: "Works with",
              value: `GitLab ${display.text(snapshot.gitlabVersionFloor)} or later`,
            },
          ]}
        />
      </SettingsSection>

      <SettingsSection
        description="The GitLab servers your Projects push to, and whether you are signed in to each."
        title="GitLab addresses"
      >
        {hosts.length === 0 ? (
          <SettingsEmptyRow>None of your Projects uses GitLab yet.</SettingsEmptyRow>
        ) : (
          <ul className="setgroup gitlab-settings__hosts">
            {hosts.map((host, index) => (
              <HostRow
                host={host}
                hostName={
                  host.host === undefined ? "Unknown address" : hostName(host.host, host.host)
                }
                key={hostKey(host, index)}
              />
            ))}
          </ul>
        )}
        <div className="setgroup">
          <SettingRow
            description="Reads your GitLab sign-in again, after you sign in or change it."
            focused={focusedSetting === "gitlab-connection"}
            label="Check again"
            labelledBySection
            scope="host"
            settingId="gitlab-connection"
          >
            <div className="gitlab-settings__controls">
              <OctantButton
                disabled={checking}
                onClick={() => void checkAgain()}
                size="sm"
                type="button"
                variant="secondary"
              >
                {checking ? "Checking…" : "Check again"}
              </OctantButton>
            </div>
          </SettingRow>
        </div>
      </SettingsSection>
    </section>
  );
}
