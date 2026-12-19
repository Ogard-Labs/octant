import { decodeUtcTimestamp } from "@octant/contracts";
import type {
  ActivityCardSource,
  ActivityKind,
  ActivityQuery,
  ActivityRecord,
  ActivityView,
  ActivityRangeChoice,
} from "@octant/contracts/code-home-activity";
import type { OctantMode } from "@octant/contracts/modes";
import type { HomeCardCustomization } from "@octant/contracts/shell";
import {
  DEFAULT_HOME_ACTIVITY,
  resolveActivityRange,
  type ActivityRangeResult,
  type ActivityWindow as ResolvedWindow,
} from "@octant/domain/activity-range-policy";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { absoluteTimeFormatter, relativeTimeLabel } from "../lib/relativeTime";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton, octantButtonClassName } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { X } from "../ui/icons";
import { ActivityRangeField, activityRangeLabel } from "./ActivityRangeField";
import {
  HOME_COUNT_CAPTIONS,
  LOADING,
  figuresReading,
  type HomeCount,
  type HomeWidgetReading,
} from "./board/reading";
import type { ActivityReadSource, HomeBoardSources, HomeSharedReads } from "./board/reads/sources";
import "./code-home-activity.css";

/** Where a record's "Open thread" navigates: enough to find the thread in
 * live navigation or reopen it from the archive. */
export interface ActivityThreadTarget {
  readonly mode: OctantMode;
  readonly threadId: string;
  readonly title: string;
  readonly projectId?: string;
}

type ActivityRead = ActivityReadSource["read"];

interface ActivityCardInput {
  readonly card: ActivityKind;
  readonly title: string;
  readonly range: ActivityRangeChoice;
  readonly source: ActivityCardSource;
  readonly read: ActivityRead;
  /** The client's calendar the range resolved under; part of the read's scope. */
  readonly timeZone: string;
  readonly weekStartsOn: number;
  /** Absent when the range could not resolve; the count says so and reads nothing. */
  readonly query: ActivityQuery | undefined;
  /** "Mar 9, 9:30 AM – Mar 16, 9:30 AM", or "Everything recorded" for Total. */
  readonly windowText: string;
}

function clientTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
}

function localeWeekStartsOn(): number {
  // A calendar week starts where the locale says; a runtime that can read it
  // only through the older `weekInfo` field still answers, and one with
  // neither falls back to Monday rather than an arbitrary day.
  try {
    const language = typeof navigator === "undefined" ? "en-US" : navigator.language;
    const locale = new Intl.Locale(language) as Intl.Locale & {
      getWeekInfo?: () => { readonly firstDay: number };
      weekInfo?: { readonly firstDay: number };
    };
    const first = locale.getWeekInfo?.().firstDay ?? locale.weekInfo?.firstDay;
    if (typeof first === "number" && Number.isFinite(first)) return first % 7;
  } catch {
    // fall through to the default
  }
  return 1;
}

function contractWindow(window: ResolvedWindow) {
  return {
    from:
      window.startMs === null ? null : decodeUtcTimestamp(new Date(window.startMs).toISOString()),
    until: decodeUtcTimestamp(new Date(window.endMs).toISOString()),
  };
}

function windowLabel(window: ResolvedWindow): string {
  if (window.startMs === null) return "Everything recorded";
  return `${absoluteTimeFormatter.format(new Date(window.startMs))} – ${absoluteTimeFormatter.format(new Date(window.endMs))}`;
}

/** "yesterday", "last week": what the comparison delta is measured against. */
function previousPeriodLabel(range: ActivityRangeChoice): string {
  switch (range.kind) {
    case "today":
      return "yesterday";
    case "last-24-hours":
      return "the previous 24 hours";
    case "yesterday":
      return "the day before";
    case "this-week":
      return "last week";
    case "this-month":
      return "last month";
    case "last-month":
      return "the month before";
    case "this-year":
      return "last year";
    case "total":
      return "before";
    case "custom":
      return "the days before";
  }
}

