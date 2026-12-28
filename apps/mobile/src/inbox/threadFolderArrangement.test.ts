import type { MobileInboxRow } from "@octant/client-runtime";
import type { ThreadRoute } from "@octant/contracts";
import { decodeThreadFolderState } from "@octant/contracts/thread-folders";
import { describe, expect, it } from "vitest";
import {
  arrangeMobileThreads,
  foldsGroup,
  shownArrangement,
  threadArrangementChoices,
} from "./threadArrangement";
import { joinThreadFolders } from "@octant/domain/thread-folder-catalog";

const AT = "2026-12-20T09:00:00.000Z";
let ids = 0;
const uuid = () => `9a000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`;

interface Made {
  readonly name: string;
  readonly holds?: ReadonlyArray<string>;
  readonly pinned?: boolean;
  readonly colour?: string;
}

function list(mode: ThreadRoute, made: ReadonlyArray<Made>) {
  const folders = made.map(({ name, pinned = false, colour = "neutral" }, order) => ({
    id: uuid(),
    mode,
    name,
    icon: { kind: "icon", name: "folder" },
    colour,
    pinned,
    order,
    createdAt: AT,
    updatedAt: AT,
  }));
  return decodeThreadFolderState({
    mode,
    folders,
    memberships: made.flatMap(({ holds = [] }, index) =>
      holds.map((threadId) => ({
        threadId,
        folderId: folders[index]?.id,
        assignedBy: "manual",
        assignedAt: AT,
      })),
    ),
    version: 1,
  });
}

const row = (threadId: string, fields: Partial<MobileInboxRow> = {}): MobileInboxRow => ({
  hostId: "studio",
  mode: "code",
  threadId,
  title: threadId,
  status: "active",
  freshness: AT,
  ...fields,
});

const names = (groups: ReturnType<typeof arrangeMobileThreads>) =>
  groups.map((group) => [group.label, group.rows.map((entry) => entry.threadId)]);

describe("the person's folders on the phone", () => {
  it("lists Pinned, the folders with the pinned ones first, the unfiled threads and Working", () => {
    const folders = joinThreadFolders([
      {
        hostId: "studio",
        lists: [
          list("code", [
            { name: "Launch", holds: ["quiet", "asks", "runs", "top"] },
            { name: "Empty" },
            { name: "First", holds: ["first"], pinned: true },
          ]),
        ],
      },
    ]);
    const arrange = (whole: boolean) =>
      arrangeMobileThreads({
        arrangement: "folders",
        folders,
        whole,
        projectName: () => undefined,
        rows: [
          row("quiet"),
          row("asks", { live: "needs-input" }),
          row("runs", { live: "working" }),
          row("top", { pinned: true }),
          row("first"),
          row("loose"),
        ],
      });
    const groups = arrange(true);
    expect(names(groups)).toEqual([
      ["Pinned", ["top"]],
      ["First", ["first"]],
      ["Launch", ["asks", "quiet"]],
      ["Empty", []],
      ["Ungrouped", ["loose"]],
      ["Working", ["runs"]],
      ["Snoozed", []],
      ["Settled", []],
    ]);
    expect(groups[2]?.folder).toMatchObject({ needsYou: true, working: true });
    expect(groups.map(foldsGroup)).toEqual([false, true, true, true, true, true, true, true]);
    // A search or a filter leaves an empty folder out.
    expect(names(arrange(false)).map(([label]) => label)).not.toContain("Empty");
  });

  it("offers Folders only while a computer has them on, and draws the list until one does", () => {
    expect(threadArrangementChoices(false).map(({ id }) => id)).toEqual(["status", "projects"]);
    expect(threadArrangementChoices(true).map(({ id }) => id)).toEqual([
      "status",
      "projects",
      "folders",
    ]);
    expect(shownArrangement("folders", false)).toBe("status");
    expect(shownArrangement("folders", true)).toBe("folders");
  });
});
