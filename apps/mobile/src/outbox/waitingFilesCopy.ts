/** Every word about files, and new threads, that wait on the phone. */
export const WAITING_FILES_COPY = {
  // Before anything is chosen.
  sheetHelp:
    "Files wait on this phone and go up when your computer is back. Up to 10 MB each, 20 in a message and 200 MB on this phone.",
  // Why a file was not taken.
  empty: (name: string): string => `${name} is empty.`,
  tooLarge: (name: string): string => `${name} is larger than 10 MB, the most your computer takes.`,
  unreadable: (name: string): string => `${name} could not be read. Choose it again.`,
  phoneFull: (name: string): string =>
    `${name} would take the files waiting on this phone past 200 MB. Send or delete some first.`,
  noRoom: "This phone is out of space, so the files cannot wait here. Free some and try again.",
  noCopy: (name: string): string =>
    `This phone has no copy of ${name}, so it cannot wait here. Remove it, or send when your computer is back.`,
  tooMany: (limit: number): string => `A message carries at most ${limit} files.`,
  // While it waits.
  keeping: "Saving…",
  files: (count: number): string => (count === 1 ? "1 file" : `${count} files`),
  uploading: (at: number, count: number): string => `Uploading ${at} of ${count}`,
  starting: "Starting the thread",
  // Why it came back.
  fileRefused: (name: string, reason: string): string => `${name}: ${reason}`,
  lost: (name: string): string =>
    `${name} is no longer on this phone. Edit the message to send it without that file.`,
  listBroken: "Its files could not be read on this phone. Edit the message to add them again.",
  startBroken: "What this thread was to be could not be read. Edit it to choose again.",
  notBack: (names: string): string => `Not on this phone anymore: ${names}. Add it again.`,
  heldRefused: (name: string, reason: string): string => `${name}: ${reason} Remove it to send.`,
  // The composer.
  onPhone: (name: string): string => `${name}, waiting on this phone`,
  goingUp: (name: string): string => `${name}, uploading`,
  notTaken: (name: string): string => `${name}, not taken by your computer`,
  // A thread that waits to be made.
  newChat: "New Chat",
  newThread: "New thread",
  newThreadIn: (project: string): string => `New thread in ${project}`,
  newThreadHint: (computer: string): string =>
    `${computer} can't be reached. Your thread waits on this phone and starts when it is back.`,
  newThreadWaits: (computer: string): string =>
    `Waiting in the Outbox. It starts when ${computer} is back.`,
  newThreadSend: "Start when your computer is back",
  usualModel: "Usual model",
  noProjects:
    "Projects on this computer have not been read yet, so only a thread without a Project can wait.",
  notWhileAway: {
    terminal: "A terminal session is read on your computer. Remove it to let this thread wait.",
    coordinator: "A coordinator starts only while your computer answers. Choose Thread to wait.",
    check:
      "The branch is checked with your computer. Choose Start right away to let this thread wait.",
    branch: "A linked branch is checked with your computer. Remove it to let this thread wait.",
    todo: "A to-do is linked by your computer. Remove it to let this thread wait.",
    issue: "Your computer reads the issue. Remove it to let this thread wait.",
    unanswered: "Your computer may already have started this. Send again when it is back.",
  },
} as const;
