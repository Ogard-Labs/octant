import type { ThreadRoute } from "@octant/contracts/thread-route";
import { buildFederatedReadItem } from "@octant/client-runtime/host-federation-merged-reads";
import type { PairedComputerThreadPayload } from "@octant/client-runtime/paired-computer-reads";
import { decodeHostId } from "@octant/contracts";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import type { ThreadReferenceLists } from "./ThreadReferences";

/** A window that lists these threads, in a Project named octant. */
export function listsOf(
  lists: Partial<Record<ThreadRoute, ReadonlyArray<ThreadNavigationItem>>>,
  onOpen: ThreadReferenceLists["onOpen"] = () => undefined,
): ThreadReferenceLists {
  return {
    chat: lists.chat ?? [],
    work: lists.work ?? [],
    code: lists.code ?? [],
    withProviderMark: (thread) => thread,
    projects: [{ id: "project-1", name: "octant" }],
    onOpen,
  };
}

/** A checkout thread the window lists from another of the person's computers. */
export function threadOnComputer(input: {
  readonly hostId: string;
  readonly computer: string;
  readonly threadId: string;
  readonly title: string;
}): NonNullable<ThreadReferenceLists["elsewhere"]>[number] {
  return buildFederatedReadItem<PairedComputerThreadPayload>({
    hostId: decodeHostId(input.hostId),
    entityId: input.threadId,
    kind: "thread",
    hostDisplayName: input.computer,
    title: input.title,
    sortKey: "2026-12-25T10:00:00.000Z",
    payload: {
      mode: "code",
      threadId: input.threadId,
      projectId: "project-2",
      state: "idle",
      updatedAt: "2026-12-25T10:00:00.000Z",
    },
  });
}
