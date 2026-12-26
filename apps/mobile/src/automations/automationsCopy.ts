import type { AutomationEventSourceCheckpoint } from "@octant/contracts";

/**
 * Every word the phone's Automations screens say, in the computer's own terms
 * wherever the computer names the same thing.
 */
export const AUTOMATIONS_COPY = {
  title: "Automations",
  automation: "Automation",
  newAutomation: "New automation",
  editAutomation: "Edit automation",
  search: "Search automations",
  retry: "Try again",
  cancel: "Cancel",

  // The list
  groups: {
    "needs-you": "Needs you",
    running: "Running",
    scheduled: "Scheduled",
    paused: "Paused",
    finished: "Finished",
    archived: "Archived",
  },
  statusFilter: "Status",
  statusAny: "Any status",
  computerFilter: "Computer",
  allComputers: "All computers",
  paused: "Paused",
  blocked: "Stopped",
  neverRan: "No runs yet",
  empty:
    "Nothing is scheduled. An automation starts work on its own, on a schedule or when something happens.",
  noneMatch: "No automation matches.",
  clearFilters: "Clear filters",
  noComputer: "Pair a computer to see its automations here.",
  notRead: {
    refused: "This phone isn't allowed to see automations there.",
    outdated: "Octant on that computer needs an update to show automations here.",
    gone: "It is no longer there, or its Project isn't open to this phone.",
    unreachable: "Couldn't reach it.",
    unavailable: "It couldn't read its automations.",
    history:
      "Automation history could not be loaded, so its automations are not shown and none are scheduled. Restart Octant on that computer to try again.",
  },
  computerNotice: (computer: string, words: string) => `${computer}: ${words}`,
  stale: (computer: string) => `${computer} is out of reach. This is what it last said.`,
  outOfReach: (computers: ReadonlyArray<string>) => `Out of reach: ${computers.join(", ")}.`,
  truncated: "Not every automation is shown.",
  pickOne: "Pick an automation to see it here.",

  // One automation
  loading: "Loading automation",
  unavailableTitle: "This automation is unavailable.",
  open: "Open",
  edit: "Edit",
  actionOn: (action: string, name: string) => `${action}: ${name}`,
  pause: "Pause",
  resume: "Resume",
  runNow: "Run now",
  sendNow: "Send now",
  cancelRun: "Cancel current run",
  archive: "Archive",
  archiveTitle: (name: string) => `Archive ${name}?`,
  archiveBody: (name: string) =>
    `Archiving stops future runs of ${name}. Past runs remain in its history.`,
  archiveConfirm: "Archive automation",
  awaitingConfirmation:
    "This run is waiting for your confirmation before starting because its provider does not support unattended runs on a personal sign-in. Confirm with Send now to start it interactively, or switch the provider to an API key or Agent Platform in Settings on the computer for unattended runs.",
  schedule: "Schedule",
  task: "Task for each run",
  whereItRuns: "Where it runs",
  computer: "Computer",
  project: "Project",
  projectUnnamed: "Project",
  mode: "Mode",
  playbook: "Playbook",
  playbookStarts: (name: string) => `Starts ${name} before each run`,
  model: "Model",
  access: "Access",
  eachRun: "Each run",
  newThreadEachRun: "Starts a new thread",
  sameThreadEachRun: "Continues in a thread",
  freshSession: "On a fresh session",
  mergesPullRequests: "Merges the pull requests it opens",
  quiet: "Quiet when there's nothing to do",
  on: "On",
  authority: "Authority",
  missedRuns: "Missed runs",
  confirmation: "Run confirmation",
  confirmedAt: (summary: string, when: string) => `${summary} Confirmed ${when}`,
  settings: "Settings for each run",
  runHistory: "Run history",
  runKinds: {
    manual: "Manual run",
    retry: "Retry",
    file: "File arrival",
    event: "Integration event",
    scheduled: "Scheduled run",
  },
  runResult: (outcome: string, summary: string) => `${outcome}. ${summary}`,
  noRuns: "This automation has not run yet.",
  openThread: "Open thread",
  openThreadOf: (when: string) => `Open the thread of the run on ${when}`,
  retryRun: "Retry run",
  moreRuns: "Load more runs",
  runsNotRead: "The run history couldn't be read.",
  cancelWait: "Cancel wait",

  // What a change came to
  done: {
    created: "Automation created.",
    updated: "Automation updated.",
    paused: "Automation paused.",
    resumed: "Automation resumed.",
    archived: "Automation archived.",
    runRequested: "Run requested.",
    runConfirmed: "Run confirmed.",
    runCancelled: "Run cancellation requested.",
    retried: "Retry requested as a new run.",
    waitStarted: "Missed finish wait started.",
    waitCancelled: "Thread wait cancelled.",
    inputSkipped: "Input skipped and automation re-armed.",
    inputRan: "Reviewed input admitted once; automation re-armed.",
    eventsSkipped: "Held events skipped. The automation is ready again with a fresh baseline.",
    activityRaised: "Activity history raised.",
    activityCleared: "Activity history cleared.",
  },
  activeRun: "This automation already has an active run. Wait for it to finish or cancel it first.",
  changedElsewhere: "This automation changed on another device. Look at it again before you go on.",
  notAllowed:
    "This phone isn't allowed to change automations there. Pair it again with Full access from the computer.",
  unconfirmed:
    "The computer didn't confirm this. It may still have happened, so check the automation before you try again.",
  noConnection: "That computer isn't connected.",

  // File input
  fileInput: "File input",
  fileFolder: "Input folder",
  startsLeft: (count: number) => `${String(count)} automatic starts remaining`,
  fileReasons: {
    "activity-history-limit":
      "This automation started more runs than its activity history holds, so it cannot tell when its input is quiet. Finish its Project threads and cleanup, then clear its activity history; it watches again after one quiet check.",
    "source-limit":
      "Choose a smaller folder or narrower filters: at most 4,096 entries, 256 matching files, 16 MiB per file and 64 MiB total can be observed.",
    "source-changed":
      "The input folder or its Project authority changed. Edit and save this setup before reviewing current input.",
    "authority-changed":
      "The input folder or its Project authority changed. Edit and save this setup before reviewing current input.",
    "known-activity":
      "Finish or stop known Project work and its cleanup, then check this input again; first-turn completion alone does not prove it is quiet.",
    "activity-unknown":
      "Finish or stop known Project work and its cleanup, then check this input again; first-turn completion alone does not prove it is quiet.",
  },
  fileGap: "Octant missed some changes. Only changed files that still exist can be recovered.",
  heldRunNow: "Run now starts a separate thread. It does not clear or re-arm this held input.",
  review: "Review and re-arm",
  reviewFiles: "Review file input",
  reviewFilesOrigin:
    "These changes may be outside arrivals or automation output; Octant cannot identify their writer.",
  reviewFilesChoice: (starts: number) =>
    `Run once starts one new thread with the confirmed settings. Skip records these files as the new baseline without a run. Either starts a new allowance of ${String(starts)} automatic runs.`,
  reviewFilesCount: (count: number) => `${String(count)} changed surviving files in this review`,
  reviewFilesMore: (count: number) => `${String(count)} more files are retained in the batch.`,
  reviewFilesNone: "No changed files remain. Choose Skip to re-arm without a run.",
  reviewChanged:
    "This input review changed. Close it and review the current batch before choosing.",
  skipInput: "Skip these changes and re-arm",
  runInput: "Run once and re-arm",
  activityHistory: "Activity history",
  activityHeld: (runs: number, limit: number) =>
    `${String(runs)} of ${String(limit)} runs held since the input was last quiet`,
  activityLimit: (maximum: number) => `Runs to hold (up to ${String(maximum)})`,
  raiseLimit: "Raise limit",
  clearHistory: "Clear history",
  clearHistoryNote:
    "Clear only once this automation's runs and their cleanup are finished; it then watches again after one quiet check.",

  // Event input
  eventInput: "Event input",
  eventSourceUnnamed: "Integration events",
  eventPhases: {
    arming: "noting what is there",
    watching: "watching",
    held: "held for your review",
    unavailable: "unavailable",
    "needs-rearm": "stopped until you re-arm it",
  } satisfies Record<AutomationEventSourceCheckpoint["phase"], string>,
  eventPaused: "paused",
  eventState: (source: string, phase: string) => `${source}: ${phase}`,
  eventNoLimit: "No limit on runs.",
  eventLimit: (limit: number, left: number) =>
    `Stops after ${String(limit)} runs, with ${String(left)} left.`,
  eventsNotRun: (count: number) =>
    `${String(count)} ${count === 1 ? "event" : "events"} did not start a run since this automation was armed, because they did not match it.`,
  deliveriesNotRun: (count: number) =>
    `${String(count)} ${count === 1 ? "delivery" : "deliveries"} did not start a run since this automation was armed: they did not match its conditions, were too old, repeated an earlier one, or folded into a later one.`,
  eventReasons: {
    "busy-input": "Events arrived during automation activity and need review.",
    "activity-history-limit":
      "This automation may still be active. Finish and review its threads and agents. If its history is full, archive it and make a new one.",
    "routine-output": "Events may come from automation output and need review.",
    "automatic-start-limit":
      "It has started as many runs as you allowed. Re-arm it to start the count again.",
    "source-limit":
      "Octant could not see everything from this source. Narrow it, or review and re-arm.",
    "events-lost":
      "Octant stopped before it recorded events it had seen, so they will not run. Review the source, then re-arm.",
    "source-changed":
      "The source changed. Check its connection, and make a new automation for a different account or source.",
  } as Readonly<Record<string, string>>,
  eventGitLabChanged:
    "The GitLab account or repository changed. Check the Project and its connection before you re-arm.",
  eventUnavailable: "The source is unavailable. Its place and allowance are kept.",
  eventGap:
    "Octant missed some events. Only the events it saw are known; unseen intermediate assignments and CI attempts cannot be reconstructed.",
  reviewEvents: "Review event input",
  reviewEventsBody:
    "Finish and review existing threads and their output. Re-arming skips all held events, establishes a new baseline and restores the automatic allowance. It starts no thread for existing events.",
  rearmEvents: "Re-arm and skip held events",

  // Making and changing one
  describe: "Describe with Octant",
  describeNote: "Say what to do and when, in your own words.",
  describeLabel: "What and when",
  describePlaceholder: "Every weekday at 9:00, summarize what changed overnight",
  describeUse: "Fill in the form",
  describeRead: (schedule: string) => `Read as: ${schedule}`,
  describeNoSchedule: "Couldn't read a schedule. Choose one below.",
  loadingChoices: "Loading what this computer offers",
  choicesUnavailable: "This computer's Projects and models couldn't be read.",
  name: "Name",
  namePlaceholder: "Morning summary",
  taskPlaceholder: "What should each run do?",
  chooseProject: "Choose a Project",
  noProjects: (mode: string) => `No ${mode} Projects are available on this computer.`,
  noProjectsCode:
    "A Code Project appears here once one of its threads has its own checkout on this computer.",
  runsWith: "Runs with",
  profile: "Execution profile",
  chooseProfile: "Choose an execution profile",
  noProfiles: "No profiles fit this choice.",
  authorityProfile: "Authority profile",
  chooseAuthority: "Choose an authority profile",
  noAuthority: "No access profiles fit this choice.",
  chooseModel: "Choose a model",
  modelNamed: (model: string, provider: string) => `${model} · ${provider}`,
  modelNotListed: (model: string) => `${model} · not available now`,
  when: "When",
  runAt: "Run at",
  startsAt: "Starts at",
  time: "Time",
  timeOfDay: "Time of day",
  repeatEvery: "Repeat every (minutes)",
  weekdays: "Weekdays",
  weekdayNames: {
    1: "Monday",
    2: "Tuesday",
    3: "Wednesday",
    4: "Thursday",
    5: "Friday",
    6: "Saturday",
    7: "Sunday",
  } as Readonly<Record<number, string>>,
  timeZone: "Timezone",
  searchTimeZones: "Search timezones",
  noTimeZones: "No timezone matches.",
  phoneTimeZone: "This phone's timezone",
  phoneTimeNote: (zone: string) => `Dates and times here are in ${zone}.`,
  serverFiles:
    "A file automation watches a folder on the computer, so a Project on a server offers no file trigger.",
  fileDirectory: "Input folder in this Project",
  fileDirectoryNote:
    "Name an existing folder inside the main Project folder. Use . for the Project root.",
  fileSuffixes: "File suffixes",
  fileSuffixesNote: "Comma-separated suffixes, or leave blank for all permitted regular files.",
  fileExclusions: "Excluded folders",
  fileExclusionsNote:
    "Comma-separated folders relative to the input folder; a separate output folder helps avoid feedback.",
  settle: "Settling time (seconds)",
  stopAfter: "Stop after this many runs",
  filePreview:
    "The first scan only sets a baseline, so existing files do not start a run. Changes made while the automation or known Project activity is busy are held for your review.",
  eventSource: "Event source",
  chooseEventSource: "Choose a connected source",
  noEventSources:
    "No event sources yet. Connect and turn on an integration in Settings on the computer.",
  eventTextNote:
    "What an event says is outside text. It cannot change this automation or what it may do.",
  pollMinutes: "Check every (minutes)",
  pollNote:
    "Octant has to be running on the computer. The first check only notes what is there and starts nothing.",
  noLimit: "No limit",
  stopAfterNote: "Leave it empty for no limit. Re-arming starts the count again.",
  pendingLimit: "Hold for review after this many events",
  pendingNote:
    "Events that arrive during a run, or that a run may have caused, always wait for you. Re-arming skips the ones that wait.",
  requiredField: (label: string) => `${label} (required)`,
  suggestionsFor: (label: string) => `${label}: known values`,
  choose: "Choose",
  thread: "Thread",
  chooseThread: "Choose a thread",
  currentThread: "Current thread",
  noThreads: (mode: string) => `This Project has no open ${mode} threads.`,
  pickThread: "Pick the thread each run continues in.",
  freshEachRun: "Start a fresh session each run",
  freshNote:
    "Each run starts on a clean session in its thread; the next message there continues from the latest run.",
  runAccess: "Access for each run",
  accessInThread:
    "Follow the thread runs each turn with its thread's access when it runs, Full access included if the thread is raised to it. Any other access picked here is what each run uses, above or below its thread's.",
  accessNewThread: "A run uses the access picked here, even above the Project's.",
  accessFull:
    "Full access means no sandbox and no prompts, so a run may change files and run commands with nobody asked. Ask first, every run asks.",
  chatAccess:
    "A Chat automation keeps Chat's limits: its thread has no files, commands, or Git, so there is no access to pick.",
  quietSetting: "Stay quiet when there's nothing to do",
  quietNote:
    "If a completed run reports nothing to do, Octant settles the thread without an alert only when it can confirm no files changed and no requests are open. The summary stays in run history.",
  mergeSetting: "Merge the pull requests it opens",
  mergeNote:
    "A run may merge the pull request its own thread opened, with nobody asked, once GitHub shows its required checks passing on the head the run saw. Off, a merge always asks.",
  confirmSetting: "I confirm these settings for every run",
  save: "Save automation",
  saveChanges: "Save changes",
  saving: "Saving…",
  fixFirst: "Before you save",
  discardTitle: "Discard this automation?",
  discardChangesTitle: "Discard your changes?",
  discard: "Discard",
  keepEditing: "Keep editing",
} as const;
