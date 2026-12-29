import { spokenLocale, t, tSense } from "./translate";

type Pair = readonly [english: string, spoken: string];

/** Named as in the shared packages, so `scripts/mobile-language.ts` finds the phrases. */
const say = (phrase: TemplateStringsArray): Pair => [phrase.join(""), t(phrase.join(""))];

/**
 * What Octant says outside its own screens: the widgets, the Live Activity,
 * notification buttons and the share sheet. That code runs without the app, so
 * it reads these from a file the app writes. It has no plural rules, so a
 * phrase with a count uses one wording that suits every number.
 */
function wordsOutside(): ReadonlyArray<Pair> {
  return [
    // The Agent Activity widget, the Live Activity and the ongoing notification
    say`Agent Activity`,
    say`See which agents are working, waiting for you, or finished, and your latest threads.`,
    say`View unavailable`,
    say`Edit this widget to choose another view.`,
    say`Thread names are hidden here. Tap to change that.`,
    say`Open Octant to load your threads.`,
    say`No open threads`,
    say`No open threads in this view`,
    say`No active threads`,
    say`All caught up`,
    say`All threads`,
    say`View {0}`,
    say`Collection {0}`,
    say`Your computer`,
    say`Projects`,
    say`Threads`,
    say`Updated {0}`,
    say`Approval`,
    say`Input`,
    say`Approval needed`,
    say`Needs input`,
    say`Waiting for approval`,
    say`Waiting for input`,
    say`Failed`,
    say`Working`,
    say`Done`,
    say`Idle`,
    say`Out of date`,
    ["Update", tSense("Update", "news")],
    say`{0} waiting`,
    say`1 needs you`,
    say`{0} need you`,
    say`{0} failed`,
    ["{0} working", tSense("{0} working", "count")],
    ["{0} done", tSense("{0} done", "count")],
    say`{0} out of date`,
    say`{0} wait`,
    say`{0} live`,
    say`{0}/{1} tasks`,
    say`1 step`,
    ["{0} steps", tSense("{0} steps", "count")],
    say`Turn elapsed`,
    // Android's widget and notification channels
    say`Choose view`,
    say`Change widget view, {0}`,
    say`Open Octant to load saved views`,
    say`Open Octant to refresh`,
    say`No matching threads`,
    say`Live agent status`,
    say`Thread updates`,
    // The usage widget
    say`Usage`,
    say`See how much of each plan's limits your provider accounts have used.`,
    say`No plan usage to show right now.`,
    say`Turn on “Show usage in widgets” in Octant’s Usage page.`,
    // Notification buttons
    say`Review`,
    say`Reply`,
    say`Follow up`,
    say`Snooze`,
    say`View activity`,
    // The Control Centre button and its choices
    say`Open Octant`,
    say`Choose a project, start a draft, review decisions, or open a saved view.`,
    say`Open Project`,
    say`Start Draft`,
    say`Review Decisions`,
    // The share sheet
    say`Items: {0}`,
    say`Saving…`,
    say`Saved. Open Octant to send.`,
    say`Could not save shared items for Octant.`,
    say`Octant already has 5 shares waiting. Open Octant to send or discard them first.`,
    say`You can share at most 16 items to Octant at once.`,
    say`A shared item is larger than 10 MB.`,
    say`Shared items together are larger than 40 MB.`,
    say`A shared item is empty.`,
    say`Could not convert this HEIC photo to JPEG.`,
    say`Only http and https links can be shared to Octant.`,
    say`Only content shared by an app can be saved to Octant.`,
    say`Nothing could be saved from this share.`,
  ];
}

/** The closed wording of an alert, which a computer sends in English. */
function alertsFromComputers(): ReadonlyArray<Pair> {
  return [
    say`A paired computer has an update`,
    say`Thread completed`,
    say`Waiting for you`,
    say`Thread failed`,
    say`Approval needed`,
    say`Tests failed`,
    say`Pull request checks failed`,
    say`Pull request ready to merge`,
    say`Thread still running`,
    say`Automation completed`,
    say`Automation waiting`,
    say`Automation failed`,
    say`Automation needs approval`,
    say`A move is waiting for your phone`,
    say`More threads finished`,
    say`More thread updates`,
    say`Test notification`,
    say`New device`,
    say`Joined the hub`,
    say`your paired computer`,
    say`another computer`,
    say`On {0}`,
    say`To {0}`,
    say`{0} more`,
    say`Paired with {0}`,
  ];
}

/** The words as the widgets, notifications and share sheet read them. */
export function outsideWords(): string {
  return JSON.stringify({
    v: 1,
    locale: spokenLocale(),
    words: Object.fromEntries(wordsOutside()),
    alerts: Object.fromEntries(alertsFromComputers()),
  });
}
