import type { ServiceLimitBucket } from "@octant/contracts/context";
import type { CodeProviderLimit } from "@octant/contracts/code-operations";
import { providerLimitWindowLabel, providerLimitWindowName } from "@octant/client-runtime";
import type { ContextInspectorSnapshot } from "@octant/contracts/context-rpc";
import type { ProviderUsageReporting } from "@octant/contracts";
import { ChevronDown, ChevronRight, Gauge } from "../ui/icons";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import { formatDateTime, type TimestampFormatPreference } from "../theme/timestampFormat";
import type { ContextCompactionExecutor } from "@octant/contracts/context";
import { ContextInspector } from "./ContextInspector";
import {
  CompactSessionButton,
  CompactSessionConfirm,
  CompactionNotOffered,
  CompactionStatusLine,
  compactionAnnouncement,
  compactionStatusText,
  compactionUnsettled,
} from "./CompactSession";
import { compactionOffer } from "./sessionCompactionPresentation";
import {
  autoCompactRoom,
  contextHealthLabel,
  contextWindowModel,
  contextAccuracyLabel,
  contextWindowUsedSourceLabel,
  type ContextWindowSegment,
  type ProviderWindowCount,
  type ProviderWindowModel,
} from "./contextInspectorModel";
import {
  useComposerContextMeterScope,
  type ComposerCompaction,
  type ComposerContextMeterScopeValue,
  type ComposerContextUsageFallback,
} from "./composerContextMeterScope";
import { useSettingsDisplay } from "../privacy/displayMask";
import { ThreadStatsMenu } from "../threadStats/ThreadStatsMenu";
import { useRegisterComposerMenuAction } from "../composer/ComposerMenuActions";
import { useComposerPopupOffset } from "../composer/composerPopupOffset";
import { displayModelName } from "../providers/providerModelLabel";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantPopover } from "../ui/base/OctantPopover";
import {
  compactTokens,
  composerContextReading,
  NO_USAGE_REPORTED,
  reportedWindow,
} from "./composerContextMeterReading";
import {
  IN_CONTEXT_NOW,
  USED_BY_THIS_THREAD,
  threadUsedSplit,
  threadUsedTotal,
  useThreadUsed,
} from "../usage/threadUsageReading";
import { usePlanUsageInstances, usePlanUsageReading } from "../usage/PlanUsageContext";
import {
  accountRateLimitWindows,
  limitWindowRowName,
  resetPhrase,
} from "../usage/railUsageReading";
import { NEAR_LIMIT_PERCENT } from "./composerLimitWindows";
import "./context.css";

const RING_SIZE = 16;
const RING_RADIUS = 7;
/** How the popover heads the account's limits when it cannot name the account. */
const ACCOUNT_LIMITS = "Provider account limits";
/** What the ring is, and so what its popover is called when no window shows. */
const CONTEXT_AND_USAGE = "Context and usage";
/** The share used from which the ring stands in the message box. Below it there is room, which needs no mark. */
const RING_FROM_PERCENT = 60;

/**
 * The thread's figures with its account's plan as the window's one reading has
 * it, the reading the account menu, Environment and the start screen draw. What
 * the thread's own last turn reported is older the longer the thread has
 * rested, so it stood beside the menu's figure as a second answer to the same
 * question. It still answers for an account the shared reading does not cover.
 */
function useAccountPlan(scope: ComposerContextMeterScopeValue) {
  const { snapshot: plan, now } = usePlanUsageReading();
  const instances = usePlanUsageInstances();
  const display = useSettingsDisplay();
  const account = scope.providerInstanceId;
  const windows = useMemo(
    () => accountRateLimitWindows(plan?.entries ?? [], account, now),
    [account, now, plan],
  );
  const snapshot = useMemo(
    () =>
      scope.snapshot === undefined || windows === undefined
        ? scope.snapshot
        : {
            ...scope.snapshot,
            serviceLimits: {
              ...scope.snapshot.serviceLimits,
              rateLimitWindows: windows,
              // The status goes with the windows: kept from the thread's own
              // report, it called a spent plan available, or the reverse.
              quota: windows.some((window) => window.status === "exhausted")
                ? ("exhausted" as const)
                : ("available" as const),
              updatedAt: windows[0]?.observedAt ?? scope.snapshot.serviceLimits.updatedAt,
            },
          },
    [scope.snapshot, windows],
  );
  const fallback = useMemo(
    () =>
      scope.fallback === undefined || windows === undefined
        ? scope.fallback
        : { ...scope.fallback, limits: windows },
    [scope.fallback, windows],
  );
  const name = instances.find((instance) => String(instance.id) === account)?.displayName;
  return {
    snapshot,
    fallback: snapshot === undefined ? fallback : undefined,
    // A person who is showing their screen shows no account's name.
    limitsTitle: name === undefined || display.enabled ? ACCOUNT_LIMITS : `${name} limits`,
  };
}

