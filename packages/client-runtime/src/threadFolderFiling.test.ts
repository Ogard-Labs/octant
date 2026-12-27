import { describe, expect, it } from "vitest";
import {
  decodeThreadFolderId,
  type ThreadFolder,
  type ThreadFolderCommand,
  type ThreadFolderState,
} from "@octant/contracts/thread-folders";
import type { UtcTimestamp } from "@octant/contracts/events";
import { defaultThreadFolderState } from "@octant/domain/thread-folder-policy";
import type { ThreadFolderFilingStep } from "@octant/domain/thread-folder-catalog";
import { takeThreadFolderFilingStep } from "./threadFolderFiling";

const AT = "2026-12-20T09:00:00.000Z" as UtcTimestamp;
const LATER = "2026-12-20T09:01:00.000Z" as UtcTimestamp;
const OLD = decodeThreadFolderId("11111111-1111-4111-8111-111111111111");
const NEW = decodeThreadFolderId("22222222-2222-4222-8222-222222222222");
const folder = (id: ThreadFolder["id"], name: string, createdAt = AT): ThreadFolder => ({
  id,
  mode: "code",
  name,
  icon: { kind: "icon", name: "folder" },
  colour: "neutral",
  pinned: false,
  order: 0,
  createdAt,
  updatedAt: AT,
});

function list(folders: ReadonlyArray<ThreadFolder>) {
  const sent: ThreadFolderCommand[] = [];
  const state: ThreadFolderState = { ...defaultThreadFolderState("code"), folders };
  return {
    sent,
    send: async (command: ThreadFolderCommand) => {
      sent.push(command);
      return state;
    },
  };
}

const step = (
  into: ThreadFolderFilingStep["into"],
  threadIds: ReadonlyArray<string>,
): ThreadFolderFilingStep => ({ hostId: "studio", mode: "code", threadIds, into });

describe("filing a step's threads", () => {
  it("makes the folder first where the list has none, and files into the one just made", async () => {
    const { sent, send } = list([folder(OLD, "Launch"), folder(NEW, "launch ", LATER)]);
    const made = await takeThreadFolderFilingStep(
      step(
        { kind: "make", name: "Launch", icon: { kind: "icon", name: "folder" }, colour: "blue" },
        ["one", "two"],
      ),
      send,
    );
    expect(made).toBe(NEW);
    expect(sent).toEqual([
      {
        kind: "create-folder",
        mode: "code",
        name: "Launch",
        icon: { kind: "icon", name: "folder" },
        colour: "blue",
      },
      { kind: "assign-threads", mode: "code", threadIds: ["one", "two"], folderId: NEW },
    ]);
  });

  it("sends a large selection in the parts one command holds", async () => {
    const { sent, send } = list([]);
    const threadIds = Array.from({ length: 401 }, (_, index) => `t-${String(index)}`);
    await takeThreadFolderFilingStep(step({ kind: "folder", folderId: OLD }, threadIds), send);
    expect(sent.map((command) => "threadIds" in command && command.threadIds.length)).toEqual([
      400, 1,
    ]);
  });

  it("takes threads out one by one, and says when the folder has gone", async () => {
    const { sent, send } = list([]);
    expect(await takeThreadFolderFilingStep(step({ kind: "none" }, ["a", "b"]), send)).toBe(
      "taken-out",
    );
    expect(sent.map(({ kind }) => kind)).toEqual(["unassign-thread", "unassign-thread"]);
    const make = {
      kind: "make",
      name: "Launch",
      icon: { kind: "icon", name: "folder" },
      colour: "neutral",
    } as const;
    expect(await takeThreadFolderFilingStep(step(make, ["a"]), send)).toBeUndefined();
  });
});
