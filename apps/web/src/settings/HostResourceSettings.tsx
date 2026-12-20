import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_HOST_RESOURCE_POLICY,
  type AgentRunPolicySettings,
  type HostResourceBudgetSnapshot,
  type HostResourcePolicy,
  type KeepAwakePolicy,
} from "@octant/contracts";
import { effectiveKeepAwakePolicy } from "@octant/domain/host-resource-policy";
import {
  AgentRunSettingsClientFailure,
  type AgentRunSettingsClient,
} from "@octant/client-runtime/agent-run-settings-client";
import { readHostResourceBudget } from "@octant/client-runtime/host-resource-budget-client";
import type { KeepAwakeStatus, OctantHostBridge } from "../shell/hostBridge";
import { SettingRow, SettingsSection } from "./primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantNumberStepper } from "../ui/base/OctantNumberStepper";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { OctantAlert } from "../ui/base/OctantAlert";

const REASONS: Readonly<Record<HostResourceBudgetSnapshot["reason"], string>> = {
  ready: "Capacity is available.",
  "cpu-pressure": "Waiting for CPU capacity. Other apps count toward this limit.",
  "memory-pressure": "Waiting for memory capacity. Other apps count toward this limit.",
  paused: "New managed work is paused. Running work can finish.",
  unavailable: "Load readings are incomplete. Using conservative limits.",
  recovering: "Waiting for load to stay low before starting more work.",
};

const KEEP_AWAKE_OPTIONS: ReadonlyArray<{
  readonly id: KeepAwakePolicy;
  readonly label: string;
}> = [
  { id: "on-power", label: "While on power" },
  { id: "always", label: "Always" },
  { id: "never", label: "Never" },
];

function keepAwakeStatusLine(status: KeepAwakeStatus | undefined): string {
  if (status === undefined) return "Checking sleep-prevention status…";
  if (status.state === "active") return status.summary;
  if (status.state === "unavailable") {
    return "Unavailable — this computer did not allow preventing sleep.";
  }
  if (status.reason === "disabled") {
    return "Off — this computer may sleep while agents work.";
  }
  if (status.reason === "on-battery") {
    return "Idle — on battery power.";
  }
  return "Idle — no agent work running.";
}