export function ComposerContextMeter() {
  const scope = useComposerContextMeterScope();
  const display = useSettingsDisplay();
  const { snapshot, fallback, limitsTitle } = useAccountPlan(scope);
  const [open, setOpen] = useState(false);
  const meterElement = useRef<HTMLDivElement>(null);
  const composerOffset = useComposerPopupOffset(open, meterElement);
  const [inspecting, setInspecting] = useState(false);
  // The executor the confirm names is the one the host offered when the
  // person asked; a later answer does not rewrite a dialog they are reading.
  const [confirming, setConfirming] = useState<ContextCompactionExecutor | undefined>(undefined);
  const seenOpenNonce = useRef(scope.openNonce);
  const pendingCompactionResult = useRef(false);
  const compactionFailure =
    scope.compaction?.controller.errorMessage ?? scope.compaction?.controller.refusal;
  const place = useRef<HTMLSpanElement>(null);
  // Where the keyboard goes when the panel closes and its ring leaves with it.
  const home = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setOpen(false);
    setInspecting(false);
    setConfirming(undefined);
    pendingCompactionResult.current = false;
  }, [scope.subjectKey]);

  useEffect(() => {
    if (!pendingCompactionResult.current || compactionFailure === undefined) return;
    pendingCompactionResult.current = false;
    setOpen(true);
  }, [compactionFailure]);

  useEffect(() => {
    if (scope.visible) return;
    setOpen(false);
    setInspecting(false);
    setConfirming(undefined);
  }, [scope.visible]);

  useEffect(() => {
    if (scope.openNonce === seenOpenNonce.current) return;
    seenOpenNonce.current = scope.openNonce;
    if (!scope.visible || scope.openNonce === 0) return;
    const at = document.activeElement;
    home.current = at instanceof HTMLElement && at !== document.body ? at : null;
    setOpen(true);
  }, [scope.openNonce, scope.visible]);

  const windowModel = snapshot === undefined ? undefined : contextWindowModel(snapshot);
  const health = snapshot === undefined ? undefined : snapshot.next.plan.health;
  const reported = fallback === undefined ? undefined : reportedWindow(fallback);
  // A window nothing named has no share to draw: the ring stays a full faint
  // track rather than reading a guessed denominator, or an account quota's
  // share, as a window filling. An arc there read as a spinner; the account
  // limit keeps its dot and its rows in the popover.
  const reading = composerContextReading({ snapshot, fallback });
  const percent = reading.kind === "window" ? reading.percent : 0;
  const usedPercent = Math.round(Math.max(0, Math.min(100, percent)) * 10) / 10;
  const limitAlert =
    snapshot?.serviceLimits.quota === "exhausted"
      ? "exhausted"
      : fallback === undefined
        ? undefined
        : limitAlertState(fallback);
  const rawCompaction = scope.compaction;
  // Project only the names used for status, announcements and confirmation.
  // The actual executor and controller must keep their original identities.
  const compaction: ComposerCompaction | undefined =
    !display.enabled || rawCompaction === undefined
      ? rawCompaction
      : {
          ...rawCompaction,
          names: {
            provider: (id) => {
              const name = rawCompaction.names.provider(id);
              return name === undefined ? undefined : display.label(name);
            },
            model: (id, model) =>
              displayModelName(
                rawCompaction.names.model(id, model) ?? String(model),
                display.label,
              ),
          },
        };
  const offer = compactionOffer(compaction?.controller.state);
  const holdsValue =
    (reading.kind !== "none" && reading.usedTokens > 0) ||
    limitAlert !== undefined ||
    (fallback !== undefined && fallbackHoldsValue(fallback)) ||
    offer.kind === "available" ||
    (compaction !== undefined && compactionStatusText(compaction) !== undefined);
  // The ring stands in the row when it has something to say: little room left,
  // a limit, a compaction that runs or did not go through. Until then the plus
  // menu opens the same panel, and the ring is there while that is open.
  const speaks =
    usedPercent >= RING_FROM_PERCENT ||
    limitAlert !== undefined ||
    (compaction !== undefined && compactionUnsettled(compaction));
  const inUse = open || inspecting || confirming !== undefined;
  const inMenu = useRegisterComposerMenuAction(
    "context-usage",
    scope.visible && holdsValue && !speaks
      ? {
          about: "thread",
          label: CONTEXT_AND_USAGE,
          icon: <Gauge aria-hidden="true" size={16} />,
          onSelect: () => {
            home.current =
              place.current
                ?.closest(".thread-composer__surface")
                ?.querySelector<HTMLElement>(".composer-field__attach button") ?? null;
            setOpen(true);
          },
          ...(reading.kind === "none" || reading.usedTokens <= 0
            ? {}
            : { description: roomLine(reading) }),
        }
      : undefined,
  );
  const stands = inUse || (holdsValue && (speaks || !inMenu));
  useEffect(() => {
    if (stands) return;
    const back = home.current;
    home.current = null;
    if (back !== null && document.activeElement === document.body) back.focus();
  }, [stands]);
  if (!scope.visible || (!holdsValue && !inUse)) return null;
  const limitAlertText =
    limitAlert === undefined
      ? ""
      : limitAlert === "exhausted"
        ? " A provider limit is exhausted."
        : " A provider limit is running low.";
  const label = meterLabel({
    open,
    status: scope.status,
    windowModel,
    ...(fallback === undefined ? {} : { fallback }),
    ...(snapshot === undefined ? {} : { snapshotLabel: snapshot.displayLabel }),
    ...(health === undefined ? {} : { healthLabel: `Next turn: ${contextHealthLabel(health)}` }),
  });
  const triggerLabel = display.label(label) + limitAlertText;
  const openUsage = scope.openUsage;
  const requestCompaction = () => {
    if (offer.kind !== "available") return;
    setOpen(false);
    setConfirming(offer.executor);
  };
  const compactControls =
    compaction === undefined ? undefined : (
      <CompactControls compaction={compaction} offer={offer} onRequest={requestCompaction} />
    );

  // The panel shows one of three things, and a screen reader that is told the
  // dialog is named for a heading it does not contain has been told the wrong
  // thing. Name it for whichever title the reader is actually looking at.
  const panelTitle =
    windowModel === undefined || snapshot === undefined
      ? fallback === undefined
        ? "Context usage"
        : reported === undefined
          ? CONTEXT_AND_USAGE
          : "Context window"
      : windowModel.totalTokens === undefined
        ? "Context used"
        : "Context window";

  const ring = (
    <div
      className="composer-context-meter"
      data-health={health}
      ref={meterElement}
      {...(usedPercent >= NEAR_LIMIT_PERCENT ? { "data-fill": "high" } : {})}
      {...(limitAlert === undefined ? {} : { "data-limit-alert": limitAlert })}
    >
      <OctantPopover
        align="end"
        className="context-window-popover composer-context-meter__popover window-no-drag"
        onOpenChange={(next) => {
          if (next) home.current = null;
          setOpen(next);
        }}
        open={open}
        returnFocus={home}
        side="top"
        // 8px above the composer's top edge, clear of the prompt.
        sideOffset={composerOffset}
        title={panelTitle}
        // The ring alone, in every thread: the share is in its name and its
        // tooltip. A "0%" beside the ring in some threads and none in others
        // made one control read as two.
        trigger={<UsageRing alert={limitAlert !== undefined} usedPercent={usedPercent} />}
        triggerClassName="composer-context-meter__button"
        triggerLabel={triggerLabel}
        triggerVariant="ghost-icon"
      >
        {windowModel === undefined || snapshot === undefined ? (
          fallback === undefined ? (
            <>
              <p className="context-window-popover__source">{emptyMessage(scope.status)}</p>
              {compactControls === undefined ? null : <PopoverFooter secondary={compactControls} />}
            </>
          ) : (
            <ContextUsageFallback
              compactControls={compactControls}
              fallback={fallback}
              limitsTitle={limitsTitle}
              {...(scope.subjectKey === undefined ? {} : { subjectKey: scope.subjectKey })}
              {...(scope.usageReporting === undefined
                ? {}
                : { usageReporting: scope.usageReporting })}
              {...(openUsage === undefined
                ? {}
                : {
                    onOpenUsage: () => {
                      setOpen(false);
                      openUsage();
                    },
                  })}
            />
          )
        ) : (
          <ContextUsagePopover
            compactControls={compactControls}
            limitsTitle={limitsTitle}
            onInspect={() => {
              setOpen(false);
              setInspecting(true);
            }}
            snapshot={snapshot}
            {...(scope.usageReporting === undefined
              ? {}
              : { usageReporting: scope.usageReporting })}
            windowModel={windowModel}
          />
        )}
        <ThreadStatsMenu onOpenDetail={() => setOpen(false)} />
      </OctantPopover>
    </div>
  );
  return (
    <>
      {stands ? ring : null}
      {/* Said whether or not the ring stands, so a compaction that ends with
          room to spare is still heard. */}
      <span aria-live="polite" className="composer-context-said sr-only" ref={place}>
        {display.label(
          liveLabel({
            status: scope.status,
            windowModel,
            ...(fallback === undefined ? {} : { fallback }),
            ...(snapshot === undefined ? {} : { snapshotLabel: snapshot.displayLabel }),
            ...(health === undefined
              ? {}
              : { healthLabel: `Next turn: ${contextHealthLabel(health)}` }),
          }),
        )}
        {limitAlertText}
        {compactionAnnouncement(compaction)}
      </span>
      <OctantDialogPresence>
        {inspecting && snapshot !== undefined ? (
          <OctantDialog
            className="context-inspector-dialog"
            label="Context inspector"
            labelledBy="context-inspector-title"
            onClose={() => setInspecting(false)}
            open
            restoreFocus={home}
          >
            <ContextInspector
              busy={scope.busy}
              {...(compaction === undefined
                ? {}
                : {
                    compaction: {
                      offer,
                      onRequest: requestCompaction,
                      starting: compaction.controller.starting,
                      status: (
                        <CompactionStatusLine
                          className="context-inspector__compaction oct-meta"
                          compaction={compaction}
                        />
                      ),
                    },
                  })}
              onClose={() => setInspecting(false)}
              onRebuild={scope.rebuild}
              onSetExcluded={scope.setExcluded}
              onSetPinned={scope.setPinned}
              snapshot={snapshot}
            />
          </OctantDialog>
        ) : null}
      </OctantDialogPresence>
      <OctantDialogPresence>
        {confirming === undefined || compaction === undefined ? null : (
          <CompactSessionConfirm
            executor={confirming}
            names={compaction.names}
            onCancel={() => setConfirming(undefined)}
            onConfirm={() => {
              pendingCompactionResult.current = true;
              void compaction.controller.compact().finally(() => setConfirming(undefined));
            }}
            pending={compaction.controller.starting}
            restoreFocus={home}
          />
        )}
      </OctantDialogPresence>
    </>
  );
}

