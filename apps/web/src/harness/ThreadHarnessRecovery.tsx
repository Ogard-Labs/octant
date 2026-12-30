import { useEffect, useState } from "react";
import type { NativeHarnessSessionView } from "@octant/contracts";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import { useComposerNoticeSink } from "../composer/ComposerNotice";
import { OctantButton } from "../ui/base/OctantButton";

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
 * message in the thread's pill, not a card that asks, with the Resume that
 * continues it. When the turn had an approval waiting, that approval's card in
 * the stack above the composer offers the Resume instead. A turn a workflow
 * run owns is continued from the run, so the thread says that in its place.
 */
export function ThreadHarnessRecovery(props: {
  readonly client: Pick<NativeHarnessClient, "command">;
  readonly threadId: string;
  /** The thread's session as `ThreadHarnessSession` last read it. */
  readonly view: NativeHarnessSessionView | null | undefined;
  readonly reload: () => Promise<unknown>;
  /** A workflow run owns the turn, or the host is still being asked. */
  readonly ownedElsewhere?: boolean;
}) {
  const { client, threadId, view, reload } = props;
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  useEffect(() => setRefusal(undefined), [threadId]);

  const resume = async (session: NativeHarnessSessionView) => {
    if (busy) return;
    setBusy(true);
    try {
      setRefusal(await resumeAfterRestart(client, threadId, session));
    } finally {
      setBusy(false);
      await reload();
    }
  };

  const interrupted =
    view !== null &&
    view !== undefined &&
    view.session.status === "recovery-required" &&
    leadApproval(view) === undefined &&
    props.ownedElsewhere !== true
      ? view
      : undefined;
  useComposerNoticeSink(
    "harness-recovery",
    interrupted === undefined
      ? undefined
      : {
          key: "harness-recovery",
          tone: "warning",
          role: refusal === undefined ? "status" : "alert",
          title:
            refusal === undefined
              ? "Octant restarted before this turn finished"
              : "Couldn't resume this turn",
          text: refusal ?? "Review any changes before continuing.",
          action: (
            <OctantButton
              disabled={busy}
              onClick={() => void resume(interrupted)}
              size="sm"
              type="button"
              variant="secondary"
            >
              {busy ? "Resuming…" : "Resume"}
            </OctantButton>
          ),
        },
    interrupted === undefined
      ? ""
      : `${threadId}:${String(interrupted.session.id)}:${String(interrupted.session.version)}:${String(busy)}`,
  );
  return null;
}