export function HostResourceSettings({
  client,
  focusedSetting,
  hostBridge,
  readResources,
}: {
  readonly client: AgentRunSettingsClient;
  /** Reads the resource figures; by default through the settings client's host. */
  readonly readResources?: () => Promise<HostResourceBudgetSnapshot>;
  readonly focusedSetting?: string;
  readonly hostBridge?: Pick<
    OctantHostBridge,
    "subscribeKeepAwakeStatus" | "refreshKeepAwakeStatus"
  >;
}) {
  const [settings, setSettings] = useState<AgentRunPolicySettings>();
  const [draft, setDraft] = useState<HostResourcePolicy>(DEFAULT_HOST_RESOURCE_POLICY);
  const [snapshot, setSnapshot] = useState<HostResourceBudgetSnapshot>();
  const [keepAwakeStatus, setKeepAwakeStatus] = useState<KeepAwakeStatus>();
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const subscribeKeepAwake = hostBridge?.subscribeKeepAwakeStatus;
  useEffect(() => {
    if (subscribeKeepAwake === undefined) {
      setKeepAwakeStatus(undefined);
      return;
    }
    return subscribeKeepAwake((next) => {
      if (mounted.current) setKeepAwakeStatus(next);
    });
  }, [subscribeKeepAwake]);
  const host = client.playbookHost;
  const read = useMemo(
    () => readResources ?? (host === undefined ? undefined : () => readHostResourceBudget(host)),
    [readResources, host],
  );
  const refresh = useCallback(async () => {
    try {
      const result = await read?.();
      if (mounted.current) setSnapshot(result);
    } catch {
      if (mounted.current) setSnapshot(undefined);
    }
  }, [read]);
  const load = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      const current = await client.current();
      if (!mounted.current) return;
      setSettings(current);
      setDraft(current.resourcePolicy ?? DEFAULT_HOST_RESOURCE_POLICY);
      await refresh();
    } catch {
      if (mounted.current) setError("Computer resource settings are unavailable.");
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [client, refresh]);
  useEffect(() => {
    void load();
  }, [load]);
  const save = async (
    policy: HostResourcePolicy,
    options?: { readonly preserveDraft?: boolean; readonly refreshKeepAwake?: boolean },
  ) => {
    if (settings === undefined || saving) return;
    setSaving(true);
    setError(undefined);
    try {
      const current = await client.update({
        creationPosture: settings.creationPosture === "automatic" ? "automatic" : "off",
        resourcePolicy: policy,
        expectedVersion: settings.version,
      });
      if (!mounted.current) return;
      setSettings(current);
      if (options?.preserveDraft !== true) {
        setDraft(current.resourcePolicy ?? DEFAULT_HOST_RESOURCE_POLICY);
      }
      await refresh();
      if (options?.refreshKeepAwake === true && hostBridge?.refreshKeepAwakeStatus !== undefined) {
        try {
          const nextStatus = await hostBridge.refreshKeepAwakeStatus();
          if (mounted.current) setKeepAwakeStatus(nextStatus);
        } catch {
          // Live subscription keeps updating on the desktop poll cadence.
        }
      }
    } catch (failure) {
      if (!mounted.current) return;
      if (failure instanceof AgentRunSettingsClientFailure && failure.code === "conflict") {
        await load();
        setError("Settings changed elsewhere. Review the current limits and try again.");
      } else setError("Could not save the limits. Your change has not been applied.");
    } finally {
      if (mounted.current) setSaving(false);
    }
  };
  if (settings === undefined && !loading)
    return (
      <OctantAlert tone="danger">
        {error}
        <OctantButton onClick={() => void load()}>Retry</OctantButton>
      </OctantAlert>
    );
  // While the limits load the section is drawn whole, its rows in place with
  // their controls out of sight and out of reach: nothing unsaved is shown as
  // a value. As one "Loading…" line it grew by about 930px a quarter of a
  // second after Settings opened and pushed the page's first section, and
  // every section under it, down the page.
  const savedPolicy = settings?.resourcePolicy ?? DEFAULT_HOST_RESOURCE_POLICY;
  const paused = savedPolicy.mode === "paused";
  const draftDirty =
    settings !== undefined &&
    (draft.mode !== savedPolicy.mode ||
      draft.maxCommands !== savedPolicy.maxCommands ||
      draft.maxWorkers !== savedPolicy.maxWorkers ||
      draft.maxAgents !== savedPolicy.maxAgents ||
      draft.cpuTargetPercent !== savedPolicy.cpuTargetPercent ||
      draft.memoryReservePercent !== savedPolicy.memoryReservePercent);
  const limits: ReadonlyArray<{
    readonly key:
      | "maxCommands"
      | "maxWorkers"
      | "maxAgents"
      | "cpuTargetPercent"
      | "memoryReservePercent";
    readonly label: string;
    readonly description: string;
    readonly more: string;
    readonly min: number;
    readonly max: number;
  }> = [
    {
      key: "maxCommands",
      label: "Concurrent commands",
      description: "Maximum managed command groups across all Projects.",
      more: "The shared worker budget may allow fewer.",
      min: 1,
      max: 16,
    },
    {
      key: "maxWorkers",
      label: "Total test workers",
      description: "Shared worker budget for managed commands.",
      more: "Supported Vitest versions inherit their allocation. Claude and Codex inherit conservative test-worker defaults at launch. Native CLI delegation, arbitrary child processes and tools launched outside Octant are not hard-limited by these controls, and test-worker settings only apply to supported runners that preserve the launch environment.",
      min: 1,
      max: 16,
    },
    {
      key: "maxAgents",
      label: "Agents",
      description: "Maximum Octant-managed agents across this computer.",
      more: "Per-thread limits still apply.",
      min: 1,
      max: 16,
    },
    {
      key: "cpuTargetPercent",
      label: "CPU limit for new work",
      // One line beside its field: the long sentence left "share." alone on
      // a second line.
      description: "New work starts only while CPU use is under this share.",
      more: "It applies while Automatic limits is on. Work already running is not capped.",
      min: 20,
      max: 90,
    },
    {
      key: "memoryReservePercent",
      label: "Memory reserve",
      description: "Keeps this share of available RAM free, at least 1 GiB.",
      more: "It applies where available RAM is measured. On macOS, kernel memory pressure controls admission and this share bounds the hardware estimate.",
      min: 10,
      max: 50,
    },
  ];
  // The sleep hold's state is the keep-awake row's own line. Drawn as a
  // paragraph under the card it stacked flush against the card and the note
  // under it, three cards with no gap between them.
  const keepAwakeLine =
    subscribeKeepAwake !== undefined
      ? keepAwakeStatusLine(keepAwakeStatus)
      : // No desktop app here: the host holds its own, as of the last load or Refresh.
        snapshot?.keepAwake === undefined
        ? undefined
        : keepAwakeStatusLine(snapshot.keepAwake);
  return (
    <SettingsSection
      title="Computer resources"
      description="Limit new work using this computer's hardware and load. Running work finishes; use Stop to end it."
    >
      <fieldset
        aria-busy={loading || undefined}
        aria-label="Computer resource limits"
        className="setgroup"
        data-loading={loading ? "true" : undefined}
        disabled={saving || loading}
      >
        <SettingRow
          label="Automatic limits"
          description="Adjust to CPU load and free RAM, including other apps; turn off to use your limits as set."
          scope="host"
          settingId="resource-limits"
          focused={focusedSetting === "resource-limits"}
        >
          <OctantSwitch
            label="Automatic limits"
            checked={draft.mode === "automatic"}
            onCheckedChange={(checked) =>
              setDraft({ ...draft, mode: checked ? "automatic" : "manual" })
            }
          />
        </SettingRow>
        {limits.map(({ key, label, description, more, min, max }) => (
          <SettingRow
            key={key}
            label={label}
            description={description}
            more={more}
            scope="host"
            settingId={`resource-${key}`}
            focused={focusedSetting === `resource-${key}`}
          >
            <OctantNumberStepper
              field
              label={label}
              min={min}
              max={max}
              suffix={
                key === "cpuTargetPercent" || key === "memoryReservePercent" ? "%" : undefined
              }
              value={draft[key]}
              onChange={(value) => setDraft({ ...draft, [key]: value })}
            />
          </SettingRow>
        ))}
        <SettingRow
          label="Apply limits"
          description={
            draftDirty
              ? "Unsaved changes. Saved on this computer; applies to the next launch."
              : "Saved on this computer; applies to the next launch."
          }
          scope="host"
          settingId="resource-save"
          focused={focusedSetting === "resource-save"}
        >
          {/* Each button says only its action; the row's label names what it
              acts on, and the spoken name keeps the whole phrase. */}
          <OctantButton
            aria-label="Save limits"
            variant="secondary"
            disabled={saving}
            onClick={() =>
              void save({
                ...draft,
                ...(settings?.resourcePolicy?.keepAwake === undefined
                  ? {}
                  : { keepAwake: settings.resourcePolicy.keepAwake }),
              })
            }
          >
            Save
          </OctantButton>
        </SettingRow>
        <SettingRow
          label="New work"
          description="Pause blocks new commands and agents; running ones keep going."
          scope="host"
          settingId="resource-pause"
          focused={focusedSetting === "resource-pause"}
        >
          <OctantButton
            aria-label={paused ? "Resume automatic limits" : "Pause new work"}
            variant="secondary"
            disabled={saving}
            onClick={() =>
              void save(
                {
                  ...(settings?.resourcePolicy ?? DEFAULT_HOST_RESOURCE_POLICY),
                  mode: paused ? "automatic" : "paused",
                },
                { preserveDraft: true },
              )
            }
          >
            {paused ? "Resume" : "Pause"}
          </OctantButton>
        </SettingRow>
        {/* One row: the title says what it does, its one line what it is
            doing now, and how it works waits behind More. The explanation,
            the state and More stacked to four lines beside one select. */}
        <SettingRow
          label="Keep the computer awake while agents work"
          description={
            keepAwakeLine === undefined ? (
              "Prevents idle system sleep while agents work."
            ) : (
              <span role="status">{keepAwakeLine}</span>
            )
          }
          more="It prevents idle system sleep while turns, child runs, workers, or an automation due within 5 minutes are active. Display sleep is not prevented."
          scope="host"
          settingId="resource-keepAwake"
          focused={focusedSetting === "resource-keepAwake"}
        >
          <OctantSelectField
            aria-label="Keep the computer awake while agents work"
            disabled={saving || loading}
            onValueChange={(value) => {
              if (value === "on-power" || value === "always" || value === "never") {
                void save(
                  {
                    ...(settings?.resourcePolicy ?? DEFAULT_HOST_RESOURCE_POLICY),
                    keepAwake: value,
                  },
                  { preserveDraft: true, refreshKeepAwake: true },
                );
              }
            }}
            options={KEEP_AWAKE_OPTIONS}
            value={effectiveKeepAwakePolicy(settings?.resourcePolicy)}
          />
        </SettingRow>
        {/* The readings are this row's own description, and the row sits in
            the card: under the card they read as loose lines beside a row
            with no card of its own. The figures are one line; the last
            reading and why new work waits open from More. */}
        <SettingRow
          label="Load readings"
          description={
            <span
              aria-busy={loading || undefined}
              className="host-resources__readings"
              role="status"
            >
              {loading
                ? "Reading this computer's load…"
                : snapshot === undefined
                  ? "Current load readings are unavailable."
                  : [
                      `${String(snapshot.cores)} cores`,
                      `${String(Math.round(snapshot.totalMemoryBytes / 2 ** 30))} GiB RAM`,
                      `${String(snapshot.cpuPercent)}% CPU`,
                      snapshot.availableMemoryBytes === undefined
                        ? `Memory pressure: ${snapshot.memoryPressure ?? "unknown"}`
                        : `${String(Math.round(snapshot.availableMemoryBytes / 2 ** 30))} GiB available`,
                    ].join(" · ")}
            </span>
          }
          {...(loading || snapshot === undefined
            ? {}
            : {
                more: (
                  <>
                    <p>
                      Last reading: up to {snapshot.commands} command groups, {snapshot.workers}{" "}
                      total test workers and {snapshot.agents} agents. {snapshot.activeCommands}{" "}
                      commands running; {snapshot.queuedCommands} waiting.
                    </p>
                    <p>{REASONS[snapshot.reason]}</p>
                  </>
                ),
              })}
          scope="host"
          settingId="resource-refresh"
          focused={focusedSetting === "resource-refresh"}
        >
          <OctantButton
            aria-label="Refresh load"
            variant="secondary"
            onClick={() => void refresh()}
          >
            Refresh
          </OctantButton>
        </SettingRow>
      </fieldset>
      {error === undefined ? null : <OctantAlert tone="danger">{error}</OctantAlert>}
    </SettingsSection>
  );
}
