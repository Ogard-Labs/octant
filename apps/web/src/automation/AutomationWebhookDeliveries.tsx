import { useEffect, useId, useRef, useState } from "react";
import type {
  AutomationId,
  AutomationWebhookDeliveryLogEntry,
  AutomationWebhookDeliveryQueryResponse,
  AutomationWebhookDeliveryResponse,
  AutomationWebhookDeliveryResult,
} from "@octant/contracts";
import {
  formatAutomationInstant,
  type AutomationFormatOptions,
} from "@octant/domain/automation-center-model";
import { webhookOutcomeText } from "../host/webhookOutcomes";
import { ChevronRight } from "../ui/icons";
import "../styles/page-list.css";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";

/** The newest deliveries say whether the source works; the rest wait behind Show all. */
const SHOWN_AT_FIRST = 5;

export type LoadWebhookDeliveries = (
  automationId: AutomationId,
  deliveryId?: string,
  signal?: AbortSignal,
) => Promise<AutomationWebhookDeliveryQueryResponse>;

/**
 * What came of an accepted delivery: on its row, and in the opened delivery
 * where the run's prompt would stand. The words are those of the automation's
 * own fields: Condition, Fold, Skip and key.
 */
const RESULT_COPY: Readonly<
  Record<AutomationWebhookDeliveryResult, { readonly row: string; readonly opened: string }>
> = {
  started: {
    row: "Started a run",
    opened: "This delivery started a run that is no longer in this automation’s history.",
  },
  waiting: {
    row: "Waiting to run",
    opened: "This delivery is waiting, so it has started no run yet.",
  },
  held: {
    // The page offers the review only while the automation is on.
    row: "Held for review",
    opened: "This delivery is held for review, so it has started no run.",
  },
  conditions: {
    row: "Did not meet the conditions",
    opened: "This delivery did not meet the conditions, so it started no run.",
  },
  repeated: {
    row: "Skipped: a repeat",
    opened: "This delivery repeats one from the seven days before it, so it started no run.",
  },
  folded: {
    row: "Run together with a later one",
    opened: "This delivery ran together with a later one, so it started no run of its own.",
  },
  "too-old": {
    row: "Skipped: too old",
    opened: "This delivery was too old when Octant checked, so it started no run.",
  },
  "before-first-check": {
    row: "Came before the first check",
    opened: "This delivery came before the first check, so it started no run.",
  },
  "left-out": {
    row: "Started no run",
    opened: "This delivery started no run of this automation.",
  },
};

/** Of a delivery without a result: the host may still start a run for it. */
const NO_RUN_SO_FAR = "This delivery has started no run so far.";

/** What leaves deliveries out, where no row can say it: the list failed, or an older host sent it. */
const LEFT_OUT_REASONS =
  "A delivery starts no run when it does not meet the conditions, is too old, has a key seen before or folds into a later one.";

/** The words for a result, or none for a row without one and for a word from a newer host. */
function resultCopy(result: string | undefined) {
  return result !== undefined && Object.hasOwn(RESULT_COPY, result)
    ? RESULT_COPY[result as AutomationWebhookDeliveryResult]
    : undefined;
}

function rowTitle(entry: AutomationWebhookDeliveryLogEntry): string {
  return resultCopy(entry.result)?.row ?? webhookOutcomeText(entry.outcome);
}

function headerLines(values: Readonly<Record<string, string>>): string {
  return Object.entries(values)
    .map(([name, value]) => `${name}: ${value}`)
    .join("\n");
}

/**
 * A webhook routine's recent deliveries, newest first, from the spoke's log
 * of the latest fifty, each with what came of it. Opening one shows the request as the spoke kept it,
 * shown as plain text since it is a stranger's words, and the prompt the
 * routine's run received when that delivery started one.
 */
