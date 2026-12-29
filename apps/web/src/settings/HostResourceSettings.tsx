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

const LIMIT_KEYS = [
  "maxCommands",
  "maxWorkers",
  "cpuTargetPercent",
  "memoryReservePercent",
] as const;
type LimitKey = (typeof LIMIT_KEYS)[number];
/** Numbers typed and not saved yet; a limit that is as saved has none. */
type LimitEdits = Partial<Record<LimitKey, number>>;

/** The row a change was made in, which is where a failure of it is said. */
type ChangedRow = "mode" | "limits" | "new-work" | "keep-awake";

interface PolicyChange {
  readonly row: ChangedRow;
  /**
   * The policy this change makes of the newest saved one: the same values where
   * it is in place already, or nothing where it may not be made.
   */
  readonly apply: (saved: HostResourcePolicy) => HostResourcePolicy | undefined;
  /** What did not happen, said in the row when it fails. */
  readonly failed: string;
  readonly onSaved?: () => void;
}

function policyOf(settings: AgentRunPolicySettings | undefined): HostResourcePolicy {
  return settings?.resourcePolicy ?? DEFAULT_HOST_RESOURCE_POLICY;
}

function samePolicy(left: HostResourcePolicy, right: HostResourcePolicy): boolean {
  return (
    left.mode === right.mode &&
    left.keepAwake === right.keepAwake &&
    left.maxAgents === right.maxAgents &&
    LIMIT_KEYS.every((key) => left[key] === right[key])
  );
}

function withoutSaved(edits: LimitEdits, saved: HostResourcePolicy): LimitEdits {
  return Object.fromEntries(
    LIMIT_KEYS.flatMap((key) =>
      edits[key] === undefined || edits[key] === saved[key] ? [] : [[key, edits[key]]],
    ),
  );
}

