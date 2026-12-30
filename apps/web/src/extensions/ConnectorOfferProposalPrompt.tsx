import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { ConnectorOfferProposal } from "@octant/contracts/extension-rpc";
import { useCallback, useEffect, useState } from "react";
import {
  THREAD_ACTIVITY_RECOVERY_MS,
  useRequestRereadMs,
  useThreadActivityRevision,
} from "../polling/ThreadActivityRevisions";
import { samePollingData } from "../polling/samePollingData";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { useSayInThread } from "../shell/threadNotices";
import { AskAnswer, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { PROJECT_OFFER_MODE_LABEL } from "./ProjectConnectorOverrideControl";
import "./thread-connectors-popover.css";

const ACTIVE_PROPOSAL_POLL_MS = 500;
const IDLE_PROPOSAL_POLL_MS = 5_000;

export type ConnectorOfferProposalClient = Partial<
  Pick<ExtensionClient, "listConnectorOfferProposals" | "decideConnectorOfferProposal">
> & {
  readonly toolGrantsAvailable?: boolean;
};

/**
 * Window-scoped proposal card for an agent's Project connector override
 * suggestion (`octant_connectors` `suggest`). Uses the locked
 * `OctantApprovalCard` (`kind="proposal"`). Nothing changes until confirmed.
 */
export function ConnectorOfferProposalPrompt(props: {
  readonly client: ConnectorOfferProposalClient | undefined;
  readonly threadId: string | undefined;
  readonly turnActive: boolean;
  readonly className?: string;
}) {
  const { client, threadId, turnActive } = props;
  const available =
    client !== undefined &&
    client.toolGrantsAvailable !== false &&
    client.listConnectorOfferProposals !== undefined &&
    client.decideConnectorOfferProposal !== undefined &&
    threadId !== undefined;
  const [proposals, setProposals] = useState<ReadonlyArray<ConnectorOfferProposal>>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const sayInThread = useSayInThread();
  const revision = useThreadActivityRevision("toolApprovals");

  useEffect(() => {
    setProposals([]);
    setMessage(undefined);
  }, [client, threadId]);

  const refresh = useCallback(
    async (signal: AbortSignal) => {
      if (!available || client?.listConnectorOfferProposals === undefined || threadId === undefined)
        return;
      try {
        const listed = await client.listConnectorOfferProposals(threadId, signal);
        if (signal.aborted) return;
        const next = listed.filter((proposal) => String(proposal.threadId) === threadId);
        setProposals((current) => (samePollingData(current, next) ? current : next));
      } catch {
        if (!signal.aborted) setProposals((current) => (current.length === 0 ? current : []));
      }
    },
    [available, client, threadId],
  );

  useVisibleRefresh(
    refresh,
    revision,
    useRequestRereadMs(
      turnActive
        ? ACTIVE_PROPOSAL_POLL_MS
        : revision === undefined
          ? IDLE_PROPOSAL_POLL_MS
          : THREAD_ACTIVITY_RECOVERY_MS,
    ),
  );

  const pending = proposals[0];
  if (!available || pending === undefined) return null;

  async function decide(decision: "confirm" | "decline") {
    if (pending === undefined || client?.decideConnectorOfferProposal === undefined || busy) {
      return;
    }
    setBusy(true);
    setMessage(undefined);
    try {
      const outcome = await client.decideConnectorOfferProposal(pending.proposalId, decision);
      if (outcome.kind === "unauthorized") {
        setMessage(outcome.message);
        return;
      }
      setProposals((current) =>
        current.filter((proposal) => proposal.proposalId !== pending.proposalId),
      );
      if ((outcome.kind === "stale" || outcome.kind === "not-found") && threadId !== undefined) {
        sayInThread?.(threadId, {
          tone: "warning",
          title: "Connector suggestion expired or changed",
          text: outcome.message,
        });
      }
    } catch {
      setMessage("Your answer could not be sent. Nothing was changed; try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <OctantApprovalCard
      actions={
        <>
          <AskAnswer disabled={busy} onClick={() => void decide("decline")} tone="way-out">
            Decline
          </AskAnswer>
          <AskAnswer disabled={busy} onClick={() => void decide("confirm")} tone="proceed">
            Apply change
          </AskAnswer>
        </>
      }
      {...(props.className === undefined ? {} : { className: props.className })}
      context={
        <ul aria-label="Suggested connector changes" className="thread-connectors__proposal-list">
          {pending.changes.map((change) => (
            <li
              className="thread-connectors__proposal-item"
              key={`${String(change.extensionId)}:${change.toMode}`}
            >
              <span className="thread-connectors__proposal-name">{change.label}</span>
              <span className="thread-connectors__proposal-transition">
                {PROJECT_OFFER_MODE_LABEL[change.fromMode]} →{" "}
                {PROJECT_OFFER_MODE_LABEL[change.toMode]}
              </span>
            </li>
          ))}
        </ul>
      }
      detail={pending.reason}
      error={message}
      kind="proposal"
      label="Project connector suggestion"
      summary={pending.summary}
      where={<span>{pending.projectName} · Applies to next turns</span>}
    />
  );
}
