import { useContext, useId, useRef, useState, type MouseEvent } from "react";
import { OctantButton } from "../../ui/base/OctantButton";
import { OctantInput } from "../../ui/base/OctantInput";
import type { CanvasCommentAgentSendResult } from "../canvasCommentAgentTurn";
import {
  CANVAS_SELECTION_REQUEST_MAX,
  CANVAS_SELECTION_STALE_MESSAGE,
  CanvasSelectionAskContext,
  CanvasSelectionShownContext,
  canvasSelectionActions,
  canvasSelectionLabel,
  type CanvasSelectionPart,
} from "./canvasSelectionAsk";
import "./selectionAsk.css";

/**
 * The quick actions and the free prompt on a selection in a Canvas, sent as a
 * turn of the Canvas's own thread. It stands under what it asks about and
 * never over it, and a press on it leaves the editor's caret and selection
 * where they were. Only a Canvas tab that can send a turn shows it.
 */
export function SelectionAskBar(props: { readonly part: CanvasSelectionPart }) {
  const ask = useContext(CanvasSelectionAskContext);
  const shown = useContext(CanvasSelectionShownContext);
  const inputId = useId();
  const statusId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | undefined>(undefined);
  // The free prompt asks about the selection as it was when it opened, and
  // only while the Canvas still shows what it did then.
  const [held, setHeld] = useState<
    { readonly part: CanvasSelectionPart; readonly shown: number } | undefined
  >(undefined);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | undefined>(undefined);
  // One key for a selection and a request until it is sent, so a retry after
  // an answer that never came reaches the turn the first press queued.
  const attempt = useRef<
    { readonly part: string; readonly request: string; readonly key: string } | undefined
  >(undefined);
  if (ask === undefined) return null;
  const part = held?.part ?? props.part;
  const label = canvasSelectionLabel(part);
  const send = async (about: CanvasSelectionPart, request: string) => {
    if (busy || request.trim() === "") return;
    if (held !== undefined && held.shown !== shown) {
      // The agent or another window changed the Canvas since: the words
      // stay, and the next send asks about what is selected now.
      setHeld(undefined);
      setStatus(CANVAS_SELECTION_STALE_MESSAGE);
      return;
    }
    setBusy(true);
    setStatus(undefined);
    const asked = JSON.stringify(about);
    const previous = attempt.current;
    const key =
      previous !== undefined && previous.part === asked && previous.request === request
        ? previous.key
        : globalThis.crypto.randomUUID();
    attempt.current = { part: asked, request, key };
    const outcome = await ask(about, request, key).catch(
      (): CanvasCommentAgentSendResult => ({
        status: "refused",
        message: "The thread did not take the message. Try again.",
      }),
    );
    setBusy(false);
    if (outcome.status === "sent") {
      if (attempt.current?.key === key) attempt.current = undefined;
      setDraft(undefined);
      setHeld(undefined);
      setStatus("Sent to the thread. The agent answers there.");
    } else {
      setStatus(outcome.message);
    }
  };
  const openDraft = (text: string) => {
    setHeld({ part: props.part, shown });
    setDraft(text);
    setStatus(undefined);
    queueMicrotask(() => {
      const input = inputRef.current;
      if (input === null) return;
      input.focus();
      input.setSelectionRange(text.length, text.length);
    });
  };
  const closeDraft = () => {
    setDraft(undefined);
    setHeld(undefined);
  };
  const keepSelection = (event: MouseEvent) => event.preventDefault();
  return (
    <div className="canvas-selection-ask">
      <div
        aria-label={`Ask the agent about ${label}`}
        className="canvas-selection-ask__actions"
        role="toolbar"
      >
        {canvasSelectionActions(part).map((action) => (
          <OctantButton
            disabled={busy}
            key={action.id}
            onClick={() =>
              "request" in action ? void send(part, action.request) : openDraft(action.draft)
            }
            onMouseDown={keepSelection}
            size="sm"
            type="button"
            variant="ghost"
          >
            {action.label}
          </OctantButton>
        ))}
        <OctantButton
          aria-controls={draft === undefined ? undefined : inputId}
          aria-expanded={draft !== undefined}
          disabled={busy}
          onClick={() => (draft === undefined ? openDraft("") : closeDraft())}
          onMouseDown={keepSelection}
          size="sm"
          type="button"
          variant="ghost"
        >
          Ask…
        </OctantButton>
      </div>
      {draft === undefined ? null : (
        <form
          className="canvas-selection-ask__form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void send(part, draft);
          }}
        >
          <OctantInput
            aria-describedby={status === undefined ? undefined : statusId}
            aria-label={`Ask the agent about ${label}`}
            id={inputId}
            maxLength={CANVAS_SELECTION_REQUEST_MAX}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                closeDraft();
              }
            }}
            placeholder="What should the agent do?"
            ref={inputRef}
            value={draft}
          />
          <OctantButton
            disabled={busy || draft.trim() === ""}
            size="sm"
            type="submit"
            variant="secondary"
          >
            {busy ? "Sending…" : "Send"}
          </OctantButton>
        </form>
      )}
      {status === undefined ? null : (
        <p className="canvas-selection-ask__status" id={statusId} role="status">
          {status}
        </p>
      )}
    </div>
  );
}
