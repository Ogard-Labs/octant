import type {
  AccessActivityEntry,
  AccessChangeActor,
  ActorChangeNotice,
} from "@octant/contracts/access-activity";
import { DEVICE_ACCESS_LEVEL_LABELS } from "@octant/contracts/remote-access";
import { accessLevelName } from "@octant/domain/access-level-names";
import { t, tShared } from "../language/translate";

/**
 * The words the phone uses for access activity and change notices
 * (maintainer decision, 2026-11-22), the same the desktop's lists use. The
 * host decides who sees them; this only says what each row means.
 */

const REMOVAL_WORDS: Readonly<
  Record<Extract<AccessActivityEntry, { kind: "removed" }>["reason"], string>
> = {
  revoked: t("access revoked"),
  "signed-out": t("signed out with every other device"),
  "self-revoked": t("removed itself"),
  expired: t("pairing expired"),
  "host-key-recovered": t("removed when this computer's key was recovered"),
  "pairing-abandoned": t("removed automatically: pairing never finished"),
};

export const ACCESS_ACTIVITY_EMPTY = t("No devices added, removed or re-levelled yet");

export function describeAccessEntry(entry: AccessActivityEntry): string {
  switch (entry.kind) {
    case "added":
      return t`${entry.deviceLabel} added at ${tShared(DEVICE_ACCESS_LEVEL_LABELS[entry.accessLevel])}`;
    case "relevelled":
      return t`${entry.deviceLabel} changed from ${tShared(DEVICE_ACCESS_LEVEL_LABELS[entry.previousLevel])} to ${tShared(DEVICE_ACCESS_LEVEL_LABELS[entry.accessLevel])}`;
    case "removed":
      return `${entry.deviceLabel} ${REMOVAL_WORDS[entry.reason]}`;
  }
}

/** Who made a change, in the words a row's meta line uses. */
export function accessActorPhrase(actor: AccessChangeActor): string {
  switch (actor.kind) {
    case "local-person":
      return t("By you on this computer");
    case "host":
      return t("By this computer");
    case "owner-device":
      return t("By an owner device");
    case "device":
      return t`By ${actor.label}`;
    case "agent":
      return t`By the agent ${actor.name}`;
  }
}

/** One line naming who changed what. */
export function describeChangeNotice(notice: ActorChangeNotice): string {
  const who =
    notice.actor.kind === "agent" ? t`The agent ${notice.actor.name}` : notice.actor.label;
  if (notice.kind === "thread-level-raised") {
    const thread = notice.threadTitle === undefined ? t("a thread") : `“${notice.threadTitle}”`;
    return t`${who} raised ${thread} from ${tShared(accessLevelName(notice.from))} to ${tShared(accessLevelName(notice.to))}`;
  }
  const provider = notice.providerName ?? t("a provider");
  return notice.kind === "provider-key-added"
    ? t`${who} added a key for ${provider}`
    : t`${who} replaced the key for ${provider}`;
}

/** The actions a notice offers, which are the ones the host takes for it. */
export interface ChangeNoticeActions {
  /** A replaced key has no Undo, since the earlier key is not kept. */
  readonly undo: boolean;
  readonly noUndoReason?: string;
  readonly revokeLabel: string;
  /** What Revoke asks before it runs, since it cannot be taken back from here. */
  readonly revokeTitle: string;
  readonly revokeConsequence: string;
  readonly revokeConfirmLabel: string;
}

export function changeNoticeActions(notice: ActorChangeNotice): ChangeNoticeActions {
  const agent = notice.actor.kind === "agent";
  const name = notice.actor.kind === "agent" ? notice.actor.name : notice.actor.label;
  // A key added with no key id named may no longer be the provider's newest;
  // Undo could remove the wrong one, so the web refuses it and so does the phone.
  const noUndoReason =
    notice.kind === "provider-key-replaced"
      ? t("No Undo: the earlier key is not kept.")
      : notice.kind === "provider-key-added" && notice.keyId === undefined
        ? t(
            "No Undo: this provider's keys changed again since, so it could remove the wrong key. Check its keys in Settings.",
          )
        : undefined;
  return {
    undo: noUndoReason === undefined,
    ...(noUndoReason === undefined ? {} : { noUndoReason }),
    revokeLabel: agent ? t`End ${name}'s access` : t`Revoke ${name}`,
    revokeTitle: agent ? t`End ${name}'s access?` : t`Revoke ${name}?`,
    revokeConsequence: agent
      ? t("The agent's access to this computer ends now.")
      : t("The device loses access to this computer and must pair again to return."),
    revokeConfirmLabel: agent ? t("End access") : t("Revoke device"),
  };
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** How long ago, in words a glance reads; the time itself when it cannot be read. */
export function relativeTimeLabel(at: string, now: number = Date.now()): string {
  const then = Date.parse(at);
  if (Number.isNaN(then)) return at;
  const elapsed = Math.max(0, now - then);
  if (elapsed < MINUTE_MS) return t("just now");
  if (elapsed < HOUR_MS) return t`${Math.floor(elapsed / MINUTE_MS)} min ago`;
  if (elapsed < DAY_MS) return t`${Math.floor(elapsed / HOUR_MS)} h ago`;
  return t`${Math.floor(elapsed / DAY_MS)} d ago`;
}
