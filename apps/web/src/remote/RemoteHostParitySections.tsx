import type { CodeClient } from "@octant/client-runtime/code-client";
import type { FolderBrowseClient } from "@octant/client-runtime/folder-browse-client";
import { createPersonMemoryClient } from "@octant/client-runtime/person-memory-client";
import type { ProviderClient } from "@octant/client-runtime/provider-client";
import type { ProviderCloudSessionClient } from "@octant/client-runtime/provider-cloud-session-client";
import {
  createReplicaMembershipClient,
  type ReplicaMembershipClient,
} from "@octant/client-runtime/replica-membership-client";
import { createReplicaStoreSettingsClient } from "@octant/client-runtime/replica-store-settings-client";
import type { ReplicaSyncStatusClient } from "@octant/client-runtime/replica-sync-status-client";
import {
  decodeHostAnswer,
  SHELL_SETTINGS_PATH,
  ShellSettingsReading,
  type CodeSettings,
  type ThreadTitleSettings,
} from "@octant/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArtifactMirrorSettings } from "../artifacts/ArtifactMirrorSettings";
import { useArtifactMirror } from "../artifacts/useArtifactMirror";
import type { CodeSettingsUpdate } from "../code/CodeSettingsView";
import type {
  ProviderOAuthCommand,
  ProviderOAuthCommandResult,
} from "../providers/ProviderOAuthSignIn";
import type { ProviderKeyHost } from "../providers/providerKeyHost";
import { providerSettingsViewProps } from "../providers/providerSettingsViewProps";
import { useProviderController } from "../providers/useProviderController";
import { AutomaticModelSettings } from "../settings/AutomaticModelSettings";
import { ModelEndpointSettingsView } from "../settings/ModelEndpointSettingsView";
import { SyncSettingsSection } from "../settings/SyncSettingsSection";
import type { ProviderDeviceSignInBridge } from "../shell/hostBridge";
import type { RemoteProductPort } from "./remoteProductClients";

export interface RemoteHostAutomaticModelsProps {
  readonly port: RemoteProductPort;
  readonly codeClient: Pick<CodeClient, "bootstrap" | "execute">;
  readonly providerClient: ProviderClient;
  readonly onOpenProviders: () => void;
}

/**
 * Settings › Automatic models on a browser the host's own person paired.
 * Reads Code settings, shell thread-title settings, person memory, and provider
 * accounts over the session; the host refuses any other device on these routes.
 */
export function RemoteHostAutomaticModels(props: RemoteHostAutomaticModelsProps) {
  const { port, codeClient, providerClient, onOpenProviders } = props;
  const providerController = useProviderController({ client: providerClient });
  const personMemoryClient = useMemo(() => createPersonMemoryClient(port), [port]);
  const [codeSettings, setCodeSettings] = useState<CodeSettings>();
  const [threadTitles, setThreadTitles] = useState<ThreadTitleSettings>();

  useEffect(() => {
    let active = true;
    void codeClient
      .bootstrap()
      .then((bootstrap) => {
        if (active) setCodeSettings(bootstrap.settings);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [codeClient]);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await port.fetch(new URL(SHELL_SETTINGS_PATH, port.baseUrl), {
          method: "GET",
          headers: { accept: "application/json" },
          signal: controller.signal,
        });
        if (!response.ok || controller.signal.aborted) return;
        const reading = decodeHostAnswer(ShellSettingsReading)(await response.json());
        if (!controller.signal.aborted) setThreadTitles(reading.settings.threadTitles);
      } catch {
        // Older or unavailable shell settings leave thread titles unset.
      }
    })();
    return () => controller.abort();
  }, [port]);

  const onCodeUpdate = useCallback(
    async (input: CodeSettingsUpdate): Promise<boolean> => {
      if (codeSettings === undefined) return false;
      const result = await codeClient.execute({
        kind: "update-code-settings",
        expectedVersion: codeSettings.version,
        ...input,
      });
      if (result.kind !== "settings-updated") return false;
      setCodeSettings(result.settings);
      return true;
    },
    [codeClient, codeSettings],
  );

  const onThreadTitlesChange = useCallback(
    async (nextTitles: ThreadTitleSettings): Promise<boolean> => {
      try {
        const url = new URL(SHELL_SETTINGS_PATH, port.baseUrl);
        const current = await port.fetch(url, {
          method: "GET",
          headers: { accept: "application/json" },
        });
        if (!current.ok) return false;
        const reading = decodeHostAnswer(ShellSettingsReading)(await current.json());
        const replaced = await port.fetch(url, {
          method: "POST",
          headers: { accept: "application/json", "content-type": "application/json" },
          body: JSON.stringify({
            expectedVersion: reading.version,
            settings: {
              ...reading.settings,
              threadTitles: nextTitles,
            },
          }),
        });
        if (!replaced.ok) return false;
        const body: unknown = await replaced.json();
        const saved = decodeHostAnswer(ShellSettingsReading)({
          settings: (body as { readonly settings?: unknown }).settings,
          version: (body as { readonly version?: unknown }).version,
        });
        setThreadTitles(saved.settings.threadTitles);
        return true;
      } catch {
        return false;
      }
    },
    [port],
  );

  return (
    <div className="flex min-w-0 flex-col gap-3" id="settings-remote-automatic-models">
      <AutomaticModelSettings
        codeSettings={codeSettings}
        onCodeUpdate={onCodeUpdate}
        onOpenModelEndpoints={onOpenProviders}
        onThreadTitlesChange={onThreadTitlesChange}
        personMemoryClient={personMemoryClient}
        providerSnapshot={providerController.snapshot}
        threadTitles={threadTitles}
      />
    </div>
  );
}