function sourceName(source: ActivityCardSource): string {
  return source === "github" ? "Your GitHub account" : "Recorded by Octant";
}

function sourceLabel(view: ActivityView): string {
  return sourceName(view.source);
}

function fallbackLabel(view: ActivityView, count: number): string | undefined {
  const detail =
    count === 0 ? ". Octant has no records for this period." : " — showing what Octant recorded.";
  switch (view.fallback) {
    case "no-github-connection":
      return `GitHub is not connected${detail}`;
    case "insecure-github-storage":
      return `GitHub sign-in is not stored safely${detail}`;
    default:
      return undefined;
  }
}

/**
 * Some repositories live on a GitHub host with no sign-in: the line names the
 * host and the command that signs in, since that is what fills the count.
 */
function signedOutLabel(hosts: ReadonlyArray<string>): string {
  const [only] = hosts;
  if (hosts.length === 1 && only !== undefined) {
    return `Not signed in to ${only}. Run gh auth login --hostname ${only}.`;
  }
  if (hosts.length === 0) return "Only part of this history could be read.";
  return `Not signed in to ${hosts.slice(0, -1).join(", ")} and ${hosts.at(-1) ?? ""}. Run gh auth login --hostname for each.`;
}

/** The quiet line a card or a page shows when the read could not finish. */
function reasonLabel(view: ActivityView): string {
  switch (view.reason) {
    case "not-recorded":
      return "Not recorded yet.";
    case "not-connected":
      // A signed-out account answers as the Octant fallback, never with this
      // reason: here the account is connected but the read had nothing it
      // could reach (GitHub activity off, a missing read scope, or no Project
      // on GitHub). "Not connected." under "Your GitHub account" sat beside
      // that account's own issues and pull requests (maintainer report,
      // 2026-11-29).
      return "GitHub activity is not available for your Projects.";
    case "not-checked":
      return "Not checked yet.";
    case "signed-out":
      return signedOutLabel(view.signedOutHosts ?? []);
    case "incomplete":
      return "Only part of this history could be read.";
    case "rate-limited":
      return "The source's rate limit was reached.";
    case "read-failed":
      return "Could not be read.";
    case "expired":
      return "This read expired. Open the records again to see the latest.";
    case "authorization-changed":
      return "Access changed — open it again to retry.";
    default:
      return view.status === "unavailable"
        ? view.source === "github"
          ? "Octant could not read GitHub."
          : "Octant could not read this activity."
        : "Only part of this history could be read.";
  }
}

/** A narrow figure keeps the full explanation on hover and for assistive technology. */
function activityIssue(view: ActivityView): Pick<HomeCount, "note" | "shortNote"> {
  const note = reasonLabel(view);
  switch (view.reason) {
    case "signed-out":
      return {
        note,
        shortNote: view.signedOutHosts?.length ? "Sign-in required" : "Partial history",
      };
    case "rate-limited":
      return { note, shortNote: "Rate limited" };
    case "incomplete":
      return { note, shortNote: "Partial history" };
    case "authorization-changed":
      return { note, shortNote: "Access changed" };
    case "expired":
      return { note, shortNote: "Expired" };
    case "not-recorded":
    case "not-checked":
    case "read-failed":
      return { note };
    default:
      return { note, shortNote: view.status === "partial" ? "Partial history" : "Unavailable" };
  }
}

/**
 * A view plus the input it was read under, kept together: a refresh may
 * retain it while the new query's dates have already resolved, and the
 * records it opens are labelled and paged by the window they came from,
 * never by a newer resolution.
 */
interface ActivityAnswer {
  readonly view: ActivityView;
  readonly input: ActivityCardInput;
}

interface CardRead {
  readonly phase: "loading" | "refreshing" | "settled";
  readonly answer?: ActivityAnswer;
  /** A refresh failed but a previous view is still shown. */
  readonly stale?: boolean;
}