/** How much of the window is used, under the row's name in the plus menu. */
function roomLine(
  reading: Exclude<ReturnType<typeof composerContextReading>, { readonly kind: "none" }>,
): string {
  return reading.kind === "window"
    ? `${formatPercent(reading.percent)} used, ${reading.label}`
    : `${formatTokens(reading.usedTokens)} used`;
}

/** Whether the provider reported anything: tokens, a cost or an account limit. */
function fallbackHoldsValue(fallback: ComposerContextUsageFallback): boolean {
  return (
    fallback.limits.length > 0 ||
    fallback.inputTokens !== undefined ||
    fallback.outputTokens !== undefined ||
    fallback.costUsd !== undefined
  );
}

/**
 * The popover's compaction row: how the latest one went, or that one runs,
 * then the button. Both read only the host's answer.
 */
function CompactControls(props: {
  readonly compaction: ComposerCompaction;
  readonly offer: ReturnType<typeof compactionOffer>;
  readonly onRequest: () => void;
}) {
  return (
    <>
      <CompactionStatusLine
        className="context-window-popover__compaction"
        compaction={props.compaction}
      />
      <CompactionNotOffered className="context-window-popover__compaction" offer={props.offer} />
      <CompactSessionButton
        className="context-window-popover__compact"
        offer={props.offer}
        onRequest={props.onRequest}
        starting={props.compaction.controller.starting}
        variant="ghost"
      />
    </>
  );
}

/**
 * A gauge, not an activity mark: a full faint track with the used share drawn
 * clockwise from twelve o'clock. The arc is measured on a path length of 100,
 * so its dash is the used percentage itself. The earlier ring read as a
 * spinner because its track was barely visible and the arc wore the secondary
 * ink, so a short arc looked like something turning rather than filling.
 */
function UsageRing(props: { readonly alert: boolean; readonly usedPercent: number }) {
  const centre = RING_SIZE / 2;
  return (
    <svg
      aria-hidden="true"
      className="composer-context-meter__ring"
      viewBox={`0 0 ${String(RING_SIZE)} ${String(RING_SIZE)}`}
    >
      <circle
        className="composer-context-meter__track"
        cx={centre}
        cy={centre}
        fill="none"
        r={RING_RADIUS}
      />
      {props.usedPercent > 0 ? (
        <circle
          className="composer-context-meter__used"
          cx={centre}
          cy={centre}
          fill="none"
          pathLength={100}
          r={RING_RADIUS}
          strokeDasharray={`${String(props.usedPercent)} 100`}
          transform={`rotate(-90 ${String(centre)} ${String(centre)})`}
        />
      ) : null}
      {props.alert ? (
        <circle className="composer-context-meter__alert" cx="13" cy="3" r="2.5" />
      ) : null}
    </svg>
  );
}

