import { isThreadStream } from "@octant/contracts/thread-route";
import { ChartNoAxesColumn, CircleSlash } from "../ui/icons";
import {
  EnvironmentGroup,
  EnvironmentMenuMark,
  EnvironmentTile,
} from "../environment/EnvironmentGroup";
import {
  USED_BY_THIS_THREAD,
  threadUsedReading,
  threadUsedDetail,
  threadUsedValue,
} from "./threadUsageReading";
import {
  decodeAggregateVersion,
  type SpendCeilingSnapshot,
  type UsageQueryFilter,
} from "@octant/contracts";
import type { UsageDashboardClient } from "@octant/client-runtime";
import type { SpendCeilingClient } from "@octant/client-runtime/spend-ceiling-client";
import {
  MONEY_CEILING_NOTE,
  hasMoneyCeiling,
  notMeasuredProvidersNote,
  spendCeilingControls,
  spendCeilingLimits,
  spendCeilingRemainingPhrases,
  spendCeilingShortReading,
} from "./spendCeilingLimits";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSettingsDisplay } from "../privacy/displayMask";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantPopover } from "../ui/base/OctantPopover";
import { useUsageDashboardController } from "./useUsageDashboardController";
import "./usageWorkspace.css";
import { OctantAlert } from "../ui/base/OctantAlert";

export interface ThreadUsagePanelProps {
  readonly client: UsageDashboardClient | undefined;
  readonly subjectType: string;
  readonly subjectId: string;
  /** Opens the global Usage destination with this thread already filtered. */
  readonly onOpenUsageDashboard?: (filter: UsageQueryFilter) => void;
}

/**
 * Compact per-thread usage for the thread Environment panel.
 *
 * The panel answers "what has this thread cost so far" without duplicating the
 * dashboard: it reads the same host projection with the thread pre-filtered and
 * hands that identical filter to the full surface, so the two views can never
 * disagree about which thread is being described.
 */
export function ThreadUsagePanel(props: ThreadUsagePanelProps) {
  const display = useSettingsDisplay();
  const filter = useMemo(
    (): UsageQueryFilter =>
      ({
        subjectAggregateType: props.subjectType,
        subjectAggregateId: props.subjectId,
      }) as UsageQueryFilter,
    [props.subjectType, props.subjectId],
  );

  const controller = useUsageDashboardController({
    client: props.client,
    request: useMemo(() => ({ filter, detailLimit: 1, breakdownLimit: 5 }), [filter]),
  });

  const summary = controller.dashboard?.summary;
  const used = threadUsedReading(controller.status, controller.dashboard);
  const incomplete = used.kind === "incomplete";
  // The same figure, under the same name, as the composer's popover and the
  // Agents tool read it (threadUsageReading).
  const reading = threadUsedValue(used);
  const detail = threadUsedDetail(used);

  return (
    <EnvironmentGroup
      ariaLabel={`${USED_BY_THIS_THREAD}, ${reading}`}
      icon={ChartNoAxesColumn}
      summary={reading}
      // Under the account's own rows and a unit, "Used by" says nothing more.
      title="This thread"
    >
      <section aria-label="Thread usage" className="thread-usage">
        {controller.status === "loading" ? (
          <p className="thread-usage__status" role="status">
            Loading thread usage…
          </p>
        ) : null}

        {controller.status === "unauthorized" ||
        controller.status === "unavailable" ||
        controller.status === "failure" ? (
          <OctantAlert className="thread-usage__status" tone="warning">
            {display.label(controller.errorMessage ?? "Thread usage could not be loaded.")}
          </OctantAlert>
        ) : null}

        {incomplete ? (
          <p className="thread-usage__status">
            Only part of this thread&apos;s usage could be read.
          </p>
        ) : null}
        {summary === undefined || summary.totals.totalRequests === 0 ? null : (
          // The head says the total; the body says its split, in the form the
          // popover uses, and how many requests it sums.
          <p className="thread-usage__totals">
            {detail ??
              requestsReading(summary.totals.totalRequests, summary.requestsWithUnavailableUsage)}
          </p>
        )}
        {/* The way to the full dashboard closes the section it expands: on the
            row's head it sat after the chevron, where it read as part of the
            toggle. */}
        {props.onOpenUsageDashboard === undefined ? null : (
          <OctantButton
            aria-label="Open Usage dashboard"
            className="thread-usage__dashboard"
            onClick={() => props.onOpenUsageDashboard?.(filter)}
            size="sm"
            type="button"
            variant="ghost"
          >
            Open Usage dashboard
          </OctantButton>
        )}
      </section>
    </EnvironmentGroup>
  );
}

function requestsReading(requests: number, withoutUsage: number): string {
  const count = `${requests.toLocaleString("en")} ${requests === 1 ? "request" : "requests"}`;
  return withoutUsage === 0
    ? count
    : `${count} · ${withoutUsage.toLocaleString("en")} without usage`;
}

