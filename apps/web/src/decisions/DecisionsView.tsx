import { decodeUtcTimestamp } from "@octant/contracts";
import type {
  DecisionResolved,
  DecisionSuggestion,
  ThreadPendingRequest,
  WaitingAsk,
} from "@octant/contracts/pending-requests";
import { ASK_PRESENTATION } from "@octant/theme/status-presentation";
import { WORK_GROUP_PRESENTATION } from "@octant/theme/work-presentation";
import { useState, type ReactNode } from "react";
import { useAgentThreadName } from "../agentAccess/agentThreadAttribution";
import type { DecisionAccess, PairedDecisions } from "./decisionAccess";
import type { InboxDecisionSource } from "../inbox/InboxView";
import { useMinuteNow } from "../polling/useMinuteTick";
import { elapsedLabel } from "../lib/relativeTime";
import { snoozedUntilWords } from "../pendingRequests/snoozedUntil";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import { askLine } from "../transcript/approvalAsk";
import { DecisionReminder } from "../pendingRequests/DecisionReminder";
import { PendingRequestRow } from "../pendingRequests/PendingRequestRow";
import { WaitingLine } from "../pendingRequests/WaitingLine";
import { OFFER_RESTART_NOTICE, WaitingAskRow } from "../pendingRequests/WaitingAskRow";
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
import { PageSection } from "../surface/PageSection";
import { ToolHead, ToolPart } from "../surface/ToolParts";
import { AnsweredDecisions } from "./AnsweredDecisions";
import type { ThreadAnswer } from "./threadAnswers";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton, octantButtonClassName, OctantIconButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { OctantMenu } from "../ui/base/OctantMenu";
import { ArrowUpRight, Clock, Ellipsis, X } from "../ui/icons";
import { StatusMark } from "../ui/StatusMark";
import "../styles/inbox.css";
import "./decisions.css";

type ThreadDecisionsProps = Pick<DecisionAccess, "decisions" | "onOpenSource"> & {
  readonly threadId: string;
  /** What the person answered in this thread, newest first. */
  readonly answers?: ReadonlyArray<ThreadAnswer>;
};

const NO_ANSWERS: ReadonlyArray<ThreadAnswer> = [];

type Rows = ReturnType<typeof usePendingRequestRows>;

/** Read from a reply, not asked: the question's mark without the ink of what waits. */
const SUGGESTED = { tone: "neutral", glyph: "question" } as const;

type Item = { readonly key: string; readonly at: string } & (
  | { readonly kind: "request"; readonly entry: PendingRequestRowEntry }
  | { readonly kind: "ask"; readonly ask: WaitingAsk }
  | { readonly kind: "suggestion"; readonly suggestion: DecisionSuggestion }
);

