import { connectRefusalWords } from "@octant/client-runtime/connect-words";
import type { ConnectHostStatus, ConnectThreadSettings } from "@octant/contracts/octant-connect";
import { SettingRow, SettingsFactList, SettingsState } from "../settings/primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import type { ConnectHost } from "./useConnectHost";

type ThreadSync = NonNullable<ConnectHostStatus["threadSettings"]>;
type Change = Parameters<ConnectHost["run"]>[0];

export function ConnectThreadSettingsRows(props: {
  readonly sync: ThreadSync;
  readonly busy: boolean;
  readonly accepted: boolean;
  readonly focused: boolean;
  readonly change: (command: Change) => void;
}) {
  const { sync, busy, accepted, focused, change } = props;
  const toggle = (enabled: boolean) => change({ kind: "sync-thread-settings", enabled });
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
            : "Share Settle and archive rules, stalled-turn limits and compaction defaults, which can trigger paid model calls."
        }
        more="Turn this on once per computer. The Connect operator can read these settings. Provider accounts, sign-ins, permissions, per-account overrides and appearance stay on each computer. Turning sync off keeps your current choices."
        scope="host"
        focused={focused}
        settingId="connect-thread-settings"
      >
        <OctantSwitch
          label="Sync thread settings"
          checked={sync.kind !== "off"}
          disabled={busy || (sync.kind === "off" && !accepted)}
          onCheckedChange={toggle}
        />
      </SettingRow>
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
            onClick={() => toggle(true)}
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
            description="Choose which copy of the rules below to use on every computer with sync on."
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

function differentSettings(mine: ConnectThreadSettings, theirs: ConnectThreadSettings) {
  const here = labels(mine);
  const there = labels(theirs);
  return Object.entries(here).flatMap(([label, value]) =>
    value === there[label]
      ? []
      : [
          {
            label,
            value: `This computer · ${value} / Octant Connect · ${there[label]}`,
          },
        ],
  );
}

function labels(s: ConnectThreadSettings): Readonly<Record<string, string>> {
  const on = (enabled: boolean | undefined) => (enabled ? "On" : "Off");
  const days = (n: number) => (n === 1 ? "1 day" : `${n} days`);
  const minutes = (n: number | null) => (n === null ? "Off" : `${n} min`);
  const percent = (n: number | null) => (n === null ? "Off" : `${n}%`);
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
    "Archive settled threads":
      s.completedThreadArchiveAfterDays === null
        ? "Never"
        : days(s.completedThreadArchiveAfterDays),
    "Stalled-turn limit": minutes(s.stalledTurnLimitMinutes),
    "Stalled-turn limit at Full access": minutes(s.fullAccessStalledTurnLimitMinutes),
    "Tool-call pause limit": minutes(s.providerToolCallPauseLimitMinutes),
    "Background work limit": minutes(s.backgroundSessionIdleLimitMinutes),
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