/**
 * The fullest provider account window, which the ring's name reads when no
 * context share exists. The ring itself does not draw it: an account's quota
 * drawn as an arc read as a window filling, or as something still turning.
 */
function bindingLimit(
  fallback: ComposerContextUsageFallback,
): { readonly percent: number; readonly window: string } | undefined {
  let binding: { readonly percent: number; readonly window: string } | undefined;
  for (const limit of fallback.limits) {
    if (limit.utilization === undefined) continue;
    const percent = Math.max(0, Math.min(100, limit.utilization * 100));
    if (binding === undefined || percent > binding.percent) {
      binding = { percent, window: limit.window };
    }
  }
  return binding;
}

/**
 * The worst account window the provider reported. The ring's dot is the only
 * at-a-glance warning left in the composer once the status line moved in,
 * so "exhausted" must win over "warning" and "allowed" draws nothing.
 */
function limitAlertState(
  fallback: ComposerContextUsageFallback,
): "exhausted" | "warning" | undefined {
  let state: "exhausted" | "warning" | undefined;
  for (const limit of fallback.limits) {
    const level = limitLevel(limit);
    if (level === "spent") return "exhausted";
    if (level === "near") state = "warning";
  }
  return state;
}

/**
 * What the ring's name says of a thread the provider reports for. No figure:
 * the popover gives "Used by this thread" under the name Environment and the
 * Agents tool use, and the provider's own sum of its turns here was a third
 * number for one thread.
 */
function providerUsageLabel(fallback: ComposerContextUsageFallback): string {
  if (fallback.inputTokens === undefined || fallback.outputTokens === undefined) {
    return "Usage not reported";
  }
  return "Provider reported usage";
}

function ContextUsageFallback(props: {
  readonly compactControls: ReactNode;
  readonly fallback: ComposerContextUsageFallback;
  readonly limitsTitle: string;
  readonly onOpenUsage?: () => void;
  readonly subjectKey?: string;
  readonly usageReporting?: ProviderUsageReporting;
}) {
  const { fallback } = props;
  const reported = reportedWindow(fallback);
  const room = fallbackAutoCompactRoom(fallback, reported?.usedTokens ?? fallback.contextTokens);
  const [expanded, setExpanded] = useState(false);
  const breakdownId = useId();
  const totals = (
    <ThreadTotals
      fallback={fallback}
      {...(reported === undefined && fallback.contextTokens !== undefined
        ? { inContextNow: fallback.contextTokens }
        : {})}
      {...(props.subjectKey === undefined ? {} : { subjectKey: props.subjectKey })}
    />
  );

  return (
    <>
      {reported === undefined ? (
        <>
          <UsageHeader title={CONTEXT_AND_USAGE} />
          <p className="context-window-popover__source">
            {fallback.inputTokens === undefined || fallback.outputTokens === undefined
              ? props.usageReporting === "not-reported"
                ? NO_USAGE_REPORTED
                : "No usage has been reported for this thread."
              : "This provider doesn't report a context window."}
          </p>
          <AutoCompactRoom room={room} />
          {totals}
        </>
      ) : (
        <>
          <UsageHeader
            breakdownId={breakdownId}
            expanded={expanded}
            onToggle={() => setExpanded((current) => !current)}
            title="Context window"
            total={reported.total}
          />
          <SegmentBar
            label={`Context window used, ${reported.label}`}
            percent={reported.percent}
            segments={reported.model.segments}
          />
          <AutoCompactRoom room={room} />
          {/* A window the provider did not name is a caveat on the figure
              itself, so it stays in view; the ordinary provenance line waits
              in the breakdown with the rest of the detail. */}
          {reported.declared ? (
            <p className="context-window-popover__source">
              The provider did not name a window; this divides the last request's occupancy by the
              context limit declared for the selected model.
            </p>
          ) : null}
          {expanded ? (
            <div className="context-window-popover__details" id={breakdownId}>
              <SegmentLegend segments={reported.model.segments} />
              {reportedSourceNote(reported.model, reported.declared) === undefined ? null : (
                <p className="context-window-popover__source">
                  {reportedSourceNote(reported.model, reported.declared)}
                </p>
              )}
              {reported.model.uncountedNote === undefined ? null : (
                <p className="context-window-popover__source">{reported.model.uncountedNote}</p>
              )}
              <ProviderCounts counts={reported.model.counts} />
              {totals}
            </div>
          ) : null}
        </>
      )}
      {/* A section that would hold only "Not reported" is left out: the
          popover showed three sections for a thread with one fact to tell. */}
      {fallback.limits.length === 0 ? null : (
        <LimitSection title={props.limitsTitle}>
          {fallback.limits.map((limit) => (
            <WindowLimitRow
              key={limit.window}
              limit={limit}
              showScope={distinctScopes(fallback.limits) > 1}
            />
          ))}
        </LimitSection>
      )}
      {props.onOpenUsage === undefined && props.compactControls === undefined ? null : (
        <PopoverFooter
          {...(props.onOpenUsage === undefined
            ? {}
            : { action: { label: "View usage", onClick: props.onOpenUsage } })}
          secondary={props.compactControls}
        />
      )}
    </>
  );
}

/**
 * Where the figures in the breakdown come from. A part the runtime reported is
 * the provider's own count; a part Octant counted is named as the estimate it
 * is, with how it was estimated, and the remainder is said to be what is left of
 * the reported total. A window the provider did not name already carries its
 * own caveat, so only the estimate note remains for it.
 */
