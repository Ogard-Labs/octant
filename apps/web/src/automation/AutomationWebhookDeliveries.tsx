import { useEffect, useId, useRef, useState } from "react";
import type {
  AutomationId,
  AutomationWebhookDeliveryLogEntry,
  AutomationWebhookDeliveryQueryResponse,
  AutomationWebhookDeliveryResponse,
} from "@octant/contracts";
import {
  formatAutomationInstant,
  type AutomationFormatOptions,
} from "@octant/domain/automation-center-model";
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

function outcomeText(outcome: string): string {
  if (outcome === "accepted") return "Accepted";
  if (outcome === "duplicate") return "Already received";
  return `Refused: ${outcome.replaceAll("-", " ")}`;
}

function headerLines(values: Readonly<Record<string, string>>): string {
  return Object.entries(values)
    .map(([name, value]) => `${name}: ${value}`)
    .join("\n");
}

/**
 * A webhook routine's recent deliveries, newest first, from the spoke's log
 * of the latest fifty. Opening one shows the request as the spoke kept it,
 * shown as plain text since it is a stranger's words, and the prompt the
 * routine's run received when that delivery started one.
 */
export function AutomationWebhookDeliveries(props: {
  readonly automationId: AutomationId;
  readonly load: LoadWebhookDeliveries;
  /** The page's clock and dates, so a delivery reads as the runs around it do. */
  readonly format?: AutomationFormatOptions;
}) {
  const titleId = useId();
  const [entries, setEntries] = useState<ReadonlyArray<AutomationWebhookDeliveryLogEntry>>();
  const [failed, setFailed] = useState(false);
  const [opened, setOpened] = useState<AutomationWebhookDeliveryResponse>();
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

  async function open(deliveryId: string) {
    setOpenFailed(undefined);
    try {
      const answer = await load(automationId, deliveryId, new AbortController().signal);
      if (shown.current !== automationId) return;
      if (answer.kind === "automation-webhook-delivery") setOpened(answer);
    } catch {
      if (shown.current === automationId) setOpenFailed("This delivery is no longer kept.");
    }
  }

  if (failed) return <p>Recent deliveries could not be read.</p>;
  if (entries === undefined) return null;
  return (
    <>
      {entries.length === 0 ? (
        <p className="page-list__empty">No deliveries yet.</p>
      ) : (
        <ul aria-label="Recent deliveries" className="page-list">
          {(showsAll ? entries : entries.slice(0, SHOWN_AT_FIRST)).map((entry, index) => (
            <li key={`${entry.at}-${entry.deliveryId ?? index}`}>
              <div className="page-row">
                {/* The request opens from its line, where the host kept one. */}
                {entry.deliveryId === undefined ? (
                  <span className="page-row__title automation-delivery">
                    {outcomeText(entry.outcome)}
                  </span>
                ) : (
                  <OctantButton
                    aria-label={`Open delivery ${entry.deliveryId}`}
                    className="page-row__open"
                    onClick={() => {
                      if (entry.deliveryId !== undefined) void open(entry.deliveryId);
                    }}
                    type="button"
                    variant="bare"
                  >
                    <span className="page-row__title automation-delivery">
                      {outcomeText(entry.outcome)}
                    </span>
                  </OctantButton>
                )}
                <time className="page-row__age" dateTime={new Date(entry.at).toJSON() ?? undefined}>
                  {formatAutomationInstant(new Date(entry.at).toISOString(), props.format)}
                </time>
                {entry.deliveryId === undefined ? null : (
                  <ChevronRight
                    aria-hidden="true"
                    className="automation-delivery__open"
                    size={16}
                  />
                )}
              </div>
            </li>
          ))}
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
              Prompt the run received
            </h3>
            {opened.prompt === undefined ? (
              <p>This delivery started no run of this automation.</p>
            ) : (
              <pre tabIndex={0} role="region" aria-labelledby={`${titleId}-prompt`}>
                {opened.prompt}
              </pre>
            )}
            {opened.promptCut === true ? <p>The prompt is cut at 64 KiB.</p> : null}
            <OctantDialogFooter>
              <OctantButton type="button" variant="outline" onClick={() => setOpened(undefined)}>
                Close
              </OctantButton>
            </OctantDialogFooter>
          </OctantDialog>
        )}
      </OctantDialogPresence>
    </>
  );
}
