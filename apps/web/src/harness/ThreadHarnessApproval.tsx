import { useCallback, useEffect, useState } from "react";
import type { NativeHarnessSessionView } from "@octant/contracts";
import type { NativeHarnessClient } from "@octant/client-runtime/native-harness-client";
import { AskAnswer } from "../ui/base/OctantApprovalCard";
import { HarnessApprovalLostPanel, HarnessApprovalPanel } from "./HarnessApprovalPanel";
import type { ThreadRestartOwner } from "./ThreadHarnessCards";
import { leadApproval, resumeAfterRestart } from "./ThreadHarnessRecovery";
import "./native-harness.css";

export interface ThreadHarnessApprovalProps {
  readonly client: Pick<NativeHarnessClient, "decideApproval" | "command">;
  readonly threadId: string;
  /** The thread's session as `ThreadHarnessSession` last read it. */
  readonly view: NativeHarnessSessionView | null | undefined;
  readonly reload: () => Promise<unknown>;
  /** The workflow run that goes on with a turn a restart cut off, in place of Resume. */
  readonly restartOwner?: ThreadRestartOwner | undefined;
}

/**
 * The agent's own harness approval, in the stack above the composer of the
 * thread it blocks, the way a question is. Anyone reading the thread sees that
 * it needs them without opening the Agents tab.
 *
 * The card decides nothing. A decision goes to the thread's session route,
 * which checks the window and the principal on the host before anything runs,
 * so a window or a paired device gets exactly the choices it already had in the
 * Agents tab. A subagent's approval is not shown here; the Agents tab answers
 * it, and the thread's Needs you row finds it.
 */
export function ThreadHarnessApproval(props: ThreadHarnessApprovalProps) {
  const { client, threadId, view, reload } = props;
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();

  const approval = leadApproval(view);
  useEffect(() => setNotice(undefined), [threadId, approval?.id]);

  const decide = useCallback(
    async (
      decision: "approve" | "approve-always" | "deny",
      commandHosts: ReadonlyArray<{ readonly host: string; readonly port: number }> | undefined,
    ) => {
      if (approval === undefined || busy) return;
      setBusy(true);
      try {
        const result = await client.decideApproval(threadId, {
          approvalId: String(approval.id),
          decision,
          ...(commandHosts === undefined || decision !== "approve" ? {} : { commandHosts }),
        });
        setNotice(result.kind === "approval-refused" ? result.message : undefined);
      } catch {
        setNotice("The decision was not delivered. Try again.");
      } finally {
        setBusy(false);
        await reload();
      }
    },
    [approval, busy, client, threadId, reload],
  );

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

  if (view === null || view === undefined || approval === undefined) return null;
  // An approval the journal still holds as pending after a restart has no turn
  // waiting on it any more: nothing can run for it, so the card offers no way
  // to approve it, only the Resume that settles it, or the way to the workflow
  // run the turn belongs to.
  if (view.session.status === "recovery-required") {
    const owner = props.restartOwner;
    if (owner?.status === "owned") {
      return (
        <HarnessApprovalLostPanel approval={approval} continuedFromRun>
          <AskAnswer onClick={owner.onOpenRun} tone="proceed">
            Open run
          </AskAnswer>
        </HarnessApprovalLostPanel>
      );
    }
    return (
      <HarnessApprovalLostPanel approval={approval} error={notice}>
        <AskAnswer
          disabled={busy || owner !== undefined}
          onClick={() => void resume()}
          tone="proceed"
        >
          {busy ? "Resuming…" : "Resume"}
        </AskAnswer>
      </HarnessApprovalLostPanel>
    );
  }
  return (
    <HarnessApprovalPanel
      approval={approval}
      busy={busy}
      error={notice}
      onDecide={(decision, commandHosts) => void decide(decision, commandHosts)}
    />
  );
}
