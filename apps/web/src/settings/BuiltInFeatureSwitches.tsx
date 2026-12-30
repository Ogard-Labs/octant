import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { BundledFeatureSwitchState, ExtensionSnapshot } from "@octant/contracts/extension-rpc";
import {
  BOARD_EXTENSION_ID,
  BUNDLED_BOAT_CLOUD_MACHINE_EXTENSION_ID,
  BUNDLED_PULL_REQUEST_GUIDE_WRITER_EXTENSION_ID,
  GITHUB_EXTENSION_ID,
  GITLAB_EXTENSION_ID,
  GIT_BRANCH_SHIP_TARGET_EXTENSION_ID,
  SECOND_MODEL_PULL_REQUEST_REVIEWER_EXTENSION_ID,
  ZEN_EXTENSION_ID,
} from "@octant/plugin-host/first-party-plugins";
import { useCallback, useEffect, useState } from "react";
import { readSharedExtensionSnapshot } from "../shell/firstPartyPluginsEffective";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { SettingRow, SettingsSection } from "./primitives";
import { settingId } from "./registry";

const COMMAND_VERSION = 1 as never;

interface SwitchEntry {
  readonly desired: boolean;
  readonly stateVersion: number;
}

function readSwitchMap(snapshot: ExtensionSnapshot): ReadonlyMap<string, SwitchEntry> {
  const map = new Map<string, SwitchEntry>();
  for (const item of snapshot.bundledFeatureSwitches ?? []) {
    map.set(String(item.extensionId), {
      desired: item.desired,
      stateVersion: Number(item.stateVersion),
    });
  }
  // Fallback for older test fixtures that still carry bundled packages in `snapshot.packages`.
  for (const pkg of snapshot.packages) {
    if (pkg.source.kind !== "bundled") continue;
    const id = String(pkg.extensionId);
    if (map.has(id)) continue;
    map.set(id, {
      desired: pkg.activation.pluginDesired,
      stateVersion: Number(pkg.stateVersion),
    });
  }
  return map;
}

