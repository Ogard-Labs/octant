import { t } from "../language/translate";
/** Every word of sharing a thread from the phone, in the computer's own terms. */
export const THREAD_SHARE_COPY = {
  // Share as link: a private copy that a public link can be made from
  linkAction: t("Share as link…"),
  linkTitle: t("Make a private copy to share?"),
  linkLead: (host: string) => t`Nothing leaves ${host} until you share the copy.`,
  linkSteps: (createLink: string): ReadonlyArray<string> => [
    t(
      "Octant copies the newest messages of this thread, without files or tool records, into a private artifact and opens it.",
    ),
    t(
      "Review the copy. The link shares only this snapshot. You can continue the original thread here.",
    ),
    t`Under Public links, choose ${createLink} to set an expiry and optional password. Anyone with the link and any required password can read the published copy.`,
  ],
  linkConfirm: t("Make a private copy"),
  linkWorking: t("Making a private copy…"),
  linkReady: t("Private copy saved. Review the text before you share it. Nothing was published."),
  linkUpdateHost: (host: string) => t`Update Octant on ${host} to share threads from this phone.`,
  linkNotAllowed: (host: string) =>
    t`${host} doesn’t let this phone prepare a public link. Pair the phone on that computer with Full access.`,
  linkFailed: t(
    "Couldn’t confirm the copy. Look under Artifacts for it before you make another. Nothing was published.",
  ),
  cancel: t("Cancel"),

  // Share with visitor: a live, read-only link that ends
  visitorAction: t("Share with visitor…"),
  visitorTitle: t("Share with visitor"),
  visitorLead: (title: string, host: string) =>
    t`Anyone with this read-only link to “${title.replace(/[.!?…]+$/u, "")}” sees live messages and status until it expires or you stop sharing. The thread stays on ${host}. Files, tool output and approvals stay private.`,
  ends: t("Link ends after"),
  hour: t("1 hour"),
  day: t("1 day"),
  week: t("7 days"),
  make: t("Make link"),
  newLink: t("New link"),
  secret: t(
    "Send this link to your visitor now. The part after # is its secret; Octant does not show it again.",
  ),
  secretPath: t(
    "This is the link’s path, not a whole link. Put your public address in front of it and send the whole link now. The part after # is its secret; Octant does not show it again.",
  ),
  copyLink: t("Copy link"),
  copyPath: t("Copy path"),
  linkCopied: t("Link copied."),
  pathCopied: t("Path copied."),
  copyFailed: t("It could not be copied. Select it instead."),
  share: t("Share…"),
  done: t("Done"),
  notTaken: (host: string) =>
    t`The public entrance does not have the link yet; ${host} tries again shortly.`,
  shared: t("Shared with a visitor"),
  nothingShared: t("Nothing is shared with a visitor."),
  readOnly: t("Read only"),
  until: (when: string, opened: boolean) =>
    opened ? t`until ${when} · opened` : t`until ${when} · not opened yet`,
  stop: t("Stop sharing"),
  stopLabel: (when: string) => t`Stop sharing the link that ends ${when}`,
  stopped: t("Stopped sharing. The link’s next request is refused."),
  reading: t("Reading this thread’s links…"),
  tryAgain: t("Try again"),

  setup: {
    "no-hub": (host: string) =>
      t`${host} has no public entrance, so a visitor could not open a link. Set it up on that computer in Settings under Public entrance.`,
    "not-allowed": (host: string) =>
      t`Visitor links are off for ${host}. Turn them on in Settings under Public entrance, on that computer.`,
    "no-address": (host: string) =>
      t`${host} does not know its public address yet, so it can only make a link’s path.`,
  },
  refusals: {
    "public-not-granted": (host: string) =>
      t`Check Public entrance and Visitor links in Settings on ${host}.`,
    "not-a-member": (host: string) => t`Check Public entrance in Settings on ${host}.`,
    "unknown-thread": () => t("That thread is archived or gone, so it cannot be shared."),
    full: (host: string) => t`${host} already shares as many links as it can. Stop one first.`,
  },
  linkEnded: t("That link already ended."),
  updateHost: (host: string) =>
    t`Update Octant on ${host} to share threads with a visitor from this phone.`,
  notAllowed: (host: string) =>
    t`${host} doesn’t let this phone share threads. Pair the phone on that computer with Full access.`,
  unreachable: (host: string) => t`Couldn’t read the links from ${host}.`,
  shareLost: (host: string) =>
    t`Couldn’t confirm the link with ${host}. If a new link stands below, stop it and make another.`,
  stopLost: (host: string) =>
    t`Couldn’t confirm with ${host}. Check whether the link is still below.`,
} as const;
