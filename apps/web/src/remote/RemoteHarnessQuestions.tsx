import {
  ThreadHarnessAnsweredQuestions,
  ThreadHarnessQuestion,
  threadLeadQuestion,
} from "../harness/ThreadHarnessQuestion";
import { useThreadHarnessSession } from "../harness/useThreadHarnessSession";
import type { RemoteProductClients } from "./remoteProductClients";

/** The desktop pane supplies its own session. The paired pane reads only its visible thread. */
export default function RemoteHarnessQuestions(props: {
  readonly client: NonNullable<RemoteProductClients["harnessQuestions"]>;
  readonly threadId: string;
  readonly updatedAt: string;
}) {
  const { client, threadId } = props;
  const { view, reload } = useThreadHarnessSession({
    client,
    threadId,
    shown: true,
    readAgainOn: props.updatedAt,
    refreshEvery: (current) =>
      threadLeadQuestion(current) !== undefined
        ? 1_500
        : current?.session.status === "running"
          ? 2_000
          : undefined,
  });
  return (
    <>
      <ThreadHarnessQuestion client={client} threadId={threadId} view={view} reload={reload} />
      <ThreadHarnessAnsweredQuestions view={view} />
    </>
  );
}
