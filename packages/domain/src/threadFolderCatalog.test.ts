import type { ThreadRoute } from "@octant/contracts/thread-route";
import { decodeThreadFolderState } from "@octant/contracts/thread-folders";
import { describe, expect, it } from "vitest";
import {
  joinThreadFolders,
  threadFolderFilingSteps,
  unusedThreadFolderName,
  type ThreadFolderPlace,
} from "./threadFolderCatalog";

const AT = "2026-12-20T09:00:00.000Z";
let ids = 0;
const uuid = () => `9a000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`;

interface Made {
  readonly name: string;
  readonly holds?: ReadonlyArray<string>;
  readonly pinned?: boolean;
  readonly colour?: string;
  readonly createdAt?: string;
}

function list(mode: ThreadRoute, made: ReadonlyArray<Made>) {
  const folders = made.map(
    ({ name, pinned = false, colour = "neutral", createdAt = AT }, order) => ({
      id: uuid(),
      mode,
      name,
      icon: { kind: "icon", name: "folder" },
      colour,
      pinned,
      order,
      createdAt,
      updatedAt: AT,
    }),
  );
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

const row = (threadId: string, fields: Partial<ThreadFolderPlace> = {}): ThreadFolderPlace => ({
  hostId: "studio",
  mode: "code",
  threadId,
  ...fields,
});

describe("one set of groups from every list", () => {
  it("shows folders of one name on two computers and in both of a computer's lists as one", () => {
    const { folders, folderOf } = joinThreadFolders([
      {
        hostId: "studio",
        lists: [
          list("code", [{ name: "Launch", holds: ["a"], colour: "purple" }, { name: "Later" }]),
          list("work", [{ name: "launch", holds: ["b", "talk"] }]),
        ],
      },
      { hostId: "laptop", lists: [list("code", [{ name: "LAUNCH", holds: ["a"] }])] },
    ]);
    expect(folders.map(({ name, colour, parts }) => [name, colour, parts.length])).toEqual([
      ["Launch", "purple", 3],
      ["Later", "neutral", 1],
    ]);
    const launch = folders[0];
    expect(folderOf(row("a"))).toBe(launch);
    expect(folderOf(row("b", { mode: "work" }))).toBe(launch);
    // A computer files its Chat threads with Work.
    expect(folderOf(row("talk", { mode: "chat" }))).toBe(launch);
    expect(folderOf(row("a", { hostId: "laptop" }))).toBe(launch);
    // The same id in another kind of thread is another thread.
    expect(folderOf(row("a", { mode: "chat" }))).toBeUndefined();
  });

  it("keeps two folders one computer holds under one name apart", () => {
    const { folders, folderOf } = joinThreadFolders([
      {
        hostId: "studio",
        lists: [
          list("code", [
            { name: "Bugs", holds: ["a"] },
            { name: "Bugs", holds: ["b"] },
            { name: "Bugs:2", holds: ["c"] },
          ]),
        ],
      },
    ]);
    expect(folders).toHaveLength(3);
    expect(new Set(["a", "b", "c"].map((id) => folderOf(row(id))))).toHaveProperty("size", 3);
  });

  it("keeps the order the lists agree on, and puts a group only one list has after the older ones", () => {
    const names = (work: ReadonlyArray<Made>, code: ReadonlyArray<Made>) =>
      joinThreadFolders([
        { hostId: "studio", lists: [list("work", work), list("code", code)] },
      ]).folders.map(({ name }) => name);
    const [launch, bugs, docs] = [{ name: "Launch" }, { name: "Bugs" }, { name: "Docs" }];
    expect(names([bugs, launch, docs], [bugs, launch, docs])).toEqual(["Bugs", "Launch", "Docs"]);
    // New on the phone, in Code alone: first in that list, yet the newest of all.
    const fresh = { name: "Fresh", createdAt: "2026-12-27T09:00:00.000Z" };
    expect(names([bugs, launch], [fresh])).toEqual(["Bugs", "Fresh", "Launch"]);
    expect(names([bugs, { ...launch, pinned: true }], [bugs])).toEqual(["Launch", "Bugs"]);
  });

  it("gives a new group a name none of the others has", () => {
    expect(unusedThreadFolderName("New group", [])).toBe("New group");
    expect(unusedThreadFolderName("New group", [{ name: "new group " }])).toBe("New group 2");
    expect(
      unusedThreadFolderName("New group", [{ name: "New group" }, { name: "New group 2" }]),
    ).toBe("New group 3");
  });
});

describe("filing threads", () => {
  const folders = joinThreadFolders([
    {
      hostId: "studio",
      lists: [list("code", [{ name: "Launch", holds: ["in"], colour: "purple" }])],
    },
  ]);
  const [launch] = folders.folders;
  if (launch === undefined) throw new Error("no folder");
  const held = launch.parts[0]?.folder.id;

  it("asks each computer once for each list, Chat with Work, and makes the folder where it has no share", () => {
    const steps = threadFolderFilingSteps(
      [
        row("one"),
        row("two"),
        row("talk", { mode: "chat" }),
        row("draft", { mode: "work" }),
        row("far", { hostId: "laptop" }),
      ],
      { kind: "folder", folder: launch },
      folders,
    );
    const make = { kind: "make", name: "Launch", icon: launch.icon, colour: "purple" };
    expect(steps).toEqual([
      {
        hostId: "studio",
        mode: "code",
        threadIds: ["one", "two"],
        into: { kind: "folder", folderId: held },
      },
      { hostId: "studio", mode: "work", threadIds: ["talk", "draft"], into: make },
      { hostId: "laptop", mode: "code", threadIds: ["far"], into: make },
    ]);
  });

  it("leaves a thread that is already there, or in no folder to be taken out of", () => {
    expect(
      threadFolderFilingSteps([row("in")], { kind: "folder", folder: launch }, folders),
    ).toEqual([]);
    expect(threadFolderFilingSteps([row("in"), row("loose")], { kind: "none" }, folders)).toEqual([
      { hostId: "studio", mode: "code", threadIds: ["in"], into: { kind: "none" } },
    ]);
  });

  it("joins the folder that has the name a person types for a new one", () => {
    expect(
      threadFolderFilingSteps([row("one")], { kind: "new", name: " launch" }, folders),
    ).toEqual([
      {
        hostId: "studio",
        mode: "code",
        threadIds: ["one"],
        into: { kind: "folder", folderId: held },
      },
    ]);
  });
});