export function AutomationWebhookDeliveries(props: {
  readonly automationId: AutomationId;
  readonly load: LoadWebhookDeliveries;
  /** Whether the page counts deliveries the automation left out, which the rows then explain. */
  readonly countsLeftOut?: boolean;
  /** The page's clock and dates, so a delivery reads as the runs around it do. */
  readonly format?: AutomationFormatOptions;
}) {
  const titleId = useId();
  const [entries, setEntries] = useState<ReadonlyArray<AutomationWebhookDeliveryLogEntry>>();
  const [failed, setFailed] = useState(false);
  const [opened, setOpened] = useState<
    AutomationWebhookDeliveryResponse & { readonly result?: string | undefined }
  >();
  const [openFailed, setOpenFailed] = useState<string>();
  const [showsAll, setShowsAll] = useState(false);
  const { automationId, load } = props;
  // The routine shown now, so an answer about one shown before is dropped.
  const shown = useRef(automationId);

  useEffect(() => {
    shown.current = automationId;
    setEntries(undefined);
    setFailed(false);
    setOpened(undefined);
    setOpenFailed(undefined);
    setShowsAll(false);
    const controller = new AbortController();
    load(automationId, undefined, controller.signal)
      .then((answer) => {
        if (!controller.signal.aborted && answer.kind === "automation-webhook-deliveries")
          setEntries(answer.deliveries);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [automationId, load]);

  async function open(deliveryId: string, result: string | undefined) {
    setOpenFailed(undefined);
    try {
      const answer = await load(automationId, deliveryId, new AbortController().signal);
      if (shown.current !== automationId) return;
      if (answer.kind === "automation-webhook-delivery") setOpened({ ...answer, result });
    } catch {
      if (shown.current === automationId) setOpenFailed("This delivery is no longer kept.");
    }
  }

  const reasons =
    props.countsLeftOut === true ? (
      <p className="automation-delivery__reasons">{LEFT_OUT_REASONS}</p>
    ) : null;
  if (failed)
    return (
      <>
        <p>Recent deliveries could not be read.</p>
        {reasons}
      </>
    );
  if (entries === undefined) return null;
  return (
    <>
      {entries.length === 0 ? (
        <p className="page-list__empty">No deliveries yet.</p>
      ) : (
        <ul aria-label="Recent deliveries" className="page-list">
          {(showsAll ? entries : entries.slice(0, SHOWN_AT_FIRST)).map((entry, index) => {
            const title = rowTitle(entry);
            const when = formatAutomationInstant(new Date(entry.at).toISOString(), props.format);
            return (
              <li key={`${entry.at}-${entry.deliveryId ?? index}`}>
                <div className="page-row">
                  {/* The request opens from its line, where the host kept one. */}
                  {entry.deliveryId === undefined ? (
                    <span className="page-row__title automation-delivery">{title}</span>
                  ) : (
                    <OctantButton
                      aria-label={`Open delivery: ${title}, ${when}`}
                      className="page-row__open"
                      onClick={() => {
                        if (entry.deliveryId !== undefined)
                          void open(entry.deliveryId, entry.result);
                      }}
                      type="button"
                      variant="bare"
                    >
                      <span className="page-row__title automation-delivery">{title}</span>
                    </OctantButton>
                  )}
                  <time
                    className="page-row__age"
                    dateTime={new Date(entry.at).toJSON() ?? undefined}
                  >
                    {when}
                  </time>
                  {/* One that opens nothing keeps the mark's room, so the times stand in one column. */}
                  <span aria-hidden="true" className="automation-delivery__open">
                    {entry.deliveryId === undefined ? null : <ChevronRight size={16} />}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {showsAll || entries.length <= SHOWN_AT_FIRST ? null : (
        <OctantButton
          className="automation-delivery__all"
          onClick={() => setShowsAll(true)}
          size="sm"
          type="button"
          variant="ghost"
        >
          {`Show all ${String(entries.length)}`}
        </OctantButton>
      )}
      {entries.some((entry) => entry.result !== undefined) ? null : reasons}
      {openFailed === undefined ? null : <p role="status">{openFailed}</p>}
      <OctantDialogPresence>
        {opened === undefined ? null : (
          <OctantDialog
            open
            onClose={() => setOpened(undefined)}
            label="Webhook delivery"
            labelledBy={titleId}
            className="automation-webhook-delivery"
          >
            <OctantDialogHeader title="Webhook delivery" titleId={titleId} />
            <p>
              {opened.request.method ?? "POST"}
              {opened.request.contentType === undefined ? "" : ` · ${opened.request.contentType}`}
            </p>
            <h3 className="oct-section-label" id={`${titleId}-headers`}>
              Headers
            </h3>
            <pre tabIndex={0} role="region" aria-labelledby={`${titleId}-headers`}>
              {headerLines(opened.request.headers) || "None kept."}
            </pre>
            {Object.keys(opened.request.query).length === 0 ? null : (
              <>
                <h3 className="oct-section-label" id={`${titleId}-query`}>
                  Query
                </h3>
                <pre tabIndex={0} role="region" aria-labelledby={`${titleId}-query`}>
                  {headerLines(opened.request.query)}
                </pre>
              </>
            )}
            <h3 className="oct-section-label" id={`${titleId}-body`}>
              Request body
            </h3>
            {opened.request.body === undefined ? (
              <p>The body was not text.</p>
            ) : (
              <pre tabIndex={0} role="region" aria-labelledby={`${titleId}-body`}>
                {opened.request.body}
              </pre>
            )}
            {opened.request.bodyCut ? <p>The body is cut at 64 KiB.</p> : null}
            <h3 className="oct-section-label" id={`${titleId}-prompt`}>
              {opened.prompt === undefined ? "What came of it" : "Prompt the run received"}
            </h3>
            {opened.prompt === undefined ? (
              <p>{resultCopy(opened.result)?.opened ?? NO_RUN_SO_FAR}</p>
            ) : (
              <pre tabIndex={0} role="region" aria-labelledby={`${titleId}-prompt`}>
                {opened.prompt}
              </pre>
            )}
            {opened.promptCut === true ? <p>The prompt is cut at 64 KiB.</p> : null}
            <OctantDialogFooter>
              <OctantButton type="button" variant="secondary" onClick={() => setOpened(undefined)}>
                Close
              </OctantButton>
            </OctantDialogFooter>
          </OctantDialog>
        )}
      </OctantDialogPresence>
    </>
  );
}
