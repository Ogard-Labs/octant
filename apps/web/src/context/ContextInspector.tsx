import type { ContextEntryId, ContextRemedy, ServiceLimitBucket } from "@octant/contracts/context";
import type { ContextInspectorSnapshot } from "@octant/contracts/context-rpc";
import { hasKnownContextWindow } from "@octant/domain/context-policy";
import type { ReactNode, RefObject } from "react";
import { CompactSessionButton, CompactionNotOffered } from "./CompactSession";
import {
  contextWindowSourceLabel,
  contextCategoryLabel,
  contextCategoryTone,
  contextCompositionEntries,
  contextEntryControls,
  contextHealthLabel,
  serviceLimitLabel,
  tokenMeasurementLabel,
  type ContextCompositionEntry,
} from "./contextInspectorModel";
import type { CompactionOffer } from "./sessionCompactionPresentation";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import { formatDateTime, type TimestampFormatPreference } from "../theme/timestampFormat";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { displayModelName } from "../providers/providerModelLabel";
import { useSettingsDisplay } from "../privacy/displayMask";
import "../ui/dots.css";
import "./context.css";

const numberFormat = new Intl.NumberFormat("en");

export interface ContextInspectorProps {
  readonly busy: boolean;
  /** Where the keyboard starts: what the dialog offers to do, not the first part of the list. */
  readonly initialFocus?: RefObject<HTMLButtonElement | null>;
  /** The Compact session control, where the host answers about compaction. */
  readonly compaction?: {
    readonly offer: CompactionOffer;
    readonly onRequest: () => void;
    readonly starting: boolean;
    /** How the latest compaction went, or that one runs. */
    readonly status: ReactNode;
  };
  readonly onClose: () => void;
  readonly onRebuild: () => void;
  readonly onSetExcluded: (entryId: ContextEntryId, excluded: boolean) => void;
  readonly onSetPinned: (entryId: ContextEntryId, pinned: boolean) => void;
  readonly restoreFocus?: RefObject<HTMLElement | null>;
  readonly snapshot: ContextInspectorSnapshot;
}

