import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { FolderBrowseClient } from "@octant/client-runtime/folder-browse-client";
import { createPersonMemoryClient } from "@octant/client-runtime/person-memory-client";
import type { ProviderClient } from "@octant/client-runtime/provider-client";
import {
  createReplicaMembershipClient,
  type ReplicaMembershipClient,
} from "@octant/client-runtime/replica-membership-client";
import { createReplicaStoreSettingsClient } from "@octant/client-runtime/replica-store-settings-client";
import type { ReplicaSyncStatusClient } from "@octant/client-runtime/replica-sync-status-client";
import { LOCAL_HOST_ID, type CheckoutSettings, type SettingsSettingId } from "@octant/contracts";
import { createNativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import { createAgentRunSettingsClient } from "@octant/client-runtime/agent-run-settings-client";
import { createReviewFlowsClient } from "@octant/client-runtime/review-flows-client";
import { OrchestrationRolesAndFlows } from "../reviewFlows/OrchestrationRolesAndFlows";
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
import type { CheckoutSettingsUpdate } from "../checkout/CheckoutSettingsView";
import { useProviderController } from "../providers/useProviderController";
import { AutomaticModelSettings } from "../settings/AutomaticModelSettings";
import { SyncSettingsSection } from "../settings/SyncSettingsSection";
import type { RemoteProductPort } from "./remoteProductClients";

interface RemoteSettingsProps {
  readonly port: RemoteProductPort;
  readonly focusedSetting?: SettingsSettingId | undefined;
}

export function SettingsProblem({ state }: { readonly state: RemoteShellSettingsState }) {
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
  props: RemoteSettingsProps & {
    /**
     * That computer's settings where the page around this reads them too, so a
     * change made there is one this knows of. That page says what goes wrong.
     */
    readonly reading?: RemoteShellSettingsState;
  } & (
      | { readonly section: "threads" | "providers" }
      | { readonly section: "compaction"; readonly controller: ProviderController }
    ),
) {
  const own = useRemoteShellSettings(props.reading === undefined ? props.port : undefined);
  const state = props.reading ?? own;
  const shared = { focusedSetting: props.focusedSetting, onSettingsChange: state.update };
  return (
    <>
      {props.reading?.error === undefined ? <SettingsProblem state={state} /> : null}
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

interface RemoteRolesProps extends RemoteSettingsProps {
  readonly onOpenProviders: () => void;
}

interface RemoteModelsProps extends RemoteRolesProps {
  readonly onOpenModelEndpoints: () => void;
  readonly checkoutThreadClient: Pick<CheckoutThreadClient, "bootstrap" | "execute">;
}

/** The paired browser's Orchestration: this computer's roles, flows, agents and stalled turns. */
export function RemoteHostOrchestration(
  props: RemoteRolesProps & { readonly providerClient: ProviderClient },
) {
  const controller = useProviderController({ client: props.providerClient, hostBridge: null });
  return <RemoteOrchestrationSettings {...props} providerController={controller} />;
}

/** The paired browser's Navigator & background tasks. */
export function RemoteHostAutomaticModels(
  props: RemoteModelsProps & { readonly providerClient: ProviderClient },
) {
  const controller = useProviderController({ client: props.providerClient, hostBridge: null });
  return <RemoteNavigatorSettings {...props} providerController={controller} />;
}

/**
 * Model roles, review flows, agents and stalled turns on the selected
 * computer. Coordinators, playbooks and the other waits are left out: each is
 * set on the computer it runs on.
 */
export function RemoteOrchestrationSettings(
  props: RemoteRolesProps & { readonly providerController: ProviderController },
) {
  const { port, providerController, focusedSetting } = props;
  const shell = useRemoteShellSettings(port);
  const routing = useMemo(() => createNativeHarnessClient(port), [port]);
  // That computer's flows, through its own route, under the rule its model
  // roles follow: its person at Full access reads and changes them.
  const reviewFlows = useMemo(() => createReviewFlowsClient(port), [port]);
  const agents = useMemo(() => {
    // Playbook settings require additional routes on the host.
    const { current, update } = createAgentRunSettingsClient(port);
    return { current, update };
  }, [port]);

  return (
    <div className="settings-section-stack" id="settings-remote-orchestration">
      {/* The routing table is evaluated by the selected computer, where its own endpoints are local. */}
      <OrchestrationRolesAndFlows
        agentRunSettingsClient={agents}
        focusedSetting={focusedSetting}
        groups={modelRolePickerGroups(providerController)}
        hostId={LOCAL_HOST_ID}
        onOpenProviders={props.onOpenProviders}
        onVerifyTools={providerController.verifyModelTools}
        providers={modelRoleProviderOptions(providerController)}
        reviewFlowsClient={reviewFlows}
        routingClient={routing}
      />
      <SettingsProblem state={shell} />
      {shell.settings === undefined ? null : (
        <div inert={shell.busy} aria-busy={shell.busy}>
          <StalledTurnSettings
            focusedSetting={focusedSetting}
            onSettingsChange={shell.update}
            settings={shell.settings}
          />
        </div>
      )}
    </div>
  );
}

/** Navigator's model and the automatic model calls on the selected computer. */
export function RemoteNavigatorSettings(
  props: RemoteModelsProps & { readonly providerController: ProviderController },
) {
  const { port, checkoutThreadClient, providerController, focusedSetting } = props;
  const shell = useRemoteShellSettings(port);
  const personMemoryClient = useMemo(() => createPersonMemoryClient(port), [port]);
  const [checkoutSettings, setCheckoutSettings] = useState<CheckoutSettings>();

  useEffect(() => {
    let active = true;
    void checkoutThreadClient
      .bootstrap()
      .then((bootstrap) => {
        if (active) setCheckoutSettings(bootstrap.settings);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [checkoutThreadClient]);

  const onCodeUpdate = useCallback(
    async (input: CheckoutSettingsUpdate): Promise<boolean> => {
      if (checkoutSettings === undefined) return false;
      // The host drops the editor when an update leaves it out.
      const { externalEditor = checkoutSettings.externalEditor, ...change } = input;
      const result = await checkoutThreadClient.execute({
        kind: THREAD_COMMAND.checkout.updateSettings,
        expectedVersion: checkoutSettings.version,
        ...change,
        ...(externalEditor == null ? {} : { externalEditor }),
      });
      if (result.kind !== "settings-updated") return false;
      setCheckoutSettings(result.settings);
      return true;
    },
    [checkoutThreadClient, checkoutSettings],
  );

  return (
    <div className="settings-section-stack" id="settings-remote-automatic-models">
      <SettingsProblem state={shell} />
      {shell.settings === undefined ? null : (
        <div inert={shell.busy} aria-busy={shell.busy}>
          <NavigatorAssistantSettingsView
            focusedSetting={focusedSetting}
            onOpenProviders={props.onOpenProviders}
            onSettingsChange={shell.update}
            providerSnapshot={providerController.snapshot}
            settings={shell.settings.navigatorAssistant}
          />
        </div>
      )}
      <AutomaticModelSettings
        checkoutSettings={checkoutSettings}
        focusedSetting={focusedSetting}
        onCodeUpdate={onCodeUpdate}
        onOpenModelEndpoints={props.onOpenModelEndpoints}
        {...(shell.settings === undefined
          ? {}
          : { onThreadTitlesChange: (threadTitles) => shell.update({ threadTitles }) })}
        personMemoryClient={personMemoryClient}
        providerSnapshot={providerController.snapshot}
        threadTitles={shell.settings?.threadTitles}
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
