import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_THREAD_FOLDER_RULE,
  decodeThreadFolderProposal,
} from "@octant/contracts/thread-folders";
import { openThreadGroups, ThreadGroupsHost } from "./threadGroups.test-fixture";

const chat = { mode: "chat", threadId: "ask" } as const;
const work = { mode: "work", threadId: "plan" } as const;
const code = { mode: "code", threadId: "build" } as const;

const refused = () =>
  Response.json(
    { category: "invalid", message: "The computer keeps no more groups." },
    { status: 400 },
  );

const proposal = decodeThreadFolderProposal({
  mode: "work",
  proposalId: "33333333-3333-4333-8333-333333333333",
  summary: "Organize the plan",
  groups: [{ groupId: "plans", folderName: "Plans", threadIds: ["plan"] }],
  createdAt: "2026-12-12T12:00:00.000Z",
});

describe("the sidebar's groups", () => {
  it("makes one group of a Chat and a checkout thread and waits for its name", async () => {
    const { groups, host } = await openThreadGroups();
    await groups().groupThreads([chat, code]);

    expect(groups().groups.map(({ name }) => name)).toEqual(["New group"]);
    const [group] = groups().groups;
    expect(groups().groupOf(chat)).toBe(group);
    expect(groups().groupOf(code)).toBe(group);
    expect(groups().unnamedGroupId).toBe(group?.id);
    // Both of the computer's lists hold it, so they keep one order.
    expect(host.lists.work.folders).toHaveLength(1);
    expect(host.lists.code.folders).toHaveLength(1);

    await groups().updateGroup(group?.id ?? "", { name: "Release" });
    groups().doneNaming();
    expect(groups().groups.map(({ id, name }) => ({ id, name }))).toEqual([
      { id: group?.id, name: "Release" },
    ]);
    expect(groups().unnamedGroupId).toBeUndefined();
  });

  it("gives a group whose name is in use the next number, so two groups never become one", async () => {
    const { groups, makeGroup } = await openThreadGroups();
    await makeGroup("Release");
    await makeGroup("release");
    expect(groups().groups.map(({ name }) => name)).toEqual(["Release", "release 2"]);
    await groups().updateGroup(groups().groups[1]?.id ?? "", { name: "Release" });
    expect(groups().groups.map(({ name }) => name)).toEqual(["Release", "Release 2"]);
    // Its own name is not taken by itself.
    await groups().updateGroup(groups().groups[0]?.id ?? "", { name: "Release", colour: "purple" });
    expect(groups().groups[0]).toMatchObject({ name: "Release", colour: "purple" });
  });

  it("moves a thread between groups and out of them, and deletes a group without its threads", async () => {
    const { groups, makeGroup } = await openThreadGroups();
    await makeGroup("Release");
    await makeGroup("Later");
    const [release, later] = groups().groups.map(({ id }) => id);
    await groups().fileThreads([work, code], release ?? "");
    await groups().fileThreads([work], later ?? "");
    expect(groups().groupOf(work)?.name).toBe("Later");
    expect(groups().groupOf(code)?.name).toBe("Release");
    await groups().unfileThreads([work]);
    expect(groups().groupOf(work)).toBeUndefined();
    await groups().deleteGroup(release ?? "");
    expect(groups().groupOf(code)).toBeUndefined();
    expect(groups().groups.map(({ name }) => name)).toEqual(["Later"]);
  });

  it("orders and pins a group only one of the lists has, giving the other its share", async () => {
    const host = new ThreadGroupsHost();
    host.run({ kind: "create-folder", mode: "code", name: "Reviews" });
    host.run({ kind: "create-folder", mode: "work", name: "Plans" });
    const { groups } = await openThreadGroups(host);
    const named = () => groups().groups.map(({ name }) => name);
    const id = (name: string) => groups().groups.find((group) => group.name === name)?.id ?? "";
    expect(named()).toEqual(["Reviews", "Plans"]);

    await groups().moveGroup(id("Plans"), "up");
    expect(named()).toEqual(["Plans", "Reviews"]);
    expect(host.lists.code.folders.map(({ name }) => name)).toEqual(["Plans", "Reviews"]);
    expect(host.lists.work.folders.map(({ name }) => name)).toEqual(["Plans", "Reviews"]);

    await groups().pinGroup(id("Reviews"), true);
    expect(named()).toEqual(["Reviews", "Plans"]);
    // A pinned group stays above the others.
    const sent = host.commands.length;
    await groups().moveGroup(id("Reviews"), "down");
    expect(host.commands).toHaveLength(sent);
  });

  it("saves a rule to both lists, so it collects threads of every kind", async () => {
    const host = new ThreadGroupsHost();
    host.run({ kind: "create-folder", mode: "code", name: "Reviews" });
    const { groups } = await openThreadGroups(host);
    const rule = { ...DEFAULT_THREAD_FOLDER_RULE, enabled: true, titleContains: "review" };
    await groups().saveRule(groups().groups[0]?.id ?? "", rule, false);
    expect(groups().groups[0]?.rule).toMatchObject(rule);
    expect(host.lists.work.folders[0]?.rule).toMatchObject(rule);
    expect(host.lists.code.folders[0]?.rule).toMatchObject(rule);
  });

  it("makes changes one after another, each to the groups the one before it left", async () => {
    const { groups } = await openThreadGroups();
    const early = groups();
    await Promise.all([early.groupThreads([chat]), early.groupThreads([code])]);
    expect(groups().groups.map(({ name }) => name)).toEqual(["New group", "New group 2"]);
    expect(groups().groupOf(chat)?.name).toBe("New group");
    expect(groups().groupOf(code)?.name).toBe("New group 2");
  });

  it("keeps the newer list when an older answer arrives late", async () => {
    const { groups, host, store, makeGroup } = await openThreadGroups();
    const late = Promise.withResolvers<Response>();
    const old = Response.json(host.lists.code);
    let held = false;
    host.answer = (path) => {
      if (path !== "" || held) return undefined;
      held = true;
      return late.promise;
    };
    const reading = store.refresh();
    host.answer = undefined;
    await makeGroup("Release");
    late.resolve(old);
    await reading;
    expect(groups().groups.map(({ name }) => name)).toEqual(["Release"]);
  });

  it("says why a change was refused until it is dismissed or the next one is made", async () => {
    const { groups, host } = await openThreadGroups();
    host.answer = (path) => (path === "/commands" ? refused() : undefined);
    await groups().groupThreads([]);
    expect(groups().failure).toBe("The computer keeps no more groups.");
    groups().dismissNotice();
    expect(groups().failure).toBeUndefined();
    await groups().groupThreads([]);
    host.answer = undefined;
    await groups().groupThreads([]);
    expect(groups().failure).toBeUndefined();
  });

  it("shows nothing until both lists are read, and keeps the proposals when only they fail", async () => {
    const host = new ThreadGroupsHost();
    host.proposals = [proposal];
    host.answer = (path) => (path === "" ? Response.json({}, { status: 503 }) : undefined);
    const opening = openThreadGroups(host);
    const { groups, store } = await opening;
    expect(store.controller()).toBeUndefined();
    host.answer = undefined;
    await store.refresh();
    expect(groups().proposals).toEqual([proposal]);
    host.answer = (path) =>
      path === "/proposals" ? Response.json({}, { status: 503 }) : undefined;
    await store.refresh();
    expect(groups().proposals).toEqual([proposal]);
  });

  it("approves an agent's groups, says so, and takes them back with Undo", async () => {
    const host = new ThreadGroupsHost();
    host.proposals = [proposal];
    const { groups } = await openThreadGroups(host);
    const undone: unknown[] = [];
    host.answer = (path, body) => {
      if (path === "/proposals/decide") {
        const { folderName } = (body as { groups: Array<{ folderName: string }> }).groups[0] ?? {
          folderName: "",
        };
        return Response.json({
          status: "approved",
          proposalId: proposal.proposalId,
          summary: "Grouped 1 thread",
          state: host.run({ kind: "create-folder", mode: "work", name: folderName }),
          undoToken: "22222222-2222-4222-8222-222222222222",
        });
      }
      if (path !== "/undo") return undefined;
      undone.push(body);
      const [made] = host.lists.work.folders;
      if (made === undefined) throw new Error("Expected the approved group.");
      return Response.json({
        state: host.run({ kind: "delete-folder", mode: "work", folderId: made.id }),
      });
    };
    await groups().approveProposal(proposal, proposal.groups);
    expect(groups().proposals).toEqual([]);
    expect(groups().groups.map(({ name }) => name)).toEqual(["Plans"]);
    expect(groups().undoNotice).toEqual({ summary: "Grouped 1 thread" });
    await groups().undoLastProposal();
    expect(undone).toEqual([{ mode: "work", undoToken: "22222222-2222-4222-8222-222222222222" }]);
    expect(groups().groups).toEqual([]);
    expect(groups().undoNotice).toBeUndefined();
  });

  it("sends nothing more and tells nobody once the window has moved on", async () => {
    const { groups, host, store } = await openThreadGroups();
    const listener = vi.fn();
    store.subscribe(listener);
    const held = groups();
    store.close();
    await held.groupThreads([chat, code]);
    expect(host.commands).toEqual([]);
    expect(listener).not.toHaveBeenCalled();
  });
});
