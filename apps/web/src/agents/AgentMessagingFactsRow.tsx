import type { AgentMessageMessagingFacts, AgentMessageStatusSummary } from "@octant/contracts";
import type { AgentMessageClient } from "@octant/client-runtime/agent-message-client";
import { useEffect, useState } from "react";
import { relativeTimeLabel } from "../lib/relativeTime";
import { scheduleVisibleInterval } from "../polling/documentVisibility";

export interface AgentMessagingFactsRowProps {
  readonly client: AgentMessageClient | undefined;
  /** Injected in tests; ordinary callers refresh on the interval. */
  readonly facts?: AgentMessageMessagingFacts;
}

const REFRESH_MS = 15_000;
/** The facts carry the twenty newest; the list states the few a person reads. */
const SHOWN_REFUSALS = 5;

function messages(count: number): string {
  return `${String(count)} ${count === 1 ? "message" : "messages"}`;
}

function threadLabel(threadId: string): string {
  return threadId.length > 8 ? `${threadId.slice(0, 8)}…` : threadId;
}

const REFUSE_LABELS: Record<string, string> = {
  unauthorized: "not reachable",
  "depth-exceeded": "too deep",
  "recipient-terminal": "recipient closed",
  oversize: "too large",
  policy: "refused by policy",
};

const RECEIPT_LABELS: Readonly<Record<AgentMessageStatusSummary["state"], string>> = {
  "in-flight": "Queued",
  delivered: "Delivered to provider",
  acknowledged: "Acknowledged by recipient",
  refused: "Refused",
  expired: "Expired after 24 hours",
};

/**
 * The host's messaging facts in the bounds the policy admits, under the run
 * list it governs: how many messages sit open in flight against the per-sender
 * cap and what the host refused. A refused message states its reason, the
 * thread that sent it, and the thread it named instead of vanishing, whether
 * the host refused it at the send or at delivery; bodies are never shown here.
 */
export function AgentMessagingFactsRow(props: AgentMessagingFactsRowProps) {
  const [loaded, setLoaded] = useState<AgentMessageMessagingFacts | undefined>(props.facts);
  const [stale, setStale] = useState(false);
  const client = props.client;
  useEffect(() => {
    if (client === undefined) return;
    let cancelled = false;
    let reading = false;
    const read = () => {
      if (reading) return;
      reading = true;
      client
        .facts()
        .then((facts) => {
          if (!cancelled) {
            setLoaded(facts);
            setStale(false);
          }
        })
        .catch(() => {
          if (!cancelled) setStale(true);
        })
        .finally(() => {
          reading = false;
        });
    };
    read();
    // A hidden window should not keep asking the host for a status row nobody
    // can see; becoming visible refreshes it before the person reads it.
    const stop = scheduleVisibleInterval(read, REFRESH_MS);
    return () => {
      cancelled = true;
      stop();
    };
    // The client identity is stable for the surface's lifetime.
  }, [client]);

  const facts = props.facts ?? loaded;
  if (facts === undefined) return null;
  const refusals = facts.recent.filter((entry) => entry.state === "refused");
  const shownRefusals = refusals.slice(0, SHOWN_REFUSALS);
  const latestRefusal = refusals[0];
  const receipts = facts.recent.filter((entry) => entry.state !== "refused").slice(0, 5);
  // Each count is said only when there is something to count: a row of
  // zeros ("0 queued … 0 provider-delivered · 0 refused") read as a log over
  // an empty list (review, 2026-12-18).
  const counts = [
    facts.openInFlight === 0
      ? undefined
      : `${messages(facts.openInFlight)} waiting to be delivered (at most ${String(facts.maxOpenInFlightPerSender)} from one thread)`,
    facts.delivered === 0 ? undefined : `${messages(facts.delivered)} delivered`,
    facts.refused === 0 ? undefined : `${String(facts.refused)} refused`,
  ].filter((count) => count !== undefined);
  return (
    <>
      {counts.length === 0 && latestRefusal === undefined ? null : (
        <p
          aria-label="Agent messaging bounds"
          className="agents-center__messaging"
          data-testid="agent-messaging-facts"
        >
          {counts.length === 0 ? null : <span>{counts.join(" · ")}</span>}
          {latestRefusal === undefined ? null : (
            <span>
              Latest refusal: {REFUSE_LABELS[latestRefusal.refuseReason ?? "policy"] ?? "refused"}
            </span>
          )}
        </p>
      )}
      {stale && props.facts === undefined ? (
        <p className="agents-center__messaging">
          Could not refresh message receipts. Showing the last known state.
        </p>
      ) : null}
      {receipts.length === 0 ? null : (
        <>
          <ul aria-label="Recent message receipts" className="agents-center__receipts">
            {receipts.map((entry) => (
              <li key={String(entry.messageId)}>
                <span title={String(entry.senderThreadId)}>
                  {threadLabel(String(entry.senderThreadId))}
                </span>
                {" → "}
                <span title={String(entry.recipientThreadId)}>
                  {threadLabel(String(entry.recipientThreadId))}
                </span>
                <span>{RECEIPT_LABELS[entry.state]}</span>
                <time dateTime={String(entry.occurredAt)}>
                  {relativeTimeLabel(String(entry.occurredAt))}
                </time>
              </li>
            ))}
          </ul>
          <p className="agents-center__messaging">
            Delivered means the provider accepted the message. Acknowledged means the recipient
            reported receipt; understanding and action are separate.
          </p>
        </>
      )}
      {refusals.length === 0 ? null : (
        <ul aria-label="Refused agent messages" className="agents-center__refusals">
          {shownRefusals.map((entry) => (
            <li key={String(entry.messageId)}>
              <span title={String(entry.senderThreadId)}>
                {threadLabel(String(entry.senderThreadId))}
              </span>
              {" → "}
              <span title={String(entry.recipientThreadId)}>
                {threadLabel(String(entry.recipientThreadId))}
              </span>
              <span>{REFUSE_LABELS[entry.refuseReason ?? "policy"] ?? "refused"}</span>
              <time dateTime={String(entry.occurredAt)}>
                {relativeTimeLabel(String(entry.occurredAt))}
              </time>
            </li>
          ))}
          {facts.refused > shownRefusals.length ? (
            <li>{facts.refused - shownRefusals.length} more refusals</li>
          ) : null}
        </ul>
      )}
    </>
  );
}
