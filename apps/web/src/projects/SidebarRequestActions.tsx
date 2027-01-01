import { useState } from "react";
import type { PendingRequestAnswerResult } from "../pendingRequests/pendingRequests";
import { onFirstPress } from "../ui/base/AskAnswer";
import { OctantButton } from "../ui/base/OctantButton";
import type { SidebarThreadAsk } from "./sidebarPendingRequests";

/**
 * What a waiting thread asks, with its answers, on the hover card of a
 * Needs-you row whose thread the window does not show: Open thread always, the
 * approval card's own Deny when the thread waits on exactly one plain approval,
 * and Allow once when the card also says that whole ask, which it then never
 * cuts (maintainer decision, 2027-01-01). They are on the card and not under the row, so a row that
 * waits is as tall as any other and nothing in the list moves when a thread
 * starts or stops waiting (maintainer request, 2026-12-03). The row's menus
 * offer the same answers to the keyboard. Allow once never remembers the answer
 * for the Project; that choice stays on the card in the thread. A refusal the
 * host returns is one quiet line, kept until the host stops listing that
 * request.
 *
 * The two answers are drawn as buttons, not as words: Deny with an edge and the
 * approving answer in the ink, each at least 72px wide. In the accent and at
 * the compact size they read as tags (maintainer decision, 2026-12-03).
 */
export function SidebarRequestActions(props: {
  readonly title: string;
  readonly ask: SidebarThreadAsk | undefined;
  readonly onOpen: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  const deny = props.ask?.deny;
  const allowOnce = props.ask?.allowOnce;
  const send = async (answer: () => Promise<PendingRequestAnswerResult>) => {
    setBusy(true);
    setRefusal(undefined);
    const result = await answer();
    setBusy(false);
    if (result.status === "refused") setRefusal(result.message);
  };
  return (
    <span className="sidebar-request">
      {props.ask === undefined ? null : (
        <span
          className="sidebar-request__ask"
          data-whole={allowOnce === undefined ? undefined : "true"}
        >
          {props.ask.text}
        </span>
      )}
      <span aria-label={`Answer ${props.title}`} className="sidebar-request__actions" role="group">
        <OctantButton
          className="sidebar-request__open"
          onClick={props.onOpen}
          type="button"
          variant="ghost"
        >
          Open thread
        </OctantButton>
        {deny === undefined ? null : (
          <OctantButton
            disabled={busy}
            onClick={onFirstPress(() => void send(deny))}
            type="button"
            variant="secondary"
          >
            Deny
          </OctantButton>
        )}
        {allowOnce === undefined ? null : (
          <OctantButton
            disabled={busy}
            onClick={onFirstPress(() => void send(allowOnce))}
            type="button"
            variant="solid"
          >
            Allow once
          </OctantButton>
        )}
      </span>
      {refusal === undefined ? null : (
        <span className="oct-meta sidebar-request__refusal" role="status">
          {refusal}
        </span>
      )}
    </span>
  );
}
