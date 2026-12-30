import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MAX_AGENT_RUN_CONCURRENCY,
  DEFAULT_AGENT_RUN_PROVIDER_SLOT_WAIT_MINUTES,
  DEFAULT_AGENT_RUN_WORKING_TIME_MINUTES,
  MAX_AGENT_RUN_PROVIDER_SLOT_WAIT_MINUTES,
  MAX_AGENT_RUN_WORKING_TIME_MINUTES,
  effectiveAgentRunConcurrency,
  type AgentRunConcurrency,
  type AgentRunPolicySettings,
  type AgentRunSelectableCreationPosture,
} from "@octant/contracts";
import {
  AgentRunSettingsClientFailure,
  type AgentRunSettingsClient,
} from "@octant/client-runtime/agent-run-settings-client";
import { createPlaybookClient, type PlaybookClient } from "@octant/client-runtime/playbook-client";
import type { PlaybookLimits, PlaybookLimitsView } from "@octant/contracts/playbook";
import { SettingRow, SettingsSection, SettingsSkeletonRows } from "../settings/primitives";
import { OctantNumberStepper } from "../ui/base/OctantNumberStepper";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import "./agent-hierarchy.css";
import { OctantAlert } from "../ui/base/OctantAlert";

// The description says what the choice does, not what it was meant to do.
// Helper agents start only when the thread's agent delegates part of its work,
// so Off is the only way to hold them back; there is no manual start to fall
// back on.
const DESCRIPTION: Readonly<Record<AgentRunSelectableCreationPosture, string>> = {
  automatic: "A thread can hand work to agents, which never get more access than the thread has.",
  off: "A thread does all the work itself. Agents it has already started stay visible.",
};

// Until a person has set the switch, a thread with Strict on keeps the limit.
const STRICT_KEEPS_LIMIT =
  "With Strict on, the row above still counts until you turn this off and on again.";
const SILENT_PROVIDER =
  "If its provider stops answering, the agent keeps its place until you cancel it.";

/**
 * Settings › Orchestration › Agents: whether the thread's agent may
 * start helper agents, as the server-authoritative Off / Automatic posture. Reads
 * and writes go straight through `AgentRunSettingsClient`; there is no local
 * override or cache that could drift from the server's own event-sourced
 * state.
 */
