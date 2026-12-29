import type { AccessActivityClient } from "@octant/client-runtime/access-activity-client";
import type {
  AccessActivityEntry,
  AccessActivityList as AccessActivityListValue,
  AccessChangeActor,
} from "@octant/contracts/access-activity";
import { DEVICE_ACCESS_LEVEL_LABELS } from "@octant/contracts/remote-access";
import { useCallback, useEffect, useState } from "react";
import { relativeTimeLabel } from "../lib/relativeTime";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import { useNumberedNames } from "../privacy/displayMask";
import { SettingsState } from "../settings/primitives";

/** A fallback for a surface without the change feed; the feed refreshes it at once. */
const REFRESH_MS = 60_000;

export interface AccessActivityListProps {
  readonly client: AccessActivityClient;
  /** Advances when the host journals a device added, removed or re-leveled. */
  readonly changeRevision?: number;
}

/**
 * Devices added, removed and re-leveled on this computer, newest first, each
 * with who did it (maintainer decision, 2026-11-22). A list a person reads,
 * not acts on: revoking and levels stay with Paired devices.
 */
export function AccessActivityList(props: AccessActivityListProps) {
  const { client, changeRevision } = props;
  const [list, setList] = useState<AccessActivityListValue>();
  const [failed, setFailed] = useState(false);

  const refresh = useCallback(async () => {
    const read = await client.readActivity();
    // A failed read keeps what is shown rather than emptying the list.
    if (read === undefined) setFailed(true);
    else {
      setList(read);
      setFailed(false);
    }
  }, [client]);

  useEffect(() => {
    void refresh();
  }, [refresh, changeRevision]);
  useEffect(() => scheduleVisibleInterval(() => void refresh(), REFRESH_MS), [refresh]);

  // This history and the actionable notices above it load independently.
  // Give history its own labels so two different devices never look the same.
  const entries = list?.entries ?? [];
  const deviceName = useNumberedNames(
    entries.flatMap(({ deviceId, actor }) =>
      actor.kind === "device" ? [deviceId, actor.deviceId] : [deviceId],
    ),
    (number) => `Recorded device ${number}`,
  );
  const agentName = useNumberedNames(
    entries.flatMap(({ actor }) => (actor.kind === "agent" ? [actor.grantId] : [])),
    (number) => `Recorded agent ${number}`,
  );

  if (list === undefined) {
    return failed ? (
      <SettingsState kind="error">Access activity could not be read.</SettingsState>
    ) : (
      <SettingsState kind="loading">Reading access activity…</SettingsState>
    );
  }
  if (entries.length === 0) {
    return (
      <SettingsState kind="empty">
        No device has been added, removed or given another access level yet.
      </SettingsState>
    );
  }
  return (
    <ul aria-label="Access activity" className="setgroup">
      {entries.map((entry) => (
        <li className="setrow" key={entry.entryId}>
          <span className="setrow-label">
            {describeEntry(entry, deviceName(entry.deviceId, entry.deviceLabel))}
          </span>
          <p className="setrow-hint">
            {actorPhrase(entry.actor, deviceName, agentName)} ·{" "}
            <time dateTime={entry.at}>{relativeTimeLabel(entry.at)}</time>
          </p>
        </li>
      ))}
    </ul>
  );
}

function describeEntry(entry: AccessActivityEntry, device: string): string {
  switch (entry.kind) {
    case "added":
      return `${device} added at ${DEVICE_ACCESS_LEVEL_LABELS[entry.accessLevel]}`;
    case "relevelled":
      return `${device} changed from ${DEVICE_ACCESS_LEVEL_LABELS[entry.previousLevel]} to ${DEVICE_ACCESS_LEVEL_LABELS[entry.accessLevel]}`;
    case "removed":
      return `${device} ${REMOVAL_WORDS[entry.reason]}`;
  }
}

const REMOVAL_WORDS: Readonly<
  Record<Extract<AccessActivityEntry, { kind: "removed" }>["reason"], string>
> = {
  revoked: "removed",
  "signed-out": "signed out with every other device",
  "self-revoked": "removed itself",
  expired: "pairing expired",
  "host-key-recovered": "removed when this computer's key was recovered",
  "pairing-abandoned": "removed automatically: pairing never finished",
};

/** Who made a change, in the words a row's meta line uses. */
function actorPhrase(
  actor: AccessChangeActor,
  deviceName: ReturnType<typeof useNumberedNames>,
  agentName: ReturnType<typeof useNumberedNames>,
): string {
  switch (actor.kind) {
    case "local-person":
      return "By you on this computer";
    case "host":
      return "By this computer";
    case "owner-device":
      return "By an owner device";
    case "device":
      return `By ${deviceName(actor.deviceId, actor.label)}`;
    case "agent":
      return `By ${agentName(actor.grantId, `the agent ${actor.name}`)}`;
  }
}
