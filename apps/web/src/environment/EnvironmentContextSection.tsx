import "../context/context.css";
import type { ContextCompactionExecutor } from "@octant/contracts/context";
import { useState, type ReactNode } from "react";
import { CompactSessionButton, CompactSessionConfirm } from "../context/CompactSession";
import {
  composerContextReading,
  CONTEXT_ASKS_FROM_PERCENT,
} from "../context/composerContextMeterReading";
import { useComposerContextMeterScope } from "../context/composerContextMeterScope";
import { compactTokenCount, type ContextWindowSegment } from "../context/contextInspectorModel";
import { compactionOffer } from "../context/sessionCompactionPresentation";
import { DotMeter } from "../ui/DotMeter";
import { OctantButton } from "../ui/base/OctantButton";
import { Gauge } from "../ui/icons";
import { EnvironmentItem, EnvironmentTile } from "./EnvironmentGroup";

/**
 * The thread's context, in one row: how much of the window is used, as the
 * composer's meter reads it. The row opens to the tokens, what fills the
 * window, Compact session, and what the caller folds under it. From the share
 * where the message box shows its ring, Compact session stands at the row's own
 * end: until then there is room, and nothing to do about it. With no window
 * named there is no share to claim: a bare "18.4K used" here stood beside the
 * popover's "doesn't report a context window" for the same thread.
 */
export function EnvironmentContextSection(props: {
  /**
   * The panel's own thread. The meter's scope opens only beside a composer; a
   * scope about this same thread counts as open here, so the rows are the same
   * whether the thread or Git stands beside the panel.
   */
  readonly subjectKey?: string;
  /** What this thread has used and its ceiling, folded under the row. */
  readonly children?: ReactNode;
}) {
  const scope = useComposerContextMeterScope();
  const [expanded, setExpanded] = useState(false);
  const [confirming, setConfirming] = useState<ContextCompactionExecutor | undefined>(undefined);
  const ownThread = props.subjectKey !== undefined && scope.subjectKey === props.subjectKey;
  // With no context of this thread's to report there is no row to fold under,
  // so what would be folded stands by itself.
  if (!scope.visible && !ownThread) return props.children ?? null;

  const reading = composerContextReading({
    snapshot: scope.snapshot,
    fallback: scope.fallback,
  });
  const share = reading.kind === "window" ? Math.max(0, Math.min(100, reading.percent)) : undefined;
  const none =
    share !== undefined
      ? undefined
      : reading.kind === "used"
        ? { value: "Not reported", why: "This provider does not report a context window." }
        : noReading(scope.status, scope.usageReporting);
  const compaction = scope.compaction;
  const offer = compactionOffer(compaction?.controller.state);
  const compactable =
    compaction !== undefined && (offer.kind === "available" || offer.kind === "disabled");
  // With no share to go by, the row's end is the only place Compact has.
  const compactsAtEnd = compactable && (share === undefined || share >= CONTEXT_ASKS_FROM_PERCENT);
  const requestCompaction = () => {
    if (offer.kind === "available") setConfirming(offer.executor);
  };
  const folds = share !== undefined || props.children !== undefined;
  const row = (
    <>
      <EnvironmentTile icon={Gauge} />
      <span className="environment-row__title">Context</span>
      <span className="environment-row__detail">
        {share === undefined ? (
          none?.value
        ) : (
          <>
            <DotMeter className="environment-row__meter" share={share / 100} />
            <span className="environment-row__figure">{formatShare(share)}</span>
          </>
        )}
      </span>
    </>
  );
  // The bar and its figure alone do not say which way they count.
  const why = share === undefined ? none?.why : `${formatShare(share)} of the context window used`;
  const spoken =
    share === undefined
      ? `Context, ${(none?.value ?? "").toLowerCase()}`
      : `Context, ${formatShare(share).replace("%", "")} percent used`;

  return (
    <div className="environment-context" data-compacts={compactsAtEnd ? "true" : undefined}>
      <EnvironmentItem>
        {folds ? (
          <OctantButton
            aria-expanded={expanded}
            aria-label={spoken}
            className="environment-row environment-link window-no-drag"
            onClick={() => setExpanded((open) => !open)}
            title={why}
            type="button"
            variant="bare"
          >
            {row}
          </OctantButton>
        ) : (
          <p className="environment-row" title={why}>
            {row}
          </p>
        )}
        {!compactsAtEnd ? null : (
          <div className="environment-item__actions">
            <CompactSessionButton
              offer={offer}
              onRequest={requestCompaction}
              short
              starting={compaction.controller.starting}
            />
          </div>
        )}
      </EnvironmentItem>
      {!expanded || !folds ? null : (
        <div className="environment-group__body" data-body="rows">
          {reading.kind === "window" && share !== undefined ? (
            <ContextWindowDetails
              label={reading.label}
              segments={reading.segments}
              share={share}
              total={reading.totalTokens}
              used={reading.usedTokens}
            >
              {!compactable || compactsAtEnd ? null : (
                <CompactSessionButton
                  offer={offer}
                  onRequest={requestCompaction}
                  starting={compaction.controller.starting}
                />
              )}
            </ContextWindowDetails>
          ) : null}
          {props.children}
        </div>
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

/** The tokens behind the share, what fills the window where the runtime said, and Compact. */
function ContextWindowDetails(props: {
  readonly children?: ReactNode;
  readonly label: string;
  readonly segments: ReadonlyArray<ContextWindowSegment>;
  readonly share: number;
  readonly total: number;
  readonly used: number;
}) {
  const { segments, share } = props;
  return (
    <div className="environment-context__details">
      <p className="environment-context__tokens">
        {`${compactTokenCount(props.used)} of ${compactTokenCount(props.total)} tokens`}
      </p>
      {segments.length === 0 ? null : (
        <>
          <DotMeter
            label={`Context window used, ${props.label}`}
            parts={segments.map((segment) => ({
              key: segment.key,
              share: (segment.percent ?? 0) / 100,
              tone: segment.tone,
            }))}
            share={share / 100}
          />
          <ul aria-label="What fills the context window" className="environment-context__parts">
            {segments.map((segment) => (
              <CategoryReading key={segment.key} segment={segment} />
            ))}
          </ul>
        </>
      )}
      {props.children}
    </div>
  );
}

function CategoryReading(props: { readonly segment: ContextWindowSegment }) {
  const { segment } = props;
  const tokens = segment.tokens === undefined ? undefined : compactTokenCount(segment.tokens);
  return (
    <li className="environment-context__part" data-tone={segment.tone}>
      <span aria-hidden="true" className="context-window-popover__swatch dot-mark" />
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