/**
 * Stands in for the read where the host offers none. Every count then has no
 * query, so it is never called.
 */
const NO_ACTIVITY_READ: ActivityRead = () =>
  Promise.reject(new Error("This window cannot read activity."));

/**
 * This week's read: the four counts for the board's timeframe, each with
 * its comparison, and the records each opens. A count reads once per mount,
 * timeframe or source change and Refresh, and never polls. A count pinned to
 * a timeframe of its own before the board stays in the settings unread: the
 * board has one timeframe.
 */
export function useHomeActivityReading(
  sources: HomeBoardSources,
  shared: HomeSharedReads,
): HomeWidgetReading {
  const source = sources.activity;
  const epoch = shared.generation;
  const { sharedRange, source: history } = source?.choice ?? DEFAULT_HOME_ACTIVITY;
  const read = source?.read ?? NO_ACTIVITY_READ;
  const timeZone = useMemo(() => clientTimeZone(), []);
  const localeWeekStart = useMemo(() => localeWeekStartsOn(), []);
  const weekStartsOn = source?.weekStartsOn ?? localeWeekStart;
  // One clock snapshot per choice and Refresh: every count resolves against
  // the same "now", so their windows cannot disagree.
  const nowMs = useMemo(() => Date.now(), [sharedRange, history, epoch]);
  // Any change rebuilds all four candidates; each count keeps its previous
  // input while its own question, the Refresh count and the read client are
  // unchanged, so a source change never re-reads runs.
  const inputs = useMemo(() => {
    const resolved = resolveActivityRange({ range: sharedRange, nowMs, timeZone, weekStartsOn });
    const input = (card: ActivityKind): ActivityCardInput => {
      const countSource: ActivityCardSource = card === "runs" ? "octant" : history;
      return {
        card,
        title: HOME_COUNT_CAPTIONS[card],
        range: sharedRange,
        source: countSource,
        read,
        timeZone,
        weekStartsOn,
        query:
          source === undefined || resolved.status !== "ready"
            ? undefined
            : {
                kind: "read",
                card,
                source: countSource,
                current: contractWindow(resolved.current),
                ...(resolved.comparison === null
                  ? {}
                  : { comparison: contractWindow(resolved.comparison) }),
              },
        windowText: resolved.status === "ready" ? windowLabel(resolved.current) : "No window",
      };
    };
    return {
      merged: input("prs-merged"),
      closed: input("issues-closed"),
      published: input("releases-published"),
      runs: input("runs"),
    };
  }, [history, nowMs, read, sharedRange, source, timeZone, weekStartsOn]);
  const open = {
    onOpenThread: source?.onOpenThread ?? ignoreThread,
    onOpenExternal: source?.onOpenExternal,
  };
  const counts = [
    useActivityCount(inputs.merged, epoch, open),
    useActivityCount(inputs.closed, epoch, open),
    useActivityCount(inputs.published, epoch, open),
    useActivityCount(inputs.runs, epoch, open),
  ];
  if (source === undefined) {
    return { status: "unavailable", sentence: "This window cannot read activity." };
  }
  if (counts.every((count) => count.figure.value === undefined)) return LOADING;
  return figuresReading(
    counts.map((count) => count.figure),
    counts.map((count) => (
      <OctantDialogPresence key={count.figure.figure}>{count.records}</OctantDialogPresence>
    )),
  );
}

function ignoreThread(): void {}

interface RecordsNavigation {
  readonly onOpenThread: (target: ActivityThreadTarget) => void;
  readonly onOpenExternal: ((url: string) => void) | undefined;
}