function reportedSourceNote(model: ProviderWindowModel, declared: boolean): string | undefined {
  const estimate =
    model.estimatedAccuracies.length === 0
      ? undefined
      : `Parts marked Estimated are Octant's own count (${model.estimatedAccuracies
          .map((accuracy) => contextAccuracyLabel(accuracy).toLowerCase())
          .join(", ")}). The provider reported the total, and Other (provider) is the rest of it.`;
  if (declared) return estimate;
  return estimate ?? "Reported by the provider with its last turn.";
}

/**
 * How many tools, MCP tools, memory files, skills and agents the window holds,
 * where the runtime or Octant knows. Deferred tools are known but not loaded, so
 * they are counted here and take no share of the bar.
 */
function ProviderCounts(props: { readonly counts: ReadonlyArray<ProviderWindowCount> }) {
  if (props.counts.length === 0) return null;
  return (
    <div className="context-window-popover__capabilities">
      {props.counts.map((count) => (
        <p key={count.key}>
          <span>{count.label}</span>
          <span>
            {[
              count.loaded === undefined ? undefined : `${String(count.loaded)} loaded`,
              count.deferred === undefined
                ? undefined
                : count.deferred.count === undefined
                  ? "some when needed"
                  : `${String(count.deferred.count)} when needed`,
            ]
              .filter((part) => part !== undefined)
              .join(" · ")}
          </span>
        </p>
      ))}
    </div>
  );
}

/**
 * The room a runtime that compacts its own session has left. The report's
 * threshold is what makes this thread's compaction automatic: a runtime that
 * names none leaves the kind unknown, and the line stays out. The room is
 * measured from what the window holds as the popover shows it, so the line and
 * the figure above it never disagree.
 */
function fallbackAutoCompactRoom(
  fallback: ComposerContextUsageFallback,
  usedTokens: number | undefined,
) {
  return autoCompactRoom({
    compaction: fallback.autoCompactThreshold === undefined ? "unknown" : "automatic",
    thresholdTokens: fallback.autoCompactThreshold,
    usedTokens,
  });
}

function AutoCompactRoom(props: { readonly room: ReturnType<typeof autoCompactRoom> }) {
  if (props.room === undefined) return null;
  return (
    <p className="context-window-popover__source" data-auto-compact="">
      {props.room.tokens === 0
        ? "At the auto-compact threshold"
        : `${compactTokens(props.room.tokens)} until auto-compact`}
    </p>
  );
}

/**
 * The thread's two figures, named and read as the Environment panel and the
 * Agents tool read them (usage/threadUsageReading): what the last request
 * held, when nothing above already says it, and what every request the host
 * recorded for the thread used. The provider's own sum of its turns stays out:
 * beside the host's it was a third number for one thread.
 */
function ThreadTotals(props: {
  readonly fallback: ComposerContextUsageFallback;
  readonly inContextNow?: number;
  readonly subjectKey?: string;
}) {
  const { fallback } = props;
  const display = useSettingsDisplay();
  const separator = props.subjectKey?.indexOf(":") ?? -1;
  const used = useThreadUsed({
    subjectType: separator <= 0 ? undefined : props.subjectKey?.slice(0, separator),
    subjectId: separator <= 0 ? undefined : props.subjectKey?.slice(separator + 1),
  });
  const usedTotal = threadUsedTotal(used);
  const usedSplit = threadUsedSplit(used);
  return (
    <dl aria-label={CONTEXT_AND_USAGE} className="context-window-popover__facts">
      {props.inContextNow === undefined ? null : (
        <Fact label={IN_CONTEXT_NOW} value={formatTokens(props.inContextNow)} />
      )}
      {/* The figure on the row, its split under it in the form Environment
          gives it when its row opens. */}
      {usedTotal === undefined ? null : (
        <Fact
          label={USED_BY_THIS_THREAD}
          value={usedTotal}
          {...(usedSplit === undefined ? {} : { detail: usedSplit })}
        />
      )}
      {fallback.costUsd === undefined ? null : (
        <Fact
          label="Cost"
          value={display.text(
            new Intl.NumberFormat("en", {
              style: "currency",
              currency: "USD",
              maximumFractionDigits: 4,
            }).format(fallback.costUsd),
            "billing",
          )}
        />
      )}
    </dl>
  );
}

