import type { ThreadId } from "@octant/contracts/thread-id";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { PROJECT_CONVERSATION_TITLE } from "../checkout/threadDirection";
import type {
  CheckoutThreadController,
  ThreadsDirectedRefusal,
} from "../checkout/useCheckoutThreadController";
import type { ThreadDirectionChoice } from "../projects/ThreadDirectionDialog";
import { couldNotLoadNotice, type WindowNotice } from "../shell/windowNotice";
import type { ThreadDirectionClient } from "./threadDirectionRun";
import { nextThreadRestChange } from "./threadRestRowActions";

/** Coordinate and Hand back for this window. What they do loads with the first use. */
export function threadDirectionActions(input: {
  readonly controller: ThreadDirectionClient & Pick<CheckoutThreadController, "bootstrap">;
  readonly say: (notice: WindowNotice) => void;
}): {
  readonly coordinate: (
    choice: ThreadDirectionChoice,
  ) => Promise<ThreadsDirectedRefusal | undefined>;
  readonly handBack: (threadIds: ReadonlyArray<ThreadId>) => void;
} {
  const { controller, say } = input;
  const read = (threadId: string) =>
    controller.bootstrap?.threads.find(({ id }) => String(id) === threadId);
  const act = () => ({
    client: controller,
    sequence: nextThreadRestChange(),
    say,
    titleOf: (threadId: string) =>
      controller.bootstrap?.projectConversationIds?.some((id) => String(id) === threadId) === true
        ? PROJECT_CONVERSATION_TITLE
        : read(threadId)?.title,
    directionOf: (threadId: string) => read(threadId)?.coordinatorDirection?.directionId,
  });
  return {
    coordinate: async ({ coordinatorId, version, threads, wake }) => {
      const { coordinateThreads } = await import("./threadDirectionRun");
      return coordinateThreads(act(), {
        coordinator: { id: decodeThreadId(coordinatorId), version },
        threads,
        wake,
      });
    },
    handBack: (threadIds) => {
      const asked = act();
      void import("./threadDirectionRun").then(
        ({ handThreadsBack }) => handThreadsBack(asked, threadIds),
        () => say(couldNotLoadNotice("this change to the threads")),
      );
    },
  };
}
