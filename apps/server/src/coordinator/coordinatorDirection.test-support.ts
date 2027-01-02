import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { readThreadWithCheckout } from "../persistence/checkoutThreadProjection";
import { acrossProjectsWithPlanner } from "./coordinatorAcrossProjects.test-support";

/** Two ordinary threads a person may put under the coordinator of that harness. */
export const FIRST = "20000000-0000-4000-8000-000000000011";
export const SECOND = "20000000-0000-4000-8000-000000000012";

export type DirectionHost = ReturnType<typeof acrossProjectsWithPlanner>;

export function directionHost(
  ...input: Parameters<typeof acrossProjectsWithPlanner>
): DirectionHost {
  const h = acrossProjectsWithPlanner(...input);
  h.addThread(FIRST, { title: "First" });
  h.addThread(SECOND, { title: "Second" });
  return h;
}

export function threadOf(h: DirectionHost, id: string) {
  const found = h.base.threads.get(id);
  if (found === undefined) throw new Error("No such thread.");
  return found;
}

export const direct = (
  h: DirectionHost,
  ids: ReadonlyArray<string>,
  wake = false,
  fields: Record<string, unknown> = {},
) =>
  h.person({
    kind: THREAD_COMMAND.checkout.directThreads,
    threads: ids.map((threadId) => ({ threadId, expectedVersion: threadOf(h, threadId).version })),
    wake,
    ...fields,
  });

export const on = (h: DirectionHost, id: string, command: Record<string, unknown>) =>
  h.person({ threadId: id, expectedVersion: threadOf(h, id).version, ...command });

export const handBack = (h: DirectionHost, id: string) =>
  on(h, id, { kind: THREAD_COMMAND.checkout.handBack });

export const directionOf = (h: DirectionHost, id: string) =>
  readThreadWithCheckout(h.connection, id as never)?.coordinatorDirection;
