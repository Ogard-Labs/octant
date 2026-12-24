import type { CodeClient } from "@octant/client-runtime/code-client";
import type { FolderBrowseClient } from "@octant/client-runtime/folder-browse-client";
import { createPersonMemoryClient } from "@octant/client-runtime/person-memory-client";
import type { ProviderClient } from "@octant/client-runtime/provider-client";
import {
  createReplicaMembershipClient,
  type ReplicaMembershipClient,
} from "@octant/client-runtime/replica-membership-client";
import { createReplicaStoreSettingsClient } from "@octant/client-runtime/replica-store-settings-client";
import type { ReplicaSyncStatusClient } from "@octant/client-runtime/replica-sync-status-client";
import { LOCAL_HOST_ID, type CodeSettings, type SettingsSettingId } from "@octant/contracts";
import { createNativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import { createAgentRunSettingsClient } from "@octant/client-runtime/agent-run-settings-client";
import { AgentRunSettingsPanel } from "../agents/AgentRunSettingsPanel";
import { NativeHarnessRoutingPanel } from "../harness/NativeHarnessRoutingPanel";
import { modelRolePickerGroups, modelRoleProviderOptions } from "../harness/modelRoleOptions";
import { NavigatorAssistantSettingsView } from "../settings/NavigatorAssistantSettingsView";
import { OctantButton } from "../ui/base/OctantButton";
import { SettingsState } from "../settings/primitives";
import { useRemoteShellSettings, type RemoteShellSettingsState } from "./useRemoteShellSettings";
import { ProviderRuntimeSettings } from "../settings/ComputerPreferences";
import { CompactionSettings } from "../settings/CompactionSettings";
import { StalledTurnSettings } from "../settings/StalledTurnSettings";
import { SettledThreadSettings } from "../settings/ThreadsSettings";
import type { ProviderController } from "../providers/useProviderController";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArtifactMirrorSettings } from "../artifacts/ArtifactMirrorSettings";
import { useArtifactMirror } from "../artifacts/useArtifactMirror";
import type { CodeSettingsUpdate } from "../code/CodeSettingsView";
import { useProviderController } from "../providers/useProviderController";
import { AutomaticModelSettings } from "../settings/AutomaticModelSettings";
import { SyncSettingsSection } from "../settings/SyncSettingsSection";
import type { RemoteProductPort } from "./remoteProductClients";

interface RemoteSettingsProps {
  readonly port: RemoteProductPort;
  readonly focusedSetting?: SettingsSettingId | undefined;
}

function SettingsProblem({ state }: { readonly state: RemoteShellSettingsState }) {
  if (state.error !== undefined)
    return (
      <SettingsState kind="error">
        {state.error}{" "}
        <OctantButton size="sm" variant="secondary" type="button" onClick={state.retry}>
          Reload settings
        </OctantButton>
      </SettingsState>
    );
  return state.settings === undefined ? (
    <SettingsState kind="loading">Reading settings…</SettingsState>
  ) : null;
}

export function RemoteComputerPreferences(
  props: RemoteSettingsProps &
    (
      | { readonly section: "threads" | "providers" }
      | { readonly section: "compaction"; readonly controller: ProviderController }
    ),
) {
  const state = useRemoteShellSettings(props.port);
  const shared = { focusedSetting: props.focusedSetting, onSettingsChange: state.update };
  return (
    <>
      <SettingsProblem state={state} />
      {state.settings === undefined ? null : (
        <div className="settings-section-stack" inert={state.busy} aria-busy={state.busy}>
          {props.section === "threads" ? (
            <SettledThreadSettings {...shared} settings={state.settings} />
          ) : props.section === "compaction" ? (
            <CompactionSettings
              {...shared}
              settings={state.settings}
              extensionClient={undefined}
              instances={props.controller.instances}
              observedByInstance={props.controller.observedByInstance}
            />
          ) : (
            <ProviderRuntimeSettings {...shared} settings={state.settings} />
          )}
        </div>
      )}
    </>
  );
}

