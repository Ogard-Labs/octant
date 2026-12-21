import { decodeUtcTimestamp } from "@octant/contracts";
import type {
  DecisionResolved,
  DecisionSuggestion,
  ThreadPendingRequest,
  WaitingAsk,
  WorkflowQuestionPendingRequest,
} from "@octant/contracts/pending-requests";
import { useState, type ReactNode } from "react";
import { useAgentThreadName } from "../agentAccess/agentThreadAttribution";
import type { PairedDecisions } from "./decisionAccess";
import type { InboxDecisionSource } from "../inbox/InboxView";
import { useMinuteNow } from "../polling/useMinuteTick";
import { elapsedLabel } from "../lib/relativeTime";
import { DecisionReminder } from "../pendingRequests/DecisionReminder";
import { PendingRequestRow } from "../pendingRequests/PendingRequestRow";
import { OFFER_RESTART_NOTICE, WaitingAskRow } from "../pendingRequests/WaitingAskRow";
import { WorkflowQuestionRow } from "../pendingRequests/WorkflowQuestionRow";
import {
  canAnswerWaitingAsk,
  canSendCustomDecision,
  pendingRequestKey,
  waitingAskKey,
} from "../pendingRequests/pendingRequests";
import {
  usePendingRequestRows,
  type PendingRequestRowEntry,
} from "../pendingRequests/usePendingRequestRows";
import { workflowQuestionsForModes } from "../pendingRequests/workflowQuestionsForModes";
import { Surface, SurfaceHeader } from "../surface/SurfaceHeader";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton, OctantIconButton, octantButtonClassName } from "../ui/base/OctantButton";
import { OctantCard } from "../ui/base/OctantCard";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { OctantMenu } from "../ui/base/OctantMenu";
import { ArrowUpRight, Clock, Ellipsis, RefreshCw, X } from "../ui/icons";
import "../styles/inbox.css";
import "./decisions.css";

export interface DecisionsViewProps {
  readonly decisions: InboxDecisionSource;
  readonly paired?: PairedDecisions;
  /** The dock lends a thread-scoped read and supplies its own title and close button. */
  readonly threadId?: string;
  readonly onClose?: () => void;
  readonly onOpenSource: (source: ThreadPendingRequest | DecisionSuggestion) => void;
}

type Rows = ReturnType<typeof usePendingRequestRows>;

type Item = { readonly key: string; readonly at: string } & (
  | { readonly kind: "request"; readonly entry: PendingRequestRowEntry }
  | { readonly kind: "ask"; readonly ask: WaitingAsk }
  | { readonly kind: "workflow"; readonly question: WorkflowQuestionPendingRequest }
  | { readonly kind: "suggestion"; readonly suggestion: DecisionSuggestion }
);

/** Each request owns a card, even when several came from a single thread. */
function groupsFor(props: DecisionsViewProps, rows: Rows) {
  const { decisions, threadId } = props;
  const open: Item[] = [];
  const suggested: Item[] = [];
  const later: Item[] = [];
  const belongs = (id: string) => threadId === undefined || threadId === id;
  const deferred = (until?: string) => until !== undefined && Date.parse(until) > decisions.now;
  for (const entry of rows.rows ?? []) {
    const { request } = entry;
    if (!belongs(request.threadId)) continue;
    const target = deferred(request.deferredUntil) ? later : open;
    target.push({
      kind: "request",
      entry,
      key: pendingRequestKey(request),
      at: request.requestedAt,
    });
  }
  for (const ask of rows.asks) {
    if (belongs(ask.threadId))
      open.push({ kind: "ask", ask, key: waitingAskKey(ask), at: ask.requestedAt });
  }
  // A workflow question belongs to its run, never to a thread.
  if (threadId === undefined) {
    for (const question of workflowQuestionsForModes(rows.workflowQuestionRead, decisions.modes)) {
      open.push({
        kind: "workflow",
        question,
        key: `workflow:${question.runId}:${question.requestId}:${question.attempt}`,
        at: question.requestedAt,
      });
    }
  }
  const read = decisions.shared?.read;
  if (read?.status === "ready") {
    for (const suggestion of read.suggestions ?? []) {
      if (!belongs(suggestion.threadId) || !decisions.modes.includes(suggestion.mode)) continue;
      const target = deferred(suggestion.deferredUntil) ? later : suggested;
      target.push({
        kind: "suggestion",
        suggestion,
        key: suggestion.deferralKey,
        at: suggestion.requestedAt,
      });
    }
  }
  return [
    { title: "Open", items: open },
    { title: "Suggested", items: suggested },
    { title: "Later", items: later },
  ].filter(({ items }) => items.length > 0);
}