function ContextUsagePopover(props: {
  readonly compactControls: ReactNode;
  readonly limitsTitle: string;
  readonly onInspect: () => void;
  readonly snapshot: ContextInspectorSnapshot;
  readonly usageReporting?: ProviderUsageReporting;
  readonly windowModel: ReturnType<typeof contextWindowModel>;
}) {
  const { windowModel, snapshot } = props;
  const display = useSettingsDisplay();
  const timestampFormat = useTimestampFormat();
  const [expanded, setExpanded] = useState(false);
  const breakdownId = useId();
  const now = Date.now();
  const buckets = [
    { label: "Requests", limit: snapshot.serviceLimits.requests },
    { label: "Tokens", limit: snapshot.serviceLimits.tokens },
    { label: "Concurrent turns", limit: snapshot.serviceLimits.concurrency },
  ] as const;
  const windows = snapshot.serviceLimits.rateLimitWindows ?? [];
  const missingLimits =
    windows.length === 0 &&
    buckets.every(({ limit }) => limit.status === "unavailable") &&
    (snapshot.serviceLimits.quota === "unavailable" || snapshot.serviceLimits.quota === "unknown");
  const { percent, totalTokens } = windowModel;
  // With no window size and no account reading, the figure is all there is:
  // a sentence saying so and an empty limits section made three sections of
  // nothing under it.
  if (
    (totalTokens === undefined || percent === undefined) &&
    props.usageReporting !== "not-reported" &&
    missingLimits &&
    snapshot.serviceLimits.retry.status !== "active"
  ) {
    return (
      <>
        <UsageHeader title="Context used" total={windowModel.usageLabel} />
        <PopoverFooter
          action={{ label: "Inspect context", onClick: props.onInspect }}
          secondary={props.compactControls}
        />
      </>
    );
  }

  return (
    <>
      <UsageHeader
        breakdownId={breakdownId}
        expanded={expanded}
        onToggle={() => setExpanded((current) => !current)}
        title={totalTokens === undefined ? "Context used" : "Context window"}
        total={
          percent === undefined
            ? windowModel.usageLabel
            : `${windowModel.usageLabel} (${String(Math.round(percent))}%)`
        }
      />
      {totalTokens === undefined || percent === undefined ? (
        <p className="context-window-popover__source">
          {props.usageReporting === "not-reported"
            ? NO_USAGE_REPORTED
            : "No model has reported a context size for this thread, so there is nothing to show."}
        </p>
      ) : (
        <SegmentBar
          label={`Context window composition across ${compactTokens(totalTokens)} tokens`}
          percent={percent}
          segments={windowModel.segments}
        />
      )}
      {expanded ? (
        <div className="context-window-popover__details" id={breakdownId}>
          <SegmentLegend segments={windowModel.segments} />
          <p className="context-window-popover__source">
            {windowModel.sourceLabel} ·{" "}
            {displayModelName(snapshot.modelLimits.modelId, display.label)} ·{" "}
            {contextWindowUsedSourceLabel(windowModel.usedSource)}
          </p>
          <div className="context-window-popover__capabilities">
            {windowModel.capabilities.map((capability) => (
              <p key={capability.key}>
                <span>{capability.label}</span>
                <span>
                  {String(capability.loaded)} loaded · {String(capability.deferred)} when needed
                </span>
              </p>
            ))}
          </div>
        </div>
      ) : null}
      <LimitSection title={props.limitsTitle} updatedAt={snapshot.serviceLimits.updatedAt}>
        {missingLimits ? (
          <p className="context-window-popover__source">No account limits reported.</p>
        ) : (
          <>
            {buckets.map((row) => (
              <BucketLimitRow key={row.label} label={row.label} limit={row.limit} now={now} />
            ))}
            {windows.map((limit) => (
              <WindowLimitRow
                key={limit.window}
                limit={limit}
                showScope={distinctScopes(windows) > 1}
              />
            ))}
            <p className="context-window-popover__limit-state">
              <span>Quota</span>
              <span>{quotaLabel(snapshot.serviceLimits.quota)}</span>
            </p>
          </>
        )}
        {snapshot.serviceLimits.retry.status === "active" ? (
          <p className="context-window-popover__limit-state" data-state="rate-limited">
            <span>Retry</span>
            <span>
              Rate limited until {formatTime(snapshot.serviceLimits.retry.until, timestampFormat)}
            </span>
          </p>
        ) : null}
      </LimitSection>
      <PopoverFooter
        action={{ label: "Inspect context", onClick: props.onInspect }}
        secondary={props.compactControls}
      />
    </>
  );
}

/**
 * The popover's first line: what is measured, the figure, and — when there is
 * a breakdown to show — the control that shows it. The breakdown starts
 * folded every time the popover opens; the bar already answers "how full",
 * and the parts are a second question.
 */
function UsageHeader(props: {
  readonly breakdownId?: string;
  readonly expanded?: boolean;
  readonly onToggle?: () => void;
  readonly title: string;
  readonly total?: string;
}) {
  return (
    <header className="context-window-popover__header">
      <span className="context-window-popover__title">{props.title}</span>
      {props.total === undefined ? null : (
        <strong className="context-window-popover__total">{props.total}</strong>
      )}
      {props.onToggle === undefined ? null : (
        <OctantButton
          aria-controls={props.breakdownId}
          aria-expanded={props.expanded === true}
          aria-label="Context breakdown"
          className="context-window-popover__toggle"
          onClick={props.onToggle}
          size="icon-xs"
          title="Context breakdown"
          type="button"
          variant="ghost"
        >
          <ChevronDown
            aria-hidden="true"
            className="context-window-popover__chevron"
            data-expanded={props.expanded === true}
            size={12}
          />
        </OctantButton>
      )}
    </header>
  );
}

/**
 * One thin bar, one segment per reported part in the order the breakdown
 * lists them. Free space is not painted: it is the track the parts have not
 * reached, so the bar's empty length and the window's free room are the same
 * thing to the eye.
 */
function SegmentBar(props: {
  readonly label: string;
  readonly percent: number;
  readonly segments: ReadonlyArray<ContextWindowSegment>;
}) {
  return (
    <span
      aria-label={props.label}
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={Math.round(props.percent)}
      className="context-window-popover__meter"
      role="meter"
    >
      {props.segments
        .filter(
          (segment) =>
            segment.kind !== "free" &&
            segment.tokens !== undefined &&
            segment.percent !== undefined &&
            segment.percent > 0,
        )
        .map((segment) => (
          <span
            data-kind={segment.kind}
            data-tone={segment.tone}
            key={segment.key}
            style={
              { "--context-window-meter-size": `${String(segment.percent)}%` } as CSSProperties
            }
          />
        ))}
    </span>
  );
}

/**
 * The bar's key. Each swatch carries its category's name beside it, so hue only
 * has to tell adjacent segments apart, never name them. An estimated figure
 * says so in words on its row.
 */
