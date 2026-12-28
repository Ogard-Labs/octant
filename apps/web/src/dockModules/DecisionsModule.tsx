import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { DecisionsView, PairedDecisionCards } from "../decisions/DecisionsView";
import type { DecisionAccess } from "../decisions/decisionAccess";
import { usePendingRequests } from "../pendingRequests/usePendingRequests";
import type { ThreadUtilityDockContentProps } from "../shell/dockModuleContext";
import { useThreadAnswers, type ThreadAnswerClients } from "../decisions/useThreadAnswers";
import { ToolUnavailable, toolCannotOpen } from "../shell/ToolUnavailable";

type Props = Pick<
  ThreadUtilityDockContentProps,
  "decisionAccess" | "nativeHarnessClient" | "subject"
> &
  Partial<Pick<ThreadUtilityDockContentProps, "folderlessThreadClient">>;

export default function DecisionsModule({
  folderlessThreadClient,
  decisionAccess,
  nativeHarnessClient,
  subject,
}: Props) {
  if (
    decisionAccess?.paired &&
    subject.hostId !== undefined &&
    subject.hostId !== String(LOCAL_HOST_ID)
  ) {
    const asks = decisionAccess.paired.asks.filter(
      (item) =>
        item.hostId === subject.hostId &&
        item.request.mode === subject.mode &&
        item.request.threadId === subject.threadId,
    );
    const failures =
      decisionAccess.paired.failures?.filter((row) => row.hostId === subject.hostId) ?? [];
    if (asks.length > 0 || failures.length > 0)
      return (
        <div className="decisions-view__dock tool-pane">
          <PairedDecisionCards
            paired={{ ...decisionAccess.paired, asks, failures, waiting: [] }}
            now={decisionAccess.decisions.now}
          />
        </div>
      );
  }
  if (
    !decisionAccess ||
    (subject.hostId !== undefined && subject.hostId !== String(LOCAL_HOST_ID))
  ) {
    return (
      <ToolUnavailable
        reason="Open this thread on the computer running it to see its decisions."
        title={toolCannotOpen("decisions")}
        tool="decisions"
      />
    );
  }
  return (
    <ThreadDecisions
      key={subject.mode + ":" + subject.threadId}
      {...decisionAccess}
      clients={{ folderlessThreadClient, nativeHarnessClient }}
      decisions={{ ...decisionAccess.decisions, modes: [subject.mode] }}
      subject={subject}
    />
  );
}

function ThreadDecisions({
  clients,
  decisions,
  onOpenSource,
  subject,
}: DecisionAccess & {
  readonly clients: ThreadAnswerClients;
  readonly subject: ThreadUtilityDockContentProps["subject"];
}) {
  const { threadId } = subject;
  const answers = useThreadAnswers(clients, subject);
  // A complete window read covers this thread. Only fetch separately when the global limit would hide its cards.
  const scoped =
    decisions.shared === undefined ||
    (decisions.shared.read.status === "ready" && decisions.shared.read.truncated);
  const thread = usePendingRequests(
    scoped ? decisions.pendingRequestClient : undefined,
    decisions,
    threadId,
  );
  const shared = scoped
    ? {
        ...thread,
        refresh: () => {
          thread.refresh();
          decisions.shared?.refresh();
        },
      }
    : decisions.shared;
  return (
    <DecisionsView
      answers={answers}
      decisions={shared ? { ...decisions, shared } : decisions}
      threadId={threadId}
      onOpenSource={onOpenSource}
    />
  );
}
