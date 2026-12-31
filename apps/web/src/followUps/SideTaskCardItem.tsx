import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useContext, useId, useState, type ReactNode } from "react";
import { Bot, X } from "../ui/icons";
import type { ThreadRoute, SideTask, SideTaskContext } from "@octant/contracts";
import { subagentStatusWord } from "@octant/domain/subagent-words";
import { ThreadSubagentOpenContext, ThreadSubagentsContext } from "../agents/threadSubagents";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";
import { LazyThreadReferenceChip } from "../threadReferences/LazyThreadReferenceChip";

export interface SideTaskCardController {
  readonly busy:
    | { readonly id: string; readonly action: "start" | "continue" | "dismiss" | "reporting" }
    | undefined;
  readonly messages: ReadonlyMap<string, string>;
  readonly unconfirmedActions: ReadonlyMap<string, string>;
  readonly deliveries: ReadonlyMap<string, NonNullable<SideTask["continuedDelivery"]>>;
  readonly outsideContentQuestions: ReadonlyMap<string, string>;
  readonly act: (
    task: SideTask,
    action: "start" | "continue" | "dismiss",
    context?: SideTaskContext,
    options?: { readonly allowOutsideContent?: true },
  ) => void;
  readonly setReporting: (task: SideTask, on: boolean) => void;
  readonly open: (task: SideTask) => void;
}

/** What an agent of the offering thread can do there, one line per mode. */
const AGENT_REACH: Readonly<Record<ThreadRoute, string>> = {
  [THREAD_ROUTE.text]: "An agent researches and reports back here. It cannot change anything.",
  [THREAD_ROUTE.folder]: "An agent works in this Project's folder and reports back here.",
  [THREAD_ROUTE.checkout]:
    "An agent works in its own worktree from the last commit and reports back here.",
};

export function SideTaskCard(props: {
  readonly task: SideTask;
  readonly running: boolean;
  readonly controller: SideTaskCardController;
}) {
  const { task, controller: value } = props;
  const id = String(task.offer.id);
  const hintId = useId();
  const [chosen, setChosen] = useState<SideTaskContext>();
  const unconfirmedAction = value.unconfirmedActions.get(id);
  const message =
    unconfirmedAction === undefined
      ? value.messages.get(id)
      : `${unconfirmedAction} Waiting for this computer's recorded status before another action is allowed.`;
  const failure =
    message === undefined ? null : (
      <OctantAlert className="side-task__error" tone="danger">
        {message}
      </OctantAlert>
    );

  if (task.status === "started" && task.startedRunId !== undefined) {
    return <SideTaskAgentReceipt failure={failure} task={task} />;
  }

  if (task.status !== "offered") {
    const delivery = task.continuedDelivery ?? value.deliveries.get(id);
    return (
      <div aria-label={`Side task: ${task.offer.title}`} className="side-task-receipt" role="group">
        <p className="side-task-receipt__line">
          <span className="side-task-receipt__title">
            {task.startedThreadId === undefined ? (
              task.offer.title
            ) : (
              <LazyThreadReferenceChip
                look="link"
                threadId={String(task.startedThreadId)}
                title={task.offer.title}
              />
            )}
          </span>
          <span aria-hidden="true"> · </span>
          {task.status === "started" ? (
            <>
              {task.startedWith === "fork" ? "Forked into a new thread" : "Started in a new thread"}
              {task.childState === undefined ? null : (
                <>
                  <span aria-hidden="true"> · </span>
                  {task.childState === "working"
                    ? "Working"
                    : task.childState === "attention"
                      ? "Needs you"
                      : "Finished"}
                </>
              )}
              {task.reporting === undefined || task.startedThreadId === undefined ? null : (
                <>
                  <span aria-hidden="true"> · </span>
                  <OctantButton
                    disabled={value.busy !== undefined || unconfirmedAction !== undefined}
                    onClick={() => value.setReporting(task, task.reporting === "stopped")}
                    size={null}
                    type="button"
                    variant="link"
                  >
                    {task.reporting === "stopped" ? "Resume reporting" : "Stop reporting"}
                  </OctantButton>
                </>
              )}
              {task.startedThreadId === undefined ? null : (
                <>
                  <span aria-hidden="true"> · </span>
                  <OctantButton
                    className="side-task-receipt__open"
                    onClick={() => value.open(task)}
                    size={null}
                    type="button"
                    variant="link"
                  >
                    Open
                  </OctantButton>
                </>
              )}
            </>
          ) : task.status === "continued-here" ? (
            delivery === "unconfirmed" ? (
              "Not sure it was delivered. Check this thread and its queue before sending it yourself."
            ) : delivery === "queued" ? (
              "Queued here, runs after the current reply"
            ) : (
              "Doing it here"
            )
          ) : (
            "Dismissed"
          )}
        </p>
        {failure}
      </div>
    );
  }

  const busyHere = value.busy?.id === id ? value.busy.action : undefined;
  const blocked = value.busy !== undefined || unconfirmedAction !== undefined;
  // The conversation excerpt holds the offering reply, so until it finishes
  // the choice shows fresh.
  const context: SideTaskContext = props.running
    ? "fresh"
    : (chosen ?? task.offer.context ?? "fresh");
  const hint = props.running ? "Available when this reply finishes." : undefined;
  const question = value.outsideContentQuestions.get(id);
  return (
    <article aria-label={`Side task: ${task.offer.title}`} className="reply-card side-task">
      <div className="reply-card__head">
        <Bot aria-hidden="true" size={16} />
        <strong className="reply-card__title">{task.offer.title}</strong>
        <OctantIconButton
          className="side-task__dismiss"
          disabled={blocked}
          label={`Dismiss ${task.offer.title}`}
          onClick={() => value.act(task, "dismiss")}
          size="icon-xs"
          type="button"
        >
          <X aria-hidden="true" size={16} />
        </OctantIconButton>
      </div>
      <div className="reply-card__body">
        <p>{task.offer.reason}</p>
        <OctantCollapsible className="side-task__prompt" summary="Prompt">
          <p>{task.offer.prompt}</p>
        </OctantCollapsible>
        <OctantRadioGroup<"fresh" | "fork">
          appearance="segmented"
          aria-label="What the agent starts with"
          className="side-task__context"
          onValueChange={setChosen}
          value={context}
        >
          <OctantRadioGroupItem<"fresh" | "fork">
            appearance="segmented"
            disabled={blocked}
            value="fresh"
          >
            Fresh
          </OctantRadioGroupItem>
          <OctantRadioGroupItem<"fresh" | "fork">
            {...(hint === undefined ? {} : { "aria-describedby": hintId })}
            appearance="segmented"
            disabled={blocked || props.running}
            value="fork"
          >
            Include this conversation
          </OctantRadioGroupItem>
        </OctantRadioGroup>
        {hint === undefined ? null : (
          <p className="side-task__hint" id={hintId}>
            {hint}
          </p>
        )}
        <p className="side-task__hint">{AGENT_REACH[task.offer.mode]}</p>
        {question === undefined ? null : (
          <OctantAlert className="side-task__error" tone="warning">
            {question}
          </OctantAlert>
        )}
        {failure}
      </div>
      <div className="reply-card__foot">
        <p className="reply-card__asks">Start an agent for this, or do it here?</p>
        <div className="reply-card__answers">
          <OctantButton
            disabled={blocked}
            onClick={() => value.act(task, "continue")}
            type="button"
            variant="ghost"
          >
            {busyHere === "continue" ? "Sending…" : "Do it here"}
          </OctantButton>
          <OctantButton
            disabled={blocked}
            onClick={() =>
              question === undefined
                ? value.act(task, "start", context)
                : value.act(task, "start", context, { allowOutsideContent: true })
            }
            type="button"
            variant="secondary"
          >
            {busyHere === "start"
              ? "Starting…"
              : question === undefined
                ? "Start agent"
                : "Allow and start agent"}
          </OctantButton>
        </div>
      </div>
    </article>
  );
}

