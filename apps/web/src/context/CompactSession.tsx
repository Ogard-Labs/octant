import type { ContextCompactionExecutor } from "@octant/contracts/context";
import { useId, type RefObject } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { ChevronRight } from "../ui/icons";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import type { ComposerCompaction } from "./composerContextMeterScope";
import {
  compactionResultLine,
  executorDestination,
  refusalLine,
  type CompactionNames,
  type CompactionOffer,
} from "./sessionCompactionPresentation";

/**
 * Why a thread offers no Compact session at all, when its runtime is the
 * reason; nothing otherwise.
 */
export function CompactionNotOffered(props: {
  readonly className: string;
  readonly offer: CompactionOffer;
}) {
  if (props.offer.kind !== "not-offered") return null;
  return <p className={props.className}>{props.offer.note}</p>;
}

/**
 * The secondary Compact session button. A refusal the person can wait out
 * keeps it in place, disabled, with the host's reason; one they cannot is
 * left out, and `CompactionNotOffered` says why when the runtime is the
 * reason (see `compactionOffer`).
 */
export function CompactSessionButton(props: {
  readonly className?: string;
  /** Draw it as the short button that ends Environment's context row. */
  readonly short?: boolean;
  /** Ghost where it stands among the context popover's ghost rows. */
  readonly variant?: "ghost" | "secondary";
  readonly offer: CompactionOffer;
  readonly onRequest: () => void;
  readonly starting: boolean;
}) {
  const reasonId = useId();
  if (props.offer.kind === "hidden" || props.offer.kind === "not-offered") return null;
  const reason = props.offer.kind === "disabled" ? props.offer.reason : undefined;
  return (
    <>
      {/* Focusable while refused, so the reason reaches keyboard and screen
          reader users as well as the pointer's tooltip. */}
      {props.short === true ? (
        <OctantTooltip
          align="end"
          label={reason === undefined ? "Compact session…" : `Compact session. ${reason}`}
        >
          <OctantButton
            aria-describedby={reason === undefined ? undefined : reasonId}
            aria-label="Compact session…"
            className="compact-session-button window-no-drag"
            disabled={reason !== undefined || props.starting}
            focusableWhenDisabled
            onClick={props.onRequest}
            size="sm"
            type="button"
            variant="secondary"
          >
            Compact…
          </OctantButton>
        </OctantTooltip>
      ) : (
        <OctantButton
          aria-describedby={reason === undefined ? undefined : reasonId}
          className={
            props.className === undefined
              ? "compact-session-button"
              : `compact-session-button ${props.className}`
          }
          disabled={reason !== undefined || props.starting}
          focusableWhenDisabled
          onClick={props.onRequest}
          {...(props.variant === "ghost" ? {} : { size: "sm" as const })}
          title={reason}
          type="button"
          variant={props.variant ?? "secondary"}
        >
          {props.variant === "ghost" ? (
            // A row among the popover's rows: the same height and the same
            // chevron as View usage and Turn details, since it opens the
            // confirmation rather than acting at once.
            <>
              <span>Compact session…</span>
              <ChevronRight aria-hidden="true" size={16} />
            </>
          ) : (
            "Compact session…"
          )}
        </OctantButton>
      )}
      {reason === undefined ? null : (
        <span className="sr-only" id={reasonId}>
          {reason}
        </span>
      )}
    </>
  );
}

/**
 * What the latest compaction did, or that one is running. The person's own
 * request, refused or unanswered, reads first while it still applies.
 */
export function compactionStatusText(compaction: ComposerCompaction): string | undefined {
  const { controller, names } = compaction;
  const latest = controller.state?.latestCompaction;
  if (latest?.status === "running") return compactionResultLine(latest, names);
  if (controller.stateUnknown) return STATE_UNKNOWN;
  if (controller.errorMessage !== undefined) return controller.errorMessage;
  if (controller.refusal !== undefined) return refusalLine(controller.refusal);
  return latest === undefined ? undefined : compactionResultLine(latest, names);
}

/** Whether a compaction runs, or did not go through. One that did is said in the conversation. */
export function compactionUnsettled({ controller }: ComposerCompaction): boolean {
  const latest = controller.state?.latestCompaction?.status;
  return (
    latest === "running" ||
    latest === "failed" ||
    controller.starting ||
    controller.stateUnknown ||
    controller.errorMessage !== undefined ||
    controller.refusal !== undefined
  );
}

/**
 * Said once through the meter's live region: a compaction starting, and the
 * outcome of one this window watched. A result that was already there when
 * the thread opened is shown, not announced.
 */
export function compactionAnnouncement(compaction: ComposerCompaction | undefined): string {
  if (compaction === undefined) return "";
  const { controller, names } = compaction;
  const latest = controller.state?.latestCompaction;
  if (latest?.status === "running") return " Compacting session.";
  if (controller.stateUnknown) return ` ${STATE_UNKNOWN}`;
  if (controller.errorMessage !== undefined) return ` ${controller.errorMessage}`;
  if (controller.refusal !== undefined) return ` ${refusalLine(controller.refusal)}`;
  if (latest === undefined || controller.settledId === undefined) return "";
  const id = latest.status === "completed" ? latest.receipt.compactionId : latest.compactionId;
  return String(id) === controller.settledId ? ` ${compactionResultLine(latest, names)}` : "";
}

/** Said once the window stops following a compaction the host no longer reports on. */
const STATE_UNKNOWN =
  "This computer stopped answering, so compaction status is unknown. It may still be running, and sending is blocked until it ends.";

export function CompactionStatusLine(props: {
  readonly className: string;
  readonly compaction: ComposerCompaction;
}) {
  const text = compactionStatusText(props.compaction);
  if (text === undefined) return null;
  const running = props.compaction.controller.state?.latestCompaction?.status === "running";
  return (
    <p className={props.className} data-compaction={running ? "running" : "settled"}>
      {text}
    </p>
  );
}

export function CompactSessionConfirm(props: {
  readonly executor: ContextCompactionExecutor;
  readonly names: CompactionNames;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  readonly pending: boolean;
  readonly restoreFocus?: RefObject<HTMLElement | null>;
}) {
  const destination = executorDestination(props.executor, props.names);
  return (
    <OctantConfirmDialog
      confirmLabel="Compact session"
      onCancel={props.onCancel}
      onConfirm={props.onConfirm}
      pending={props.pending}
      {...(props.restoreFocus === undefined ? {} : { restoreFocus: props.restoreFocus })}
      title="Compact this session?"
    >
      From the next message the model sees a summary and the latest messages; the full history stays
      in this thread. Compacting sends the conversation to {destination} and uses tokens.
    </OctantConfirmDialog>
  );
}
