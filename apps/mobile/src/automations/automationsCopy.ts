import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { AutomationEventSourceCheckpoint } from "@octant/contracts";
import type { WebhookComparison } from "@octant/domain/webhook-condition-form";
import { t, tSense, tShared } from "../language/translate";

/**
 * Every word the phone's Automations screens say, in the computer's own terms
 * wherever the computer names the same thing.
 */
export const AUTOMATIONS_COPY = {
  title: t("Automations"),
  automation: t("Automation"),
  newAutomation: t("New automation"),
  editAutomation: t("Edit automation"),
  search: t("Search automations"),
  retry: t("Try again"),
  cancel: t("Cancel"),

  // The list
  groups: {
    "needs-you": t("Needs you"),
    running: t("Running"),
    scheduled: t("Scheduled"),
    paused: t("Paused"),
    finished: t("Finished"),
    archived: t("Archived"),
  },
  statusFilter: t("Status"),
  statusAny: t("Any status"),
  computerFilter: t("Computer"),
  allComputers: t("All computers"),
  paused: t("Paused"),
  blocked: t("Stopped"),
  neverRan: t("No runs yet"),
  empty: t(
    "Nothing is scheduled. An automation starts work on its own, on a schedule or when something happens.",
  ),
  noneMatch: t("No automation matches."),
  clearFilters: t("Clear filters"),
  noComputer: t("Pair a computer to see its automations here."),
  notRead: {
    refused: t("This phone isn't allowed to see automations there."),
    outdated: t("Octant on that computer needs an update to show automations here."),
    gone: t("It is no longer there, or its Project isn't open to this phone."),
    unreachable: t("Couldn't reach it."),
    unavailable: t("It couldn't read its automations."),
    history: t(
      "Automation history could not be loaded, so its automations are not shown and none are scheduled. Restart Octant on that computer to try again.",
    ),
  },
  computerNotice: (computer: string, words: string) => `${computer}: ${words}`,
  stale: (computer: string) => t`${computer} is out of reach. This is what it last said.`,
  outOfReach: (computers: ReadonlyArray<string>) => t`Out of reach: ${computers.join(", ")}.`,
  truncated: t("Not every automation is shown."),
  pickOne: t("Pick an automation to see it here."),

  // One automation
  loading: t("Loading automation"),
  unavailableTitle: t("This automation is unavailable."),
  open: t("Open"),
  edit: t("Edit"),
  actionOn: (action: string, name: string) => `${action}: ${name}`,
  pause: t("Pause"),
  resume: t("Resume"),
  runNow: t("Run now"),
  sendNow: t("Send now"),
  cancelRun: t("Cancel current run"),
  archive: t("Archive"),
  archiveTitle: (name: string) => t`Archive ${name}?`,
  archiveBody: (name: string) =>
    t`Archiving stops future runs of ${name}. Past runs remain in its history.`,
  archiveConfirm: t("Archive automation"),
  awaitingConfirmation: t(
    "This run is waiting for your confirmation before starting because its provider does not support unattended runs on a personal sign-in. Confirm with Send now to start it interactively, or switch the provider to an API key or Agent Platform in Settings on the computer for unattended runs.",
  ),
  schedule: t("Schedule"),
  task: t("Task for each run"),
  whereItRuns: t("Where it runs"),
  computer: t("Computer"),
  project: t("Project"),
  projectUnnamed: t("Project"),
  projectKind: t("Project type"),
  projectKinds: {
    [THREAD_ROUTE.text]: t("Text"),
    [THREAD_ROUTE.folder]: t("Folder"),
    [THREAD_ROUTE.checkout]: t("General"),
  },
  playbook: t("Playbook"),
  playbookStarts: (name: string) => t`Starts ${name} before each run`,
  model: t("Model"),
  access: t("Access"),
  eachRun: t("Each run"),
  newThreadEachRun: t("Starts a new thread"),
  sameThreadEachRun: t("Continues in a thread"),
  freshSession: t("On a fresh session"),
  mergesPullRequests: t("Merges the pull requests it opens"),
  quiet: t("Quiet when there's nothing to do"),
  on: t("On"),
  authority: t("Authority"),
  missedRuns: t("Missed runs"),
  confirmation: t("Run confirmation"),
  confirmedAt: (summary: string, when: string) => t`${tShared(summary)} Confirmed ${when}`,
  settings: t("Settings for each run"),
  runHistory: t("Run history"),
  runKinds: {
    manual: t("Manual run"),
    retry: t("Retry"),
    file: t("File arrival"),
    event: t("Integration event"),
    scheduled: t("Scheduled run"),
  },
  runResult: (outcome: string, summary: string) => `${outcome}. ${summary}`,
  noRuns: t("This automation has not run yet."),
  openThread: t("Open thread"),
  openThreadOf: (when: string) => t`Open the thread of the run on ${when}`,
  retryRun: t("Retry run"),
  moreRuns: t("Load more runs"),
  runsNotRead: t("The run history couldn't be read."),
  cancelWait: t("Cancel wait"),

  // What a change came to
  done: {
    created: t("Automation created."),
    updated: t("Automation updated."),
    paused: t("Automation paused."),
    resumed: t("Automation resumed."),
    archived: t("Automation archived."),
    runRequested: t("Run requested."),
    runConfirmed: t("Run confirmed."),
    runCancelled: t("Run cancellation requested."),
    retried: t("Retry requested as a new run."),
    waitCancelled: t("Thread wait cancelled."),
    inputSkipped: t("The files were skipped and the automation is on again."),
    inputRan: t("The files started one run."),
    eventsSkipped: t("The events that waited were skipped and the automation is on again."),
    activityRaised: t("Activity history raised."),
    activityCleared: t("Activity history cleared."),
  },
  activeRun: t(
    "This automation already has an active run. Wait for it to finish or cancel it first.",
  ),
  changedElsewhere: t(
    "This automation changed on another device. Look at it again before you go on.",
  ),
  notAllowed: t(
    "This phone isn't allowed to change automations there. Pair it again with Full access from the computer.",
  ),
  unconfirmed: t(
    "The computer didn't confirm this. It may still have happened, so check the automation before you try again.",
  ),
  noConnection: t("That computer isn't connected."),

  // File input
  fileInput: t("File input"),
  fileFolder: t("Input folder"),
  startsLeft: (count: number) => t`${String(count)} automatic starts remaining`,
  fileReasons: {
    "activity-history-limit": t(
      "Its activity history is full, so it cannot tell when its input is quiet. Finish its threads and their cleanup, then clear the history.",
    ),
    "source-limit": t(
      "Choose a smaller folder or narrower filters: at most 4,096 entries, 256 matching files, 16 MiB per file and 64 MiB total can be observed.",
    ),
    "source-changed": t(
      "The input folder or its Project authority changed. Edit and save this setup before reviewing current input.",
    ),
    "authority-changed": t(
      "The input folder or its Project authority changed. Edit and save this setup before reviewing current input.",
    ),
    "known-activity": t(
      "Finish or stop the Project's work and its cleanup, then check this input again. A thread may still be writing after its first answer.",
    ),
    "activity-unknown": t(
      "Finish or stop the Project's work and its cleanup, then check this input again. A thread may still be writing after its first answer.",
    ),
  },
  fileGap: t("Octant missed some changes. Only changed files that still exist can be recovered."),
  heldRunNow: t("Run now starts a separate thread. The held files still wait for your review."),
  review: t("Review and turn on again"),
  reviewFiles: t("Review file input"),
  reviewFilesOrigin: t(
    "These changes may come from outside or from the automation itself. Octant cannot tell which program wrote them.",
  ),
  reviewFilesChoice: (starts: number) =>
    t`Run once starts one new thread with these settings. Skip only notes what is there now and starts nothing. Either way its count of runs starts again, up to ${String(starts)}.`,
  reviewFilesCount: (count: number) =>
    count === 1
      ? t`${String(count)} changed file that still exists`
      : t`${String(count)} changed files that still exist`,
  reviewFilesMore: (count: number) => t`${String(count)} more in this review.`,
  reviewFilesNone: t("No changed files remain. Choose Skip to turn it on again without a run."),
  reviewChanged: t(
    "This input review changed. Close it and review the current batch before choosing.",
  ),
  skipInput: t("Skip these changes and turn on"),
  runInput: t("Run once and turn on"),
  activityHistory: t("Activity history"),
  activityHeld: (runs: number, limit: number) =>
    t`${String(runs)} of ${String(limit)} runs held since the input was last quiet`,
  activityLimit: (maximum: number) => t`Runs to hold (up to ${String(maximum)})`,
  raiseLimit: t("Raise limit"),
  clearHistory: t("Clear history"),
  // What follows a clear, by where the automation stands.
  clearHistoryNotes: {
    watches: t(
      "Clear only once this automation's runs and their cleanup are finished. It then watches again after one quiet check, and files that came meanwhile wait for your review.",
    ),
    "needs-review": t(
      "Clear only once this automation's runs and their cleanup are finished. It still waits for your review.",
    ),
    paused: t(
      "Clear only once this automation's runs and their cleanup are finished. Octant looks at the folder again when you resume the automation.",
    ),
  },

  // Event input
  eventInput: t("Event input"),
  eventSourceUnnamed: t("Integration events"),
  eventPhases: {
    arming: t("noting what is there"),
    watching: t("watching"),
    held: t("held for your review"),
    unavailable: t("unavailable"),
    "needs-rearm": t("stopped until you turn it on again"),
  } satisfies Record<AutomationEventSourceCheckpoint["phase"], string>,
  eventPaused: t("paused"),
  eventState: (source: string, phase: string) => `${source}: ${phase}`,
  eventNoLimit: t("No limit on runs."),
  eventLimit: (limit: number, left: number) =>
    t`Stops after ${String(limit)} runs, with ${String(left)} left.`,
  eventsNotRun: (count: number) =>
    count === 1
      ? t`${String(count)} event did not match and started no run since this automation was set up or last reviewed.`
      : t`${String(count)} events did not match and started no run since this automation was set up or last reviewed.`,
  deliveriesNotRun: (count: number) =>
    count === 1
      ? t`${String(count)} delivery started no run since this automation was set up or last reviewed. Open the automation on the computer to see why.`
      : t`${String(count)} deliveries started no run since this automation was set up or last reviewed. Open the automation on the computer to see why.`,
  eventReasons: {
    "busy-input": t("Events arrived during automation activity and need review."),
    "activity-history-limit": t(
      "It may still be active: finish and review its threads and agents. If its history is full, archive it and make a new one.",
    ),
    "routine-output": t("Events may come from automation output and need review."),
    "automatic-start-limit": t(
      "It has started as many runs as you allowed. Turn it on again to start a new count.",
    ),
    "source-limit": t(
      "Octant could not see everything from this source. Narrow it, or review it and turn it on again.",
    ),
    "events-lost": t(
      "Octant stopped before it recorded events it had seen, so they will not run. Review the source, then turn it on again.",
    ),
    "source-changed": t(
      "The source changed. Check its connection, and make a new automation for a different account or source.",
    ),
  } as Readonly<Record<string, string>>,
  eventLimitPaused: t(
    "It has started as many runs as you allowed. Resume it, then choose Review and turn on again.",
  ),
  eventGitLabChanged: t(
    "The GitLab account or repository changed. Check the Project and its connection before you turn it on again.",
  ),
  eventUnavailable: t("The source is unavailable. Its place and allowance are kept."),
  eventGap: t("Octant may have missed events while it was not checking, and cannot get them back."),
  reviewEvents: t("Review event input"),
  reviewEventsBody: t(
    "Finish and review the threads it has started first. Turning it on again skips the events that wait and what is already at the source, and counts its runs from zero.",
  ),
  rearmEvents: t("Turn on and skip the events that wait"),

  // Making and changing one
  describe: t("Describe with Octant"),
  describeNote: t("Say what to do and when, in your own words."),
  describeLabel: t("What and when"),
  describePlaceholder: t("Every weekday at 9:00, summarize what changed overnight"),
  describeUse: t("Fill in the form"),
  describeRead: (schedule: string) => t`Read as: ${schedule}`,
  describeNoSchedule: t("Couldn't read a schedule. Choose one below."),
  loadingChoices: t("Loading what this computer offers"),
  choicesUnavailable: t("This computer's Projects and models couldn't be read."),
  name: t("Name"),
  namePlaceholder: t("Morning summary"),
  taskPlaceholder: t("What should each run do?"),
  chooseProject: t("Choose a Project"),
  noProjects: t("No matching Projects on this computer."),
  noProjectsCode: t(
    "A Project appears here once one of its threads has its own checkout on this computer.",
  ),
  runsWith: t("Runs with"),
  profile: t("Execution profile"),
  chooseProfile: t("Choose an execution profile"),
  noProfiles: t("No profiles fit this choice."),
  authorityProfile: t("Authority profile"),
  chooseAuthority: t("Choose an authority profile"),
  noAuthority: t("No access profiles fit this choice."),
  chooseModel: t("Choose a model"),
  modelNamed: (model: string, provider: string) => `${model} · ${provider}`,
  modelNotListed: (model: string) => t`${model} · not available now`,
  when: t("When"),
  runAt: t("Run at"),
  startsAt: t("Starts at"),
  time: t("Time"),
  timeOfDay: t("Time of day"),
  repeatEvery: t("Repeat every (minutes)"),
  weekdays: t("Weekdays"),
  weekdayNames: {
    1: t("Monday"),
    2: t("Tuesday"),
    3: t("Wednesday"),
    4: t("Thursday"),
    5: t("Friday"),
    6: t("Saturday"),
    7: t("Sunday"),
  } as Readonly<Record<number, string>>,
  timeZone: t("Timezone"),
  searchTimeZones: t("Search timezones"),
  noTimeZones: t("No timezone matches."),
  phoneTimeZone: t("This phone's timezone"),
  phoneTimeNote: (zone: string) => t`Dates and times here are in ${zone}.`,
  waitFixed: t(
    "What this waits for can't be changed. To wait for something else, set up a new wait on the computer.",
  ),
  serverFiles: t(
    "A file automation watches a folder on the computer, so a Project on a server offers no file trigger.",
  ),
  fileDirectory: t("Input folder in this Project"),
  fileDirectoryNote: t(
    "Name an existing folder inside the main Project folder. Use . for the Project root.",
  ),
  fileSuffixes: t("File suffixes"),
  fileSuffixesNote: t("Comma-separated suffixes, or leave blank for all permitted regular files."),
  fileExclusions: t("Excluded folders"),
  fileExclusionsNote: t(
    "Folders inside the input folder, separated by commas. Exclude the folder the runs write to, so their output starts nothing.",
  ),
  settle: t("Settling time (seconds)"),
  stopAfter: t("Stop after this many runs"),
  filePreview: t(
    "The first check only notes what is there and starts nothing. Files that change while the automation or its Project is busy wait for your review.",
  ),
  eventSource: t("Event source"),
  chooseEventSource: t("Choose a connected source"),
  noEventSources: t(
    "No event sources yet. Connect and turn on an integration in Settings on the computer.",
  ),
  eventTextNote: t(
    "What an event says is outside text. It cannot change this automation or what it may do.",
  ),
  pollMinutes: t("Check every (minutes)"),
  pollNote: t(
    "Octant has to be running on the computer. The first check only notes what is there and starts nothing.",
  ),
  pollNoteWebhook: t(
    "The first check only notes what is there and starts nothing. Octant has to be running on the computer to take deliveries: one sent while it is closed may be lost.",
  ),
  noLimit: t("No limit"),
  stopAfterNote: t(
    "Leave it empty for no limit. Turning a stopped automation on again starts a new count.",
  ),
  pendingLimit: t("Hold for review after this many events"),
  pendingNote: t(
    "Events found during a run wait for your review. Turning the automation on again skips the ones that wait.",
  ),
  // What a run opens at the source it watches is found there like anybody else's.
  ownItemNotes: {
    issue: t("An issue this automation opens itself can start its next run."),
    "pull-request": t("Left off, a pull request it opens itself can start its next run."),
    "merge-request": t("Left off, a merge request it opens itself can start its next run."),
  },
  conditionField: (position: number) => t`Condition ${position} field`,
  conditionComparison: (position: number) => t`Condition ${position} comparison`,
  conditionValue: (position: number) => t`Condition ${position} value`,
  conditionWritten: (position: number) => t`Condition ${position}, as written`,
  removeCondition: (position: number) => t`Remove condition ${position}`,
  addCondition: t("Add condition"),
  commonFields: t("Common fields"),
  comparisons: {
    is: tSense("is", "comparison"),
    "is-not": tSense("is not", "comparison"),
    "starts-with": tSense("starts with", "comparison"),
    exists: tSense("is present", "comparison"),
  } satisfies Record<WebhookComparison, string>,
  requiredField: (label: string) => t`${label} (required)`,
  suggestionsFor: (label: string) => t`${label}: known values`,
  choose: t("Choose"),
  thread: t("Thread"),
  chooseThread: t("Choose a thread"),
  currentThread: t("Current thread"),
  noThreads: t("This Project has no open threads."),
  pickThread: t("Pick the thread each run continues in."),
  freshEachRun: t("Start a fresh session each run"),
  freshNote: t(
    "Each run starts on a clean session in its thread; the next message there continues from the latest run.",
  ),
  runAccess: t("Access for each run"),
  accessInThread: t(
    "Follow the thread runs each turn with its thread's access when it runs, Full access included if the thread is raised to it. Any other access picked here is what each run uses, above or below its thread's.",
  ),
  accessNewThread: t("A run uses the access picked here, even above the Project's."),
  accessFull: t(
    "Full access means no sandbox and no prompts, so a run may change files and run commands with nobody asked. Ask first, every run asks.",
  ),
  memoryProjectAccess: t("This Project has no file, command or Git access to configure."),
  quietSetting: t("Stay quiet when there's nothing to do"),
  quietNote: t(
    "If a completed run reports nothing to do, Octant settles the thread without an alert only when it can confirm no files changed and no requests are open. The summary stays in run history.",
  ),
  mergeSetting: t("Merge the pull requests it opens"),
  mergeNote: t(
    "A run may merge the pull request its own thread opened, with nobody asked, once GitHub shows its required checks passing on the head the run saw. Off, a merge always asks.",
  ),
  confirmSetting: t("I confirm these settings for every run"),
  save: t("Save automation"),
  saveChanges: t("Save changes"),
  saving: t("Saving…"),
  fixFirst: t("Before you save"),
  discardTitle: t("Discard this automation?"),
  discardChangesTitle: t("Discard your changes?"),
  discard: t("Discard"),
  keepEditing: t("Keep editing"),
} as const;
