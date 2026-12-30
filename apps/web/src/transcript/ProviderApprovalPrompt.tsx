import {
  MAX_THREAD_MESSAGE_QUEUE_PROMPT_CHARACTERS,
  type ProviderExecutionPolicy,
  type FolderThreadAccess,
} from "@octant/contracts";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { AskAnswer, AskWell, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { accessLevelName } from "@octant/domain/access-level-names";
import type { ToolKind } from "@octant/domain/tool-kinds";
import "./provider-level-change.css";

export interface ProviderApprovalPromptProps {
  /** What the agent asks, as the host worded it, on one line. */
  readonly summary: string;
  /** The question in words, where `command` holds the call `summary` also names. */
  readonly question?: string;
  /** Why the thread asks, from its mode, on one quiet line under the question. */
  readonly reason?: string;
  /** The call the ask gates (a command's line, a checkout-relative path), shown in a well. */
  readonly command?: string;
  /**
   * What kind of call the ask gates, when the runtime named its tool. The
   * card's head names the kind of ask (a permission) and the well shows the
   * call itself, so this no longer draws a glyph of its own.
   */
  readonly kind?: ToolKind;
  readonly onAnswer: (decision: "approved" | "denied") => void | boolean | Promise<void | boolean>;
  /**
   * Present when the ask may be answered for the whole Project as well as for
   * this once: the card offers "Allow once" and "Remember for this Project".
   */
  readonly onRememberForProject?: () => void | boolean | Promise<void | boolean>;
  /**
   * Present when the ask takes a reason with a denial: Deny then opens a field
   * whose text goes to the agent. Empty text is a plain denial through
   * `onAnswer`. Without it, Deny answers at once.
   */
  readonly declineWithReason?: (reason: string) => void | boolean | Promise<void | boolean>;
  /**
   * Present when the ask may be kept for the agent's session: the card offers
   * "Allow for this session" beside "Allow once", or, with `sessionOnly`, as
   * the one answer that proceeds, since the agent offers no one-call allow.
   */
  readonly onAllowForSession?: () => void | boolean | Promise<void | boolean>;
  readonly sessionOnly?: boolean;
  /**
   * The agent asks to change the thread's level instead of to run a tool:
   * the level it would move to from the next turn, and the plan it asks the
   * person to approve when it asks to leave Plan.
   */
  readonly levelChange?: LevelChange;
}

interface LevelChange {
  readonly to: ProviderExecutionPolicy | FolderThreadAccess;
  readonly plan?: string;
  /** The thread keeps its reviewer, so an approval-gated level is Auto. */
  readonly reviewed?: boolean;
  /** The thread is Strict, so an approved plan waits for the person's next message. */
  readonly strict?: boolean;
}

function useApprovalAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const run = async (action: () => void | boolean | Promise<void | boolean>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const result = await action();
      if (!mounted.current) return;
      if (result === false) {
        setError("Could not record that answer. Try again.");
      }
    } catch {
      if (!mounted.current) return;
      setError("Could not record that answer. Try again.");
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  return { busy, error, run };
}

/**
 * The step that opens a field in place of the card's answers. Its buttons carry
 * keys of their own, so none of them is the element that stood in its place: the
 * press that closed the step would otherwise stand on the answer that denies.
 * The field takes the focus when the person opens it, and the button that opened
 * it when they go back; the card itself never takes it.
 */
function useFieldStep() {
  const [open, setOpen] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open) field.current?.focus();
    else if (wasOpen.current) opener.current?.focus();
    wasOpen.current = open;
  }, [open]);
  return { open, setOpen, field, opener };
}

/** Enter still held down from Back does not open the field it just closed. */
function preventHeldEnter(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.key === "Enter" && event.repeat) event.preventDefault();
}