function SegmentLegend(props: { readonly segments: ReadonlyArray<ContextWindowSegment> }) {
  return (
    <table className="context-window-popover__legend">
      <thead className="sr-only">
        <tr>
          <th scope="col">Category</th>
          <th scope="col">Tokens</th>
          <th scope="col">Share</th>
        </tr>
      </thead>
      <tbody>
        {props.segments.map((segment) => (
          <tr data-kind={segment.kind} data-tone={segment.tone} key={segment.key}>
            <th scope="row">
              <span aria-hidden="true" className="context-window-popover__swatch" />
              <span>{segment.label}</span>
              {segment.estimated === true ? (
                <span
                  className="context-window-popover__qualifier"
                  {...(segment.accuracy === undefined
                    ? {}
                    : { title: contextAccuracyLabel(segment.accuracy) })}
                >
                  Estimated
                </span>
              ) : null}
            </th>
            <td>{segment.tokens === undefined ? "Unknown" : compactTokens(segment.tokens)}</td>
            <td>
              {segment.tokens === undefined || segment.percent === undefined
                ? ""
                : formatPercent(segment.percent)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function LimitSection(props: {
  readonly children: ReactNode;
  readonly title: string;
  readonly updatedAt?: string;
}) {
  const timestampFormat = useTimestampFormat();
  return (
    <section aria-label={props.title} className="context-window-popover__limits">
      <div className="context-window-popover__limits-heading">
        <h3>{props.title}</h3>
        {props.updatedAt === undefined ? null : (
          <time dateTime={props.updatedAt}>
            Updated {formatRelativeTime(props.updatedAt, timestampFormat)}
          </time>
        )}
      </div>
      {props.children}
    </section>
  );
}

type LimitLevel = "ok" | "near" | "spent";

/**
 * Where a window stands. A provider calls a window low early, at two thirds
 * left for one of them, so its word counts only where it gave no figure; the
 * rail and the start screen judge the figure the same way.
 */
function limitLevel(limit: Pick<CodeProviderLimit, "status" | "utilization">): LimitLevel {
  const used = limit.utilization === undefined ? undefined : Math.round(limit.utilization * 100);
  if (limit.status === "exhausted" || (used ?? 0) >= 100) return "spent";
  if (used === undefined) return limit.status === "warning" ? "near" : "ok";
  return used >= NEAR_LIMIT_PERCENT ? "near" : "ok";
}

/**
 * One limit as a line and a bar: its name, when it resets, and how much is
 * left, over a bar that ranks it against the others at a glance. The bar fills
 * with the share left. A limit near its cap is marked on the row itself
 * (`data-level`) and in the bar's value text, so the warning ink is never the
 * only sign.
 */
function LimitRow(props: {
  readonly level: LimitLevel;
  /** What the meter is called: the window's full name. */
  readonly label?: string;
  readonly name: string;
  readonly percent?: number;
  readonly qualifier?: string;
  readonly reset?: string;
  readonly value?: string;
}) {
  const levelText =
    props.level === "spent" ? ", spent" : props.level === "near" ? ", running low" : "";
  return (
    <div
      className="context-window-popover__limit"
      data-level={props.level}
      {...(props.percent === undefined ? { "data-share": "none" } : {})}
    >
      <p>
        <span className="context-window-popover__limit-name">
          {props.name}
          {props.qualifier === undefined ? null : (
            <span className="context-window-popover__qualifier">{props.qualifier}</span>
          )}
        </span>
        {props.reset === undefined ? null : (
          <span className="context-window-popover__reset">{props.reset}</span>
        )}
        <span className="context-window-popover__limit-value">{limitValueText(props)}</span>
      </p>
      {props.percent === undefined ? null : (
        <span
          aria-label={`${props.label ?? props.name} left`}
          aria-valuemax={100}
          aria-valuemin={0}
          aria-valuenow={props.percent}
          aria-valuetext={`${String(props.percent)}% left${levelText}`}
          className="context-window-popover__limit-meter"
          role="meter"
        >
          <span
            style={{
              transform: `scaleX(${String(Math.max(0, Math.min(100, props.percent)) / 100)})`,
            }}
          />
        </span>
      )}
    </div>
  );
}

/**
 * What is left, in the account menu's words: "82% left", or "Limit reached". A
 * share close to its cap also says so: a reader who only reads figures, not
 * the row's warning ink, must see the same word a screen reader announces via
 * `aria-valuetext`.
 */
function limitValueText(props: {
  readonly level: LimitLevel;
  readonly percent?: number;
  readonly value?: string;
}): string {
  if (props.percent === undefined) return props.value ?? "";
  if (props.level === "spent") return "Limit reached";
  return `${String(props.percent)}% left${props.level === "near" ? " · Low" : ""}`;
}

function WindowLimitRow(props: {
  readonly limit: Pick<CodeProviderLimit, "window" | "status" | "utilization" | "resetsAt">;
  readonly showScope: boolean;
}) {
  const { limit } = props;
  const display = useSettingsDisplay();
  const name = providerLimitWindowName(limit.window);
  const used = limit.utilization === undefined ? undefined : Math.round(limit.utilization * 100);
  return (
    <LimitRow
      label={display.label(name.label)}
      level={limitLevel(limit)}
      name={display.label(limitWindowRowName(limit.window))}
      {...(used === undefined ? {} : { percent: 100 - used })}
      {...(props.showScope && name.scope !== undefined
        ? { qualifier: display.label(name.scope) }
        : {})}
      {...resetFact(limit.resetsAt, Date.now())}
      value={
        limit.status === "exhausted"
          ? "Limit reached"
          : limit.status === "warning"
            ? "Low"
            : "Available"
      }
    />
  );
}

function BucketLimitRow(props: {
  readonly label: string;
  readonly limit: ServiceLimitBucket;
  readonly now: number;
}) {
  if (props.limit.status === "unavailable") {
    return <LimitRow level="ok" name={props.label} value="Unavailable" />;
  }
  const { limit, remaining, resetsAt } = props.limit;
  const left = limit === 0 ? 0 : Math.round((remaining / limit) * 100);
  const used = 100 - left;
  const level: LimitLevel = remaining === 0 ? "spent" : used >= NEAR_LIMIT_PERCENT ? "near" : "ok";
  return (
    <LimitRow
      level={level}
      name={props.label}
      percent={left}
      qualifier={`${compactTokens(remaining)} of ${compactTokens(limit)} left`}
      {...resetFact(resetsAt, props.now)}
    />
  );
}

/**
 * A reset time already behind us belongs to an old reading, and "Resets now"
 * beside a figure the provider has not refreshed reads as a promise. It says
 * nothing until the provider reports again.
 */
function resetFact(
  resetsAt: string | undefined,
  now: number,
): { readonly reset: string } | Record<string, never> {
  const reset = resetPhrase(resetsAt, now);
  return reset === undefined ? {} : { reset };
}

/** Two windows of the same length on different scopes would read alike. */
function distinctScopes(limits: ReadonlyArray<{ readonly window: string }>): number {
  return new Set(limits.map((limit) => providerLimitWindowName(limit.window).scope ?? "")).size;
}

/**
 * The popover's last row: its own way onward, with the Compact session
 * controls beside it where the host answers about compaction.
 */
function PopoverFooter(props: {
  readonly action?: { readonly label: string; readonly onClick: () => void };
  readonly secondary?: ReactNode;
}) {
  return (
    <div className="context-window-popover__footer">
      {props.action === undefined ? null : (
        <OctantButton
          className="context-window-popover__footer-action"
          onClick={props.action.onClick}
          type="button"
          variant="ghost"
        >
          <span>{props.action.label}</span>
          <ChevronRight aria-hidden="true" size={16} />
        </OctantButton>
      )}
      {props.secondary}
    </div>
  );
}

function Fact(props: { readonly detail?: string; readonly label: string; readonly value: string }) {
  return (
    <div>
      <dt>{props.label}</dt>
      <dd>
        {props.value}
        {props.detail === undefined ? null : (
          <span className="context-window-popover__fact-detail">{props.detail}</span>
        )}
      </dd>
    </div>
  );
}

function meterLabel(input: {
  readonly fallback?: ComposerContextUsageFallback;
  readonly healthLabel?: string;
  readonly open: boolean;
  readonly snapshotLabel?: string;
  readonly status: string;
  readonly windowModel: ReturnType<typeof contextWindowModel> | undefined;
}): string {
  const action = input.open ? "Hide" : "Show";
  if (input.windowModel === undefined) {
    if (input.fallback !== undefined) {
      const reported = reportedWindow(input.fallback);
      if (reported !== undefined) {
        const source = reported.declared
          ? "against the selected model's declared context limit"
          : "as the provider reported it";
        return `${action} context usage. Context window ${reported.label}, ${source}.`;
      }
      const limit = bindingLimit(input.fallback);
      const limitText =
        limit === undefined
          ? ""
          : ` The ring shows ${String(Math.round(limit.percent))}% of the ${providerLimitWindowLabel(limit.window)} used.`;
      return `${action} context usage. ${providerUsageLabel(input.fallback)}. Context window maximum unavailable.${limitText}`;
    }
    return `${action} context usage. ${emptyMessage(input.status)}`;
  }
  const unknown = input.windowModel.hasUnknown ? ", plus unknown" : "";
  const source = contextWindowUsedSourceLabel(input.windowModel.usedSource);
  const health = input.healthLabel === undefined ? "" : ` ${input.healthLabel}.`;
  const scope = input.snapshotLabel === undefined ? "" : ` for ${input.snapshotLabel}`;
  return `${action} context usage${scope}. ${windowFigure(input.windowModel)}${unknown}. ${source}.${health}`;
}

function liveLabel(input: {
  readonly fallback?: ComposerContextUsageFallback;
  readonly healthLabel?: string;
  readonly snapshotLabel?: string;
  readonly status: string;
  readonly windowModel: ReturnType<typeof contextWindowModel> | undefined;
}): string {
  if (input.windowModel === undefined) {
    if (input.fallback !== undefined) {
      const reported = reportedWindow(input.fallback);
      if (reported !== undefined) {
        const source = reported.declared
          ? "against the selected model's declared context limit"
          : "as the provider reported it";
        return `Context window ${reported.label}, ${source}.`;
      }
      const limit = bindingLimit(input.fallback);
      const limitText =
        limit === undefined
          ? ""
          : ` The ring shows ${String(Math.round(limit.percent))}% of the ${providerLimitWindowLabel(limit.window)} used.`;
      return `${providerUsageLabel(input.fallback)}. Context window maximum unavailable.${limitText}`;
    }
    return emptyMessage(input.status);
  }
  const unknown = input.windowModel.hasUnknown ? " plus unknown" : "";
  const source = contextWindowUsedSourceLabel(input.windowModel.usedSource);
  const health = input.healthLabel === undefined ? "" : ` ${input.healthLabel}.`;
  const scope = input.snapshotLabel === undefined ? "Context" : input.snapshotLabel;
  return `${scope}. ${input.windowModel.sourceLabel} ${windowFigure(input.windowModel)}${unknown}. ${source}.${health}`;
}

/**
 * The window's figure for a screen reader. A window nothing named is said to be
 * unavailable rather than read out as a share of a number nobody reported.
 */
function windowFigure(model: ReturnType<typeof contextWindowModel>): string {
  return model.percent === undefined
    ? `${model.usageLabel} used, context window maximum unavailable`
    : `${model.usageLabel} (${String(Math.round(model.percent))}%)`;
}

function emptyMessage(status: string): string {
  if (status === "not-planned") return "No context plan yet.";
  if (status === "disconnected") return "Context is unavailable.";
  if (status === "loading" || status === "updating") return "Loading context.";
  return "Context is unavailable.";
}

// The inspector's own shape ("41.2K"), in every locale, as the Environment
// panel writes the same totals: "55,200" here beside "55.2K" there read as two
// different figures. With the system locale this read "4,1k of 1 mill." on a
// Norwegian Mac.
function formatTokens(tokens: number): string {
  return compactTokens(tokens);
}

function formatPercent(percent: number): string {
  return `${percent.toFixed(percent < 1 && percent > 0 ? 1 : 0)}%`;
}

function quotaLabel(quota: ContextInspectorSnapshot["serviceLimits"]["quota"]): string {
  return quota === "available"
    ? "Available"
    : quota === "exhausted"
      ? "Exhausted"
      : quota === "unavailable"
        ? "Unavailable"
        : "Unknown";
}

function formatTime(timestamp: string, timestampFormat?: TimestampFormatPreference): string {
  return formatDateTime(timestamp, { dateStyle: "short", timeStyle: "short" }, timestampFormat);
}

function formatRelativeTime(
  timestamp: string,
  timestampFormat?: TimestampFormatPreference,
): string {
  const elapsedMs = Math.max(0, Date.now() - new Date(timestamp).getTime());
  if (elapsedMs < 60_000) return "just now";
  const minutes = Math.floor(elapsedMs / 60_000);
  if (minutes < 60) return `${String(minutes)}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${String(hours)}h ago`;
  return formatTime(timestamp, timestampFormat);
}
