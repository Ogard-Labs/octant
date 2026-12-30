import { useShownThreadHarnessRead } from "./ThreadHarnessCards";
import { ThreadHarnessApproval } from "./ThreadHarnessApproval";
import { ThreadHarnessQuestion } from "./ThreadHarnessQuestion";

/**
 * What the lead asks the person: its own approval and a Work lead's own
 * question. They stand in the stack above the thread's composer with every
 * other card that asks, and load with the thread view that draws that stack.
 */
export function ThreadHarnessAsks() {
  const read = useShownThreadHarnessRead();
  if (read === undefined) return null;
  return (
    <>
      <ThreadHarnessApproval
        client={read.client}
        reload={read.reload}
        restartOwner={read.restartOwner}
        threadId={read.threadId}
        view={read.view}
      />
      <ThreadHarnessQuestion
        client={read.client}
        reload={read.reload}
        threadId={read.threadId}
        view={read.view}
      />
    </>
  );
}