/** One count's read, as the figure the tile draws and the records it opened. */
function useActivityCount(
  candidate: ActivityCardInput,
  epoch: number,
  navigation: RecordsNavigation,
): { readonly figure: HomeCount; readonly records: ReactNode } {
  // The input this count reads, opens records for and labels its window from
  // is the retained one.
  const input = useEffectiveCardInput(candidate, epoch);
  const { read, drill, openRecords, closeRecords, renewAfterStale } = useActivityCardContent(
    input,
    epoch,
  );
  return {
    figure: activityFigure(input, read, openRecords),
    records:
      drill === undefined ? null : (
        <ActivityRecordsDialog
          input={drill.input}
          onClose={closeRecords}
          onOpenExternal={navigation.onOpenExternal}
          onOpenThread={navigation.onOpenThread}
          onStale={renewAfterStale}
          view={drill.view}
        />
      ),
  };
}

/**
 * What a count says: its value, then one line under it. The line is the
 * comparison with the period before, or, where the count is not the whole
 * answer, why: a fallback to what Octant recorded, a failed refresh, a
 * partial or unreadable history. Where it was read is the count's tooltip.
 */
function activityFigure(
  input: ActivityCardInput,
  read: CardRead,
  openRecords: () => void,
): HomeCount {
  const view = read.answer?.view;
  const base = { kind: "count", figure: input.card } as const;
  if (view === undefined) {
    if (read.phase === "loading") return base;
    return {
      ...base,
      value: "—",
      note:
        input.query === undefined
          ? "This timeframe could not be resolved."
          : "Octant could not read this activity.",
      shortNote: input.query === undefined ? "Invalid timeframe" : "Read failed",
      source: sourceName(input.source),
    };
  }
  const source = sourceName(view.source);
  if (view.status === "unavailable") {
    return { ...base, value: "—", ...activityIssue(view), source };
  }
  const count = view.count ?? view.records.length;
  const fallback = fallbackLabel(view, count);
  // An empty local journal or a partial read cannot establish a GitHub zero.
  const unknown = count === 0 && (fallback !== undefined || view.status === "partial");
  let context: Pick<HomeCount, "note" | "shortNote">;
  if (read.stale === true) {
    context = {
      note:
        view.checkedAt === undefined
          ? "The last refresh failed."
          : `Checked ${relativeTimeLabel(view.checkedAt)} — the last refresh failed.`,
      shortNote: "Refresh failed",
    };
  } else if (view.status === "partial") {
    context = { shortNote: "Partial history", ...activityIssue(view) };
  } else if (fallback !== undefined) {
    context = { note: fallback, shortNote: unknown ? "Unavailable" : "Octant only" };
  } else {
    context = {
      note:
        count === 0
          ? emptyLabelFor(view, input.range)
          : view.comparisonCount !== undefined
            ? comparisonText(count - view.comparisonCount, input.range)
            : source,
    };
  }
  // A zero can still hold records: runs that finished only failed or
  // canceled keep their records, so All finished stays reachable.
  const opens =
    view.snapshotId !== undefined &&
    (count > 0 || (view.finished?.failed ?? 0) + (view.finished?.canceled ?? 0) > 0);
  return {
    ...base,
    value: unknown ? "—" : String(count),
    ...context,
    source,
    ...(opens ? { onOpen: openRecords } : {}),
  };
}

/**
 * The board's timeframe, a control in Home's header. On the overview it was
 * This week's heading, a menu whose down chevron stood among headings that
 * open a page with a right one.
 */
export function ActivityTimeframeField(props: {
  readonly customization: HomeCardCustomization;
  readonly onCustomizationChange: (next: HomeCardCustomization) => void;
  /** Overrides the locale's week start; absent reads the client's own. */
  readonly weekStartsOn?: number;
}) {
  const activity = props.customization.activity ?? DEFAULT_HOME_ACTIVITY;
  const timeZone = useMemo(() => clientTimeZone(), []);
  const localeWeekStart = useMemo(() => localeWeekStartsOn(), []);
  const weekStartsOn = props.weekStartsOn ?? localeWeekStart;
  const resolve = useMemo(
    () =>
      (range: ActivityRangeChoice): ActivityRangeResult =>
        resolveActivityRange({ range, nowMs: Date.now(), timeZone, weekStartsOn }),
    [timeZone, weekStartsOn],
  );
  return (
    <ActivityRangeField
      label="Activity timeframe"
      onChange={(range) =>
        props.onCustomizationChange({
          ...props.customization,
          activity: { ...activity, sharedRange: range },
        })
      }
      resolve={resolve}
      value={activity.sharedRange}
    />
  );
}