/** Inbox groups open requests by Project itself. Only a thread panel needs the Open section. */
export function decisionGroups(decisions: InboxDecisionSource, rows: Rows, threadId?: string) {
  const open: Item[] = [];
  const suggested: Item[] = [];
  const later: Item[] = [];
  const belongs = (id: string) => threadId === undefined || threadId === id;
  const deferred = (until?: string) => until !== undefined && Date.parse(until) > decisions.now;
  for (const entry of rows.rows ?? []) {
    const { request } = entry;
    if (!belongs(request.threadId)) continue;
    const isDeferred = deferred(request.deferredUntil);
    if (threadId === undefined && !isDeferred) continue;
    const target = isDeferred ? later : open;
    target.push({
      kind: "request",
      entry,
      key: pendingRequestKey(request),
      at: request.requestedAt,
    });
  }
  for (const ask of rows.asks) {
    if (threadId === ask.threadId)
      open.push({ kind: "ask", ask, key: waitingAskKey(ask), at: ask.requestedAt });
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

export function DecisionsView(props: ThreadDecisionsProps) {
  const { threadId } = props;
  // The global snooze clock cannot see deferred rows past a truncated window read.
  const decisions = { ...props.decisions, now: useMinuteNow(props.decisions.now) };
  const rows = usePendingRequestRows(decisions);
  const read = decisions.shared?.read;
  const groups = decisionGroups(decisions, rows, threadId);
  const unavailable = read?.status === "ready" && read.unavailable;
  const truncated = read?.status === "ready" && read.truncated;
  const answers = props.answers ?? NO_ANSWERS;
  const waiting = groups
    .filter(({ title }) => title !== "Later")
    .reduce((count, { items }) => count + items.length, 0);
  return (
    <div className="decisions-view__dock tool-pane">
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
            {groups.length === 0 && answers.length === 0 && !truncated ? (
              <OctantEmpty role="status" state="neutral" title="Nothing waits for you" />
            ) : (
              <ToolHead
                {...(waiting === 0
                  ? {}
                  : { lead: <StatusMark state={WORK_GROUP_PRESENTATION["needs-you"]} /> })}
                title={
                  waiting === 0 ? "Nothing waits for you" : `${String(waiting)} waiting for you`
                }
              />
            )}
            <DecisionSections
              groups={groups}
              inThread
              rows={rows}
              decisions={decisions}
              onOpenSource={props.onOpenSource}
            />
            <AnsweredDecisions answers={answers} now={decisions.now} />
          </>
        )}
      </div>
    </div>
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
  const { retry } = paired;
  const timestampFormat = useTimestampFormat();
  const count = (paired.waiting?.length ?? 0) + paired.asks.length;
  return (
    <PageSection label="Other computers" {...(count === 0 ? {} : { count })}>
      <ul className="page-list">
        {paired.failures?.map(({ hostId, computer }) => (
          <li key={hostId}>
            <OctantAlert
              action={
                retry ? (
                  <OctantButton
                    onClick={() => retry(hostId)}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Try again
                  </OctantButton>
                ) : undefined
              }
              layout="row"
              tone="danger"
            >
              {`Couldn't load requests from ${computer}`}
            </OctantAlert>
          </li>
        ))}
        {paired.waiting?.map(({ hostId, computer, threadId, title, awaitingKind }) => {
          const state =
            awaitingKind === undefined
              ? WORK_GROUP_PRESENTATION["needs-you"]
              : ASK_PRESENTATION[awaitingKind];
          return (
            <li key={hostId + ":" + threadId}>
              <WaitingLine
                line={state.label}
                now={now}
                onOpen={() => paired.onOpen(hostId, threadId)}
                projectName={computer}
                state={state}
                title={title}
              />
            </li>
          );
        })}
        {paired.asks.map(({ hostId, computer, request, readOnly, unavailable }) => {
          if (
            readOnly &&
            paired.waiting?.some(
              (row) => row.hostId === hostId && row.threadId === request.threadId,
            )
          )
            return null;
          const id = "askId" in request ? waitingAskKey(request) : pendingRequestKey(request);
          const until = "deferredUntil" in request ? request.deferredUntil : undefined;
          const openThread = () => paired.onOpen(hostId, request.threadId);
          return (
            <li key={hostId + ":" + id}>
              <WaitingLine
                answers={
                  readOnly ? null : (
                    <OctantButton onClick={openThread} type="button" variant="secondary">
                      Open thread
                    </OctantButton>
                  )
                }
                line={
                  readOnly
                    ? unavailable
                      ? "Requests unavailable"
                      : "Not connected"
                    : [
                        until && Date.parse(until) > now
                          ? snoozedUntilWords(until, now, timestampFormat)
                          : undefined,
                        "askId" in request ? request.text : askLine(request),
                      ]
                        .filter((part) => part !== undefined)
                        .join(" · ")
                }
                now={now}
                onOpen={readOnly ? undefined : openThread}
                projectName={computer}
                since={request.requestedAt}
                state={
                  request.kind === "approval"
                    ? ASK_PRESENTATION.approval
                    : ASK_PRESENTATION["user-input"]
                }
                title={request.threadTitle}
              />
            </li>
          );
        })}
      </ul>
    </PageSection>
  );
}

type ItemProps = Pick<DecisionAccess, "decisions" | "onOpenSource"> & {
  readonly rows: Rows;
  /** The cards stand beside their own thread and leave its title out. */
  readonly inThread?: boolean;
};

/** Inbox groups active requests by Project but shares the panel's other sections. */
export function DecisionSections({
  groups,
  ...props
}: ItemProps & {
  readonly groups: ReturnType<typeof decisionGroups>;
}) {
  return groups.map(({ title, items }) => {
    const sorted = items.toSorted((a, b) => a.at.localeCompare(b.at));
    // Beside its thread each item stands straight on the panel. On the Inbox page
    // it is a row, as every other thing that waits there is.
    const cards =
      props.inThread === true ? (
        <div className="decisions-view__group">
          {sorted.map((item) => (
            <article key={item.key} className="inbox-card decisions-view__card">
              <DecisionItem item={item} {...props} />
            </article>
          ))}
        </div>
      ) : (
        <ul className="page-list">
          {sorted.map((item) => (
            <li key={item.key} className="inbox-row decisions-view__card">
              <DecisionItem item={item} {...props} />
            </li>
          ))}
        </ul>
      );
    if (props.inThread === true && title === "Open") {
      // The panel's first line has counted these already.
      return (
        <section aria-label={title} key={title}>
          {cards}
        </section>
      );
    }
    return props.inThread === true ? (
      <ToolPart
        count={items.length}
        key={title}
        label={title}
        {...(title === "Suggested"
          ? { actions: <span className="oct-meta">From replies</span> }
          : {})}
      >
        {cards}
      </ToolPart>
    ) : (
      <PageSection
        count={items.length}
        key={title}
        label={title}
        note={title === "Suggested" ? "From replies" : undefined}
      >
        {cards}
      </PageSection>
    );
  });
}

function DecisionItem(props: ItemProps & { readonly item: Item }) {
  const { item, rows, decisions } = props;
  const projectName = (id?: string) =>
    id === undefined ? undefined : decisions.projectNames.get(id);
  switch (item.kind) {
    case "ask":
      return (
        <WaitingAskRow
          ask={item.ask}
          inThread={props.inThread === true}
          {...(props.inThread === true ? {} : { presentation: "inbox" as const })}
          now={decisions.now}
          onAnswer={
            canAnswerWaitingAsk(decisions.askClients, item.ask) ? rows.answerAsk : undefined
          }
          onOpenThread={(ask) => decisions.onOpenAsk?.(ask)}
          projectName={props.inThread ? undefined : projectName(item.ask.projectId)}
        />
      );
    case "request":
      return <DecisionRequestCard {...props} entry={item.entry} />;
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

export function DecisionRequestCard(
  props: ItemProps & {
    readonly entry: PendingRequestRowEntry;
    readonly onShowChoices?: (() => void) | undefined;
  },
) {
  const { decisions, rows, entry } = props;
  const request = entry.request;
  const { busy, change, error } = useDecisionChange(rows.refresh);
  return (
    <>
      <PendingRequestRow
        presentation="decisions"
        inThread={props.inThread === true}
        onShowChoices={props.onShowChoices}
        request={request}
        settled={entry.unlisted}
        now={decisions.now}
        coordinatorTitle={decisions.coordinatorTitles?.get(request.threadId)}
        projectName={
          props.inThread || request.projectId === undefined
            ? undefined
            : decisions.projectNames.get(request.projectId)
        }
        onAnswer={rows.answer}
        onOpenThread={decisions.onOpenThread}
        onOpenRequest={props.onOpenSource}
        {...(decisions.pendingRequestClient?.defer === undefined ? {} : { onDefer: rows.defer })}
        resolvingDecision={busy}
        allowCustomAnswer={canSendCustomDecision(
          request,
          decisions.pendingRequestClient ?? decisions.answerClients.pendingRequestClient,
        )}
        {...(request.kind === "decision"
          ? {
              decisionActions: (sending: boolean, compact?: boolean) => (
                <div className="decision-end">
                  <SourceActions
                    compact={compact === true}
                    decisions={decisions}
                    source={request}
                    onOpenSource={props.onOpenSource}
                    busy={sending}
                    change={change}
                  />
                </div>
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
    /** At a row's end each action is its icon, and the word its tooltip. */
    readonly compact?: boolean;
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
      {props.compact === true ? (
        <OctantIconButton
          disabled={busy}
          label="View original"
          onClick={() => props.onOpenSource(source)}
        >
          <ArrowUpRight aria-hidden="true" size={16} />
        </OctantIconButton>
      ) : (
        <OctantButton
          className={suggestion ? undefined : "decision-tool"}
          disabled={busy}
          size="sm"
          variant="ghost"
          onClick={() => props.onOpenSource(source)}
        >
          <ArrowUpRight aria-hidden="true" size={16} />
          <span>View original</span>
        </OctantButton>
      )}
      {props.children}
      {key === undefined || client?.resolveDecision === undefined ? null : (
        <>
          {props.compact === true ? (
            <OctantIconButton disabled={busy} label="Discard" onClick={() => setDiscarding(true)}>
              <X aria-hidden="true" size={16} />
            </OctantIconButton>
          ) : (
            <OctantButton
              size="sm"
              variant="ghost"
              className="decision-discard"
              disabled={busy}
              onClick={() => setDiscarding(true)}
            >
              <X aria-hidden="true" size={16} />
              <span>Discard</span>
            </OctantButton>
          )}
          {discarding ? (
            <OctantConfirmDialog
              title={suggestion ? "Discard this suggestion?" : "Discard this decision?"}
              confirmLabel={suggestion ? "Discard suggestion" : "Discard decision"}
              destructive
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

/** An agent's words as they read, without the marks their formatting was written with. */
export function plainPassage(text: string): string {
  return text
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+])\s+/gmu, "")
    .replace(/\[([^\]]+)\]\([^)\s]+\)/gu, "$1")
    .replace(/(\*\*|__|~~|`)(?=\S)(.+?)(?<=\S)\1/gu, "$2")
    .replace(/(?<![\w*])\*(?=\S)([^*]+?)(?<=\S)\*(?![\w*])/gu, "$1");
}

function SuggestionCard(props: ItemProps & { readonly suggestion: DecisionSuggestion }) {
  const { suggestion, decisions, rows } = props;
  const timestampFormat = useTimestampFormat();
  const { busy, change, error } = useDecisionChange(rows.refresh);
  const agentName = useAgentThreadName(suggestion.threadId);
  const project =
    suggestion.projectId === undefined
      ? undefined
      : decisions.projectNames.get(suggestion.projectId);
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
  const words = plainPassage(suggestion.text);
  const page = props.inThread !== true;
  const actions = (
    <SourceActions
      compact={page}
      source={suggestion}
      decisions={decisions}
      onOpenSource={props.onOpenSource}
      busy={busy}
      change={change}
    >
      {client?.defer === undefined ? null : deferred ? (
        <OctantButton
          disabled={busy}
          onClick={() => defer(null)}
          size={page ? "default" : "sm"}
          type="button"
          variant="secondary"
        >
          Bring back now
        </OctantButton>
      ) : (
        <DecisionReminder
          compact={page}
          label="Snooze suggestion"
          disabled={busy}
          now={decisions.now}
          onDefer={defer}
        />
      )}
    </SourceActions>
  );
  const snoozed = deferred ? snoozedUntilWords(until, decisions.now, timestampFormat) : undefined;
  return (
    <>
      {page ? (
        <WaitingLine
          answers={actions}
          cut
          prose
          line={[
            snoozed === undefined ? undefined : `Suggested · ${snoozed}`,
            words,
            context ? plainPassage(context) : undefined,
          ]
            .filter((part) => part !== undefined)
            .join(" · ")}
          now={decisions.now}
          onOpen={() => decisions.onOpenThread(suggestion)}
          projectId={suggestion.projectId}
          projectName={project}
          since={suggestion.requestedAt}
          state={SUGGESTED}
          tags={agentName === undefined ? null : <span className="oct-meta">{agentName}</span>}
          title={suggestion.threadTitle}
        />
      ) : (
        <>
          <div className="decisions-view__origin oct-meta">
            <Clock aria-hidden="true" size={16} />
            {elapsedLabel(suggestion.requestedAt, decisions.now)}
          </div>
          <h3 className="oct-row-detail">{words}</h3>
          {context ? <p className="oct-row-detail">{plainPassage(context)}</p> : null}
          {snoozed === undefined ? null : <p className="oct-meta">Suggested · {snoozed}</p>}
          <div className="decisions-view__actions">{actions}</div>
        </>
      )}
      {error === undefined ? null : (
        <OctantAlert layout="row" tone="warning">
          {error}
        </OctantAlert>
      )}
    </>
  );
}
