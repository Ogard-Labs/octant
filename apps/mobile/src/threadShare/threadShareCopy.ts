/** Every word of sharing a thread from the phone, in the computer's own terms. */
export const THREAD_SHARE_COPY = {
  // Share as link: a private copy that a public link can be made from
  linkAction: "Share as link…",
  linkTitle: "Make a private copy to share?",
  linkLead: (host: string) => `Nothing leaves ${host} until you share the copy.`,
  linkSteps: (createLink: string): ReadonlyArray<string> => [
    "Octant copies the newest messages of this thread, without files or tool records, into a private Canvas and opens it.",
    "Review the copy there.",
    `Under Public links, choose ${createLink}.`,
  ],
  linkConfirm: "Make a private copy",
  linkWorking: "Making a private copy…",
  linkReady: "Private copy saved. Review the text before you share it. Nothing was published.",
  linkUpdateHost: (host: string) => `Update Octant on ${host} to share threads from this phone.`,
  linkNotAllowed: (host: string) =>
    `${host} doesn’t let this phone prepare a public link. Pair the phone on that computer with Full access.`,
  linkFailed:
    "Couldn’t confirm the copy. Look under Canvases for it before you make another. Nothing was published.",
  cancel: "Cancel",

  // Share with visitor: a live, read-only link that ends
  visitorAction: "Share with visitor…",
  visitorTitle: "Share with visitor",
  visitorLead: (title: string) =>
    `Give someone outside your computers a read-only link to “${title.replace(/[.!?…]+$/u, "")}”. They see its messages and state, never tool output, files or approvals.`,
  ends: "Link ends after",
  hour: "1 hour",
  day: "1 day",
  week: "7 days",
  make: "Make link",
  newLink: "New link",
  secret:
    "Send this link to your visitor now. The part after # is its secret; Octant does not show it again.",
  secretPath:
    "This is the link’s path, not a whole link. Put your public address in front of it and send the whole link now. The part after # is its secret; Octant does not show it again.",
  copyLink: "Copy link",
  copyPath: "Copy path",
  linkCopied: "Link copied.",
  pathCopied: "Path copied.",
  copyFailed: "It could not be copied. Select it instead.",
  share: "Share…",
  done: "Done",
  notTaken: (host: string) => `The hub has not taken the link yet; ${host} tries again shortly.`,
  shared: "Shared with a visitor",
  nothingShared: "Nothing is shared with a visitor.",
  readOnly: "Read only",
  until: (when: string, opened: boolean) =>
    `until ${when} · ${opened ? "opened" : "not opened yet"}`,
  stop: "Stop sharing",
  stopLabel: (when: string) => `Stop sharing the link that ends ${when}`,
  stopped: "Stopped sharing. The link’s next request is refused.",
  reading: "Reading this thread’s links…",
  tryAgain: "Try again",

  setup: {
    "no-hub": (host: string) =>
      `${host} has no public entrance, so a visitor could not open a link. Set it up on that computer in Settings under Public entrance.`,
    "not-allowed": (host: string) =>
      `Visitor links are off for ${host}. Turn them on in Settings under Public entrance, on that computer or its hub.`,
    "no-address": (host: string) =>
      `${host} does not know its public address yet, so it can only make a link’s path.`,
  },
  refusals: {
    "public-not-granted": (host: string) =>
      `Check Public entrance and Visitor links in Settings on ${host}.`,
    "not-a-member": (host: string) => `Check Public entrance in Settings on ${host}.`,
    "unknown-thread": () => "That thread is archived or gone, so it cannot be shared.",
    full: (host: string) => `${host} already shares as many links as it can. Stop one first.`,
  },
  linkEnded: "That link already ended.",
  updateHost: (host: string) =>
    `Update Octant on ${host} to share threads with a visitor from this phone.`,
  notAllowed: (host: string) =>
    `${host} doesn’t let this phone share threads. Pair the phone on that computer with Full access.`,
  unreachable: (host: string) => `Couldn’t read the links from ${host}.`,
  shareLost: (host: string) =>
    `Couldn’t confirm the link with ${host}. If a new link stands below, stop it and make another.`,
  stopLost: (host: string) =>
    `Couldn’t confirm with ${host}. Check whether the link is still below.`,
} as const;