export function ProviderApprovalPrompt(props: ProviderApprovalPromptProps) {
  const { busy, error, run } = useApprovalAction();
  const declineStep = useFieldStep();
  const [declineReason, setDeclineReason] = useState("");
  const reasonFieldId = useId();
  if (props.levelChange !== undefined) {
    return (
      <LevelChangePrompt
        {...(props.declineWithReason === undefined
          ? {}
          : { declineWithReason: props.declineWithReason })}
        levelChange={props.levelChange}
        onAnswer={props.onAnswer}
        summary={props.summary}
      />
    );
  }
  const remember = props.onRememberForProject;
  const declineWithReason = props.declineWithReason;
  const allowForSession = props.onAllowForSession;
  if (declineStep.open && declineWithReason !== undefined) {
    const deny = () => {
      const text = declineReason.trim();
      return text === "" ? props.onAnswer("denied") : declineWithReason(text);
    };
    return (
      <OctantApprovalCard
        actions={
          // Deny is the one answer while the field is open; Back keeps nothing.
          <>
            <AskAnswer
              disabled={busy}
              key="back"
              onClick={() => {
                declineStep.setOpen(false);
                setDeclineReason("");
              }}
              tone="way-out"
            >
              Back
            </AskAnswer>
            <AskAnswer
              disabled={busy}
              key="deny-with-reason"
              onClick={() => void run(deny)}
              tone="quiet"
            >
              Deny
            </AskAnswer>
          </>
        }
        context={
          <>
            {props.command === undefined ? null : (
              <AskWell copyable label="The call it asks about" text={props.command} />
            )}
            <label className="provider-approval__decline-reason" htmlFor={reasonFieldId}>
              <span>Reason for the agent (optional)</span>
              {/* Enter adds a line: only Deny answers, so a stray key never does. */}
              <OctantTextarea
                disabled={busy}
                id={reasonFieldId}
                maxLength={MAX_THREAD_MESSAGE_QUEUE_PROMPT_CHARACTERS}
                onChange={(event) => setDeclineReason(event.target.value)}
                onKeyDown={(event) => event.stopPropagation()}
                ref={declineStep.field}
                rows={3}
                value={declineReason}
              />
            </label>
          </>
        }
        asked={props.summary}
        // The heading says what this step does, so the question moves whole to
        // the line under it: the well holds the call, but not a fact only the
        // question carries, such as that it would run outside the sandbox. The
        // bare question says nothing "Deny this command" does not.
        {...(props.question === "Run this command?" && props.kind === "command"
          ? {}
          : { detail: props.question ?? props.summary })}
        {...(error === undefined ? {} : { error })}
        kind="permission"
        label="Provider approval"
        summary={props.kind === "command" ? "Deny this command" : "Deny this request"}
      />
    );
  }
  return (
    <OctantApprovalCard
      actions={
        // A dialog's order: the way out first, the answer that proceeds last at
        // the trailing edge, so the eye and the Tab key meet it in that order.
        // Only a one-call grant wears the primary fill, even where the
        // runtime offers session access as the sole way to proceed.
        <>
          {declineWithReason === undefined ? (
            <AskAnswer
              disabled={busy}
              onClick={() => void run(() => props.onAnswer("denied"))}
              tone="way-out"
            >
              Deny
            </AskAnswer>
          ) : (
            // The ellipsis says this press asks one thing more before it denies.
            <AskAnswer
              className="provider-approval__decline"
              disabled={busy}
              onClick={() => declineStep.setOpen(true)}
              onKeyDown={preventHeldEnter}
              ref={declineStep.opener}
              tone="way-out"
            >
              Deny…
            </AskAnswer>
          )}
          {remember === undefined ? null : (
            <AskAnswer grantsAccess disabled={busy} onClick={() => void run(remember)} tone="quiet">
              Remember for this Project
            </AskAnswer>
          )}
          {allowForSession === undefined ? null : (
            <AskAnswer
              grantsAccess
              disabled={busy}
              onClick={() => void run(allowForSession)}
              tone="quiet"
            >
              Allow for this session
            </AskAnswer>
          )}
          {props.sessionOnly === true ? null : (
            <AskAnswer
              grantsAccess
              disabled={busy}
              onClick={() => void run(() => props.onAnswer("approved"))}
              tone="proceed"
            >
              Allow once
            </AskAnswer>
          )}
        </>
      }
      context={
        props.command === undefined ? undefined : (
          <AskWell copyable label="The call it asks about" text={props.command} />
        )
      }
      {...(props.reason === undefined ? {} : { detail: props.reason })}
      {...(error === undefined ? {} : { error })}
      // Folded, the card is one line with no well, so the line names the call.
      asked={props.summary}
      kind="permission"
      label="Provider approval"
      summary={props.question ?? props.summary}
    />
  );
}