/**
 * The parts of a card read an explicit refresh may hold on to: same card,
 * source, range choice and the calendar it resolved under. Any of them
 * moving means the last answer belongs to a different question and must not
 * stay on screen or keep its snapshot pageable.
 */
function activityScopeKey(input: ActivityCardInput): string {
  return JSON.stringify([
    input.card,
    input.source,
    input.range.kind,
    input.range.kind === "custom" ? input.range.startDate : null,
    input.range.kind === "custom" ? input.range.endDate : null,
    input.timeZone,
    input.weekStartsOn,
  ]);
}

/**
 * The candidate input this count's read actually stands on. A change to any
 * count rebuilds every candidate, so each keeps its previous input while its
 * own scope, the refresh epoch and the read client are unchanged — a
 * sibling's change or a repaint then never re-reads it.
 */
function useEffectiveCardInput(candidate: ActivityCardInput, epoch: number): ActivityCardInput {
  const scope = activityScopeKey(candidate);
  const [prior, setPrior] = useState(() => ({ scope, epoch, input: candidate }));
  if (prior.scope === scope && prior.epoch === epoch && prior.input.read === candidate.read) {
    return prior.input;
  }
  setPrior({ scope, epoch, input: candidate });
  return candidate;
}

/** What one count needs from its read: the answer plus the drill-down it opened. */
interface ActivityCardView {
  readonly read: CardRead;
  readonly drill: ActivityAnswer | undefined;
  readonly openRecords: () => void;
  readonly closeRecords: () => void;
  /** A records page found the snapshot stale: re-read so reopening retries. */
  readonly renewAfterStale: () => void;
}

/**
 * One count's read. The read is keyed on the query alone: a sibling's change
 * or a repaint never re-reads, an explicit Refresh does (keeping the last
 * answer on screen), and a changed timeframe or source clears the drill-down
 * with it.
 */
function useActivityCardContent(input: ActivityCardInput, epoch: number): ActivityCardView {
  const [read, setRead] = useState<CardRead>({ phase: "loading" });
  const [drill, setDrill] = useState<ActivityAnswer | undefined>(undefined);
  const [renewed, setRenewed] = useState(0);
  const consumedEpoch = useRef(0);
  const consumedRenew = useRef(0);
  const consumedScope = useRef<string | undefined>(undefined);
  const consumedReader = useRef(input.read);
  useEffect(() => {
    const scope = activityScopeKey(input);
    // A rebuilt read client is a new authority: the last answer and its
    // snapshot belong to the old one and must not be retained on refresh.
    const scopeChanged =
      consumedReader.current !== input.read ||
      (consumedScope.current !== undefined && consumedScope.current !== scope);
    consumedScope.current = scope;
    consumedReader.current = input.read;
    const refresh = epoch > consumedEpoch.current;
    consumedEpoch.current = Math.max(consumedEpoch.current, epoch);
    // A renew after a stale page is a quiet re-read of the same question:
    // not a refresh, so the server cache decides, and the open dialog keeps
    // its frozen view and its alert rather than closing under the warning.
    const renew = renewed > consumedRenew.current;
    consumedRenew.current = Math.max(consumedRenew.current, renewed);
    // A scope change — new timeframe, source or host — retires the view and
    // any drill-down it opened; an explicit refresh keeps the last answer up
    // only while it still answers the same scope.
    if (scopeChanged || (!refresh && !renew)) setDrill(undefined);
    if (input.query === undefined) {
      setRead({ phase: "settled" });
      return undefined;
    }
    setRead((previous) =>
      (refresh || renew) && !scopeChanged && previous.answer !== undefined
        ? { phase: "refreshing", answer: previous.answer }
        : { phase: "loading" },
    );
    const query = refresh ? { ...input.query, refresh: true } : input.query;
    let active = true;
    input.read(query).then(
      (view) => {
        if (!active) return;
        // A fresh answer with no navigable basis — unavailable or a labeled
        // fallback — retires the last snapshot's open records dialog too.
        if (view.status === "unavailable" || view.fallback !== undefined) setDrill(undefined);
        setRead({ phase: "settled", answer: { view, input } });
      },
      () => {
        if (!active) return;
        setRead((previous) =>
          previous.answer !== undefined
            ? { phase: "settled", answer: previous.answer, stale: true }
            : { phase: "settled" },
        );
      },
    );
    return () => {
      active = false;
    };
  }, [input, epoch, renewed]);
  return {
    read,
    drill,
    openRecords: () => setDrill(read.answer),
    closeRecords: () => setDrill(undefined),
    renewAfterStale: () => setRenewed((count) => count + 1),
  };
}

