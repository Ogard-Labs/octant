import "../styles/environment-details.css";
import "../context/context.css";
import type { ContextCompactionExecutor } from "@octant/contracts/context";
import { useState } from "react";
import { CompactSessionButton, CompactSessionConfirm } from "../context/CompactSession";
import { composerContextReading } from "../context/composerContextMeterReading";
import { useComposerContextMeterScope } from "../context/composerContextMeterScope";
import { compactTokenCount, type ContextWindowSegment } from "../context/contextInspectorModel";
import { compactionOffer } from "../context/sessionCompactionPresentation";
import { OctantButton } from "../ui/base/OctantButton";
import { Gauge } from "../ui/icons";
import { EnvironmentRow } from "./EnvironmentGroup";

/**
 * Keep the same reading as the composer's ring. With no window named there is
 * no current context to claim: a bare "18.4K used" here stood beside the
 * popover's "doesn't report a context window" for the same thread.
 */
export function EnvironmentContextSection(props: {
  /**
   * The panel's own thread. The meter's scope opens only beside a composer; a
   * scope about this same thread counts as open here, so the Session rows are
   * the same whether the thread or Git stands beside the panel.
   */
  readonly subjectKey?: string;
}) {
  const scope = useComposerContextMeterScope();
  const [expanded, setExpanded] = useState(false);
  const [confirming, setConfirming] = useState<ContextCompactionExecutor | undefined>(undefined);
  const ownThread = props.subjectKey !== undefined && scope.subjectKey === props.subjectKey;
  if (!scope.visible && !ownThread) return null;

  const reading = composerContextReading({
    snapshot: scope.snapshot,
    fallback: scope.fallback,
  });
  if (reading.kind === "none") {
    const none = noReading(scope.status, scope.usageReporting);
    return (
      <EnvironmentRow detail={none.value} icon={Gauge} label="Current context" title={none.why} />
    );
  }
  const compaction = scope.compaction;
  const offer = compactionOffer(compaction?.controller.state);
  const compactable =
    compaction !== undefined && (offer.kind === "available" || offer.kind === "disabled");
  const percent =
    reading.kind === "window" ? Math.max(0, Math.min(100, reading.percent)) : undefined;
  const used = compactTokenCount(reading.usedTokens);

  return (
    <div className="environment-context">
      {percent === undefined ? null : (
        <EnvironmentRow
          icon={Gauge}
          label="Current context"
          detail={
            <span className="environment-context__percent">{`${formatShare(percent)} used`}</span>
          }
        />
      )}
      {reading.kind === "window" && percent !== undefined ? (
        <>
          <span
            aria-label={`Context window used, ${reading.label}`}
            aria-valuemax={100}
            aria-valuemin={0}
            aria-valuenow={Math.round(percent)}
            className="environment-context__meter"
            role="meter"
          >
            {expanded && reading.segments.length > 0 ? (
              reading.segments.map((segment) => (
                <span
                  data-tone={segment.tone}
                  key={segment.key}
                  style={{ flexBasis: `${String(segment.percent ?? 0)}%` }}
                />
              ))
            ) : (
              <span style={{ flexBasis: `${String(percent)}%` }} />
            )}
          </span>
          <div className="environment-context__figure">
            {reading.segments.length > 0 ? (
              <OctantButton
                aria-expanded={expanded}
                aria-label="Context details"
                className="environment-context__details"
                onClick={() => setExpanded((open) => !open)}
                type="button"
                variant="bare"
              >
                {expanded ? "Hide details" : "Details"}
              </OctantButton>
            ) : null}
            <span>{`${used} of ${compactTokenCount(reading.totalTokens)} tokens`}</span>
          </div>
          {expanded && reading.segments.length > 0 ? (
            <ul aria-label="What fills the context window" className="environment-context__parts">
              {reading.segments.map((segment) => (
                <CategoryReading key={segment.key} segment={segment} />
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
      {!compactable ? null : (
        <CompactSessionButton
          offer={offer}
          onRequest={() => {
            if (offer.kind === "available") setConfirming(offer.executor);
          }}
          row
          starting={compaction.controller.starting}
        />
      )}
      {confirming === undefined || compaction === undefined ? null : (
        <CompactSessionConfirm
          executor={confirming}
          names={compaction.names}
          onCancel={() => setConfirming(undefined)}
          onConfirm={() => {
            void compaction.controller.compact().finally(() => setConfirming(undefined));
          }}
          pending={compaction.controller.starting}
        />
      )}
    </div>
  );
}

function CategoryReading(props: { readonly segment: ContextWindowSegment }) {
  const { segment } = props;
  const tokens = segment.tokens === undefined ? undefined : compactTokenCount(segment.tokens);
  return (
    <li className="environment-context__part" data-tone={segment.tone}>
      <span aria-hidden="true" className="context-window-popover__swatch" />
      <span className="environment-context__part-name" title={segment.label}>
        {segment.label}
      </span>
      <span className="environment-context__part-tokens">
        {segment.estimated === true ? (
          <>
            <span aria-hidden="true">≈</span>
            <span className="sr-only">Estimated </span>
          </>
        ) : null}
        {tokens}
      </span>
      <span className="environment-context__part-share">
        {segment.percent === undefined ? null : formatShare(segment.percent)}
      </span>
    </li>
  );
}

/** The share as the composer's own panel writes it: one decimal only below a percent. */
function formatShare(percent: number): string {
  return `${percent.toFixed(percent < 1 && percent > 0 ? 1 : 0)}%`;
}

/** What stands in for the reading, and the whole sentence behind it. */
function noReading(
  status: string,
  usageReporting: string | undefined,
): { readonly value: string; readonly why: string } {
  // Words that claim a provider never reports must not appear while a read is
  // still out, or for a provider that does report once it has something to say.
  if (status === "loading" || status === "updating")
    return { value: "Reading", why: "Reading context use." };
  if (usageReporting === "reported")
    return { value: "None yet", why: "No context use reported yet." };
  // Only a provider the host has confirmed as not reporting is said not to.
  // A provider not yet observed, or one whose reporting is unconfirmed, got
  // the same permanent claim, which was false for it.
  if (usageReporting === "not-reported")
    return { value: "Not reported", why: "This provider does not report context use." };
  return { value: "Not reported", why: "No context use reported." };
}
