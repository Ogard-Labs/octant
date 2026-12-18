import { Sparkles } from "../ui/icons";
import { useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import {
  ROUTINE_REQUEST_SUGGESTIONS,
  draftRoutineFromRequest,
  type RoutineRequestDraft,
} from "./routineRequestDraft";
import { routineScheduleLabel } from "./routinePresentation";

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
  const [draft, setDraft] = useState<RoutineRequestDraft | undefined>(() =>
    initialRequest === ""
      ? undefined
      : draftRoutineFromRequest(initialRequest, { now: props.now, timeZone: props.timeZone }),
  );

  const read = (text: string) => {
    setRequest(text);
    setDraft(
      text.trim().length === 0
        ? undefined
        : draftRoutineFromRequest(text, { now: props.now, timeZone: props.timeZone }),
    );
  };

  const close = props.onCancel ?? (() => undefined);
  return (
    <OctantDialog
      className="routine-composer"
      initialFocus={input}
      label="Describe an automation"
      labelledBy="routine-composer-title"
      onClose={close}
      open
    >
      <h2 className="octant-dialog__title" id="routine-composer-title">
        Describe an automation
      </h2>
      <label className="routine-composer__label" htmlFor="routine-composer-request">
        <Sparkles aria-hidden="true" size={16} />
        What do you want automated?
      </label>
      <OctantTextarea
        className="routine-composer__input"
        id="routine-composer-request"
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
              onClick={() => read(suggestion.request)}
              type="button"
              variant="chip"
            >
              {suggestion.label}
            </OctantButton>
          </li>
        ))}
      </ul>

      {draft === undefined ? null : (
        <div className="routine-composer__draft" role="status">
          <p className="routine-composer__draft-schedule">
            {draft.trigger === undefined
              ? draft.scheduleSummary
              : routineScheduleLabel(draft.trigger, { timeZone: props.timeZone })}
          </p>
          {/* With no schedule read, the work is the sentence as typed, and
              saying it back under the field only repeated it. */}
          {draft.needsSchedule === true ? null : (
            <p className="routine-composer__draft-work">{draft.prompt}</p>
          )}
        </div>
      )}
      <div className="octant-dialog__actions">
        <OctantButton onClick={close} type="button" variant="outline">
          Cancel
        </OctantButton>
        <OctantButton
          disabled={draft === undefined}
          onClick={() => {
            if (draft !== undefined) props.onConfirm(draft);
          }}
          type="button"
        >
          {draft?.needsSchedule === true ? "Review and add a schedule" : "Review this automation"}
        </OctantButton>
      </div>
    </OctantDialog>
  );
}