/** "+7 vs last week", "−2 vs last week" or "Same as last week". */
function comparisonText(delta: number, range: ActivityRangeChoice): string {
  if (delta === 0) return `Same as ${previousPeriodLabel(range)}`;
  return `${delta > 0 ? `+${delta}` : `−${-delta}`} vs ${previousPeriodLabel(range)}`;
}

function emptyLabelFor(view: ActivityView, range: ActivityRangeChoice): string {
  switch (view.reason) {
    case "not-recorded":
      return "Nothing is recorded yet.";
    case "not-checked":
      return "Not checked yet.";
    default:
      return `None ${range.kind === "total" ? "yet" : activityRangeLabel(range).toLowerCase()}.`;
  }
}

/** What the drill-down pages: the snapshot the first read froze. */
function ActivityRecordsDialog(props: {
  readonly view: ActivityView;
  readonly input: ActivityCardInput;
  readonly onClose: () => void;
  readonly onOpenThread: RecordsNavigation["onOpenThread"];
  readonly onOpenExternal: RecordsNavigation["onOpenExternal"];
  /** A page answered `expired` or `authorization-changed`: the count re-reads so the next open retries. */
  readonly onStale: () => void;
}) {
  const titleId = useId();
  const [records, setRecords] = useState<ReadonlyArray<ActivityRecord>>(props.view.records);
  const [nextOffset, setNextOffset] = useState(props.view.nextOffset);
  const [allFinished, setAllFinished] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pageError, setPageError] = useState<string | undefined>(undefined);
  const requestId = useRef(0);
  const finished = props.view.finished;

  const load = (offset: number, mode: "filtered" | "all", append: boolean) => {
    const snapshotId = props.view.snapshotId;
    if (snapshotId === undefined) {
      setPageError("This view cannot be paged.");
      return;
    }
    // A slower earlier answer must never publish after a newer request (a
    // mode switch or another page) has started.
    const generation = ++requestId.current;
    setLoading(true);
    setPageError(undefined);
    props.input
      .read({
        kind: "page",
        snapshotId,
        offset,
        ...(mode === "all" ? { allFinished: true } : {}),
      })
      .then(
        (page) => {
          if (generation !== requestId.current) return;
          setLoading(false);
          if (page.status === "unavailable") {
            if (page.reason === "expired" || page.reason === "authorization-changed") {
              // A dead snapshot's rows must not stay navigable.
              setRecords([]);
              setNextOffset(undefined);
              props.onStale();
            }
            setPageError(reasonLabel(page));
            return;
          }
          setRecords((previous) => (append ? [...previous, ...page.records] : page.records));
          setNextOffset(page.nextOffset);
        },
        () => {
          if (generation !== requestId.current) return;
          setLoading(false);
          setPageError("The page could not be read.");
        },
      );
  };

  return (
    <OctantDialog
      className="code-home-activity-records"
      label={`${props.input.title} records`}
      labelledBy={titleId}
      onClose={props.onClose}
      open
    >
      <div className="octant-dialog__head code-home-activity-records__head">
        <div>
          <h2 className="octant-dialog__title" id={titleId}>
            {props.input.title}
          </h2>
          <p className="oct-meta code-home-activity-records__scope">
            {activityRangeLabel(props.input.range)} · {props.input.windowText} ·{" "}
            {sourceLabel(props.view)}
          </p>
        </div>
        <OctantButton
          aria-label="Close records"
          onClick={props.onClose}
          size="icon"
          type="button"
          variant="ghost"
        >
          <X aria-hidden="true" size={16} />
        </OctantButton>
      </div>
      {props.input.card === "runs" && finished !== undefined ? (
        <div className="code-home-activity-records__finished">
          <p className="oct-meta">
            {finished.successful} successful · {finished.failed} failed · {finished.canceled}{" "}
            canceled
          </p>
          <label className="code-home-activity-records__all-finished">
            {/* The label wraps the switch so its text toggles it; the switch
                already speaks "All finished", so the visible copy stays out of
                the accessible tree to keep the name from doubling. */}
            <span aria-hidden="true" className="oct-row-detail">
              All finished
            </span>
            <OctantSwitch
              checked={allFinished}
              label="All finished"
              onCheckedChange={(next) => {
                setAllFinished(next);
                // The list must never show one mode's rows under the other
                // mode's switch: it clears and refills from the same snapshot.
                setRecords([]);
                setNextOffset(undefined);
                load(0, next ? "all" : "filtered", false);
              }}
            />
          </label>
        </div>
      ) : null}
      {pageError !== undefined ? (
        <OctantAlert className="code-home-activity-records__error" layout="row" tone="warning">
          {pageError}
        </OctantAlert>
      ) : null}
      {records.length === 0 ? (
        pageError === undefined ? (
          <p className="oct-row-detail code-home-activity-records__empty">
            {loading ? "Loading…" : "Nothing in this range."}
          </p>
        ) : null
      ) : (
        <ul aria-label="Records" className="code-home-activity-records__list">
          {records.map((record) => (
            <ActivityRecordRow
              key={`${record.id}:${record.occurredAt}`}
              onOpenExternal={props.onOpenExternal}
              onOpenThread={props.onOpenThread}
              record={record}
            />
          ))}
        </ul>
      )}
      {nextOffset === undefined ? null : (
        <div className="code-home-activity-records__foot">
          <OctantButton
            disabled={loading}
            onClick={() => load(nextOffset, allFinished ? "all" : "filtered", true)}
            size="sm"
            type="button"
            variant="secondary"
          >
            {loading ? "Loading…" : "Load more"}
          </OctantButton>
        </div>
      )}
    </OctantDialog>
  );
}

