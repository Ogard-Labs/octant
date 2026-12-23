import { connectRefusalWords } from "@octant/client-runtime/connect-words";
import {
  CONNECT_THREAD_GROUPS,
  DEFAULT_CONNECT_THREAD_GROUPS,
  type ConnectHostStatus,
  type ConnectThreadGroup,
  type ConnectThreadSettingsPart,
} from "@octant/contracts/octant-connect";
import { useId, useState } from "react";
import { SettingRow, SettingsFactList, SettingsState } from "../settings/primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import type { ConnectHost } from "./useConnectHost";

type ThreadSync = NonNullable<ConnectHostStatus["threadSettings"]>;
type Change = Parameters<ConnectHost["run"]>[0];
const groupLabels: Readonly<Record<ConnectThreadGroup, string>> = {
  settle: "Settle rules",
  archive: "Archive timing",
  limits: "Stalled-turn limits",
  compaction: "Compaction defaults",
};

export function ConnectThreadSettingsRows(props: {
  readonly sync: ThreadSync;
  readonly busy: boolean;
  readonly accepted: boolean;
  readonly focused: boolean;
  readonly change: (command: Change) => void;
}) {
  const { sync, busy, accepted, focused, change } = props;
  const costNote = useId();
  const [draft, setDraft] = useState<readonly ConnectThreadGroup[]>(DEFAULT_CONNECT_THREAD_GROUPS);
  const groups = sync.kind === "off" ? draft : sync.groups;
  const save = (next: readonly ConnectThreadGroup[]) =>
    change(
      next.length === 0
        ? { kind: "sync-thread-settings", enabled: false }
        : { kind: "sync-thread-settings", enabled: true, groups: next },
    );
  const select = (group: ConnectThreadGroup, checked: boolean) => {
    const next = CONNECT_THREAD_GROUPS.filter((item) =>
      item === group ? checked : groups.includes(item),
    );
    if (sync.kind === "off" || next.length === 0) setDraft(next);
    if (sync.kind !== "off") save(next);
  };
  const choose = (keep: "this-computer" | "connect") => {
    if (sync.kind === "choose")
      change({ kind: "choose-thread-settings", keep, mine: sync.mine, revision: sync.revision });
  };
  return (
    <>
      <SettingRow
        label="Sync thread settings"
        description={
          !accepted
            ? "Accept this computer in Octant Connect to start syncing."
            : groups.length === 0
              ? "Select at least one group below to turn on sync."
              : sync.kind === "off"
                ? "When you turn this on, whoever runs Octant Connect can read the checked settings."
                : "Whoever runs Octant Connect can read each group as soon as you check it."
        }
        more="Choose what to share on each computer. Provider choices, account overrides, paths, credentials, permissions and appearance stay local. Turning sync off keeps this computer’s settings and leaves the shared copy in Connect."
        scope="host"
        focused={focused}
        settingId="connect-thread-settings"
      >
        <OctantSwitch
          label="Sync thread settings"
          describedBy="connect-thread-settings-description"
          checked={sync.kind !== "off"}
          disabled={busy || (sync.kind === "off" && (!accepted || groups.length === 0))}
          onCheckedChange={(enabled) => {
            if (!enabled) setDraft(groups);
            save(enabled ? groups : []);
          }}
        />
      </SettingRow>
      {CONNECT_THREAD_GROUPS.map((group) => (
        <label className="check w-full" key={group}>
          <OctantCheckbox
            aria-label={groupLabels[group]}
            aria-describedby={group === "compaction" ? costNote : undefined}
            checked={groups.includes(group)}
            disabled={busy}
            onChange={(event) => select(group, event.target.checked)}
          />
          <span>
            {groupLabels[group]}
            {group === "compaction" ? (
              <>
                {" "}
                · <span id={costNote}>Automatic compaction can trigger paid model calls.</span>
              </>
            ) : null}
          </span>
        </label>
      ))}
      {sync.kind === "in-step" ? (
        <SettingsState kind="empty">
          {sync.at === undefined
            ? "Waiting for the first sync."
            : `Last synced ${new Date(sync.at).toLocaleString()}.`}
        </SettingsState>
      ) : null}
      {sync.kind === "paused" ? (
        <SettingRow
          label="Sync paused"
          description={connectRefusalWords(sync.problem)}
          scope="host"
          settingId="connect-thread-settings-retry"
        >
          <OctantButton
            disabled={busy}
            onClick={() => save(groups)}
            size="sm"
            variant="secondary"
            type="button"
          >
            Try again
          </OctantButton>
        </SettingRow>
      ) : null}
      {sync.kind === "choose" ? (
        <>
          <SettingRow
            label="Choose thread settings"
            description="Choose which copy to keep for the differences below."
            more="One choice applies to all the differences shown here. Other groups keep syncing."
            scope="host"
            settingId="connect-thread-settings-choice"
          >
            <OctantButton
              disabled={busy}
              onClick={() => choose("this-computer")}
              size="sm"
              variant="secondary"
              type="button"
            >
              Use this computer
            </OctantButton>
            <OctantButton
              disabled={busy}
              onClick={() => choose("connect")}
              size="sm"
              variant="secondary"
              type="button"
            >
              Use Octant Connect
            </OctantButton>
          </SettingRow>
          <SettingsFactList facts={differentSettings(sync.mine, sync.theirs)} />
        </>
      ) : null}
    </>
  );
}