export function AgentRunSettingsPanel(props: {
  readonly client: AgentRunSettingsClient;
  /** A search result or link named this setting: land on its control. */
  readonly focused?: boolean;
  /**
   * Told whether threads may start agents, once that is read and whenever it
   * changes, for a section beside this one that depends on it.
   */
  readonly onCreationPostureChange?: (posture: AgentRunSelectableCreationPosture) => void;
}) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [settings, setSettings] = useState<AgentRunPolicySettings>();
  const [message, setMessage] = useState<string>();
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setStatus((current) => (current === "ready" ? current : "loading"));
    try {
      const current = await props.client.current();
      setSettings(current);
      setStatus("ready");
    } catch (error) {
      setMessage(
        error instanceof AgentRunSettingsClientFailure
          ? error.message
          : "Agent settings are unavailable.",
      );
      setStatus("error");
    }
  }, [props.client]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = useCallback(
    async (change: {
      readonly creationPosture: AgentRunSelectableCreationPosture;
      readonly workingTimeLimitMinutes?: number;
      readonly noWorkingTimeLimitAtFullAccess?: boolean;
      readonly providerSlotWaitMinutes?: number;
      readonly concurrency?: AgentRunConcurrency;
    }) => {
      if (settings === undefined || saving) return;
      setSaving(true);
      setMessage(undefined);
      try {
        const updated = await props.client.update({
          ...change,
          expectedVersion: settings.version,
        });
        setSettings(updated);
      } catch (error) {
        if (error instanceof AgentRunSettingsClientFailure && error.code === "conflict") {
          setMessage("Agent settings changed elsewhere. Reloaded the current settings.");
          await load();
        } else {
          setMessage(
            error instanceof AgentRunSettingsClientFailure
              ? error.message
              : "Saving agent settings failed.",
          );
        }
      } finally {
        setSaving(false);
      }
    },
    [props.client, settings, saving, load],
  );
  // The host reads a stored Ask as Off, so anything but Automatic is Off.
  const posture: AgentRunSelectableCreationPosture =
    settings?.creationPosture === "automatic" ? "automatic" : "off";
  const choose = useCallback(
    (next: AgentRunSelectableCreationPosture) => save({ creationPosture: next }),
    [save],
  );
  const setLimit = useCallback(
    (key: keyof AgentRunConcurrency, value: number) => {
      if (settings === undefined) return;
      const current = effectiveAgentRunConcurrency(settings);
      if (current[key] === value) return;
      void save({ creationPosture: posture, concurrency: { ...current, [key]: value } });
    },
    [posture, save, settings],
  );

  const loaded = settings !== undefined;
  const onCreationPostureChange = props.onCreationPostureChange;
  useEffect(() => {
    if (loaded) onCreationPostureChange?.(posture);
  }, [loaded, posture, onCreationPostureChange]);

  // The heading stands from the first frame, over the loading rows and over a
  // failure, so the page keeps its shape and a failure says what failed.
  if (status !== "ready") {
    return (
      <section aria-label="Agents" className="agent-run-settings-panel">
        <SettingsSection title="Agents">
          {status === "loading" ? (
            <SettingsSkeletonRows label="Loading agent settings…" rows={6} />
          ) : (
            <OctantAlert tone="danger">{message ?? "Agent settings are unavailable."}</OctantAlert>
          )}
        </SettingsSection>
      </section>
    );
  }

  const on = posture === "automatic";
  const limits = effectiveAgentRunConcurrency(settings ?? {});

  return (
    <section aria-label="Agents" className="agent-run-settings-panel">
      <SettingsSection
        description="A thread starts an agent to do part of its work and report back."
        title="Agents"
      >
        <div className="setgroup">
          <SettingRow
            description={DESCRIPTION[on ? "automatic" : "off"]}
            label="Let threads start agents"
            focused={props.focused === true}
            scope="app"
            settingId="subagent-creation-posture"
          >
            <OctantSwitch
              checked={on}
              disabled={saving}
              label="Let threads start agents"
              onCheckedChange={(checked) => void choose(checked ? "automatic" : "off")}
            />
          </SettingRow>
          <SettingRow
            description="How many agents one thread may have working at the same time."
            more="An agent waiting for room or for another agent does not count. One waiting for your answer does. Agents at once under Limits caps this too."
            label="At once in one thread"
            scope="app"
            settingId="subagent-concurrency-per-thread"
          >
            <OctantNumberStepper
              field
              label="At once in one thread"
              max={MAX_AGENT_RUN_CONCURRENCY}
              min={1}
              onChange={(value) => setLimit("perThread", value)}
              saved={!saving}
              value={limits.perThread}
            />
          </SettingRow>
          <SettingRow
            description="Agents at once under Limits counts too, and the lower number applies."
            label="At once across Octant"
            scope="app"
            settingId="subagent-concurrency-on-host"
          >
            <OctantNumberStepper
              field
              label="At once across Octant"
              max={MAX_AGENT_RUN_CONCURRENCY}
              min={1}
              onChange={(value) => setLimit("onHost", value)}
              saved={!saving}
              value={limits.onHost}
            />
          </SettingRow>
          <SettingRow
            label="Working time per attempt"
            atDefault={
              (settings?.workingTimeLimitMinutes ?? DEFAULT_AGENT_RUN_WORKING_TIME_MINUTES) ===
              DEFAULT_AGENT_RUN_WORKING_TIME_MINUTES
            }
            defaultValue={`${String(DEFAULT_AGENT_RUN_WORKING_TIME_MINUTES)} min`}
            description="Stops an agent after this long on one try, unless the row below lifts it."
            more="Time spent waiting for you does not count. A change applies from the next try."
            scope="app"
            settingId="subagent-working-minutes"
          >
            <OctantNumberStepper
              field
              label="Working time per attempt, in minutes"
              suffix="min"
              min={1}
              max={MAX_AGENT_RUN_WORKING_TIME_MINUTES}
              saved={!saving}
              value={settings?.workingTimeLimitMinutes ?? DEFAULT_AGENT_RUN_WORKING_TIME_MINUTES}
              onChange={(value) =>
                void save({ creationPosture: posture, workingTimeLimitMinutes: value })
              }
            />
          </SettingRow>
          <SettingRow
            label="No time limit at Full access"
            description="Lets agents of a thread at Full access work for as long as they need."
            more={
              settings?.noWorkingTimeLimitAtFullAccess === undefined
                ? `${STRICT_KEEPS_LIMIT} ${SILENT_PROVIDER}`
                : SILENT_PROVIDER
            }
            scope="app"
            settingId="subagent-no-limit-full-access"
          >
            <OctantSwitch
              checked={settings?.noWorkingTimeLimitAtFullAccess !== false}
              disabled={saving}
              label="No time limit at Full access"
              onCheckedChange={(checked) =>
                void save({ creationPosture: posture, noWorkingTimeLimitAtFullAccess: checked })
              }
            />
          </SettingRow>
          <SettingRow
            label="Wait for a full provider"
            atDefault={
              (settings?.providerSlotWaitMinutes ??
                DEFAULT_AGENT_RUN_PROVIDER_SLOT_WAIT_MINUTES) ===
              DEFAULT_AGENT_RUN_PROVIDER_SLOT_WAIT_MINUTES
            }
            defaultValue={`${String(DEFAULT_AGENT_RUN_PROVIDER_SLOT_WAIT_MINUTES)} min`}
            description="How long an agent waits for a provider that has no room for it."
            more="Then it stops, and you can try again."
            scope="app"
            settingId="subagent-provider-wait-minutes"
          >
            <OctantNumberStepper
              field
              label="Wait for a full provider, in minutes"
              suffix="min"
              min={1}
              max={MAX_AGENT_RUN_PROVIDER_SLOT_WAIT_MINUTES}
              saved={!saving}
              value={
                settings?.providerSlotWaitMinutes ?? DEFAULT_AGENT_RUN_PROVIDER_SLOT_WAIT_MINUTES
              }
              onChange={(value) =>
                void save({ creationPosture: posture, providerSlotWaitMinutes: value })
              }
            />
          </SettingRow>
        </div>
        {message === undefined ? null : (
          <p className="agent-run-settings-panel__message" role="status">
            {message}
          </p>
        )}
      </SettingsSection>
    </section>
  );
}

