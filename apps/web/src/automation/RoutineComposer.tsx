import { useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantFieldError, OctantFieldLabel } from "../ui/base/OctantField";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import {
  ROUTINE_REQUEST_SUGGESTIONS,
  draftRoutineFromRequest,
  type RoutineRequestDraft,
} from "@octant/domain/routine-request-draft";
import { routineScheduleLabel } from "@octant/domain/routine-presentation";

export interface RoutineComposerProps {
  readonly initialRequest?: string;
  readonly now: string;
  readonly timeZone: string;
  /** Hands the confirmed draft to whoever opens the editor with it filled in. */
  readonly onConfirm: (draft: RoutineRequestDraft) => void;
  /** Closes the dialog without creating a draft. */
  readonly onCancel?: () => void;
}

/**
 * Asking for a routine in your own words, in a dialog over the Automations
 * page: Cancel and the button that opens the editor stand in its footer.
 *
 * The composer never creates anything. It reads the request, shows what it
 * understood, and waits: a schedule the host would act on unattended is not
 * something to infer from a sentence and then run. When it cannot read a
 * schedule it says so and still carries the work forward, so the person fills
 * in the one part that was missing rather than retyping the request.
 */
export function RoutineComposer(props: RoutineComposerProps) {
  const initialRequest = props.initialRequest?.trim() ?? "";
  const [request, setRequest] = useState(initialRequest);
  const input = useRef<HTMLTextAreaElement>(null);
  // Said once the person leaves the field: mid-sentence a request has often
  // not reached its schedule yet.
  const [left, setLeft] = useState(initialRequest !== "");
  const [draft, setDraft] = useState<RoutineRequestDraft | undefined>(() =>
    initialRequest === ""
      ? undefined
      : draftRoutineFromRequest(initialRequest, { now: props.now, timeZone: props.timeZone }),
  );

  const read = (text: string, chosen = false) => {
    setRequest(text);
    if (chosen) setLeft(true);
    setDraft(
      text.trim().length === 0
        ? undefined
        : draftRoutineFromRequest(text, { now: props.now, timeZone: props.timeZone }),
    );
  };

  const close = props.onCancel ?? (() => undefined);
  const unread = left && draft?.needsSchedule === true;
  return (
    <OctantDialog
      className="routine-composer"
      initialFocus={input}
      label="Describe an automation"
      labelledBy="routine-composer-title"
      onClose={close}
      open
    >
      <OctantDialogHeader title="Describe an automation" titleId="routine-composer-title" />
      <OctantFieldLabel htmlFor="routine-composer-request">
        What do you want automated?
      </OctantFieldLabel>
      <OctantTextarea
        aria-describedby={unread ? "routine-composer-unread" : undefined}
        aria-invalid={unread ? true : undefined}
        className="routine-composer__input"
        id="routine-composer-request"
        onBlur={() => setLeft(true)}
        onChange={(event) => read(event.target.value)}
        placeholder="Every weekday at 9:00, summarize what changed overnight"
        ref={input}
        rows={2}
        value={request}
      />

      <ul aria-label="Automation suggestions" className="routine-composer__suggestions">
        {ROUTINE_REQUEST_SUGGESTIONS.map((suggestion) => (
          <li key={suggestion.label}>
            <OctantButton
              className="routine-composer__chip"
              onClick={() => read(suggestion.request, true)}
              type="button"
              variant="chip"
            >
              {suggestion.label}
            </OctantButton>
          </li>
        ))}
      </ul>

      {/* One room for what Octant read, kept whether or not there is
          anything in it yet, so the dialog is one height from the first
          keystroke: it grew from 276 to 334px as the reading appeared. A
          request with no schedule in it is the field's error, in the same
          room. */}
      <div className="routine-composer__reading">
        {draft !== undefined && draft.needsSchedule !== true ? (
          <div className="routine-composer__draft" role="status">
            <p className="routine-composer__draft-schedule">
              {draft.trigger === undefined
                ? draft.scheduleSummary
                : routineScheduleLabel(draft.trigger, { timeZone: props.timeZone })}
            </p>
            <p className="routine-composer__draft-work">{draft.prompt}</p>
          </div>
        ) : unread && draft !== undefined ? (
          <OctantFieldError id="routine-composer-unread">{draft.scheduleSummary}</OctantFieldError>
        ) : (
          // Until there is a reading, its room says what will stand in it,
          // rather than leaving a blank band over the answers.
          <p className="routine-composer__waiting">When and what it runs shows here.</p>
        )}
      </div>
      <OctantDialogFooter
        reason={draft === undefined ? "Say what to automate first." : undefined}
        reasonId="routine-composer-reason"
      >
        <OctantButton onClick={close} type="button" variant="secondary">
          Cancel
        </OctantButton>
        <OctantButton
          {...(draft === undefined ? { "aria-describedby": "routine-composer-reason" } : {})}
          disabled={draft === undefined}
          onClick={() => {
            if (draft !== undefined) props.onConfirm(draft);
          }}
          type="button"
        >
          {draft?.needsSchedule === true ? "Review and add a schedule" : "Review this automation"}
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