function whyNotSaved(change: PolicyChange, failure: unknown): string {
  const code = failure instanceof AgentRunSettingsClientFailure ? failure.code : undefined;
  if (code === "unavailable") return `${change.failed} Octant did not answer.`;
  if (code !== "conflict") return change.failed;
  return change.row === "limits"
    ? "These settings were changed elsewhere. Your numbers are kept here; save again to use them."
    : `${change.failed} The settings were changed elsewhere and now show what is saved.`;
}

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
  const [edits, setEdits] = useState<LimitEdits>({});
  const [askedMode, setAskedMode] = useState<"automatic" | "manual">();
  const [snapshot, setSnapshot] = useState<HostResourceBudgetSnapshot>();
  const [keepAwakeStatus, setKeepAwakeStatus] = useState<KeepAwakeStatus>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [problems, setProblems] = useState<Partial<Record<ChangedRow, string>>>({});
  const [saving, setSaving] = useState<ReadonlyArray<ChangedRow>>([]);
  const [loading, setLoading] = useState(true);
  const mounted = useRef(true);
  // Changes go out one at a time, each made from what the one before it saved.
  const newest = useRef<AgentRunPolicySettings>(undefined);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const modeAsks = useRef(0);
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
  const accept = useCallback((current: AgentRunPolicySettings) => {
    newest.current = current;
    if (!mounted.current) return;
    setSettings(current);
    setEdits((typed) => withoutSaved(typed, policyOf(current)));
  }, []);
  const load = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      accept(await client.current());
      await refresh();
    } catch {
      if (mounted.current) setLoadFailed(true);
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [accept, client, refresh]);
  useEffect(() => {
    void load();
  }, [load]);
  const say = (row: ChangedRow, problem: string | undefined) => {
    if (!mounted.current) return;
    setProblems(({ [row]: _earlier, ...others }) =>
      problem === undefined ? others : { ...others, [row]: problem },
    );
  };
  const send = async (change: PolicyChange) => {
    const before = newest.current;
    if (before === undefined) return;
    const wanted = change.apply(policyOf(before));
    if (wanted === undefined || samePolicy(wanted, policyOf(before))) return;
    try {
      accept(
        await client.update({
          creationPosture: before.creationPosture === "automatic" ? "automatic" : "off",
          resourcePolicy: wanted,
          expectedVersion: before.version,
        }),
      );
    } catch (failure) {
      // What is saved now is read once and shown. Nothing is sent again by
      // itself: another window may just have paused new work.
      const now = await client.current().catch(() => undefined);
      if (now !== undefined) accept(now);
      const made = now === undefined ? undefined : change.apply(policyOf(now));
      if (made === undefined || !samePolicy(made, policyOf(now))) {
        say(change.row, whyNotSaved(change, failure));
        return;
      }
    }
    say(change.row, undefined);
    void refresh();
    change.onSaved?.();
  };
  const change = (next: PolicyChange): Promise<void> => {
    say(next.row, undefined);
    setSaving((rows) => [...rows, next.row]);
    const sent = queue.current
      .then(() => send(next))
      .finally(() => {
        if (mounted.current) {
          setSaving((rows) => rows.filter((_, index) => index !== rows.indexOf(next.row)));
        }
      });
    queue.current = sent.catch(() => undefined);
    return sent;
  };
  const changeMode = (mode: "automatic" | "manual") => {
    const ask = ++modeAsks.current;
    setAskedMode(mode);
    void change({
      row: "mode",
      // Paused work starts again with Resume alone, never with this switch.
      apply: (saved) => (saved.mode === "paused" ? undefined : { ...saved, mode }),
      failed: "Couldn't change “Automatic limits”.",
    }).finally(() => {
      if (mounted.current && ask === modeAsks.current) setAskedMode(undefined);
    });
  };
  const refreshKeepAwake = async () => {
    if (hostBridge?.refreshKeepAwakeStatus === undefined) return;
    try {
      const nextStatus = await hostBridge.refreshKeepAwakeStatus();
      if (mounted.current) setKeepAwakeStatus(nextStatus);
    } catch {
      // Live subscription keeps updating on the desktop poll cadence.
    }
  };
  if (settings === undefined && loadFailed)
    return (
      <OctantAlert onRetry={() => void load()} tone="danger">
        Computer resource settings are unavailable.
      </OctantAlert>
    );
  // While the limits load the section is drawn whole, its rows in place with
  // their controls out of sight and out of reach: nothing unsaved is shown as
  // a value. As one "Loading…" line it grew by about 930px a quarter of a
  // second after Settings opened and pushed the page's first section, and
  // every section under it, down the page.
  const savedPolicy = policyOf(settings);
  const paused = savedPolicy.mode === "paused";
  const edited = LIMIT_KEYS.some((key) => edits[key] !== undefined);
  const problemIn = (row: ChangedRow) =>
    problems[row] === undefined ? null : (
      <OctantAlert layout="row" tone="danger">
        {problems[row]}
      </OctantAlert>
    );
  const limits: ReadonlyArray<{
    readonly key: LimitKey;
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
        aria-busy={loading || saving.length > 0 || undefined}
        aria-label="Computer resource limits"
        className="setgroup"
        data-loading={loading ? "true" : undefined}
        disabled={loading}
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
            checked={paused || (askedMode ?? savedPolicy.mode) === "automatic"}
            disabled={paused}
            disabledReason="Resume new work first."
            onCheckedChange={(checked) => changeMode(checked ? "automatic" : "manual")}
          />
        </SettingRow>
        {problemIn("mode")}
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
              value={edits[key] ?? savedPolicy[key]}
              saved={edits[key] === undefined}
              onChange={(value) =>
                setEdits((typed) => withoutSaved({ ...typed, [key]: value }, savedPolicy))
              }
            />
          </SettingRow>
        ))}
        <SettingRow
          label="Apply limits"
          description={
            edited
              ? "Not saved yet; the four limits above apply to work that starts after you save."
              : "The four limits above are saved together, for work that starts after that."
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
            disabled={!edited || saving.includes("limits")}
            onClick={() =>
              void change({
                row: "limits",
                apply: (saved) => ({ ...saved, ...edits }),
                failed: "Couldn't save the limits.",
              })
            }
          >
            Save
          </OctantButton>
        </SettingRow>
        {problemIn("limits")}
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
            onClick={() =>
              void change({
                row: "new-work",
                apply: (saved) =>
                  paused
                    ? saved.mode === "paused"
                      ? { ...saved, mode: "automatic" }
                      : saved
                    : { ...saved, mode: "paused" },
                failed: paused ? "Couldn't resume new work." : "Couldn't pause new work.",
              })
            }
          >
            {paused ? "Resume" : "Pause"}
          </OctantButton>
        </SettingRow>
        {problemIn("new-work")}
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
            disabled={loading}
            onValueChange={(value) => {
              if (value === "on-power" || value === "always" || value === "never") {
                void change({
                  row: "keep-awake",
                  apply: (saved) => ({ ...saved, keepAwake: value }),
                  failed: "Couldn't change “Keep the computer awake while agents work”.",
                  onSaved: () => void refreshKeepAwake(),
                });
              }
            }}
            options={KEEP_AWAKE_OPTIONS}
            value={effectiveKeepAwakePolicy(settings?.resourcePolicy)}
          />
        </SettingRow>
        {problemIn("keep-awake")}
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
    </SettingsSection>
  );
}