/**
 * Settings › Orchestration › Coordinator playbooks: what a
 * coordinator's saved playbooks may hold. Nothing where the host keeps none.
 */
export function CoordinatorPlaybookSettings(props: {
  readonly client: AgentRunSettingsClient;
  /** Stands in for this host's playbook limits client. */
  readonly playbooks?: Pick<PlaybookClient, "limits" | "execute"> | undefined;
}) {
  const playbookHost = props.client.playbookHost;
  const hostPlaybooks = useMemo(
    () => (playbookHost === undefined ? undefined : createPlaybookClient(playbookHost)),
    [playbookHost],
  );
  const playbooks = props.playbooks ?? hostPlaybooks;
  return playbooks === undefined ? null : <PlaybookLimitRows client={playbooks} />;
}

const PLAYBOOKS_NOTE = "A playbook is a list of steps a coordinator saves and can run again.";

const PLAYBOOK_LIMIT_ROWS: Readonly<
  Record<
    keyof PlaybookLimits,
    {
      readonly label: string;
      readonly description: string;
      /** Shown and typed in this unit; stored in the limit's own. */
      readonly unit?: { readonly suffix: string; readonly factor: number };
    }
  >
> = {
  stepsPerPlaybook: {
    label: "Steps per playbook",
    description: "How many steps one playbook may have.",
  },
  playbooksPerProject: {
    label: "Playbooks per Project",
    description: "How many playbooks a Project may keep.",
  },
  // In KB: 32768 with no unit in an 88px field read as a count of something.
  resultBytes: {
    label: "Step result size",
    description: "How much text one step may hand on to the next.",
    unit: { suffix: "KB", factor: 1024 },
  },
};

