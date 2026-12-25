import { useEffect, useId, useRef, useState } from "react";
import type { ToolEgressThreadView } from "@octant/contracts";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import { NativeHarnessEgressCard } from "../harness/NativeHarnessEgressCard";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { ChevronRight } from "../ui/icons";
import "../agents/agent-hierarchy.css";
import "../harness/native-harness.css";
import "./agents-network-access.css";

/**
 * What the row says about the thread's network rules without opening them.
 * Hosts a refused command asked for come first: they wait for a person.
 */
export function networkAccessSummary(view: ToolEgressThreadView): string {
  const waiting = view.proposals.length;
  if (waiting > 0) {
    return waiting === 1
      ? "1 host waits for your answer"
      : `${String(waiting)} hosts wait for your answer`;
  }
  const allowed = view.threadRules.length + view.projectRules.length;
  if (!view.enforced) return "Not applied at this thread's access";
  if (allowed === 0) return "No hosts allowed";
  return allowed === 1 ? "1 host allowed" : `${String(allowed)} hosts allowed`;
}

/**
 * The thread's network rules, one row in the Agents panel that opens them in
 * a dialog. The rules belong to this thread and its Project, so they stay
 * reachable from here, but a host list and its form crowded out the agents
 * the panel is for. The row shows only when the rules apply to the thread or
 * it holds a rule or a waiting host, as the rules themselves did.
 */
export function AgentsNetworkAccess(props: {
  readonly client: Pick<NativeHarnessClient, "egress" | "egressCommand">;
  readonly threadId: string;
  readonly refreshIntervalMs?: number;
  /**
   * `row` is one label and value in the session card's facts, beside Model,
   * Turns and Session usage; `alone` is the same row in a list of its own,
   * for a thread with no coordination session.
   */
  readonly form?: "row" | "alone";
}) {
  const [view, setView] = useState<ToolEgressThreadView | null>();
  const [open, setOpen] = useState(false);
  const titleId = useId();
  const row = useRef<HTMLButtonElement>(null);
  const { client, threadId } = props;

  useEffect(() => {
    let live = true;
    let inFlight = false;
    const tick = () => {
      if (inFlight) return;
      inFlight = true;
      client
        .egress(threadId)
        .then(
          (next) => {
            if (live) setView(next);
          },
          // The dialog's own read says what went wrong; the row keeps what it had.
          () => undefined,
        )
        .finally(() => {
          inFlight = false;
        });
    };
    tick();
    const stop = scheduleVisibleInterval(tick, props.refreshIntervalMs ?? 5_000);
    return () => {
      live = false;
      stop();
    };
  }, [client, threadId, props.refreshIntervalMs]);

  if (
    view === undefined ||
    view === null ||
    (!view.enforced &&
      view.threadRules.length === 0 &&
      view.projectRules.length === 0 &&
      view.proposals.length === 0)
  ) {
    return null;
  }
  const summary = networkAccessSummary(view);
  const fact = (
    <>
      <dt>Network access</dt>
      <dd>
        <OctantButton
          aria-haspopup="dialog"
          aria-label={`Network access: ${summary}`}
          className="agents-network-access"
          data-waiting={view.proposals.length > 0 ? "true" : undefined}
          onClick={() => setOpen(true)}
          ref={row}
          type="button"
          variant="ghost"
        >
          {summary}
          <ChevronRight aria-hidden="true" size={12} />
        </OctantButton>
      </dd>
    </>
  );
  return (
    <>
      {props.form === "alone" ? (
        <dl className="native-harness-card__facts agents-network-access__alone">{fact}</dl>
      ) : (
        fact
      )}
      <OctantDialog
        className="agents-network-access__dialog"
        label="Network access"
        labelledBy={titleId}
        onClose={() => setOpen(false)}
        open={open}
        restoreFocus={row}
      >
        <OctantDialogHeader title="Network access" titleId={titleId} />
        <NativeHarnessEgressCard client={client} threadId={threadId} />
        {/* Every rule is kept as it is made, so the one answer is Done. */}
        <OctantDialogFooter>
          <OctantButton onClick={() => setOpen(false)} type="button" variant="solid">
            Done
          </OctantButton>
        </OctantDialogFooter>
      </OctantDialog>
    </>
  );
}
