import type {
  NativeHarnessApproval,
  NativeHarnessQuestion,
  NativeHarnessSessionReadView,
} from "@octant/contracts";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import type { AskPresentationState } from "@octant/theme/status-presentation";
import { useCallback, useContext, useEffect, useReducer, useRef, useState } from "react";
import { useRequestChanges, useRequestRereadMs } from "../polling/ThreadActivityRevisions";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { HarnessApprovalPanel } from "../harness/HarnessApprovalPanel";
import { LazyProviderQuestionCard as ProviderQuestionCard } from "../transcript/LazyProviderQuestionCard";
import { ThreadConnectionLostContext } from "../transcript/ThreadConnectionNotice";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantAlert } from "../ui/base/OctantAlert";
import {
  isActiveAgentHierarchyStatus,
  type AgentHierarchyInputEntry,
} from "./buildAgentHierarchyModel";
import { ThreadSubagentsContext } from "./threadSubagents";
import "./agent-hierarchy.css";

export type ChildRunInteractionsClient = Pick<
  NativeHarnessClient,
  "session" | "decideApproval" | "answerQuestion"
> &
  Partial<Pick<NativeHarnessClient, "childRequests">>;

interface ChildRunRequestsProps {
  readonly client: ChildRunInteractionsClient;
  readonly threadId: string;
  readonly entries: ReadonlyArray<AgentHierarchyInputEntry>;
  readonly disconnected: boolean;
  readonly onOpenSubagent?: (runId?: string) => void;
  /** Told what the first open request asks for, and `undefined` once none is open. */
  readonly onAsksChange?: (asks: AskPresentationState | undefined) => void;
}

type SendAnswer = () => Promise<{ readonly kind: string; readonly message?: string }>;

/** Reads the same requests answered in Agents; the parent never owns a second grant. */
export function ChildRunRequests(props: ChildRunRequestsProps) {
  const [read, setRead] = useState<{
    readonly threadId: string;
    readonly view: NativeHarnessSessionReadView | null;
  }>();
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const generation = useRef(0);
  const reading = useRef<string | undefined>(undefined);
  // Asked for while a read was out, which may be from before what changed: one
  // more follows it. An answer waits for its own read alone.
  const overtaken = useRef(false);
  const [followUps, readOnceMore] = useReducer((count: number) => count + 1, 0);
  const reload = useCallback(async () => {
    if (reading.current === props.threadId) {
      overtaken.current = true;
      return;
    }
    reading.current = props.threadId;
    overtaken.current = false;
    const mine = ++generation.current;
    try {
      const view =
        props.client.childRequests === undefined
          ? await props.client.session(props.threadId)
          : await props.client.childRequests(props.threadId);
      if (mine === generation.current) {
        setRead({ threadId: props.threadId, view });
        setStale(false);
      }
    } catch {
      if (mine === generation.current) setStale(true);
    } finally {
      if (mine === generation.current) {
        reading.current = undefined;
        if (overtaken.current) readOnceMore();
      }
    }
  }, [props.client, props.threadId]);
  useVisibleRefresh(reload, (useRequestChanges() ?? 0) + followUps, useRequestRereadMs(1_500));
  useEffect(
    () => () => {
      generation.current += 1;
      reading.current = undefined;
    },
    [reload],
  );
  const view = read?.threadId === props.threadId ? read.view : undefined;
  const requests = [...(view?.approvals ?? []), ...(view?.questions ?? [])].filter(
    (item) =>
      item.status === "pending" &&
      item.source !== undefined &&
      props.entries.some(
        (entry) =>
          entry.runId === String(item.source?.runId) &&
          isActiveAgentHierarchyStatus(entry.lifecycleStatus),
      ),
  );
  const first = requests[0];
  const asks: AskPresentationState | undefined =
    first === undefined ? undefined : "toolName" in first ? "approval" : "user-input";
  const { onAsksChange } = props;
  useEffect(() => {
    onAsksChange?.(asks);
    return () => onAsksChange?.(undefined);
  }, [asks, onAsksChange]);
  if (requests.length === 0) return null;
  const recovering =
    view === undefined || view === null
      ? false
      : "session" in view
        ? view.session.status === "recovery-required"
        : false;
  const disabled = busy || stale || props.disconnected || recovering;
  const respond = async (send: SendAnswer, setNotice: (message: string | undefined) => void) => {
    if (disabled || submitting.current) return false;
    submitting.current = true;
    setBusy(true);
    try {
      const result = await send();
      const accepted = result.kind === "approval-decided" || result.kind === "question-answered";
      setNotice(
        accepted
          ? undefined
          : (result.message ?? "The request could not be answered. Refresh and try again."),
      );
      return accepted;
    } catch {
      setNotice("Could not confirm your answer. Check the request, then try again.");
      return false;
    } finally {
      await reload();
      submitting.current = false;
      setBusy(false);
    }
  };
  // Every pending child keeps its own editor in the pane's stack. A late
  // approval can move ahead of a question without replacing its draft.
  return requests.map((request) => (
    <ChildRequest
      key={`${props.threadId}:${"toolName" in request ? "approval" : "question"}:${String(request.id)}`}
      {...props}
      request={request}
      approvalAnswers={view?.approvalAnswers}
      disconnected={stale || props.disconnected}
      disabled={disabled}
      respond={respond}
    />
  ));
}