function ActivityRecordRow(props: {
  readonly record: ActivityRecord;
  readonly onOpenThread: RecordsNavigation["onOpenThread"];
  readonly onOpenExternal: RecordsNavigation["onOpenExternal"];
}) {
  const record = props.record;
  return (
    <li className="code-home-activity-record">
      <span className="code-home-activity-record__head">
        <span className="oct-row-label code-home-activity-record__title">{record.label}</span>
        <span className="code-home-activity-record__nav">{recordActions(record, props)}</span>
      </span>
      <span className="oct-meta code-home-activity-record__meta">
        {absoluteTimeFormatter.format(new Date(record.occurredAt))}
        {recordMeta(record)}
      </span>
    </li>
  );
}

function ExternalLink(props: {
  readonly href: string;
  readonly onOpenExternal: RecordsNavigation["onOpenExternal"];
  readonly children: ReactNode;
}) {
  if (props.onOpenExternal === undefined) {
    return (
      <a
        className={`${octantButtonClassName({ size: "sm", variant: "link" })} code-home-activity-record__link`}
        href={props.href}
        rel="noreferrer"
        target="_blank"
      >
        {props.children}
      </a>
    );
  }
  return (
    <OctantButton
      className="code-home-activity-record__link"
      onClick={() => props.onOpenExternal?.(props.href)}
      size="sm"
      type="button"
      variant="link"
    >
      {props.children}
    </OctantButton>
  );
}