function differentSettings(
  mine: readonly ConnectThreadSettingsPart[],
  theirs: readonly ConnectThreadSettingsPart[],
) {
  return mine.flatMap((part) => {
    const other = theirs.find((entry) => entry.group === part.group);
    if (other === undefined) return [];
    const there = labels(other);
    return Object.entries(labels(part)).flatMap(([label, value]) =>
      value === there[label]
        ? []
        : [{ label, value: `This computer · ${value} / Octant Connect · ${there[label]}` }],
    );
  });
}

function labels(s: ConnectThreadSettingsPart): Readonly<Record<string, string>> {
  const on = (enabled: boolean | undefined) => (enabled ? "On" : "Off");
  const days = (n: number) => (n === 1 ? "1 day" : `${n} days`);
  const minutes = (n: number | null) => (n === null ? "Off" : `${n} min`);
  const percent = (n: number | null) => (n === null ? "Off" : `${n}%`);
  switch (s.group) {
    case "settle": {
      const rules = s.threadSettleRules;
      return {
        "Settle automatically": on(s.putAwayThreadsWhenDone),
        "Marked Done": on(rules.whenMarkedDone),
        "Agent reports it finished": on(rules.whenFinishedReport),
        "Pull request merges": on(rules.whenPullRequestMerges),
        "Pull request closes without merging": on(rules.whenPullRequestClosesUnmerged),
        "Keep threads with an open pull request": on(rules.keepWithOpenPullRequest),
        "Settle after no activity":
          rules.afterInactiveDays === undefined ? "Off" : days(rules.afterInactiveDays),
      };
    }
    case "archive":
      return {
        "Archive settled threads":
          s.completedThreadArchiveAfterDays === null
            ? "Never"
            : days(s.completedThreadArchiveAfterDays),
      };
    case "limits":
      return {
        "Stalled-turn limit": minutes(s.stalledTurnLimitMinutes),
        "Stalled-turn limit at Full access": minutes(s.fullAccessStalledTurnLimitMinutes),
        "Tool-call pause limit": minutes(s.providerToolCallPauseLimitMinutes),
        "Background work limit": minutes(s.backgroundSessionIdleLimitMinutes),
      };
    case "compaction":
      return {
        "Octant compaction": percent(s.autoCompactOctantWindowPercent),
        "Runtime compaction":
          s.autoCompactRuntimeWindowPercent === null
            ? "Runtime decides"
            : percent(s.autoCompactRuntimeWindowPercent),
        "Idle compaction": minutes(s.autoCompactIdleMinutes),
        "Plan limit compaction": percent(s.autoCompactLimitPercent),
        "Claude Code after a pause": {
          "when-you-return": "When you return",
          "before-cache-expiry": "Before the cache expires",
          never: "Never",
        }[s.claudeQuietCompaction],
        "Claude Code on a schedule": on(s.claudeScheduleCompaction),
        "Background compaction": on(s.backgroundCompaction),
      };
  }
}