function ChildRequest(
  props: ChildRunRequestsProps & {
    readonly request: NativeHarnessApproval | NativeHarnessQuestion;
    readonly approvalAnswers: NativeHarnessSessionReadView["approvalAnswers"];
    readonly disabled: boolean;
    readonly respond: (
      send: SendAnswer,
      setNotice: (message: string | undefined) => void,
    ) => Promise<boolean>;
  },
) {
  const { request, disabled } = props;
  const [notice, setNotice] = useState<string>();
  const source = request.source;
  if (source === undefined) return null;
  const entry = props.entries.find((item) => item.runId === String(source.runId));
  const respond = (send: SendAnswer) => props.respond(send, setNotice);
  const asker = (
    <>
      <p className="oct-row-detail child-requests__asker">
        <span>
          {entry?.task} · {source.providerName ?? String(source.providerInstanceId)} ·{" "}
          {source.modelId}
        </span>
        {props.onOpenSubagent === undefined ? null : (
          <OctantButton
            size="xs"
            variant="link"
            onClick={() => props.onOpenSubagent?.(String(source.runId))}
          >
            Open agent
          </OctantButton>
        )}
      </p>
      {props.disconnected ? (
        <OctantAlert tone="warning">Reconnect to answer this request.</OctantAlert>
      ) : null}
    </>
  );
  // A connection's id is a UUID on a real host, so the line names it as the
  // host reports it (its name in Settings) and falls back to the id only when
  // the host has none, as the line above does.
  // A cut line keeps the whole of it in its tooltip.
  const who = [
    entry?.task,
    source.providerName ?? String(source.providerInstanceId),
    source.modelId,
    source.targetFolder ?? "No folder reported",
  ]
    .filter((part) => part !== undefined && part !== "")
    .join(" · ");
  const connection = (
    <span>
      Connection: {source.providerName ?? String(source.providerInstanceId)} ·{" "}
      {source.targetFolder ?? "No folder reported"}
    </span>
  );
  return (
    <section aria-label="Requests from agents" className="child-requests">
      {"toolName" in request ? (
        <HarnessApprovalPanel
          approval={request}
          approvalAnswers={props.approvalAnswers}
          busy={disabled}
          error={notice}
          onDecide={(decision, commandHosts) => {
            void respond(() =>
              props.client.decideApproval(props.threadId, {
                approvalId: String(request.id),
                decision,
                ...(commandHosts === undefined || decision !== "approve" ? {} : { commandHosts }),
              }),
            );
          }}
          where={connection}
        >
          {asker}
        </HarnessApprovalPanel>
      ) : (
        // Who asks is one meta line in the question card's own head
        // (maintainer decision, 2026-12-18): two grey lines floating over the
        // card read as part of the thread, not of the question.
        <>
          {props.disconnected ? (
            <OctantAlert tone="warning">Reconnect to answer this request.</OctantAlert>
          ) : null}
          <ProviderQuestionCard
            requestId={String(request.id)}
            requestKind="child-question"
            childRunId={String(source.runId)}
            meta={
              <>
                <span className="ask-card__meta-text" title={who}>
                  {who}
                </span>
                {props.onOpenSubagent === undefined ? null : (
                  <OctantButton
                    size="xs"
                    variant="link"
                    onClick={() => props.onOpenSubagent?.(String(source.runId))}
                  >
                    Open agent
                  </OctantButton>
                )}
              </>
            }
            disabled={disabled}
            prompt={request.prompt}
            questionnaire={request.questionnaire}
            options={request.options.map((label) => ({ label }))}
            secret={request.secret === true}
            onAnswer={(answer) =>
              respond(() =>
                props.client.answerQuestion(
                  props.threadId,
                  // A secret question's answer rides as `secretAnswer`, never kept.
                  request.secret === true
                    ? { questionId: String(request.id), secretAnswer: answer }
                    : { questionId: String(request.id), answer },
                ),
              )
            }
          />
          {notice === undefined ? null : <OctantAlert tone="warning">{notice}</OctantAlert>}
        </>
      )}
    </section>
  );
}

/**
 * A thread's children's requests, in the stack above its composer, from the
 * pane's one read of its subagents: only a child still at work can wait on
 * the person, so a thread with none reads no requests. Outside a pane that
 * holds that read it shows nothing.
 */
export function ThreadChildRunRequests(props: {
  readonly client: ChildRunInteractionsClient;
  readonly threadId: string;
  readonly onOpenSubagent?: (runId?: string) => void;
}) {
  const subagents = useContext(ThreadSubagentsContext);
  // The thread already says its host connection is lost; the card keeps the
  // request in view and offers no answer.
  const connectionLost = useContext(ThreadConnectionLostContext);
  if (subagents?.status !== "ready") return null;
  if (!subagents.entries.some((entry) => isActiveAgentHierarchyStatus(entry.lifecycleStatus)))
    return null;
  return (
    <ChildRunRequests
      client={props.client}
      disconnected={connectionLost || subagents.reconnecting}
      entries={subagents.entries}
      threadId={props.threadId}
      {...(props.onOpenSubagent === undefined ? {} : { onOpenSubagent: props.onOpenSubagent })}
    />
  );
}