function ThreadLink(props: {
  readonly target: ActivityThreadTarget;
  readonly onOpenThread: RecordsNavigation["onOpenThread"];
}) {
  return (
    <OctantButton
      className="code-home-activity-record__link window-no-drag"
      onClick={() => props.onOpenThread(props.target)}
      size="sm"
      type="button"
      variant="link"
    >
      Open thread
    </OctantButton>
  );
}

function recordActions(
  record: ActivityRecord,
  props: {
    readonly onOpenThread: RecordsNavigation["onOpenThread"];
    readonly onOpenExternal: RecordsNavigation["onOpenExternal"];
  },
): ReactNode {
  switch (record.kind) {
    case "prs-merged":
      return (
        <>
          <ExternalLink
            href={`https://${record.host ?? "github.com"}/${record.repositoryOwner}/${record.repositoryName}/pull/${record.number}`}
            onOpenExternal={props.onOpenExternal}
          >
            {record.repositoryOwner}/{record.repositoryName}
            <span data-forge-state="merged">#{record.number}</span>
          </ExternalLink>
          {record.threadId === undefined ? null : (
            <ThreadLink
              onOpenThread={props.onOpenThread}
              target={{
                mode: "code",
                threadId: String(record.threadId),
                title: record.label,
                ...(record.projectId === undefined ? {} : { projectId: record.projectId }),
              }}
            />
          )}
        </>
      );
    case "issues-closed":
      return (
        <>
          <ExternalLink
            href={`https://${record.host ?? "github.com"}/${record.repositoryOwner}/${record.repositoryName}/issues/${record.number}`}
            onOpenExternal={props.onOpenExternal}
          >
            {record.repositoryOwner}/{record.repositoryName}
            <span data-forge-state="closed">#{record.number}</span>
          </ExternalLink>
          {record.closingPullRequest === undefined ? null : (
            <ExternalLink
              href={`https://${record.host ?? "github.com"}/${record.closingPullRequest.repositoryOwner}/${record.closingPullRequest.repositoryName}/pull/${record.closingPullRequest.number}`}
              onOpenExternal={props.onOpenExternal}
            >
              closed by {record.closingPullRequest.repositoryName}
              <span data-forge-state="merged">#{record.closingPullRequest.number}</span>
            </ExternalLink>
          )}
          {record.threadId === undefined ? null : (
            <ThreadLink
              onOpenThread={props.onOpenThread}
              target={{
                mode: "code",
                threadId: String(record.threadId),
                title: record.label,
                ...(record.projectId === undefined ? {} : { projectId: record.projectId }),
              }}
            />
          )}
        </>
      );
    case "releases-published":
      return (
        <ExternalLink href={record.url} onOpenExternal={props.onOpenExternal}>
          {record.tag}
        </ExternalLink>
      );
    case "runs":
      return (
        <ThreadLink
          onOpenThread={props.onOpenThread}
          target={{
            mode: record.mode,
            threadId: record.threadId,
            title: record.label,
            ...(record.projectId === undefined ? {} : { projectId: record.projectId }),
          }}
        />
      );
  }
}

function recordMeta(record: ActivityRecord): ReactNode {
  if (record.kind !== "runs") return null;
  return (
    <>
      {" · "}
      {record.finish} · run {record.runId}
    </>
  );
}
