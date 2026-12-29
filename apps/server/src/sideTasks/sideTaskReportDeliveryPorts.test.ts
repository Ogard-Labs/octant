import { describe, expect, it, vi } from "vitest";
import {
  decodeSideTaskReportOwed,
  type ThreadWithoutFolder,
  type SideTaskReportOwed,
  type ThreadWithFolderGrant,
} from "@octant/contracts";
import { FolderlessThreadServiceError } from "../folderless/folderlessThreadService";
import { FolderTurnServiceError } from "../folder/folderTurnService";
import {
  createFolderlessSideTaskReportDeliveryPort,
  createWorkSideTaskReportDeliveryPort,
  noteRunningParent,
} from "./sideTaskReportDeliveryPorts";

const now = "2026-11-24T12:00:00.000Z";
const parent = "00000000-0000-4000-8000-0000000000aa";

const report = (parentMode: SideTaskReportOwed["parentMode"]) =>
  decodeSideTaskReportOwed({
    reportId: "00000000-0000-4000-8000-0000000000b1",
    parentThreadId: parent,
    parentMode,
    title: "Fix stale install docs",
    outcome: "completed",
    text: "Done.",
    endedAt: now,
    owedAt: now,
  });

function folderlessThreadPort(
  lifecycle: ThreadWithoutFolder["lifecycle"],
  refusal?: FolderlessThreadServiceError,
) {
  const thread = { id: parent, version: 1, lifecycle } as unknown as ThreadWithoutFolder;
  const execute = vi.fn(async () => {
    throw (
      refusal ??
      new FolderlessThreadServiceError({
        category: "invalid",
        message: `Chat thread is ${lifecycle}.`,
      })
    );
  });
  const port = createFolderlessSideTaskReportDeliveryPort({
    readThread: () => thread,
    readThreadView: () => undefined,
    chat: { read: () => ({ thread }) as never, execute },
  });
  return { port, execute };
}

describe("a parent that cannot take a side task's report", () => {
  it.each(["deleting", "deleted"] as const)(
    "settles the report for good when the Chat parent is %s",
    async (lifecycle) => {
      const { port, execute } = folderlessThreadPort(lifecycle);
      await expect(port.dispatch(parent, [report("chat")])).resolves.toMatchObject({
        kind: "refused",
      });
      expect(execute).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["archived", folderlessThreadPort("archived")],
    [
      "on a provider that takes no unattended turn",
      folderlessThreadPort(
        "active",
        new FolderlessThreadServiceError({
          category: "unauthorized",
          message: "This sign-in only runs turns a person sends.",
        }),
      ),
    ],
  ])("keeps the report owed when the Chat parent is %s", async (_standing, { port }) => {
    await expect(port.dispatch(parent, [report("chat")])).resolves.toMatchObject({
      kind: "deferred",
    });
  });

  it("counts a Chat parent changed a moment ago as busy, but not one whose model pool has no model", async () => {
    const stale = folderlessThreadPort(
      "active",
      new FolderlessThreadServiceError({ category: "stale", message: "Chat thread changed." }),
    );
    await expect(stale.port.dispatch(parent, [report("chat")])).resolves.toMatchObject({
      kind: "deferred",
      parentRunning: true,
    });
    const noModel = folderlessThreadPort(
      "active",
      new FolderlessThreadServiceError({
        category: "waiting",
        message: "No model in this thread's pool can take a turn now.",
      }),
    );
    await expect(noModel.port.dispatch(parent, [report("chat")])).resolves.not.toHaveProperty(
      "parentRunning",
    );
  });

  it("says a deferred report waits for the parent's running turn, even one that ended during the try", async () => {
    let running = true;
    const { port } = folderlessThreadPort("active");
    const noted = noteRunningParent(port, () => {
      const answer = running;
      running = false;
      return answer;
    });
    await expect(noted.dispatch(parent, [report("chat")])).resolves.toMatchObject({
      kind: "deferred",
      parentRunning: true,
    });
    await expect(noted.dispatch(parent, [report("chat")])).resolves.not.toHaveProperty(
      "parentRunning",
    );
  });

  it("does not call a Work parent that refuses the turn for another reason mid-turn", async () => {
    let busy = false;
    const port = createWorkSideTaskReportDeliveryPort({
      uuid: () => "00000000-0000-4000-8000-0000000000b2",
      isEnabled: () => true,
      busy: () => busy,
      readThread: () =>
        ({
          id: parent,
          lifecycle: "active",
          bindingRevisionId: "binding-1",
          version: 1,
        }) as unknown as ThreadWithFolderGrant,
      listTurns: () => [],
      startFirstTurn: async () => {
        throw new FolderTurnServiceError({
          category: "stale",
          message: "The working folder changed.",
        });
      },
    });
    // Called mid-turn, it would hold back a settle that nothing would ever let through.
    await expect(port.dispatch(parent, [report("work")])).resolves.toEqual({
      kind: "deferred",
      detail: "The working folder changed.",
    });
    busy = true;
    await expect(port.dispatch(parent, [report("work")])).resolves.toMatchObject({
      parentRunning: true,
    });
  });

  it("settles the report for good when the Work parent is deleted", async () => {
    const startFirstTurn = vi.fn();
    const port = createWorkSideTaskReportDeliveryPort({
      uuid: () => "00000000-0000-4000-8000-0000000000b2",
      isEnabled: () => true,
      readThread: () => ({ id: parent, lifecycle: "deleted" }) as unknown as ThreadWithFolderGrant,
      busy: () => false,
      listTurns: () => [],
      startFirstTurn,
    });
    await expect(port.dispatch(parent, [report("work")])).resolves.toMatchObject({
      kind: "refused",
    });
    expect(startFirstTurn).not.toHaveBeenCalled();
  });
});