function displayedSpendRemaining(
  snapshot: SpendCeilingSnapshot | undefined,
): ReadonlyArray<string> | undefined {
  const remainings = [snapshot?.threadRemaining, snapshot?.projectRemaining].filter(
    (remaining) => remaining !== undefined,
  );
  if (remainings.length === 0) return undefined;
  return spendCeilingRemainingPhrases(remainings);
}

export interface SpendCeilingSubject {
  readonly client: SpendCeilingClient | undefined;
  readonly subjectType: string;
  readonly subjectId: string;
  readonly projectId?: string | undefined;
}

/** The thread's ceiling as the host last answered it, and how to ask again. */
export interface SpendCeilingState {
  readonly client: SpendCeilingClient;
  readonly subject: SpendCeilingSubject;
  readonly snapshot: SpendCeilingSnapshot | undefined;
  readonly problem: string | undefined;
  readonly reload: () => Promise<void>;
}

/**
 * Reads the thread's spend ceiling once, when Environment opens on it. The
 * reading is held outside the row that shows it, because where that row stands
 * depends on it: folded with the thread's other figures, or in view when the
 * ceiling has refused a turn.
 */
export function useThreadSpendCeiling(subject: SpendCeilingSubject): SpendCeilingState | undefined {
  const { client, projectId, subjectId, subjectType } = subject;
  const [answer, setAnswer] = useState<{
    readonly key: string;
    readonly snapshot?: SpendCeilingSnapshot;
    readonly problem?: string;
  }>();
  const key = [subjectType, subjectId, projectId ?? ""].join(":");
  const current = useRef(key);
  current.current = key;
  const reload = useCallback(async () => {
    if (client === undefined) return;
    const snapshot = await client.snapshot({
      threadId: subjectId,
      ...(isThreadStream(subjectType) ? { threadType: subjectType } : {}),
      ...(projectId === undefined ? {} : { projectId }),
    });
    if (current.current === key) setAnswer({ key, snapshot });
  }, [client, key, projectId, subjectId, subjectType]);
  useEffect(() => {
    void reload().catch((error: unknown) => {
      if (current.current !== key) return;
      setAnswer({
        key,
        problem: error instanceof Error ? error.message : "Spend ceiling is unavailable.",
      });
    });
  }, [key, reload]);
  if (client === undefined) return undefined;
  const own = answer?.key === key ? answer : undefined;
  return { client, subject, snapshot: own?.snapshot, problem: own?.problem, reload };
}

/**
 * The spend ceiling's row and its sheet. It is there when the setting shows
 * it, and whenever a ceiling is set (on the thread or its Project) or has
 * refused a turn, so the way to raise or clear one is never hidden.
 */