export function DecisionsView(props: DecisionsViewProps) {
  const { threadId } = props;
  // The global snooze clock cannot see deferred rows past a truncated window read.
  const decisions = { ...props.decisions, now: useMinuteNow(props.decisions.now) };
  const rows = usePendingRequestRows(decisions);
  const read = decisions.shared?.read;
  const groups = groupsFor({ ...props, decisions }, rows);
  const inThread = threadId !== undefined;
  const paired = !inThread && props.paired?.asks.length ? props.paired : undefined;
  const unavailable = read?.status === "ready" && read.unavailable;
  const truncated = read?.status === "ready" && read.truncated;
  const refresh = (
    <OctantIconButton label="Refresh decisions" onClick={rows.refresh}>
      <RefreshCw aria-hidden="true" size={16} />
    </OctantIconButton>
  );
  const body = (
    <div className="decisions-view">
      {unavailable ? (
        <OctantEmpty
          state="warning"
          title="Could not load decisions"
          action={{ label: "Try again", onClick: rows.refresh }}
        />
      ) : rows.rows === undefined ? (
        <OctantEmpty state="loading" title="Loading decisions" />
      ) : (
        <>
          {rows.offerLostInRestart ? (
            <OctantAlert layout="row">{OFFER_RESTART_NOTICE}</OctantAlert>
          ) : null}
          {truncated ? (
            <OctantAlert layout="row" tone="warning">
              More decisions are waiting. Resolve an item to see more.
            </OctantAlert>
          ) : null}
          {groups.length === 0 && !truncated && !paired ? (
            <OctantEmpty
              layout="line"
              tone={inThread ? "lane" : "page"}
              title={inThread ? "No decisions waiting in this thread." : "No decisions waiting."}
            />
          ) : null}
          {groups.map(({ title, items }) => (
            <section aria-label={title} className="decisions-view__group" key={title}>
              <h2 className="oct-section-label">
                {title} <span className="oct-meta">{items.length}</span>
                {title === "Suggested" ? <span className="oct-meta"> · From replies</span> : null}
              </h2>
              {items
                .toSorted((a, b) => a.at.localeCompare(b.at))
                .map((item) => (
                  <OctantCard key={item.key} className="inbox-card decisions-view__card">
                    <DecisionItem
                      item={item}
                      rows={rows}
                      decisions={decisions}
                      onOpenSource={props.onOpenSource}
                    />
                  </OctantCard>
                ))}
            </section>
          ))}
        </>
      )}
      {paired ? <PairedDecisionCards paired={paired} now={decisions.now} /> : null}
    </div>
  );
  if (inThread) return <div className="decisions-view__dock">{body}</div>;
  return (
    <Surface
      ariaLabel="Decisions"
      header={
        <SurfaceHeader
          title="Decisions"
          actions={refresh}
          {...(props.onClose ? { onBack: props.onClose } : {})}
        />
      }
    >
      {body}
    </Surface>
  );
}

/** A paired computer answers only through its own thread. Never give a remote request to a local answer client. */
export function PairedDecisionCards({
  paired,
  now,
}: {
  readonly paired: PairedDecisions;
  readonly now: number;
}) {
  return (
    <section aria-label="Other computers" className="decisions-view__group">
      <h2 className="oct-section-label">Other computers</h2>
      {paired.asks.map(({ hostId, computer, request, readOnly }) => {
        const id = "askId" in request ? waitingAskKey(request) : pendingRequestKey(request);
        const until = "deferredUntil" in request ? request.deferredUntil : undefined;
        return (
          <OctantCard key={hostId + ":" + id} className="inbox-card decisions-view__card">
            <p className="oct-meta">
              {computer} · {request.threadTitle}
            </p>
            {readOnly ? (
              <p className="oct-meta">Not connected</p>
            ) : (
              <>
                <p className="oct-row-label">{request.text}</p>
                {until && Date.parse(until) > now ? (
                  <p className="oct-meta">Deferred until {new Date(until).toLocaleString()}</p>
                ) : null}
                <div className="decisions-view__actions">
                  <OctantButton
                    size="sm"
                    variant="ghost"
                    onClick={() => paired.onOpen(hostId, request.threadId)}
                  >
                    Open thread
                  </OctantButton>
                </div>
              </>
            )}
          </OctantCard>
        );
      })}
    </section>
  );
}

