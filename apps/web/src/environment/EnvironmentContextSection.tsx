import "../styles/environment-details.css";
import "../context/context.css";
import type { ContextCompactionExecutor } from "@octant/contracts/context";
import { useState, type ReactNode } from "react";
import { CompactSessionButton, CompactSessionConfirm } from "../context/CompactSession";
import { composerContextReading } from "../context/composerContextMeterReading";
import { useComposerContextMeterScope } from "../context/composerContextMeterScope";
import { compactTokenCount, type ContextWindowSegment } from "../context/contextInspectorModel";
import { compactionOffer } from "../context/sessionCompactionPresentation";
import { EnvironmentCard } from "./EnvironmentGroup";

/**
 * Environment's fifth group (Context): the context window meter with its
 * legend and Compact session, followed by any mode-specific context rows
 * (Sources, Chat facts, Usage, Outside content). Reads the same answer as the
 * composer's ring so the two cannot disagree, and never invents a zero or a
 * maximum the host did not report.
 */
export function EnvironmentContextSection(props: { readonly children?: ReactNode }) {
  const scope = useComposerContextMeterScope();
  // The compaction dialog is owned here, not by the composer's popover: this
  // button asks the same host path, through the same confirmation.
  const [confirming, setConfirming] = useState<ContextCompactionExecutor | undefined>(undefined);
  const hasChildren =
    props.children !== undefined && props.children !== null && props.children !== false;
  if (!scope.visible && !hasChildren) return null;

  const reading = scope.visible
    ? composerContextReading({
        snapshot: scope.snapshot,
        fallback: scope.fallback,
      })
    : { kind: "none" as const };
  const compaction = scope.visible ? scope.compaction : undefined;
  const offer = compactionOffer(compaction?.controller.state);

  const percent =
    reading.kind === "window" ? Math.max(0, Math.min(100, reading.percent)) : undefined;
  const percentText = percent === undefined ? undefined : formatShare(percent);
  const figure =
    reading.kind === "window"
      ? `${compactTokenCount(reading.usedTokens)} / ${compactTokenCount(reading.totalTokens)}`
      : reading.kind !== "none"
        ? `${compactTokenCount(reading.usedTokens)} used`
        : undefined;
  const segments = reading.kind === "window" ? reading.segments : [];
  const compactable =
    compaction !== undefined && (offer.kind === "available" || offer.kind === "disabled");

  const headerMeta =
    percentText === undefined && figure === undefined ? undefined : (
      <span className="environment-context__header-meta">
        {percentText === undefined ? null : (
          <span className="environment-context__percent">{`${percentText} used`}</span>
        )}
        {figure === undefined ? null : (
          <span className="environment-context__figure">{figure}</span>
        )}
      </span>
    );

  return (
    <EnvironmentCard
      caption="Context"
      className="environment-context"
      groupId="context"
      headerMeta={headerMeta}
    >
      {!scope.visible ? null : reading.kind === "none" ? (
        <p className="environment-context__none">
          {noReadingLine(scope.status, scope.usageReporting)}
        </p>
      ) : (
        <>
          {percent === undefined ? null : (
            <span
              aria-label={`Context window used, ${reading.kind === "window" ? reading.label : ""}`}
              aria-valuemax={100}
              aria-valuemin={0}
              aria-valuenow={Math.round(percent)}
              className="environment-context__meter"
              role="meter"
            >
              {segments.length === 0 ? (
                <span style={{ flexBasis: `${String(percent)}%` }} />
              ) : (
                segments.map((segment) => (
                  <span
                    data-tone={segment.tone}
                    key={segment.key}
                    style={{ flexBasis: `${String(segment.percent ?? 0)}%` }}
                  />
                ))
              )}
            </span>
          )}
          {segments.length === 0 ? null : (
            <ul aria-label="What fills the context window" className="environment-context__parts">
              {segments.map((segment) => (
                <CategoryReading key={segment.key} segment={segment} />
              ))}
            </ul>
          )}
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
        </>
      )}
      {props.children}
    </EnvironmentCard>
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

function noReadingLine(status: string, usageReporting: string | undefined): string {
  // Words that claim a provider never reports must not appear while a read is
  // still out, or for a provider that does report once it has something to say.
  if (status === "loading" || status === "updating") return "Reading context use.";
  if (usageReporting === "reported") return "No context use reported yet.";
  // Only a provider the host has confirmed as not reporting is said not to.
  // A provider not yet observed, or one whose reporting is unconfirmed, got
  // the same permanent claim, which was false for it.
  if (usageReporting === "not-reported") return "This provider does not report context use.";
  return "No context use reported.";
}