export function ThreadSpendCeiling(props: {
  readonly ceiling: SpendCeilingState;
  /** Whether the row shows while no ceiling is set. */
  readonly shown: boolean;
}) {
  const { client, snapshot, subject } = props.ceiling;
  const display = useSettingsDisplay();
  const threadType = isThreadStream(subject.subjectType) ? subject.subjectType : undefined;
  const [budget, setBudget] = useState("");
  const [turns, setTurns] = useState("");
  const [hours, setHours] = useState("");
  const [dollars, setDollars] = useState("");
  const [refused, setRefused] = useState<string | undefined>(undefined);
  const problem = refused ?? props.ceiling.problem;
  const message = problem === undefined ? undefined : display.label(problem);
  const controls = spendCeilingControls(display.enabled, dollars, snapshot?.thread);

  const remaining = displayedSpendRemaining(snapshot);
  const refusal = snapshot?.refusal;
  const notMeasured = notMeasuredProvidersNote([
    snapshot?.threadRemaining,
    snapshot?.projectRemaining,
  ]);
  const threadCeilingSet = snapshot?.thread !== undefined;
  const version = snapshot?.thread?.version ?? 0;
  const scope =
    threadType === undefined
      ? undefined
      : ({
          kind: "thread" as const,
          threadType,
          threadId: subject.subjectId,
        } as const);

  async function submit(kind: "set" | "raise" | "clear"): Promise<void> {
    if (scope === undefined) return;
    if (kind === "clear" ? controls.clearDisabled : controls.submitDisabled) return;
    const reading =
      kind === "clear" ? undefined : spendCeilingLimits({ tokens: budget, turns, hours, dollars });
    if (reading?.status === "refused") {
      setRefused(reading.message);
      return;
    }
    const limits = reading?.limits ?? {};
    const expectedVersion = decodeAggregateVersion(version);
    const command =
      kind === "clear"
        ? { kind: "clear-spend-ceiling" as const, scope, expectedVersion }
        : kind === "raise"
          ? {
              kind: "raise-spend-ceiling" as const,
              scope,
              expectedVersion,
              ...limits,
            }
          : {
              kind: "set-spend-ceiling" as const,
              scope,
              expectedVersion,
              policy: limits,
              window: { kind: "lifetime" as const },
            };
    try {
      const result = await client.execute(command);
      if (result.kind === "refused") {
        setRefused(result.refusal.message);
        return;
      }
      setRefused(undefined);
      await props.ceiling.reload();
    } catch (error) {
      setRefused(error instanceof Error ? error.message : "Spend ceiling could not be changed.");
    }
  }

  const reading = spendCeilingShortReading(
    [snapshot?.threadRemaining, snapshot?.projectRemaining].filter(
      (remaining) => remaining !== undefined,
    ),
  );
  const value =
    remaining === undefined
      ? "None"
      : remaining.length === 0
        ? "Cannot be measured"
        : display.label(reading);
  const [open, setOpen] = useState(false);
  // Hidden by the setting, but the snapshot is still read: a ceiling in effect
  // must stay reachable, or a person who hits an exhausted one has nowhere to
  // look.
  const ceilingInEffect =
    snapshot?.thread !== undefined || snapshot?.project !== undefined || refusal !== undefined;
  if (!props.shown && !ceilingInEffect) return null;
  const messageAlert =
    message === undefined ? null : (
      <OctantAlert className="thread-usage__status" tone="warning">
        {message}
      </OctantAlert>
    );

  return (
    <div className="thread-usage__ceiling">
      {/* One row: the label and what is set. The four fields, the buttons and
          the notes open from it, so a thread with no ceiling spends one line
          on it instead of a form. */}
      <OctantPopover
        align="end"
        className="thread-usage__popover"
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) {
            setBudget("");
            setTurns("");
            setHours("");
            setDollars("");
          }
        }}
        open={open}
        title="Spend ceiling"
        trigger={
          <>
            <EnvironmentTile icon={CircleSlash} />
            <span className="environment-row__title">Spend ceiling</span>
            <span className="environment-row__detail">{value}</span>
            <EnvironmentMenuMark />
          </>
        }
        triggerClassName="environment-row environment-link"
        triggerLabel={`Spend ceiling, ${value}`}
      >
        <div className="thread-usage__ceiling-sheet">
          {remaining === undefined || remaining.length === 0 ? null : (
            <p className="thread-usage__ceiling-note" role="status">
              {display.label(remaining.join(" · "))}
            </p>
          )}
          {notMeasured === undefined ? null : (
            <p className="thread-usage__ceiling-note" role="note">
              {display.label(notMeasured)}
            </p>
          )}
          {scope === undefined ? null : (
            // One line: the number and what to do with it. The field had sat alone
            // and unlabelled across the rail with its button wrapped under it.
            <form
              className="thread-usage__ceiling-form"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                void submit(threadCeilingSet ? "raise" : "set");
              }}
            >
              <OctantInput
                aria-label="Token spend ceiling"
                inputMode="numeric"
                onChange={(event) => setBudget(event.target.value)}
                placeholder={threadCeilingSet ? "New tokens" : "Tokens"}
                value={budget}
              />
              <OctantInput
                aria-label="Turn ceiling"
                inputMode="numeric"
                onChange={(event) => setTurns(event.target.value)}
                placeholder="Turns"
                value={turns}
              />
              <OctantInput
                aria-label="Agent run time ceiling in hours"
                inputMode="decimal"
                onChange={(event) => setHours(event.target.value)}
                placeholder="Hours"
                value={hours}
              />
              <OctantInput
                aria-label="Money ceiling in US dollars"
                inputMode="decimal"
                placeholder={display.enabled ? "Hidden" : "$"}
                {...display.field(dollars, setDollars, "billing")}
              />
              <OctantButton
                aria-label={threadCeilingSet ? "Raise spend ceiling" : "Set spend ceiling"}
                disabled={controls.submitDisabled}
                size="sm"
                type="submit"
                variant="secondary"
              >
                {threadCeilingSet ? "Raise" : "Set"}
              </OctantButton>
              {threadCeilingSet ? (
                <OctantButton
                  aria-label="Clear ceiling"
                  disabled={controls.clearDisabled}
                  onClick={() => void submit("clear")}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Clear
                </OctantButton>
              ) : null}
            </form>
          )}
          {scope !== undefined && controls.note !== undefined ? (
            <p className="thread-usage__ceiling-note" role="note">
              {controls.note}
            </p>
          ) : null}
          {/* The alert itself stays in the group behind this sheet. A refused
              Set would otherwise go unseen until the sheet closed, so the sheet
              repeats the words as a plain line; the alert has already spoken. */}
          {message === undefined ? null : (
            <p className="thread-usage__ceiling-note thread-usage__ceiling-problem">{message}</p>
          )}
          {hasMoneyCeiling([snapshot?.thread, snapshot?.project]) ? (
            <p className="thread-usage__ceiling-note" role="note">
              {MONEY_CEILING_NOTE}
            </p>
          ) : null}
        </div>
      </OctantPopover>
      {refusal === undefined ? null : (
        <OctantAlert className="thread-usage__status" tone="warning">
          {display.label(refusal.message)}
        </OctantAlert>
      )}
      {/* Always here, open or closed: moving it into the popover moved the
          dashboard link under the pointer when the popover opened. */}
      {messageAlert}
    </div>
  );
}