interface RemoteModelsProps extends RemoteSettingsProps {
  readonly codeClient: Pick<CodeClient, "bootstrap" | "execute">;
  readonly onOpenProviders: () => void;
}

export function RemoteHostAutomaticModels(
  props: RemoteModelsProps & { readonly providerClient: ProviderClient },
) {
  const controller = useProviderController({ client: props.providerClient, hostBridge: null });
  return <RemoteHarnessSettings {...props} providerController={controller} withAgents />;
}

/** The part of Agents & coordinators a paired computer takes changes for. */
export function RemoteAgentSettings(props: RemoteSettingsProps) {
  const shell = useRemoteShellSettings(props.port);
  return (
    <div className="settings-section-stack" id="settings-remote-agents">
      <SettingsProblem state={shell} />
      <AgentAndStalledTurnSettings {...props} shell={shell} />
    </div>
  );
}

function AgentAndStalledTurnSettings(
  props: RemoteSettingsProps & { readonly shell: RemoteShellSettingsState },
) {
  const { port, focusedSetting, shell } = props;
  const agents = useMemo(() => {
    // Playbook settings require additional routes on the host.
    const { current, update } = createAgentRunSettingsClient(port);
    return { current, update };
  }, [port]);
  return (
    <>
      <AgentRunSettingsPanel
        client={agents}
        focused={focusedSetting === "subagent-creation-posture"}
      />
      {shell.settings === undefined ? null : (
        <div inert={shell.busy} aria-busy={shell.busy}>
          <StalledTurnSettings
            focusedSetting={focusedSetting}
            onSettingsChange={shell.update}
            settings={shell.settings}
          />
        </div>
      )}
    </>
  );
}

export function RemoteHarnessSettings(
  props: RemoteModelsProps & {
    readonly providerController: ProviderController;
    /**
     * The paired browser has no Agents & coordinators tab, so its models tab
     * ends with those rows. They share one reading of the settings: a second
     * would hold an older version after the first save.
     */
    readonly withAgents?: boolean;
  },
) {
  const { port, codeClient, providerController, onOpenProviders, focusedSetting } = props;
  const shell = useRemoteShellSettings(port);
  const routing = useMemo(() => createNativeHarnessClient(port), [port]);
  const personMemoryClient = useMemo(() => createPersonMemoryClient(port), [port]);
  const [codeSettings, setCodeSettings] = useState<CodeSettings>();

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

  return (
    <div className="settings-section-stack" id="settings-remote-automatic-models">
      {/* The routing table is evaluated by the selected computer, where its own endpoints are local. */}
      <NativeHarnessRoutingPanel
        client={routing}
        hostId={LOCAL_HOST_ID}
        groups={modelRolePickerGroups(providerController)}
        providers={modelRoleProviderOptions(providerController)}
        onOpenModelEndpoints={onOpenProviders}
        onVerifyTools={providerController.verifyModelTools}
        focused={focusedSetting === "model-roles"}
      />
      <SettingsProblem state={shell} />
      {shell.settings === undefined ? null : (
        <div inert={shell.busy} aria-busy={shell.busy}>
          <NavigatorAssistantSettingsView
            focusedSetting={focusedSetting}
            onOpenProviders={onOpenProviders}
            onSettingsChange={shell.update}
            providerSnapshot={providerController.snapshot}
            settings={shell.settings.navigatorAssistant}
          />
        </div>
      )}
      <AutomaticModelSettings
        codeSettings={codeSettings}
        focusedSetting={focusedSetting}
        onCodeUpdate={onCodeUpdate}
        onOpenModelEndpoints={onOpenProviders}
        {...(shell.settings === undefined
          ? {}
          : { onThreadTitlesChange: (threadTitles) => shell.update({ threadTitles }) })}
        personMemoryClient={personMemoryClient}
        providerSnapshot={providerController.snapshot}
        threadTitles={shell.settings?.threadTitles}
      />
      {props.withAgents === true ? (
        <AgentAndStalledTurnSettings focusedSetting={focusedSetting} port={port} shell={shell} />
      ) : null}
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