type ItemProps = Pick<DecisionsViewProps, "decisions" | "onOpenSource"> & {
  readonly rows: Rows;
};

function DecisionItem(props: ItemProps & { readonly item: Item }) {
  const { item, rows, decisions } = props;
  const projectName = (id?: string) =>
    id === undefined ? undefined : decisions.projectNames.get(id);
  switch (item.kind) {
    case "workflow":
      return (
        <WorkflowQuestionRow
          now={decisions.now}
          onAnswered={rows.refresh}
          presentation="inbox"
          projectName={projectName(item.question.projectId)}
          question={item.question}
        />
      );
    case "ask":
      return (
        <WaitingAskRow
          ask={item.ask}
          now={decisions.now}
          onAnswer={
            canAnswerWaitingAsk(decisions.askClients, item.ask) ? rows.answerAsk : undefined
          }
          onOpenThread={(ask) => decisions.onOpenAsk?.(ask)}
          projectName={projectName(item.ask.projectId)}
        />
      );
    case "request":
      return <RequestCard {...props} entry={item.entry} />;
    case "suggestion":
      return <SuggestionCard {...props} suggestion={item.suggestion} />;
  }
}

/** Closing a card changes its attention record only. It never starts a turn or grants access. */
function useDecisionChange(refresh: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function change(save: () => Promise<boolean>) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      // A saved card leaves this section on the next read. Keep it disabled until then.
      if (await save()) return;
      setError("This item changed. Refresh to see what is still waiting.");
    } catch {
      setError("Could not save the change. Try again.");
    } finally {
      refresh();
    }
    setBusy(false);
  }
  return { busy, change, error };
}

function RequestCard(props: ItemProps & { readonly entry: PendingRequestRowEntry }) {
  const { decisions, rows, entry } = props;
  const request = entry.request;
  const { busy, change, error } = useDecisionChange(rows.refresh);
  return (
    <>
      <PendingRequestRow
        presentation="decisions"
        request={request}
        settled={entry.unlisted}
        now={decisions.now}
        coordinatorTitle={decisions.coordinatorTitles?.get(request.threadId)}
        projectName={
          request.projectId === undefined
            ? undefined
            : decisions.projectNames.get(request.projectId)
        }
        onAnswer={rows.answer}
        onOpenThread={decisions.onOpenThread}
        {...(decisions.pendingRequestClient?.defer === undefined ? {} : { onDefer: rows.defer })}
        resolvingDecision={busy}
        allowCustomAnswer={canSendCustomDecision(
          request,
          decisions.pendingRequestClient ?? decisions.answerClients.pendingRequestClient,
        )}
        {...(request.kind === "decision"
          ? {
              decisionActions: (sending: boolean) => (
                <SourceActions
                  decisions={decisions}
                  source={request}
                  onOpenSource={props.onOpenSource}
                  busy={sending}
                  change={change}
                />
              ),
            }
          : {})}
      />
      {error === undefined ? null : (
        <OctantAlert layout="row" tone="warning">
          {error}
        </OctantAlert>
      )}
    </>
  );
}

