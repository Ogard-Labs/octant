import type { MobileInboxRow } from "@octant/client-runtime";
import type { OctantMode } from "@octant/contracts";
import { decodeThreadFolderState } from "@octant/contracts/thread-folders";
import { describe, expect, it } from "vitest";
import {
  arrangeMobileThreads,
  foldsGroup,
  shownArrangement,
  threadArrangementChoices,
} from "./threadArrangement";
import { filingSteps, phoneFolders } from "./threadFolders";

const AT = "2026-12-20T09:00:00.000Z";
let ids = 0;
const uuid = () => `9a000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`;

interface Made {
  readonly name: string;
  readonly holds?: ReadonlyArray<string>;
  readonly pinned?: boolean;
  readonly colour?: string;
}

function list(mode: OctantMode, made: ReadonlyArray<Made>) {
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
  it("shows folders of one name on two computers and in both of a computer's lists as one", () => {
    const { folders, folderOf } = phoneFolders([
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
    const { folders, folderOf } = phoneFolders([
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

  it("lists Pinned, the folders with the pinned ones first, the unfiled threads and Working", () => {
    const folders = phoneFolders([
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
      ["Not in a folder", ["loose"]],
      ["Working", ["runs"]],
    ]);
    expect(groups[2]?.folder).toMatchObject({ needsYou: true, working: true });
    expect(groups.map(foldsGroup)).toEqual([false, true, true, true, true, true]);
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

describe("filing threads", () => {
  const folders = phoneFolders([
    {
      hostId: "studio",
      lists: [list("code", [{ name: "Launch", holds: ["in"], colour: "purple" }])],
    },
  ]);
  const [launch] = folders.folders;
  if (launch === undefined) throw new Error("no folder");
  const held = launch.parts[0]?.folder.id;

  it("asks each computer once for each list, Chat with Work, and makes the folder where it has no share", () => {
    const steps = filingSteps(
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
    expect(filingSteps([row("in")], { kind: "folder", folder: launch }, folders)).toEqual([]);
    expect(filingSteps([row("in"), row("loose")], { kind: "none" }, folders)).toEqual([
      { hostId: "studio", mode: "code", threadIds: ["in"], into: { kind: "none" } },
    ]);
  });

  it("joins the folder that has the name a person types for a new one", () => {
    expect(filingSteps([row("one")], { kind: "new", name: " launch" }, folders)).toEqual([
      {
        hostId: "studio",
        mode: "code",
        threadIds: ["one"],
        into: { kind: "folder", folderId: held },
      },
    ]);
  });
});
