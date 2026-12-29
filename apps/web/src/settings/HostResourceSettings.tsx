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
  if (status === undefined) return "Checking whether the computer is kept awake…";
  if (status.state === "active") return status.summary;
  if (status.state === "unavailable") {
    return "This computer did not let Octant prevent sleep.";
  }
  if (status.reason === "disabled") {
    return "Off. This computer may sleep while agents work.";
  }
  if (status.reason === "on-battery") {
    return "Idle. This computer is on battery power.";
  }
  return "Idle. No agent work is running.";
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
      <OctantAlert onRetry={() => void load()} tone="danger">
        {error}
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
      draft.cpuTargetPercent !== savedPolicy.cpuTargetPercent ||
      draft.memoryReservePercent !== savedPolicy.memoryReservePercent);
  const limits: ReadonlyArray<{
    readonly key: "maxCommands" | "maxWorkers" | "cpuTargetPercent" | "memoryReservePercent";
    readonly label: string;
    readonly description: string;
    readonly more: string;
    readonly min: number;
    readonly max: number;
  }> = [
    {
      key: "maxCommands",
      label: "Concurrent commands",
      description: "How many commands Octant itself runs at once, across every Project.",
      more: "Total test workers may allow fewer. Commands that Claude Code, Codex and other providers run themselves, and those in a terminal, are not counted. On Windows, neither are commands from Octant's own agent.",
      min: 1,
      max: 16,
    },
    {
      key: "maxWorkers",
      label: "Total test workers",
      description: "How many test workers run at once, shared by all those commands.",
      more: "Vitest and CMake keep to it in commands Octant runs. Claude Code and Codex are told a share of it when they start. Other test tools, terminals and programs started outside Octant are not held to it. On Windows, neither are commands from Octant's own agent.",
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
      more: "It applies while Automatic limits is on, where available RAM is measured. On a Mac this share of all memory is set aside, and new work waits while macOS says that memory is low.",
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
          description={
            paused
              ? "New work is paused, and Resume starts it again with Automatic limits on."
              : "Starts less work while the computer is busy; off, your limits apply as set."
          }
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
              saved={!draftDirty}
              onChange={(value) => setDraft({ ...draft, [key]: value })}
            />
          </SettingRow>
        ))}
        <SettingRow
          label="Apply limits"
          description={
            draftDirty
              ? "Not saved yet. Limits apply to work that starts after you save."
              : "Limits apply to work that starts after you save them."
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
            disabled={saving || !draftDirty}
            onClick={() =>
              void save({
                ...draft,
                // Set on Limits; this form neither shows nor changes it.
                maxAgents: savedPolicy.maxAgents,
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
              "The screen can still turn off."
            ) : (
              <span role="status">{keepAwakeLine}</span>
            )
          }
          more={`Work means running threads and agents, and an automation that starts within 5 minutes.${keepAwakeLine === undefined ? "" : " The screen can still turn off."}`}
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
                      Last reading: up to {snapshot.commands} commands, {snapshot.workers} total
                      test workers and {snapshot.agents} agents. {snapshot.activeCommands} commands
                      running; {snapshot.queuedCommands} waiting.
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