export interface RemoteHostSyncAndMirrorProps {
  readonly port: RemoteProductPort;
  readonly folderBrowse: Pick<FolderBrowseClient, "browse">;
  readonly syncStatus: ReplicaSyncStatusClient;
  readonly membershipClient?: ReplicaMembershipClient;
}

/**
 * Artifact sync store/membership setup and Artifact Mirror settings for a
 * browser the host's own person paired at Full. Restricted sessions mount
 * `SyncStatusReadOnly` instead.
 */
export function RemoteHostSyncAndMirror(props: RemoteHostSyncAndMirrorProps) {
  const { port, folderBrowse, syncStatus } = props;
  const storeClient = useMemo(() => createReplicaStoreSettingsClient(port), [port]);
  const fallbackMembershipClient = useMemo(() => createReplicaMembershipClient(port), [port]);
  const membershipClient = props.membershipClient ?? fallbackMembershipClient;
  const mirror = useArtifactMirror({
    serverUrl: port.baseUrl,
    windowCapability: port.windowCapability,
    fetch: port.fetch,
  });

  return (
    <div className="settings-section-stack">
      <SyncSettingsSection
        client={storeClient}
        folderBrowse={folderBrowse}
        membership={membershipClient}
        status={syncStatus}
      />
      <ArtifactMirrorSettings
        busy={mirror.busy}
        {...(mirror.message === undefined ? {} : { message: mirror.message })}
        onChangeAutoCommit={(autoCommit) => void mirror.changeAutoCommit(autoCommit)}
        onChangeDestination={(destination) => void mirror.changeDestination(destination)}
        onChooseFolderAgain={(status, folder) => void mirror.chooseFolderAgain(status, folder)}
        projects={mirror.projects}
        settings={mirror.settings}
      />
    </div>
  );
}

export interface RemoteHostModelEndpointsProps {
  readonly client: ProviderClient;
  readonly keyHost: ProviderKeyHost | undefined;
  readonly providerOAuth: (
    command: ProviderOAuthCommand,
  ) => Promise<ProviderOAuthCommandResult | undefined>;
  readonly providerDeviceSignIn?: ProviderDeviceSignInBridge["providerDeviceSignIn"];
  readonly providerCloudSessionClient?: ProviderCloudSessionClient;
}

/**
 * Configured model endpoints (including Azure AI Foundry, organization
 * gateways, and Amazon Bedrock) in paired Providers settings for a Full
 * host-person session. Starts PKCE and device-code organization sign-in
 * through host-driven routes without exposing secrets.
 */
export function RemoteHostModelEndpoints(props: RemoteHostModelEndpointsProps) {
  const controller = useProviderController({
    client: props.client,
    ...(props.keyHost === undefined ? {} : { hostBridge: props.keyHost }),
  });
  return (
    <ModelEndpointSettingsView
      {...providerSettingsViewProps(controller, props.keyHost)}
      onProviderOAuth={props.providerOAuth}
      {...(props.providerDeviceSignIn === undefined
        ? {}
        : { onProviderDeviceSignIn: props.providerDeviceSignIn })}
      {...(props.providerCloudSessionClient === undefined
        ? {}
        : { providerCloudSessionClient: props.providerCloudSessionClient })}
    />
  );
}
