import { useCallback, useEffect, useRef, useState } from "react";
import type { GitlabClient } from "@octant/client-runtime/gitlab-client";
import type {
  GitlabCliState,
  GitlabConnectionSnapshot,
  GitlabHostConnection,
} from "@octant/contracts/gitlab-connection";
import { useHostNames, useSettingsDisplay } from "../privacy/displayMask";
import { OctantButton } from "../ui/base/OctantButton";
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
}

type SnapshotState =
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

function glabLine(glab: GitlabCliState, minimum: string): string {
  const needed = `Install glab ${minimum.split(".").slice(0, 2).join(".")} or later`;
  switch (glab.status) {
    case "installed":
      return `glab ${glab.version}`;
    case "too-old":
      return `glab ${glab.version} is too old. ${needed}.`;
    case "missing":
      return `glab is not installed. ${needed}.`;
  }
}

function hostKey(host: GitlabHostConnection, index: number): string {
  return `${host.state}:${host.host ?? ""}:${index}`;
}

function SignInCommand(props: { readonly command: string; readonly hostName: string }) {
  const display = useSettingsDisplay();
  const [copied, setCopied] = useState(false);
  return (
    <span className="gitlab-settings__command">
      <code className="oct-meta--mono">{display.text(props.command, "host")}</code>
      <OctantButton
        aria-label={
          display.enabled
            ? `Copy GitLab sign-in command for ${props.hostName}`
            : `Copy ${props.command}`
        }
        onClick={() => {
          void navigator.clipboard?.writeText(props.command).then(
            () => setCopied(true),
            () => {},
          );
        }}
        size="sm"
        type="button"
        variant="ghost"
      >
        {copied ? "Copied" : "Copy"}
      </OctantButton>
    </span>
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
        description="Octant reads the GitLab login that glab holds on this computer. The login stays with glab."
        title="GitLab connection"
      >
        <SettingsFactList
          facts={[
            {
              label: "glab",
              value: (
                <span className="oct-meta--mono">
                  {display.text(glabLine(snapshot.glab, snapshot.minimumGlabVersion))}
                </span>
              ),
            },
            { label: "Oldest GitLab", value: display.text(snapshot.gitlabVersionFloor) },
          ]}
        />
      </SettingsSection>

      <SettingsSection
        description="One row for each GitLab address a Project's remote names."
        title="GitLab addresses"
      >
        {hosts.length === 0 ? (
          <SettingsEmptyRow>No Project's remote names a GitLab address.</SettingsEmptyRow>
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
            description="Forget what Octant has read from glab and GitLab, and read it again."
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