function useBuiltInFeatureSwitches(client: ExtensionClient | undefined) {
  const [switches, setSwitches] = useState<ReadonlyMap<string, SwitchEntry>>(() => new Map());
  const [busyId, setBusyId] = useState<string>();
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    if (client === undefined) return;
    let active = true;
    void readSharedExtensionSnapshot(client)
      .then((snapshot) => {
        if (active) setSwitches(readSwitchMap(snapshot));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [client]);

  const toggle = useCallback(
    async (extensionId: string, desired: boolean) => {
      if (client === undefined) return;
      setBusyId(extensionId);
      setProblem(undefined);
      try {
        let current = switches.get(extensionId);
        if (current === undefined) {
          const fresh = readSwitchMap(await client.snapshot());
          setSwitches(fresh);
          current = fresh.get(extensionId);
        }
        const expectedStateVersion = (current?.stateVersion ?? 0) as never;
        const result = await client.execute({
          kind: "set-plugin-desired",
          commandVersion: COMMAND_VERSION,
          extensionId: extensionId as never,
          expectedStateVersion,
          desired,
        });
        if (result.kind === "extension-state-updated") {
          setSwitches(readSwitchMap(result.snapshot));
        } else if (result.kind === "extension-command-failed") {
          setProblem(result.failure.message);
        }
      } catch {
        setProblem("The setting could not be updated. Try again.");
      } finally {
        setBusyId(undefined);
      }
    },
    [client, switches],
  );

  const stateOf = (extensionId: string): { readonly checked: boolean; readonly busy: boolean } => ({
    checked: switches.get(extensionId)?.desired ?? true,
    busy: busyId === extensionId,
  });

  return { stateOf, toggle, problem };
}

interface BuiltInFeatureDescriptor {
  readonly extensionId: string;
  readonly settingId: string;
  readonly label: string;
  readonly description: string;
  readonly more?: string;
}

const INTEGRATION_FEATURES: ReadonlyArray<BuiltInFeatureDescriptor> = [
  {
    extensionId: GITHUB_EXTENSION_ID,
    settingId: "feature-github",
    label: "GitHub",
    description: "Shows your repositories, pull requests and issues. Connect your account below.",
    more: "Turning this off hides GitHub and its account below. Your saved data is kept.",
  },
  {
    extensionId: GITLAB_EXTENSION_ID,
    settingId: "feature-gitlab",
    label: "GitLab",
    description: "Shows your repositories and merge requests. The account is set up below.",
    more: "Turning this off hides GitLab and its account below. Your saved data is kept.",
  },
  {
    extensionId: GIT_BRANCH_SHIP_TARGET_EXTENSION_ID,
    settingId: "feature-git-branch-delivery",
    label: "Git branch delivery",
    description: "Lets you deliver a change by pushing its branch, without a pull request.",
  },
  {
    extensionId: SECOND_MODEL_PULL_REQUEST_REVIEWER_EXTENSION_ID,
    settingId: "feature-pr-reviewer",
    label: "Second-model pull-request reviewer",
    description: "Lets another model review a pull request as well.",
  },
  {
    extensionId: BUNDLED_PULL_REQUEST_GUIDE_WRITER_EXTENSION_ID,
    settingId: "feature-pr-guide",
    label: "Pull-request review guide",
    description: "Writes a guide that takes you through a pull request step by step.",
  },
];

const WORKSPACE_FEATURES: ReadonlyArray<BuiltInFeatureDescriptor> = [
  {
    extensionId: BOARD_EXTENSION_ID,
    settingId: "feature-board",
    label: "Thread board",
    description: "Shows your threads as cards on a board.",
    more: "Turning this off hides the Board view while keeping your threads.",
  },
  {
    extensionId: ZEN_EXTENSION_ID,
    settingId: "feature-zen",
    label: "Zen workspace",
    description: "Shows several threads side by side on one full screen.",
  },
];

const BOAT_CLOUD_MACHINE_FEATURE: BuiltInFeatureDescriptor = {
  extensionId: BUNDLED_BOAT_CLOUD_MACHINE_EXTENSION_ID,
  settingId: "feature-boat-cloud-machine",
  label: "Boat.dev cloud machines",
  description: "Lets Octant create and start Boat.dev computers for server Projects.",
};

function FeatureSwitchRow(props: {
  readonly feature: BuiltInFeatureDescriptor;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly focused: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <SettingRow
      description={props.feature.description}
      focused={props.focused}
      label={props.feature.label}
      {...(props.feature.more === undefined ? {} : { more: props.feature.more })}
      scope="host"
      settingId={props.feature.settingId}
    >
      <OctantSwitch
        checked={props.checked}
        disabled={props.disabled}
        label={props.feature.label}
        onCheckedChange={props.onCheckedChange}
      />
    </SettingRow>
  );
}

/**
 * Plain Settings toggles for Octant's switchable built-in integrations
 * (GitHub, GitLab, Git branch delivery, PR reviewer, and PR review guide).
 * Turning a feature off hides its panels while keeping this switch visible so
 * it can be turned back on anytime.
 */
export function BuiltInIntegrationsSection(props: {
  readonly client: ExtensionClient | undefined;
  readonly focusedSetting: string | undefined;
  /** Opens Settings › Connectors, where an agent gets the same services' tools. */
  readonly onOpenConnectors?: () => void;
}) {
  const { stateOf, toggle, problem } = useBuiltInFeatureSwitches(props.client);
  return (
    <SettingsSection
      {...(props.onOpenConnectors === undefined
        ? {}
        : {
            actions: (
              <OctantButton
                onClick={props.onOpenConnectors}
                size="sm"
                type="button"
                variant="ghost"
              >
                Open Connectors
              </OctantButton>
            ),
          })}
      description="Which parts Octant shows you. A switch connects no account. To give agents tools for GitHub or Linear, use Connectors."
      title="Built-in integrations"
    >
      <div className="setgroup">
        {INTEGRATION_FEATURES.map((feature) => {
          const state = stateOf(feature.extensionId);
          return (
            <FeatureSwitchRow
              checked={state.checked}
              disabled={props.client === undefined || state.busy}
              feature={feature}
              focused={props.focusedSetting === settingId(feature.settingId)}
              key={feature.extensionId}
              onCheckedChange={(checked) => void toggle(feature.extensionId, checked)}
            />
          );
        })}
      </div>
      {problem === undefined ? null : (
        <p className="oct-row-detail" role="status">
          {problem}
        </p>
      )}
    </SettingsSection>
  );
}

/** Plain Settings toggles for Octant's switchable workspace views (Thread board, Zen). */
export function BuiltInWorkspacesSection(props: {
  readonly client: ExtensionClient | undefined;
  readonly focusedSetting: string | undefined;
}) {
  const { stateOf, toggle, problem } = useBuiltInFeatureSwitches(props.client);
  return (
    <SettingsSection title="Built-in workspaces">
      <div className="setgroup">
        {WORKSPACE_FEATURES.map((feature) => {
          const state = stateOf(feature.extensionId);
          return (
            <FeatureSwitchRow
              checked={state.checked}
              disabled={props.client === undefined || state.busy}
              feature={feature}
              focused={props.focusedSetting === settingId(feature.settingId)}
              key={feature.extensionId}
              onCheckedChange={(checked) => void toggle(feature.extensionId, checked)}
            />
          );
        })}
      </div>
      {problem === undefined ? null : (
        <p className="oct-row-detail" role="status">
          {problem}
        </p>
      )}
    </SettingsSection>
  );
}

/** Plain Settings toggle for Boat.dev cloud machines under Settings › Experimental. */
export function BuiltInBoatCloudMachineRow(props: {
  readonly client: ExtensionClient | undefined;
  readonly focusedSetting: string | undefined;
}) {
  const { stateOf, toggle } = useBuiltInFeatureSwitches(props.client);
  const state = stateOf(BOAT_CLOUD_MACHINE_FEATURE.extensionId);
  return (
    <FeatureSwitchRow
      checked={state.checked}
      disabled={props.client === undefined || state.busy}
      feature={BOAT_CLOUD_MACHINE_FEATURE}
      focused={props.focusedSetting === settingId(BOAT_CLOUD_MACHINE_FEATURE.settingId)}
      onCheckedChange={(checked) => void toggle(BOAT_CLOUD_MACHINE_FEATURE.extensionId, checked)}
    />
  );
}

export type { BundledFeatureSwitchState };
