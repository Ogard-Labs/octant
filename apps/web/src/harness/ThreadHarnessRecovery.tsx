import { useCallback, useEffect, useState } from "react";
import type { NativeHarnessSessionView } from "@octant/contracts";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import "./native-harness.css";

/** The lead's own pending approval; a subagent's is the Agents tab's to answer. */
export function leadApproval(view: NativeHarnessSessionView | null | undefined) {
  return view?.approvals?.find((entry) => entry.status === "pending" && entry.source === undefined);
}

/**
 * Continues a session a host restart interrupted; resuming settles an approval
 * the turn left behind. Returns what stands in the way, or undefined.
 */
export async function resumeAfterRestart(
  client: Pick<NativeHarnessClient, "command">,
  threadId: string,
  view: NativeHarnessSessionView,
): Promise<string | undefined> {
  try {
    const result = await client.command(threadId, {
      kind: "resume-native-harness-session",
      sessionId: view.session.id,
      expectedVersion: view.session.version,
      continueInterrupted: true,
    });
    return result.kind === "native-harness-session-refused" ? result.message : undefined;
  } catch {
    return "Resume could not be confirmed. Refresh the thread and check its message queue before trying again.";
  }
}

/**
 * A turn a host restart interrupted with nothing waiting on the person: a
 * notice in the thread's composer, not a card that asks, with the Resume that
 * continues it. When the turn had an approval waiting, that approval's card in
 * the stack above the composer offers the Resume instead.
 */
export function ThreadHarnessRecovery(props: {
  readonly client: Pick<NativeHarnessClient, "command">;
  readonly threadId: string;
  /** The thread's session as `ThreadHarnessSession` last read it. */
  readonly view: NativeHarnessSessionView | null | undefined;
  readonly reload: () => Promise<unknown>;
}) {
  const { client, threadId, view, reload } = props;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  useEffect(() => setNotice(undefined), [threadId]);

  const resume = useCallback(async () => {
    if (view === null || view === undefined || busy) return;
    setBusy(true);
    try {
      setNotice(await resumeAfterRestart(client, threadId, view));
    } finally {
      setBusy(false);
      await reload();
    }
  }, [view, busy, client, threadId, reload]);

  if (view === null || view === undefined) return null;
  if (view.session.status !== "recovery-required" || leadApproval(view) !== undefined) return null;
  return (
    <div className="thread-harness-recovery">
      <OctantAlert
        tone="warning"
        role="status"
        action={
          <OctantButton
            disabled={busy}
            onClick={() => void resume()}
            size="sm"
            type="button"
            variant="default"
          >
            {busy ? "Resuming…" : "Resume"}
          </OctantButton>
        }
      >
        <p>Octant restarted before this turn finished. Review any changes before continuing.</p>
      </OctantAlert>
      {notice === undefined ? null : (
        <OctantAlert className="native-harness-panel__error" tone="warning">
          {notice}
        </OctantAlert>
      )}
    </div>
  );
}