/** One playbook limit's row; each caller names its Settings id so search indexes it. */
function PlaybookLimitRow(props: {
  readonly limit: keyof PlaybookLimits;
  readonly settingId: string;
  readonly stored: PlaybookLimits | undefined;
  readonly value: number;
  readonly onChange: (limit: keyof PlaybookLimits, value: number) => void;
}) {
  const row = PLAYBOOK_LIMIT_ROWS[props.limit];
  const factor = row.unit?.factor ?? 1;
  return (
    <SettingRow
      description={row.description}
      label={row.label}
      scope="app"
      settingId={props.settingId}
    >
      <OctantNumberStepper
        field
        label={row.label}
        max={Math.floor(Number.MAX_SAFE_INTEGER / factor)}
        min={1}
        onChange={(value) => props.onChange(props.limit, value * factor)}
        saved={props.stored?.[props.limit] === props.value}
        suffix={row.unit?.suffix}
        value={Math.max(1, Math.round(props.value / factor))}
      />
    </SettingRow>
  );
}

/**
 * The three coordinator playbook limits. They have defaults and no ceiling;
 * the host reads the stored value on every save and result, so lowering one
 * keeps what is already stored. Changes are saved one at a time, each naming
 * the version it read, so typing a number saves its last value.
 */
function PlaybookLimitRows(props: { readonly client: Pick<PlaybookClient, "limits" | "execute"> }) {
  const [view, setView] = useState<PlaybookLimitsView>();
  // What the host said it holds; `view` already shows what the person asked for.
  const [stored, setStored] = useState<PlaybookLimits>();
  const [message, setMessage] = useState<string>();
  const latest = useRef<PlaybookLimitsView | undefined>(undefined);
  const pending = useRef<PlaybookLimits | undefined>(undefined);
  // Every limit the person has asked for so far, the save in flight included.
  // An edit made while a save is in flight builds on this, not on the last
  // read, which does not have that save yet and would put its value back.
  const desired = useRef<PlaybookLimits | undefined>(undefined);
  const saving = useRef(false);
  const { client } = props;

  useEffect(() => {
    let live = true;
    client.limits().then(
      (read) => {
        if (!live) return;
        latest.current = read;
        setStored(read.limits);
        setView(read);
      },
      () => {
        if (live) setMessage("Playbook limits are unavailable.");
      },
    );
    return () => {
      live = false;
    };
  }, [client]);

  const flush = useCallback(async () => {
    if (saving.current) return;
    saving.current = true;
    try {
      for (let next = pending.current; next !== undefined; next = pending.current) {
        pending.current = undefined;
        const read = latest.current;
        if (read === undefined) return;
        const result = await client.execute({
          kind: "set-playbook-limits",
          limits: next,
          expectedVersion: read.version,
        });
        setMessage(result.status === "ok" ? undefined : result.message);
        const fresh = await client.limits();
        latest.current = fresh;
        setStored(fresh.limits);
        if (pending.current === undefined) {
          desired.current = undefined;
          setView(fresh);
        }
      }
    } catch {
      desired.current = undefined;
      setMessage("Saving the playbook limits failed.");
    } finally {
      saving.current = false;
    }
  }, [client]);

  const change = (key: keyof PlaybookLimits, value: number) => {
    const base = desired.current ?? latest.current?.limits;
    if (base === undefined || base[key] === value) return;
    const next = { ...base, [key]: value };
    desired.current = next;
    pending.current = next;
    setView((current) => (current === undefined ? current : { ...current, limits: next }));
    void flush();
  };

  if (view === undefined) {
    return (
      <SettingsSection title="Coordinator playbooks">
        {message === undefined ? (
          <SettingsSkeletonRows label="Loading playbook limits…" />
        ) : (
          <OctantAlert tone="danger">{message}</OctantAlert>
        )}
      </SettingsSection>
    );
  }
  return (
    <SettingsSection description={PLAYBOOKS_NOTE} title="Coordinator playbooks">
      <div className="setgroup">
        <PlaybookLimitRow
          limit="stepsPerPlaybook"
          onChange={change}
          settingId="playbook-steps"
          stored={stored}
          value={view.limits.stepsPerPlaybook}
        />
        <PlaybookLimitRow
          limit="playbooksPerProject"
          onChange={change}
          settingId="playbook-count"
          stored={stored}
          value={view.limits.playbooksPerProject}
        />
        <PlaybookLimitRow
          limit="resultBytes"
          onChange={change}
          settingId="playbook-result-bytes"
          stored={stored}
          value={view.limits.resultBytes}
        />
      </div>
      {message === undefined ? null : (
        <p className="agent-run-settings-panel__message" role="status">
          {message}
        </p>
      )}
    </SettingsSection>
  );
}