function SourceActions(
  props: Pick<ItemProps, "decisions" | "onOpenSource"> & {
    readonly source: Extract<ThreadPendingRequest, { kind: "decision" }> | DecisionSuggestion;
    readonly busy: boolean;
    readonly change: ReturnType<typeof useDecisionChange>["change"];
    readonly children?: ReactNode;
  },
) {
  const { source, busy } = props;
  const key = source.deferralKey;
  const client =
    props.decisions.pendingRequestClient ?? props.decisions.answerClients.pendingRequestClient;
  const [discarding, setDiscarding] = useState(false);
  const suggestion = "sourceTurnId" in source;
  const resolve = (outcome: DecisionResolved["outcome"]) => {
    if (key === undefined || client?.resolveDecision === undefined) return;
    void props.change(
      () =>
        client.resolveDecision?.({ key, threadId: source.threadId, outcome }) ??
        Promise.resolve(false),
    );
  };
  return (
    <>
      <OctantButton
        aria-label="View original"
        title="View original"
        className={suggestion ? undefined : "decision-tool decision-source"}
        disabled={busy}
        size="sm"
        variant="ghost"
        onClick={() => props.onOpenSource(source)}
      >
        <ArrowUpRight aria-hidden="true" size={16} />
        <span>View original</span>
      </OctantButton>
      {props.children}
      {key === undefined || client?.resolveDecision === undefined ? null : (
        <>
          <OctantButton
            size="sm"
            variant="ghost"
            className="decision-discard"
            disabled={busy}
            onClick={() => setDiscarding(true)}
          >
            <X aria-hidden="true" size={16} />
            Discard
          </OctantButton>
          {discarding ? (
            <OctantConfirmDialog
              title={suggestion ? "Discard this suggestion?" : "Discard this decision?"}
              confirmLabel="Discard"
              onCancel={() => setDiscarding(false)}
              onConfirm={() => {
                setDiscarding(false);
                resolve("dismissed");
              }}
              confirmDisabled={busy}
            >
              This removes the card without sending a reply or changing the thread.
            </OctantConfirmDialog>
          ) : null}
          <OctantMenu
            align="end"
            items={[]}
            value=""
            onValueChange={() => undefined}
            actions={[
              { label: "Mark answered", onSelect: () => resolve("answered") },
              { label: "Mark superseded", onSelect: () => resolve("superseded") },
            ]}
            triggerDisabled={busy}
            trigger={<Ellipsis aria-hidden="true" size={16} />}
            triggerClassName={octantButtonClassName({ size: "icon", variant: "ghost" })}
            triggerLabel="More actions"
            triggerTitle="More actions"
          />
        </>
      )}
    </>
  );
}

function SuggestionCard(props: ItemProps & { readonly suggestion: DecisionSuggestion }) {
  const { suggestion, decisions, rows } = props;
  const { busy, change, error } = useDecisionChange(rows.refresh);
  const agentName = useAgentThreadName(suggestion.threadId);
  const project =
    suggestion.projectId === undefined
      ? undefined
      : decisions.projectNames.get(suggestion.projectId);
  const origin = [project, agentName, suggestion.threadTitle].filter(Boolean).join(" · ");
  // An excerpt may end in the same question that already heads the card.
  const context = suggestion.excerpt.endsWith(suggestion.text)
    ? suggestion.excerpt
        .slice(0, -suggestion.text.length)
        .replace(/(?:\*\*|__)$/u, "")
        .trimEnd()
    : suggestion.excerpt;
  const until = suggestion.deferredUntil;
  const deferred = until !== undefined && Date.parse(until) > decisions.now;
  const client = decisions.pendingRequestClient;
  function defer(until: string | null) {
    void change(
      () =>
        client?.defer?.({
          key: suggestion.deferralKey,
          threadId: suggestion.threadId,
          until: until === null ? null : decodeUtcTimestamp(until),
        }) ?? Promise.resolve(false),
    );
  }
  return (
    <>
      <div className="decisions-view__origin oct-meta">
        <span title={origin}>{origin}</span>
        <Clock aria-hidden="true" size={16} />
        {elapsedLabel(suggestion.requestedAt, decisions.now)}
      </div>
      <h3 className="oct-row-label">{suggestion.text}</h3>
      {context ? <p className="oct-row-detail">{context}</p> : null}
      {deferred ? (
        <p className="oct-meta">Suggested · Deferred until {new Date(until).toLocaleString()}</p>
      ) : null}
      <div className="decisions-view__actions">
        <SourceActions
          source={suggestion}
          decisions={decisions}
          onOpenSource={props.onOpenSource}
          busy={busy}
          change={change}
        >
          {client?.defer === undefined ? null : deferred ? (
            <OctantButton disabled={busy} size="sm" variant="ghost" onClick={() => defer(null)}>
              Bring back now
            </OctantButton>
          ) : (
            <DecisionReminder
              label="Snooze suggestion"
              disabled={busy}
              now={decisions.now}
              onDefer={defer}
            />
          )}
        </SourceActions>
      </div>
      {error === undefined ? null : (
        <OctantAlert layout="row" tone="warning">
          {error}
        </OctantAlert>
      )}
    </>
  );
}