/**
 * A started agent's receipt: the title, that an agent started, its status and
 * a way to its pane. The status reads the pane's live read of the thread's
 * agents first and the host's read-time status second, so it follows the run
 * between reads of the offers. A result the host could not deliver here is
 * said, so nothing is lost silently.
 */
function SideTaskAgentReceipt(props: { readonly task: SideTask; readonly failure: ReactNode }) {
  const { task } = props;
  const runId = String(task.startedRunId);
  const subagents = useContext(ThreadSubagentsContext);
  const onOpen = useContext(ThreadSubagentOpenContext);
  const entry =
    subagents?.status === "ready"
      ? subagents.entries.find((candidate) => candidate.runId === runId)
      : undefined;
  const status = entry?.lifecycleStatus ?? task.agentStatus;
  const delivery = entry?.resultDeliveryOutcome ?? task.agentResultDelivery;
  const undelivered = delivery === "failed" || delivery === "invalidated";
  return (
    <div aria-label={`Side task: ${task.offer.title}`} className="side-task-receipt" role="group">
      <p className="side-task-receipt__line">
        <span className="side-task-receipt__title">{task.offer.title}</span>
        <span aria-hidden="true"> · </span>
        Agent started
        {status === undefined ? null : (
          <>
            <span aria-hidden="true"> · </span>
            {subagentStatusWord(status)}
          </>
        )}
        {undelivered ? (
          <>
            <span aria-hidden="true"> · </span>
            Result not delivered here
          </>
        ) : null}
        {onOpen === undefined ? null : (
          <>
            <span aria-hidden="true"> · </span>
            <OctantButton
              className="side-task-receipt__open"
              onClick={() => onOpen(runId)}
              size={null}
              type="button"
              variant="link"
            >
              Open
            </OctantButton>
          </>
        )}
      </p>
      {props.failure}
    </div>
  );
}