export function ContextInspector(props: ContextInspectorProps) {
  const display = useSettingsDisplay();
  const timestampFormat = useTimestampFormat();
  const { snapshot } = props;
  const { plan } = snapshot.next;
  const composition = contextCompositionEntries(snapshot);
  // Compacting is the one remedy with an action behind it, and a session the
  // host will never compact is not offered it.
  const remedies = uniqueRemedies(plan.remedies).filter(
    (remedy) =>
      remedy.kind !== "compact-range" ||
      (props.compaction?.offer.kind !== "hidden" && props.compaction?.offer.kind !== "not-offered"),
  );
  const close = () => {
    props.onClose();
    queueMicrotask(() => props.restoreFocus?.current?.focus());
  };
  return (
    <aside aria-label="Context inspector" className="context-inspector">
      <OctantDialogHeader
        description={display.label(snapshot.displayLabel)}
        title="Context inspector"
        titleId="context-inspector-title"
      />
      {props.compaction?.status}
      {props.compaction === undefined ? null : (
        <CompactionNotOffered
          className="context-inspector__compaction oct-meta"
          offer={props.compaction.offer}
        />
      )}
      <div className="octant-form-dialog__body context-inspector__scroll">
        <section aria-labelledby="context-health-title" className="context-inspector__section">
          <h3 id="context-health-title">Planned next turn</h3>
          {/* ui-boundary-exception: compact-status */}
          <p
            className="context-inspector__health"
            data-health={plan.health}
            role={plan.blocked ? "alert" : "status"}
          >
            <strong>{contextHealthLabel(plan.health)}</strong>
            <span>
              {plan.blocked
                ? "No safe request can be constructed."
                : "Plan is checked on this computer."}
            </span>
          </p>
          <dl className="context-inspector__facts">
            <Fact
              label="Model"
              value={displayModelName(snapshot.modelLimits.modelId, display.label)}
            />
            <Fact
              label="Limit source"
              value={contextWindowSourceLabel(snapshot.modelLimits.source)}
            />
            <Fact
              label="Context window"
              value={
                hasKnownContextWindow(snapshot.modelLimits)
                  ? formatNumber(snapshot.modelLimits.contextWindow)
                  : `Unknown, planning with ${formatNumber(snapshot.modelLimits.contextWindow)} as an estimate`
              }
            />
            <Fact
              label="Maximum output"
              value={
                snapshot.modelLimits.maxOutput === undefined
                  ? "Unavailable"
                  : formatNumber(snapshot.modelLimits.maxOutput)
              }
            />
            <Fact label="Safe input budget" value={formatNumber(plan.safeInputBudget)} />
            <Fact label="Planned input" value={formatNumber(plan.plannedInputTokens)} />
            <Fact label="Response reserve" value={formatNumber(plan.reserves.response)} />
            <Fact label="Reasoning reserve" value={formatNumber(plan.reserves.reasoning)} />
            <Fact label="Framing reserve" value={formatNumber(plan.reserves.framing)} />
            <Fact label="Variance reserve" value={formatNumber(plan.reserves.variance)} />
            <Fact label="Safety reserve" value={formatNumber(plan.reserves.safety)} />
          </dl>
        </section>

        <section aria-labelledby="context-service-title" className="context-inspector__section">
          <h3 id="context-service-title">Provider capacity</h3>
          <p className="context-inspector__freshness">
            <span>Updated</span>{" "}
            <time dateTime={snapshot.serviceLimits.updatedAt}>
              {formatTime(snapshot.serviceLimits.updatedAt, timestampFormat)}
            </time>
          </p>
          {hasUnavailableLimit(snapshot) ? <p>Unavailable</p> : null}
          <dl className="context-inspector__facts">
            <Fact label="Requests" value={serviceLimitLabel(snapshot.serviceLimits.requests)} />
            <Fact label="Tokens" value={serviceLimitLabel(snapshot.serviceLimits.tokens)} />
            <Fact
              label="Concurrency"
              value={serviceLimitLabel(snapshot.serviceLimits.concurrency)}
            />
            <Fact label="Quota" value={snapshot.serviceLimits.quota} />
            <Fact label="Reservation" value={snapshot.capacity?.state ?? "Unavailable"} />
            <Fact label="Retry" value={retryLabel(snapshot, timestampFormat)} />
            <Fact
              label="Requests reset"
              value={resetLabel(snapshot.serviceLimits.requests, timestampFormat)}
            />
            <Fact
              label="Tokens reset"
              value={resetLabel(snapshot.serviceLimits.tokens, timestampFormat)}
            />
            <Fact
              label="Concurrency reset"
              value={resetLabel(snapshot.serviceLimits.concurrency)}
            />
          </dl>
        </section>

        <section aria-labelledby="context-composition-title" className="context-inspector__section">
          <div className="context-inspector__section-heading">
            <h3 id="context-composition-title">Composition</h3>
            <span>
              Tools {snapshot.capabilities.loadedTools}/{snapshot.capabilities.availableTools} · MCP{" "}
              {snapshot.capabilities.loadedMcp}/{snapshot.capabilities.availableMcp}
            </span>
          </div>
          <div className="context-inspector__entries">
            {composition.map((entry) => (
              <ContextEntryCard
                busy={props.busy}
                entry={entry}
                key={entry.id}
                onSetExcluded={props.onSetExcluded}
                onSetPinned={props.onSetPinned}
                snapshot={snapshot}
              />
            ))}
          </div>
        </section>

        <section aria-labelledby="context-history-title" className="context-inspector__section">
          <h3 id="context-history-title">Latest sent</h3>
          {snapshot.latestSent === undefined ? (
            <p>No sent plan is available.</p>
          ) : (
            <LatestSent snapshot={snapshot} />
          )}
          <h4>Reconciliation</h4>
          {snapshot.latestUsage === undefined ? (
            <p>Provider usage unavailable.</p>
          ) : (
            <p>
              Actual input {formatNumber(snapshot.latestUsage.actualInputTokens)} · Output{" "}
              {formatNumber(snapshot.latestUsage.actualOutputTokens)} · Variance{" "}
              {signed(snapshot.latestUsage.varianceTokens)}
            </p>
          )}
          <h4>Summary provenance</h4>
          {snapshot.summaries.length === 0 ? (
            <p>No reusable summaries yet.</p>
          ) : (
            <ul>
              {snapshot.summaries.map((summary) => (
                <li key={summary.id}>
                  {summary.sourceEntryIds.length} source entries ·{" "}
                  {formatNumber(summary.estimatedSavingsTokens)} estimated tokens saved
                </li>
              ))}
            </ul>
          )}
        </section>

        {remedies.length === 0 ? null : (
          <section aria-labelledby="context-remedies-title" className="context-inspector__section">
            <h3 id="context-remedies-title">Safe remedies</h3>
            <ul>
              {remedies.map((remedy) => (
                <li key={remedyKey(remedy)}>
                  {remedy.kind === "compact-range" && props.compaction !== undefined ? (
                    <CompactSessionButton
                      offer={props.compaction.offer}
                      onRequest={props.compaction.onRequest}
                      starting={props.compaction.starting}
                    />
                  ) : (
                    remedyLabel(remedy)
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <p aria-live="polite" className="sr-only">
        {props.busy
          ? "Updating context plan."
          : `${contextHealthLabel(plan.health)} context plan loaded.`}
      </p>
      <OctantDialogFooter>
        <OctantButton
          aria-label="Close context inspector"
          onClick={close}
          type="button"
          variant="secondary"
        >
          Close
        </OctantButton>
        {props.compaction === undefined ? null : (
          <CompactSessionButton
            offer={props.compaction.offer}
            onRequest={props.compaction.onRequest}
            starting={props.compaction.starting}
          />
        )}
        <OctantButton
          disabled={props.busy}
          onClick={props.onRebuild}
          {...(props.initialFocus === undefined ? {} : { ref: props.initialFocus })}
          type="button"
          variant="secondary"
        >
          Rebuild context plan
        </OctantButton>
      </OctantDialogFooter>
    </aside>
  );
}

function ContextEntryCard(props: {
  readonly busy: boolean;
  readonly entry: ContextCompositionEntry;
  readonly onSetExcluded: ContextInspectorProps["onSetExcluded"];
  readonly onSetPinned: ContextInspectorProps["onSetPinned"];
  readonly snapshot: ContextInspectorSnapshot;
}) {
  const controls = contextEntryControls(props.entry, props.snapshot);
  return (
    <article
      aria-label={props.entry.label}
      className="context-entry-card"
      data-state={props.entry.plannedState}
    >
      <header>
        <div>
          <span
            className="context-entry-card__category"
            data-tone={contextCategoryTone(props.entry.category)}
          >
            <span aria-hidden="true" className="context-entry-card__swatch dot-mark" />
            {contextCategoryLabel(props.entry.category)}
          </span>
          <h4>{props.entry.label}</h4>
        </div>
        <span>{props.entry.plannedState}</span>
      </header>
      <dl className="context-entry-card__facts">
        <Fact label="Tokens" value={tokenMeasurementLabel(props.entry.plannedTokens)} />
        <Fact
          label="Size"
          value={`${formatNumber(props.entry.includedSize)} of ${formatNumber(props.entry.originalSize)}`}
        />
        <Fact label="Reason" value={humanize(props.entry.planReason)} />
        <Fact label="Preview" value={props.entry.preview.label ?? "Redacted"} />
      </dl>
      <div className="context-entry-card__actions">
        <OctantButton
          aria-label={`${controls.pinned ? "Unpin" : "Pin"} ${props.entry.label} next turn`}
          aria-pressed={controls.pinned}
          disabled={props.busy || (!controls.pinned && !controls.canPin)}
          onClick={() => props.onSetPinned(props.entry.id, !controls.pinned)}
          size="sm"
          type="button"
          variant="ghost"
        >
          {controls.pinned ? "Unpin" : "Pin"}
        </OctantButton>
        <OctantButton
          aria-label={`${controls.excluded ? "Include" : "Exclude"} ${props.entry.label} next turn`}
          aria-pressed={controls.excluded}
          disabled={props.busy || (!controls.excluded && !controls.canExclude)}
          onClick={() => props.onSetExcluded(props.entry.id, !controls.excluded)}
          size="sm"
          type="button"
          variant="ghost"
        >
          {controls.excluded ? "Include" : "Exclude"}
        </OctantButton>
      </div>
    </article>
  );
}

function LatestSent(props: { readonly snapshot: ContextInspectorSnapshot }) {
  const latest = props.snapshot.latestSent;
  if (latest === undefined) return null;
  const entries = contextCompositionEntries(props.snapshot, latest);
  return (
    <div className="context-latest-sent">
      <dl className="context-inspector__facts">
        <Fact label="Manifest" value={latest.manifest.id} />
        <Fact label="Plan" value={latest.plan.id} />
        <Fact label="Planned input" value={formatNumber(latest.plan.plannedInputTokens)} />
        <Fact label="Response reserve" value={formatNumber(latest.plan.reserves.response)} />
        <Fact label="Reasoning reserve" value={formatNumber(latest.plan.reserves.reasoning)} />
        <Fact label="Framing reserve" value={formatNumber(latest.plan.reserves.framing)} />
        <Fact label="Variance reserve" value={formatNumber(latest.plan.reserves.variance)} />
        <Fact label="Safety reserve" value={formatNumber(latest.plan.reserves.safety)} />
      </dl>
      <div className="context-latest-sent__entries">
        {entries.map((entry) => (
          <article aria-label={`Sent ${entry.label}`} key={entry.id}>
            <h4>{entry.label}</h4>
            <dl className="context-entry-card__facts">
              <Fact label="State" value={humanize(entry.plannedState)} />
              <Fact label="Reason" value={humanize(entry.planReason)} />
              <Fact label="Tokens" value={tokenMeasurementLabel(entry.plannedTokens)} />
              <Fact
                label="Reduction"
                value={
                  entry.plannedState === "included"
                    ? "None"
                    : `${humanize(entry.plannedState)} from ${formatNumber(entry.originalSize)} source units`
                }
              />
            </dl>
          </article>
        ))}
      </div>
    </div>
  );
}

function Fact(props: { readonly label: string; readonly value: string }) {
  return (
    <div>
      <dt>{props.label}</dt>
      <dd>{props.value}</dd>
    </div>
  );
}

function hasUnavailableLimit(snapshot: ContextInspectorSnapshot): boolean {
  return (
    snapshot.serviceLimits.requests.status === "unavailable" ||
    snapshot.serviceLimits.tokens.status === "unavailable" ||
    snapshot.serviceLimits.concurrency.status === "unavailable"
  );
}

function retryLabel(
  snapshot: ContextInspectorSnapshot,
  timestampFormat?: TimestampFormatPreference,
): string {
  return snapshot.serviceLimits.retry.status === "inactive"
    ? "Inactive"
    : `Active until ${formatTime(snapshot.serviceLimits.retry.until, timestampFormat)}`;
}

function resetLabel(
  bucket: ServiceLimitBucket,
  timestampFormat?: TimestampFormatPreference,
): string {
  if (bucket.status === "unavailable") return "Unavailable";
  return bucket.resetsAt === undefined
    ? "Not reported"
    : formatTime(bucket.resetsAt, timestampFormat);
}

function formatNumber(value: number): string {
  return numberFormat.format(value);
}

function formatTime(timestamp: string, timestampFormat?: TimestampFormatPreference): string {
  return formatDateTime(timestamp, { dateStyle: "medium", timeStyle: "short" }, timestampFormat);
}

function signed(value: number): string {
  return value > 0 ? `+${formatNumber(value)}` : formatNumber(value);
}

function humanize(value: string): string {
  return value.replaceAll("-", " ");
}

function remedyLabel(remedy: ContextRemedy): string {
  return {
    "unpin-context": "Unpin context",
    "exclude-context": "Exclude optional context",
    "compact-range": "Compact session",
    "unload-capabilities": "Unload optional capabilities",
    "replace-with-reference": "Replace content with a local reference",
    "reduce-output-reserve": "Reduce the explicit output reserve",
    "switch-model": "Switch to a larger context model",
    "fork-thread": "Start from a structured handoff",
  }[remedy.kind];
}

function remedyKey(remedy: ContextRemedy): string {
  return `${remedy.kind}:${remedy.entryId ?? "global"}`;
}

function uniqueRemedies(remedies: ReadonlyArray<ContextRemedy>): ReadonlyArray<ContextRemedy> {
  return [...new Map(remedies.map((remedy) => [remedyKey(remedy), remedy])).values()];
}
