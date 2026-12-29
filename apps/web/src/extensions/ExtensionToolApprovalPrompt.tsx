import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { ExtensionApproval, GoogleToolApprovalChoice } from "@octant/contracts/extension-rpc";
import { useCallback, useContext, useEffect, useState } from "react";
import {
  THREAD_ACTIVITY_RECOVERY_MS,
  useRequestRereadMs,
  useThreadActivityRevision,
} from "../polling/ThreadActivityRevisions";
import { samePollingData } from "../polling/samePollingData";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import { ApprovalOutsideContentNote } from "../composer/ApprovalOutsideContentNote";
import { ThreadFocusRequestContext } from "../transcript/threadAsks";
import { AskAnswer, AskWell, OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { pluginNameIn, UNNAMED_PLUGIN } from "./toolGrantLabels";

const ACTIVE_TOOL_APPROVAL_POLL_MS = 500;
const IDLE_TOOL_APPROVAL_POLL_MS = 5_000;

/**
 * A selected MCP server's tool call waits on the host until a person answers
 * it, in Chat, Work, and Code alike. The host lists every pending request for
 * this window; only the open thread's are shown, oldest first.
 */
export function ExtensionToolApprovalPrompt(props: {
  readonly client: ExtensionClient | undefined;
  readonly threadId: string | undefined;
  /** A running turn is polled often, because its call is waiting on the answer. */
  readonly turnActive: boolean;
  readonly className?: string;
}) {
  const { client, threadId, turnActive } = props;
  const [approvals, setApprovals] = useState<ReadonlyArray<ExtensionApproval>>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [pluginName, setPluginName] = useState<string>();
  const revision = useThreadActivityRevision("toolApprovals");

  // A different client or thread starts clean; a notice never clears the list.
  useEffect(() => {
    setApprovals([]);
  }, [client, threadId]);

  const refresh = useCallback(
    async (signal: AbortSignal) => {
      if (client === undefined || threadId === undefined) return;
      try {
        const listed = await client.listToolApprovals(signal);
        if (signal.aborted) return;
        const next = listed.filter((approval) => String(approval.threadId) === threadId);
        setApprovals((current) => (samePollingData(current, next) ? current : next));
      } catch {
        if (!signal.aborted) {
          setApprovals((current) => (current.length === 0 ? current : []));
        }
      }
    },
    [client, threadId],
  );
  // A running turn's call is blocked on the answer, so a stalled change stream
  // must not delay the prompt: the active beat stays as the recovery read.
  useVisibleRefresh(
    refresh,
    revision,
    useRequestRereadMs(
      turnActive
        ? ACTIVE_TOOL_APPROVAL_POLL_MS
        : revision === undefined
          ? IDLE_TOOL_APPROVAL_POLL_MS
          : THREAD_ACTIVITY_RECOVERY_MS,
    ),
  );

  const focusRequestId = useContext(ThreadFocusRequestContext)?.requestId;
  const pending =
    (focusRequestId === undefined
      ? undefined
      : approvals.find((approval) => String(approval.approvalId) === focusRequestId)) ??
    approvals[0];
  const pendingPackageId =
    pending === undefined || "kind" in pending ? undefined : String(pending.packageId);
  useEffect(() => {
    setPluginName(undefined);
    if (client === undefined || pendingPackageId === undefined) return;
    let current = true;
    // The prompt names the plugin, which only the installed package list
    // knows. Without it the prompt still names the server and the tool.
    client
      .snapshot()
      .then((snapshot) => {
        if (current) setPluginName(pluginNameIn(snapshot, pendingPackageId));
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [client, pendingPackageId]);

  if (pending === undefined || client === undefined) return null;
  async function decide(
    decision: "approved" | "denied",
    remember?: "tool",
    googleChoice?: GoogleToolApprovalChoice,
  ) {
    if (pending === undefined || client === undefined || busy) return;
    setBusy(true);
    setMessage(undefined);
    try {
      await client.decideToolApproval({
        approvalId: pending.approvalId,
        decision,
        ...(remember === undefined ? {} : { remember: true }),
        ...(googleChoice === undefined ? {} : { googleChoice }),
      });
      setApprovals((current) =>
        current.filter((approval) => approval.approvalId !== pending.approvalId),
      );
    } catch {
      // The call is still waiting on the host, so the request stays on screen
      // for another answer rather than vanishing as if it had been decided.
      setMessage("The approval could not be sent. Keep this request open and retry.");
    } finally {
      setBusy(false);
    }
  }

  if ("kind" in pending) {
    return (
      <OctantApprovalCard
        actions={
          <>
            <AskAnswer disabled={busy} onClick={() => void decide("denied")} tone="way-out">
              Keep private
            </AskAnswer>
            <AskAnswer
              grantsAccess
              disabled={busy}
              onClick={() => void decide("approved")}
              tone="proceed"
            >
              Share once
            </AskAnswer>
          </>
        }
        {...(props.className === undefined ? {} : { className: props.className })}
        detail="Earlier messages can include results from connected services."
        error={message}
        kind="permission"
        label="Connector data approval"
        requestId={String(pending.approvalId)}
        summary={"Share earlier connector data with " + pending.providerLabel + "?"}
      />
    );
  }

  // A connector app's page asked, not the model. The host cannot tell a
  // person's click in the page from the page's own script, so the answer
  // covers this call and is never kept.
  if (pending.askedByApp === true) {
    return (
      <OctantApprovalCard
        actions={
          <>
            <AskAnswer disabled={busy} onClick={() => void decide("denied")} tone="way-out">
              Decline
            </AskAnswer>
            <AskAnswer
              grantsAccess
              disabled={busy}
              onClick={() => void decide("approved")}
              tone="proceed"
            >
              Allow once
            </AskAnswer>
          </>
        }
        {...(props.className === undefined ? {} : { className: props.className })}
        context={
          <AskWell
            label={
              pending.appAsks === "message"
                ? "The message it asks to send"
                : pending.appAsks === "save-files"
                  ? "The files it asks to save"
                  : "The call it asks about"
            }
            text={pending.inputJson === "" ? "(empty input)" : pending.inputJson}
          />
        }
        detail={
          pending.appAsks === "message"
            ? `Server: ${pending.serverName}. Allowing sends this as your message, once.`
            : pending.appAsks === "save-files"
              ? `Server: ${pending.serverName}. Allowing saves these files once.`
              : `Server: ${pending.serverName}. The app in this thread asked for this call, not the model. Allowing runs it once.`
        }
        error={message}
        kind="permission"
        label="Connector app tool approval"
        requestId={String(pending.approvalId)}
        summary={
          pending.appAsks === "message"
            ? `The app from ${pluginName ?? UNNAMED_PLUGIN} asks to send a message`
            : pending.appAsks === "save-files"
              ? `The app from ${pluginName ?? UNNAMED_PLUGIN} asks to save files`
              : `The app asks to run ${pending.mcpToolName} from ${pluginName ?? UNNAMED_PLUGIN}`
        }
      />
    );
  }

  // The host says what approving lets run afterwards. A server is asked about
  // once, so approving there covers all its tools; a marked thread's network
  // server is asked about once more, for that thread.
  const covers = pending.answerCovers ?? "call";
  const googleApproval = pending.googleApproval;
  // Narrowing the answer to one tool is recorded as a grant, which the host
  // takes from a local window and a device its own person paired, so it is
  // not offered to any other session.
  const canNarrow = covers === "server" && client.toolGrantsAvailable;
  // A thread outside a Project has no Project to remember in: the host keeps
  // its answer for the account, where only such threads use it.
  const where =
    pending.projectId !== undefined ? "in this Project" : "in text conversations outside a Project";

  const server = `Server: ${pending.serverName}.`;
  return (
    <OctantApprovalCard
      actions={
        googleApproval !== undefined ? (
          googleAnswersInOrder(googleApproval.choices)
            .filter(
              ({ choice }) =>
                choice === "ALLOW_ONCE" || choice === "DENY_ONCE" || client.toolGrantsAvailable,
            )
            .map(({ choice, label }) => (
              <AskAnswer
                disabled={busy}
                grantsAccess={choice !== "DENY_ONCE"}
                key={choice}
                onClick={() =>
                  void decide(choice === "DENY_ONCE" ? "denied" : "approved", undefined, choice)
                }
                tone={
                  choice === "DENY_ONCE" ? "way-out" : choice === "ALLOW_ONCE" ? "proceed" : "quiet"
                }
              >
                {label}
              </AskAnswer>
            ))
        ) : (
          <>
            <AskAnswer disabled={busy} onClick={() => void decide("denied")} tone="way-out">
              Deny
            </AskAnswer>
            {canNarrow ? (
              <AskAnswer
                grantsAccess
                disabled={busy}
                onClick={() => void decide("approved", "tool")}
                tone="quiet"
              >
                Allow only this tool
              </AskAnswer>
            ) : null}
            <AskAnswer
              grantsAccess
              disabled={busy}
              onClick={() => void decide("approved")}
              tone={covers === "call" ? "proceed" : "quiet"}
            >
              {covers === "server"
                ? "Allow all tools of this server"
                : covers === "server-on-thread"
                  ? "Allow this server in this thread"
                  : "Approve once"}
            </AskAnswer>
          </>
        )
      }
      {...(props.className === undefined ? {} : { className: props.className })}
      context={
        <AskWell
          label="The call it asks about"
          text={
            googleApproval?.message ??
            (pending.inputJson === "" ? "(empty input)" : pending.inputJson)
          }
        />
      }
      detail={
        googleApproval !== undefined
          ? "Google Workspace is asking for confirmation."
          : covers === "server"
            ? `${server} Octant asks about a server once: allowing lets every tool of this server run ${where} without asking, until an update comes from a different publisher or source, asks for more, or is rolled back.`
            : covers === "server-on-thread"
              ? `${server} This thread has read outside content, and this server can send what the thread has read over the network. Allowing lets its tools run for the rest of this thread without asking.`
              : server
      }
      error={message}
      kind="permission"
      label="Extension tool approval"
      requestId={String(pending.approvalId)}
      summary={
        googleApproval?.title ??
        `Allow ${pending.mcpToolName} from ${pluginName ?? UNNAMED_PLUGIN}?`
      }
    >
      {pending.outsideContent === undefined ? null : (
        <ApprovalOutsideContentNote outsideContent={pending.outsideContent} />
      )}
    </OctantApprovalCard>
  );
}

/**
 * Google names the answers its form offers and the order it lists them in,
 * which is not a dialog's: the card sets declining first, the standing
 * answers next in Google's own order, and allowing once last. Each answer
 * still sends the choice Google named.
 */
function googleAnswersInOrder<Choice extends { readonly choice: GoogleToolApprovalChoice }>(
  choices: ReadonlyArray<Choice>,
): ReadonlyArray<Choice> {
  const rank = (choice: GoogleToolApprovalChoice) =>
    choice === "DENY_ONCE" ? 0 : choice === "ALLOW_ONCE" ? 2 : 1;
  return choices.toSorted((left, right) => rank(left.choice) - rank(right.choice));
}
