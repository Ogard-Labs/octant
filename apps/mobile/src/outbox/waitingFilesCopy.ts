import { t, tShared } from "../language/translate";
/** Every word about files, and new threads, that wait on the phone. */
export const WAITING_FILES_COPY = {
  // Before anything is chosen.
  sheetHelp: t(
    "Files wait on this phone and go up when your computer is back. Up to 10 MB each, 20 in a message and 200 MB on this phone.",
  ),
  // Why a file was not taken.
  empty: (name: string): string => t`${name} is empty.`,
  tooLarge: (name: string): string =>
    t`${name} is larger than 10 MB, the most your computer takes.`,
  unreadable: (name: string): string => t`${name} could not be read. Choose it again.`,
  phoneFull: (name: string): string =>
    t`${name} would take the files waiting on this phone past 200 MB. Send or delete some first.`,
  noRoom: t("This phone is out of space, so the files cannot wait here. Free some and try again."),
  noCopy: (name: string): string =>
    t`This phone has no copy of ${name}, so it cannot wait here. Remove it, or send when your computer is back.`,
  tooMany: (limit: number): string => t`A message carries at most ${limit} files.`,
  // While it waits.
  keeping: t("Saving…"),
  files: (count: number): string => (count === 1 ? t("1 file") : t`${count} files`),
  uploading: (at: number, count: number): string => t`Uploading ${at} of ${count}`,
  starting: t("Starting the thread"),
  // Why it came back.
  changed: t("Attachments updated. Review the message and send again."),
  noLongerHeld: t("This message changed. Check the Outbox before continuing."),
  fileRefused: (name: string, reason: string): string => `${name}: ${reason}`,
  lost: (name: string): string =>
    t`${name} is no longer on this phone. Edit the message to send it without that file.`,
  listBroken: t("Its files could not be read on this phone. Edit the message to add them again."),
  startBroken: t("What this thread was to be could not be read. Edit it to choose again."),
  notBack: (names: string): string => t`Not on this phone anymore: ${names}. Add it again.`,
  heldRefused: (name: string, reason: string): string =>
    t`${name}: ${tShared(reason)} Remove it to send.`,
  // The composer.
  onPhone: (name: string): string => t`${name}, waiting on this phone`,
  goingUp: (name: string): string => t`${name}, uploading`,
  notTaken: (name: string): string => t`${name}, not taken by your computer`,
  // A thread that waits to be made.
  newChat: t("New Chat"),
  newThread: t("New thread"),
  newThreadIn: (project: string): string => t`New thread in ${project}`,
  newThreadHint: (computer: string): string =>
    t`${computer} can't be reached. Your thread waits on this phone and starts when it is back.`,
  newThreadWaits: (computer: string): string =>
    t`Waiting in the Outbox. It starts when ${computer} is back.`,
  newThreadSend: t("Start when your computer is back"),
  usualModel: t("Usual model"),
  noProjects: t(
    "Projects on this computer have not been read yet, so only a thread without a Project can wait.",
  ),
  notWhileAway: {
    terminal: t("A terminal session is read on your computer. Remove it to let this thread wait."),
    coordinator: t("A coordinator starts only while your computer answers. Choose Thread to wait."),
    check: t(
      "The branch is checked with your computer. Choose Start right away to let this thread wait.",
    ),
    branch: t("A linked branch is checked with your computer. Remove it to let this thread wait."),
    todo: t("A to-do is linked by your computer. Remove it to let this thread wait."),
    issue: t("Your computer reads the issue. Remove it to let this thread wait."),
    unanswered: t("Your computer may already have started this. Send again when it is back."),
  },
} as const;