/**
 * The agent's own ask to plan first, or to leave Plan with a plan. Approving
 * ends the turn that asked; the thread's next turn runs at the new level.
 */
function LevelChangePrompt(props: {
  readonly summary: string;
  readonly onAnswer: (decision: "approved" | "denied") => void | boolean | Promise<void | boolean>;
  readonly declineWithReason?: (reason: string) => void | boolean | Promise<void | boolean>;
  readonly levelChange: LevelChange;
}) {
  const { busy, error, run } = useApprovalAction();
  const changesStep = useFieldStep();
  const [feedback, setFeedback] = useState("");
  const feedbackFieldId = useId();
  const entering = props.levelChange.to === "plan";
  const level = accessLevelName(props.levelChange.to, props.levelChange.reviewed);
  const declineWithReason = entering ? undefined : props.declineWithReason;
  const planView =
    props.levelChange.plan === undefined ? null : (
      <pre aria-label="Proposed plan" className="provider-level-change__plan" tabIndex={0}>
        {props.levelChange.plan}
      </pre>
    );
  if (changesStep.open && declineWithReason !== undefined) {
    const sendChanges = () => {
      const text = feedback.trim();
      return text === "" ? props.onAnswer("denied") : declineWithReason(text);
    };
    return (
      <OctantApprovalCard
        actions={
          <>
            <AskAnswer
              disabled={busy}
              key="back"
              onClick={() => {
                changesStep.setOpen(false);
                setFeedback("");
              }}
              tone="quiet"
            >
              Back
            </AskAnswer>
            <AskAnswer
              disabled={busy}
              key="send-changes"
              onClick={() => void run(sendChanges)}
              tone="way-out"
            >
              Request changes
            </AskAnswer>
          </>
        }
        className="provider-level-change"
        context={
          <>
            {planView}
            <label className="provider-approval__decline-reason" htmlFor={feedbackFieldId}>
              <span>What should change in the plan</span>
              <OctantTextarea
                disabled={busy}
                id={feedbackFieldId}
                maxLength={MAX_THREAD_MESSAGE_QUEUE_PROMPT_CHARACTERS}
                onChange={(event) => setFeedback(event.target.value)}
                onKeyDown={(event) => event.stopPropagation()}
                ref={changesStep.field}
                rows={3}
                value={feedback}
              />
            </label>
          </>
        }
        detail="The thread stays in Plan so the agent can revise its plan."
        {...(error === undefined ? {} : { error })}
        kind="permission"
        label="Approve the plan"
        summary={props.summary}
      />
    );
  }
  return (
    <OctantApprovalCard
      actions={
        <>
          <AskAnswer
            disabled={busy}
            onClick={() => void run(() => props.onAnswer("denied"))}
            tone="way-out"
          >
            {entering ? "Keep working" : "Keep planning"}
          </AskAnswer>
          {declineWithReason === undefined ? null : (
            <AskAnswer
              className="provider-approval__decline"
              disabled={busy}
              onClick={() => changesStep.setOpen(true)}
              onKeyDown={preventHeldEnter}
              ref={changesStep.opener}
              tone="quiet"
            >
              Request changes
            </AskAnswer>
          )}
          <AskAnswer
            grantsAccess
            disabled={busy}
            onClick={() => void run(() => props.onAnswer("approved"))}
            tone="proceed"
          >
            {entering ? "Switch to Plan" : `Approve plan · ${level}`}
          </AskAnswer>
        </>
      }
      className="provider-level-change"
      context={planView ?? undefined}
      detail={
        entering
          ? "If you switch, the agent stops here. From your next message it plans and changes nothing."
          : props.levelChange.strict === true
            ? `If you approve, planning ends. The agent carries out the plan at ${level} from your next message.`
            : `If you approve, planning ends and the agent carries out the plan at ${level}.`
      }
      {...(error === undefined ? {} : { error })}
      kind="permission"
      label={entering ? "Plan first" : "Approve the plan"}
      summary={props.summary}
    />
  );
}
