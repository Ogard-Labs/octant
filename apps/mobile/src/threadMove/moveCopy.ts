import { t } from "../language/translate";
/**
 * Every word of moving a thread from the phone. The computer says "here" and
 * "this computer" about itself; the phone names the computer instead.
 */
export const MOVE_COPY = {
  action: t("Move to another computer…"),
  title: t("Move thread"),
  /** Where the phone holds no name for the thread's computer. */
  someComputer: t("the computer"),
  checking: t("Checking where this thread can go…"),
  back: t("Back"),
  tryAgain: t("Try again"),

  // Why the phone cannot move it
  updateHost: (host: string) => t`Update Octant on ${host} to move threads from this phone.`,
  notAllowed: (host: string) =>
    t`${host} doesn’t let this phone move threads. Pair the phone on that computer with Full access.`,
  unreachable: (host: string) => t`Couldn’t reach ${host}. Nothing was changed.`,
  requestInstead: (host: string) =>
    t`You can leave a request on ${host} instead. Open the thread there to choose the destination and review the move.`,
  request: t("Request a move…"),
  requested: (host: string) =>
    t`Move requested. Open this thread on ${host} to choose the destination and review the move. Nothing has moved yet.`,
  requestFailed: t(
    "Couldn’t leave the request. Open the thread on its computer and check the device’s direct pairing and Full access.",
  ),

  // Choosing a computer
  choose: t("Move to"),
  chooseFooter: t("Nothing moves until you review it."),
  moveBack: t("Move back"),
  noComputers: (host: string) =>
    t`No other computer can take this thread. Link one to ${host} and allow thread moves in Settings › Computers & devices on that computer.`,
  alsoContinues: (name: string) => t`Also continues on ${name}.`,
  chooseProject: (name: string) => t`Choose a Project on ${name}`,
  setupProject: (name: string) =>
    t`Add this Project on ${name} first. Open Octant there to add it, then review the move again.`,
  scratch: (name: string) =>
    t`This thread has no Project. Create a private scratch folder on ${name}, then review the move. The folder stays there if you cancel.`,
  scratchCreate: (name: string) => t`Create folder on ${name}`,
  scratchCreating: t("Creating folder…"),
  scratchFailed: (name: string) =>
    t`Couldn’t confirm the folder. Check ${name} before creating another one.`,
  scratchNeedsPairing: (name: string) =>
    t`Pair this phone with ${name} with Full access to create a scratch folder.`,

  // Review
  question: (name: string) => t`Move to ${name}?`,
  destination: (name: string, host: string) =>
    t`Continue on ${name} until you move again. The original on ${host} becomes read-only. No sharing link is created.`,
  reviewing: t("Checking what moves…"),
  moves: t("What moves"),
  stays: (host: string) => t`What stays on ${host}`,
  staysAlways: (host: string) =>
    t`The copy on ${host} becomes read-only. Sign-ins, memory and tool activity stay there.`,
  size: (turns: number, size: string, everything: boolean) =>
    everything
      ? turns === 1
        ? t`${turns} turn · ${size} total`
        : t`${turns} turns · ${size} total`
      : turns === 1
        ? t`${turns} turn · ${size} of text`
        : t`${turns} turns · ${size} of text`,
  estimatedSpace: (name: string, size: string) => t`Estimated space on ${name} · ${size}`,
  schedules: (routines: number, followUps: number) => {
    const repeated = routines === 1 ? t`${routines} routine` : t`${routines} routines`;
    const once = followUps === 1 ? t`${followUps} follow-up` : t`${followUps} follow-ups`;
    if (followUps === 0) return routines === 0 ? "" : repeated;
    return routines === 0 ? once : t`${repeated} and ${once}`;
  },
  schedulesInThread: (n: number) =>
    n === 1
      ? t`${n} scheduled action can’t post to the read-only original. Set up any you still need on the other computer.`
      : t`${n} scheduled actions can’t post to the read-only original. Set up any you still need on the other computer.`,
  schedulesWatching: (n: number) =>
    n === 1
      ? t`${n} automation is still watching the original for completion.`
      : t`${n} automations are still watching the original for completion.`,
  terminal: (name: string) =>
    t`A Project terminal or development server. Restart it on ${name} if needed.`,
  artifacts: t("Artifact history. Comments and sharing stay behind."),
  versions: (n: number) => (n === 1 ? t`${n} version` : t`${n} versions`),
  research: (citations: number, notes: number) =>
    citations === 1
      ? notes === 1
        ? t`Research history · ${citations} citation · ${notes} research note. No new search runs.`
        : t`Research history · ${citations} citation · ${notes} research notes. No new search runs.`
      : notes === 1
        ? t`Research history · ${citations} citations · ${notes} research note. No new search runs.`
        : t`Research history · ${citations} citations · ${notes} research notes. No new search runs.`,
  attachments: (project: boolean) =>
    project
      ? t`Attachments are copied with their messages. Open the files in the earlier conversation. Attach them again to share them with the model.`
      : t`Attachments are copied with their messages. Octant checks whether the model can use the files when you send your next message.`,
  attachment: (turn: number, size: string, image: boolean) =>
    image ? t`Turn ${turn} · ${size} · Camera metadata removed` : t`Turn ${turn} · ${size}`,
  folderProject: (project: string, access: string) => t`${project} · Strict on · ${access}`,
  workScratch: (access: string) => t`No Project · New scratch folder · Strict on · ${access}`,
  recentHistory: t("The next message includes up to 12,000 characters of recent history."),
  projectFilesStay: t("Project files"),
  scratchFolderStays: t("The original folder"),
  documents: t("Documents copied to the new folder"),
  codeProject: (project: string, branch: string, head: string) =>
    t`${project} · ${branch} at ${head}`,
  worktree: (access: string) => t`A new worktree starts there with Strict on and ${access}.`,
  filesStay: t("Files"),
  commits: (n: number, base: string, head: string) =>
    n === 1 ? t`${n} commit · ${base} → ${head}` : t`${n} commits · ${base} → ${head}`,
  commitsExplained: t(
    "Author details, full commit messages and committed changes are copied to the new worktree. Nothing is pushed or overwritten.",
  ),
  untitledCommit: t("Untitled commit"),
  changes: t("Tracked changes. The original checkout and ignored files stay behind."),
  changeState: (change: { staged: boolean; unstaged: boolean; deleted: boolean }) =>
    [
      ...(change.staged
        ? [change.deleted && !change.unstaged ? t("Staged deletion") : t("Staged edit")]
        : []),
      ...(change.unstaged ? [change.deleted ? t("Unstaged deletion") : t("Unstaged edit")] : []),
    ].join(" · "),
  newFiles: t("New files to copy"),
  newFilesFooter: t("They’ll stay untracked. Unchecked and ignored files stay behind."),
  excludedFiles: (n: number) =>
    n === 1
      ? t`${n} other new file Octant can’t safely copy`
      : t`${n} other new files Octant can’t safely copy`,

  // Confirming
  phoneAsk: (name: string) =>
    t`${name} requires phone confirmation. Asking sends the thread title for review.`,
  phoneAnswer: (name: string) =>
    t`Approve this thread within five minutes on the phone chosen on ${name}: open Threads, or Overview on an iPad. Then confirm the move here.`,
  askPhone: t("Ask phone"),
  summarize: t("Ask the agent to summarize"),
  summarizeCost: (host: string, model: string) =>
    t`Octant prepares a note for the agent at no charge. If selected, ${model} will run one summary turn on ${host}. This may incur charges.`,
  continueSwitch: t("Continue with one message"),
  continueCost: (name: string, model: string) =>
    t`${name} will send one message using ${model}. This may incur charges.`,
  continueNeedsPairing: (name: string) =>
    t`The new session waits for your next message. To send one with the move, connect this phone to ${name} with Full access.`,
  waits: t("The new session waits for your next message."),
  attachmentsPause: (name: string) =>
    t`Moves with attachments pause. Send your next message on ${name}.`,
  continueLost: (name: string) => t`Reconnect to ${name} or move and pause.`,
  message: t("Next message"),
  tooLongCheckout: t("Shorten the next message to 64 KiB or less."),
  tooLong: t("Shorten the next message."),
  movePause: t("Move and pause"),
  moveContinue: t("Move and continue"),
  moving: t("Moving…"),

  // Under way and afterwards
  uncertain: (host: string) => t`Octant lost contact. Check the move before you turn off ${host}.`,
  check: t("Check move"),
  waiting: (name: string, host: string) =>
    t`Waiting for ${name}. Keep ${host} on until the move is confirmed. You can close Octant on this phone.`,
  terminalChanged: t("Project terminal activity changed. Cancel the move and review it again."),
  schedulesChanged: t("Schedules changed. Cancel the move and review it again."),
  cancelMove: t("Cancel move"),
  retry: t("Retry"),
  moved: (name: string) => t`Moved to ${name}`,
  continuedOn: (name: string) => t`Continued on ${name}`,
  readOnly: t("This copy is read-only."),
  accepted: (name: string) => t`Your next message was accepted on ${name}.`,
  unconfirmed: (name: string) =>
    t`The next message wasn’t confirmed. Check the conversation on ${name} before sending again.`,
  openThere: t("Open there"),
  notConnected: (name: string) =>
    t`This phone isn’t connected to ${name}. Open the thread there, or connect the phone to it first.`,
  movingNotice: (name: string) => t`Moving to ${name}`,
  movingDetail: t("This thread is paused until the move is confirmed."),
  heldMoving: t("No message can be sent while the thread moves."),
  heldMoved: (name: string) => t`Continue this thread on ${name}.`,
  uncertainNotice: t("The move wasn’t confirmed"),
  uncertainDetail: t("Check it before sending another message."),
  viewMove: t("View move"),

  // The earlier conversation of a thread that arrived
  earlier: t("Earlier conversation on another computer"),
  earlierTitle: t("Earlier conversation"),
  earlierNote: t("Note for the agent"),
  you: t("You"),
  assistant: t("Assistant"),
  earlierFiles: (names: string, host: string) => t`Attached: ${names}. Open the files on ${host}.`,
} as const;
