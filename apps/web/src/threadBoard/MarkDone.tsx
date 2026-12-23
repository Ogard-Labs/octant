import "./mark-done.css";
import { useState, type ReactNode } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantContextMenu } from "../ui/base/OctantContextMenu";

/** The thread Mark done is asked of. Chat has no delivery to confirm, so it is never here. */
export interface MarkDoneTarget {
  readonly mode: "code" | "work";
  readonly threadId: string;
}

/**
 * Sends the host's own Mark done for one thread and says whether the host took
 * it, so the list that asked can read again; `onUndone` tells it the same once
 * the person took it back. A refusal is shown where thread notices are.
 */
export type MarkThreadDone = (target: MarkDoneTarget, onUndone: () => void) => Promise<boolean>;

/**
 * Mark done on a finished thread, drawn while its card or row is under the
 * pointer or holds focus, and always where there is no pointer to hover with.
 */
export function MarkDoneButton(props: {
  /** Names the thread for a screen reader; the button itself says Mark done. */
  readonly title: string;
  readonly onMarkDone: () => Promise<unknown>;
}) {
  const [sending, setSending] = useState(false);
  return (
    <OctantButton
      aria-label={`Mark done: ${props.title}`}
      className="mark-done"
      disabled={sending}
      onClick={() => {
        setSending(true);
        void props.onMarkDone().finally(() => setSending(false));
      }}
      size="sm"
      type="button"
      variant="outline"
    >
      Mark done
    </OctantButton>
  );
}

/** The same action in a finished thread's right-click menu. */
export function MarkDoneMenu(props: {
  readonly onOpenThread: (() => void) | undefined;
  readonly onMarkDone: () => Promise<unknown>;
  readonly children: ReactNode;
}) {
  const { onOpenThread } = props;
  return (
    <OctantContextMenu
      items={[
        ...(onOpenThread === undefined ? [] : [{ label: "Open thread", value: "open" }]),
        { label: "Mark done", value: "done" },
      ]}
      onValueChange={(value) => {
        if (value === "open") onOpenThread?.();
        if (value === "done") void props.onMarkDone();
      }}
      triggerClassName="mark-done-menu"
    >
      {props.children}
    </OctantContextMenu>
  );
}
