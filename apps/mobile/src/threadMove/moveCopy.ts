/**
 * Every word of moving a thread from the phone. The computer says "here" and
 * "this computer" about itself; the phone names the computer instead.
 */
export const MOVE_COPY = {
  action: "Move to another computer…",
  title: "Move thread",
  /** Where the phone holds no name for the thread's computer. */
  someComputer: "the computer",
  checking: "Checking where this thread can go…",
  back: "Back",
  tryAgain: "Try again",

  // Why the phone cannot move it
  updateHost: (host: string) => `Update Octant on ${host} to move threads from this phone.`,
  notAllowed: (host: string) =>
    `${host} doesn’t let this phone move threads. Pair the phone on that computer with Full access.`,
  unreachable: (host: string) => `Couldn’t reach ${host}. Nothing was changed.`,
  requestInstead: (host: string) =>
    `You can leave a request on ${host} instead. Open the thread there to choose the destination and review the move.`,
  request: "Request a move…",
  requested: (host: string) =>
    `Move requested. Open this thread on ${host} to choose the destination and review the move. Nothing has moved yet.`,
  requestFailed:
    "Couldn’t leave the request. Open the thread on its computer and check the device’s direct pairing and Full access.",

  // Choosing a computer
  choose: "Move to",
  chooseFooter: "Nothing moves until you review it.",
  moveBack: "Move back",
  noComputers: (host: string) =>
    `No other computer can take this thread. Link one to ${host} and allow thread moves in Settings › Computers & devices on that computer.`,
  alsoContinues: (name: string) => `Also continues on ${name}.`,
  chooseProject: (name: string) => `Choose a Project on ${name}`,
  setupProject: (name: string) =>
    `Add this Project on ${name} first. Open Octant there to add it, then review the move again.`,
  scratch: (name: string) =>
    `This thread has no Project. Create a private scratch folder on ${name}, then review the move. The folder stays there if you cancel.`,
  scratchCreate: (name: string) => `Create folder on ${name}`,
  scratchCreating: "Creating folder…",
  scratchFailed: (name: string) =>
    `Couldn’t confirm the folder. Check ${name} before creating another one.`,
  scratchNeedsPairing: (name: string) =>
    `Pair this phone with ${name} with Full access to create a scratch folder.`,

  // Review
  question: (name: string) => `Move to ${name}?`,
  reviewing: "Checking what moves…",
  moves: "What moves",
  stays: (host: string) => `What stays on ${host}`,
  staysAlways: (host: string) =>
    `The copy on ${host} becomes read-only. Sign-ins, memory and tool activity stay there.`,
  size: (turns: number, size: string, everything: boolean) =>
    everything
      ? turns === 1
        ? `${turns} turn · ${size} total`
        : `${turns} turns · ${size} total`
      : turns === 1
        ? `${turns} turn · ${size} of text`
        : `${turns} turns · ${size} of text`,
  estimatedSpace: (name: string, size: string) => `Estimated space on ${name} · ${size}`,
  schedules: (routines: number, followUps: number) => {
    const repeated = routines === 1 ? `${routines} routine` : `${routines} routines`;
    const once = followUps === 1 ? `${followUps} follow-up` : `${followUps} follow-ups`;
    if (followUps === 0) return routines === 0 ? "" : repeated;
    return routines === 0 ? once : `${repeated} and ${once}`;
  },
  schedulesInThread: (n: number) =>
    n === 1
      ? `${n} scheduled action can’t post to the read-only original. Set up any you still need on the other computer.`
      : `${n} scheduled actions can’t post to the read-only original. Set up any you still need on the other computer.`,
  schedulesWatching: (n: number) =>
    n === 1
      ? `${n} automation is still watching the original for completion.`
      : `${n} automations are still watching the original for completion.`,
  terminal: (name: string) =>
    `A Project terminal or development server. Restart it on ${name} if needed.`,
  artifacts: "Artifact history. Comments and sharing stay behind.",
  versions: (n: number) => (n === 1 ? `${n} version` : `${n} versions`),
  research: (citations: number, notes: number) =>
    `Research history · ${citations === 1 ? `${citations} citation` : `${citations} citations`} · ${notes === 1 ? `${notes} research note` : `${notes} research notes`}. No new search runs.`,
  attachments: (project: boolean) =>
    `Attachments are copied with their messages. ${
      project
        ? "Open the files in the earlier conversation. Attach them again to share them with the model."
        : "Octant checks whether the model can use the files when you send your next message."
    }`,
  attachment: (turn: number, size: string, image: boolean) =>
    `Turn ${turn} · ${size}${image ? " · Camera metadata removed" : ""}`,
  workProject: (project: string, access: string) => `${project} · Work · Strict on · ${access}`,
  workScratch: (access: string) => `No Project · New scratch folder · Work · Strict on · ${access}`,
  recentHistory: "The next message includes up to 12,000 characters of recent history.",
  projectFilesStay: "Project files",
  scratchFolderStays: "The original folder",
  documents: "Documents copied to the new folder",
  codeProject: (project: string, branch: string, head: string) =>
    `${project} · ${branch} at ${head}`,
  worktree: (access: string) => `A new worktree starts there with Strict on and ${access}.`,
  filesStay: "Files",
  commits: (n: number, base: string, head: string) =>
    n === 1 ? `${n} commit · ${base} → ${head}` : `${n} commits · ${base} → ${head}`,
  commitsExplained:
    "Author details, full commit messages and committed changes are copied to the new worktree. Nothing is pushed or overwritten.",
  untitledCommit: "Untitled commit",
  changes: "Tracked changes. The original checkout and ignored files stay behind.",
  changeState: (change: { staged: boolean; unstaged: boolean; deleted: boolean }) =>
    [
      ...(change.staged
        ? [change.deleted && !change.unstaged ? "Staged deletion" : "Staged edit"]
        : []),
      ...(change.unstaged ? [change.deleted ? "Unstaged deletion" : "Unstaged edit"] : []),
    ].join(" · "),
  newFiles: "New files to copy",
  newFilesFooter: "They’ll stay untracked. Unchecked and ignored files stay behind.",
  excludedFiles: (n: number) =>
    n === 1
      ? `${n} other new file Octant can’t safely copy`
      : `${n} other new files Octant can’t safely copy`,

  // Confirming
  phoneAsk: (name: string) =>
    `${name} requires phone confirmation. Asking sends the thread title for review.`,
  phoneAnswer: (name: string) =>
    `Approve this thread within five minutes on the phone chosen on ${name}: open Threads, or Overview on an iPad. Then confirm the move here.`,
  askPhone: "Ask phone",
  summarize: "Ask the agent to summarize",
  summarizeCost: (host: string, model: string) =>
    `Octant prepares a note for the agent at no charge. If selected, ${model} will run one summary turn on ${host}. This may incur charges.`,
  continueSwitch: "Continue with one message",
  continueCost: (name: string, model: string) =>
    `${name} will send one message using ${model}. This may incur charges.`,
  continueNeedsPairing: (name: string) =>
    `The new session waits for your next message. To send one with the move, connect this phone to ${name} with Full access.`,
  waits: "The new session waits for your next message.",
  continueLost: (name: string) => `Reconnect to ${name} or move and pause.`,
  message: "Next message",
  tooLongCode: "Shorten the next message to 64 KiB or less.",
  tooLong: "Shorten the next message.",
  movePause: "Move and pause",
  moveContinue: "Move and continue",
  moving: "Moving…",

  // Under way and afterwards
  uncertain: (host: string) => `Octant lost contact. Check the move before you turn off ${host}.`,
  check: "Check move",
  waiting: (name: string, host: string) =>
    `Waiting for ${name}. Keep ${host} on until the move is confirmed. You can close Octant on this phone.`,
  terminalChanged: "Project terminal activity changed. Cancel the move and review it again.",
  schedulesChanged: "Schedules changed. Cancel the move and review it again.",
  cancelMove: "Cancel move",
  retry: "Retry",
  moved: (name: string) => `Moved to ${name}`,
  continuedOn: (name: string) => `Continued on ${name}`,
  readOnly: "This copy is read-only.",
  accepted: (name: string) => `Your next message was accepted on ${name}.`,
  unconfirmed: (name: string) =>
    `The next message wasn’t confirmed. Check the conversation on ${name} before sending again.`,
  openThere: "Open there",
  notConnected: (name: string) =>
    `This phone isn’t connected to ${name}. Open the thread there, or connect the phone to it first.`,
  movingNotice: (name: string) => `Moving to ${name}`,
  movingDetail: "This thread is paused until the move is confirmed.",
  heldMoving: "No message can be sent while the thread moves.",
  heldMoved: (name: string) => `Continue this thread on ${name}.`,
  uncertainNotice: "The move wasn’t confirmed",
  uncertainDetail: "Check it before sending another message.",
  viewMove: "View move",

  // The earlier conversation of a thread that arrived
  earlier: "Earlier conversation on another computer",
  earlierTitle: "Earlier conversation",
  earlierNote: "Note for the agent",
  you: "You",
  assistant: "Assistant",
  earlierFiles: (names: string, host: string) => `Attached: ${names}. Open the files on ${host}.`,
} as const;
