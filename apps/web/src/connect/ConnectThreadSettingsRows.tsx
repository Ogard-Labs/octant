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
import { absoluteTimeFormatter } from "../lib/relativeTime";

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
            : `Last synced ${absoluteTimeFormatter.format(sync.at)}.`}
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

/** Each rule under the name its row has in Settings, so the person can find it there. */
function labels(s: ConnectThreadSettingsPart): Readonly<Record<string, string>> {
  const on = (enabled: boolean | undefined) => (enabled ? "On" : "Off");
  const days = (n: number) => (n === 1 ? "1 day" : `${n} days`);
  const minutes = (n: number | null) => (n === null ? "Off" : `${n} min`);
  const percent = (n: number | null) => (n === null ? "Never" : `${n}%`);
  switch (s.group) {
    case "settle": {
      const rules = s.threadSettleRules;
      return {
        "Settle threads automatically": on(s.putAwayThreadsWhenDone),
        "When its pull request merges": on(rules.whenPullRequestMerges),
        "When its pull request closes without merging": on(rules.whenPullRequestClosesUnmerged),
        "Keep threads that have an open pull request": on(rules.keepWithOpenPullRequest),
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
        "Time allowed for a running tool": minutes(s.providerToolCallPauseLimitMinutes),
        "Background work limit": minutes(s.backgroundSessionIdleLimitMinutes),
      };
    case "compaction":
      return {
        "Compact threads on Octant Harness": percent(s.autoCompactOctantWindowPercent),
        "Compact threads on a provider's agent":
          s.autoCompactRuntimeWindowPercent === null
            ? "Provider decides"
            : percent(s.autoCompactRuntimeWindowPercent),
        "Compact quiet threads":
          s.autoCompactIdleMinutes === null ? "Never" : minutes(s.autoCompactIdleMinutes),
        "Compact near a usage limit": percent(s.autoCompactLimitPercent),
        "Compact Claude threads after a break": {
          "when-you-return": "When you return",
          "before-cache-expiry": "Before it costs more",
          never: "Never",
        }[s.claudeQuietCompaction],
        "Claude threads between scheduled runs": on(s.claudeScheduleCompaction),
        "Background compaction": on(s.backgroundCompaction),
      };
  }
}
