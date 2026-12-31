import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useSyncExternalStore } from "react";
import { describe, expect, it, vi } from "vitest";
import type { UtcTimestamp } from "@octant/contracts/events";
import {
  decodeThreadFolderProposalId,
  type ThreadFolderProposal,
} from "@octant/contracts/thread-folders";
import type { SidebarActivityThread } from "../shell/activityViewModel";
import {
  readThreadArrangement,
  resolveThreadArrangement,
  writeThreadArrangement,
} from "../shell/activityViewModel";
import { ProjectSidebarSection, type ProjectSidebarSectionProps } from "./ProjectSidebarSection";
import { ThreadFolderCustomizeDialog } from "./ThreadFolderCustomizeDialog";
import { ThreadFolderList, type ThreadFolderListProps } from "./ThreadFolderList";
import { ThreadFolderProposalCard } from "./ThreadFolderProposalCard";
import { ThreadFolderRelatedDialog } from "./ThreadFolderRelatedDialog";
import { ThreadFolderRuleDialog } from "./ThreadFolderRuleDialog";
import type { GroupThread, ThreadGroupStore } from "./threadGroupStore";
import { openThreadGroups, ThreadGroupsHost } from "./threadGroups.test-fixture";

const NOW = "2026-12-12T12:00:00.000Z" as UtcTimestamp;
const PROPOSAL: ThreadFolderProposal = {
  proposalId: decodeThreadFolderProposalId("33333333-3333-4333-8333-333333333333"),
  mode: "code",
  summary: "Group 2 threads by topic",
  groups: [
    { groupId: "g-1", folderName: "Frontend", colour: "blue", threadIds: ["t-1", "t-2"] },
    { groupId: "g-2", folderName: "Backend", colour: "orange", threadIds: ["t-3"] },
  ],
  createdAt: NOW,
};

function makeThread(
  overrides: Partial<SidebarActivityThread> & { readonly threadId: string; readonly title: string },
): SidebarActivityThread {
  return {
    mode: "code",
    activity: "idle",
    unread: false,
    followUp: false,
    woke: false,
    attention: "none",
    navigationId: overrides.threadId,
    projectName: "Octant",
    updatedAt: NOW,
    ...overrides,
  };
}

const place = ({ mode = "code", threadId }: SidebarActivityThread): GroupThread => ({
  mode,
  threadId,
});

/** The computer's groups, each holding these threads. */
async function openGroups(held: Readonly<Record<string, ReadonlyArray<SidebarActivityThread>>>) {
  const opened = await openThreadGroups();
  for (const [name, threads] of Object.entries(held)) {
    await opened.makeGroup(name);
    const id = opened.groups().groups.find((group) => group.name === name)?.id ?? "";
    await opened.groups().fileThreads(threads.map(place), id);
  }
  return opened;
}

function List(props: { store: ThreadGroupStore } & Partial<ThreadFolderListProps>) {
  const { store, ...overrides } = props;
  const groups = useSyncExternalStore(store.subscribe, store.controller);
  if (groups === undefined) return null;
  return (
    <ThreadFolderList
      collapsedLimit={8}
      lineageThreads={[]}
      onSelectThread={vi.fn()}
      projects={[{ id: "proj-1", name: "Octant" }]}
      threadActions={{}}
      threads={[]}
      {...overrides}
      groups={groups}
    />
  );
}

const SIDEBAR = {
  activityMode: "code",
  archivedProjects: [],
  availabilityByProject: new Map(),
  onArchive: vi.fn(),
  onMove: vi.fn(),
  onProjectOpen: vi.fn(),
  onReorder: vi.fn(),
  onRestore: vi.fn(),
  onSelectThread: vi.fn(),
  projects: [],
  threads: [{ mode: "code", threadId: "t-1", title: "Open thread", updatedAt: NOW }],
} satisfies ProjectSidebarSectionProps;

const openViewMenu = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole("button", { name: /^List options/ }));
  return screen.findByRole("group", { name: "Show threads as" });
};

describe("the Groups view", () => {
  it("stands in as Activity while groups are off, and keeps the choice", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
    };
    writeThreadArrangement("folders", storage, globalThis, "code");
    expect(readThreadArrangement(storage, globalThis, "code")).toBe("folders");
    expect(resolveThreadArrangement("folders", false)).toBe("status");
    expect(resolveThreadArrangement("folders", true)).toBe("folders");
  });

  it("holds threads of every kind in one group and tells two with one id apart", async () => {
    const work = makeThread({ mode: "work", threadId: "shared", title: "Plan" });
    const code = makeThread({ mode: "code", threadId: "shared", title: "Build" });
    const chat = makeThread({ mode: "chat", threadId: "ask", title: "Ask" });
    const { groups, store } = await openGroups({ "Release prep": [work, chat] });
    render(<List store={store} threads={[work, code, chat]} />);
    const group = screen.getByRole("region", { name: "Release prep" });
    const loose = screen.getByRole("region", { name: "Ungrouped" });
    expect(
      within(group).getByRole("button", { name: "Collapse Release prep" }),
    ).toHaveAccessibleDescription("2");
    expect(within(group).getByText("Plan")).toBeVisible();
    expect(within(group).getByText("Ask")).toBeVisible();
    expect(within(loose).getByText("Build")).toBeVisible();

    // Where a dragged row can land: the group, and each thread in no group.
    expect(group.dataset.sidebarRowDrop).toBe(`group:${groups().groups[0]?.id ?? ""}`);
    expect(loose.dataset.sidebarRowDrop).toBe("ungrouped");
    const zones = (region: HTMLElement) =>
      [...region.querySelectorAll<HTMLElement>("[data-sidebar-row-drop]")].map(
        (row) => row.dataset.sidebarRowDrop,
      );
    expect(zones(loose)).toEqual(["thread:code:shared"]);
    expect(zones(group)).toEqual([]);
  });

  it("asks for the name of a group made by dropping one thread on another", async () => {
    const { groups, store } = await openThreadGroups();
    const threads = [
      makeThread({ threadId: "t-1", title: "Sidebar" }),
      makeThread({ threadId: "t-2", title: "Icons" }),
    ];
    render(<List store={store} threads={threads} />);
    expect(screen.getByText("Drag a thread onto another to group them")).toBeVisible();
    await groups().groupThreads(threads.map(place));

    const field = await screen.findByRole("textbox", { name: "Rename group New group" });
    fireEvent.change(field, { target: { value: "Interface" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(await screen.findByRole("button", { name: "Collapse Interface" })).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("explains itself and offers an agent's help and a new group while there are none", async () => {
    const onAsk = vi.fn();
    const { groups, store } = await openThreadGroups();
    render(<List onAskAgentToOrganize={onAsk} store={store} />);
    fireEvent.click(screen.getByRole("button", { name: "Ask an agent to organize" }));
    expect(onAsk).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "New group" }));
    expect(await screen.findByRole("textbox", { name: "Rename group New group" })).toBeVisible();
    expect(groups().groups).toHaveLength(1);
  });

  it("keeps Pinned on top and Ungrouped below, folds a long group, and shows what a closed one holds", async () => {
    const grouped = Array.from({ length: 10 }, (_, index) =>
      makeThread({
        threadId: `t-group-${String(index)}`,
        title: `Release task ${String(index)}`,
        ...(index === 0 ? { attention: "follow-up", followUp: true } : {}),
      }),
    );
    const working = makeThread({ threadId: "t-work", title: "Running build", activity: "working" });
    const pinned = makeThread({ threadId: "t-pinned", title: "Pinned priority", pinned: true });
    const loose = makeThread({ threadId: "t-loose", title: "Loose brainstorm" });
    const { store } = await openGroups({ "Release prep": [...grouped, working] });
    render(<List store={store} threads={[pinned, ...grouped, working, loose]} />);

    const region = (name: string) => within(screen.getByRole("region", { name }));
    expect(region("Pinned").getByText("Pinned priority")).toBeVisible();
    expect(region("Ungrouped").getByText("Loose brainstorm")).toBeVisible();
    // Eight rows, then the rest behind Show more. A working thread stays on its shelf.
    expect(screen.getByRole("button", { name: "Show more (2)" })).toBeVisible();
    expect(screen.queryByText("Running build")).toBeNull();

    const header = screen.getByRole("button", { name: "Collapse Release prep" });
    expect(header).toHaveAccessibleDescription("11");
    fireEvent.click(header);
    expect(header).toHaveAttribute("aria-expanded", "false");
    expect(header).toHaveAccessibleName("Expand Release prep");
    expect(screen.queryByText("Release task 1")).toBeNull();
    const group = region("Release prep");
    expect(group.getByRole("img", { name: /working/iu })).toBeVisible();
  });

  it("folds, orders, renames and deletes a group from the keyboard, and keeps its threads", async () => {
    const thread = makeThread({ threadId: "t-a", title: "Thread inside Alpha" });
    const { groups, store } = await openGroups({ Alpha: [thread], Beta: [] });
    const names = () => groups().groups.map(({ name }) => name);
    render(<List store={store} threads={[thread]} />);
    const alpha = screen.getByRole("button", { name: "Collapse Alpha" });
    alpha.focus();

    fireEvent.keyDown(alpha, { key: "ArrowLeft" });
    expect(alpha).toHaveAttribute("aria-expanded", "false");
    fireEvent.keyDown(alpha, { key: "ArrowRight" });
    expect(alpha).toHaveAttribute("aria-expanded", "true");

    fireEvent.keyDown(alpha, { key: "ArrowDown", altKey: true });
    await waitFor(() => expect(names()).toEqual(["Beta", "Alpha"]));

    fireEvent.keyDown(alpha, { key: "F10", shiftKey: true });
    expect(screen.getByRole("menu", { name: "Actions for Alpha" })).toBeInTheDocument();

    fireEvent.keyDown(alpha, { key: "F2" });
    const field = screen.getByRole("textbox", { name: "Rename group Alpha" });
    fireEvent.change(field, { target: { value: "Gamma" } });
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.keyDown(await screen.findByRole("button", { name: "Collapse Gamma" }), {
      key: "Delete",
    });
    await waitFor(() => expect(names()).toEqual(["Beta"]));
    expect(
      within(screen.getByRole("region", { name: "Ungrouped" })).getByText("Thread inside Alpha"),
    ).toBeVisible();
  });

  it("puts a group where its header is dropped, and leaves a dropped thread to the row drag", async () => {
    const { groups, store } = await openGroups({ Alpha: [], Beta: [] });
    render(<List store={store} />);
    const [alpha, beta] = groups().groups;
    const drop = (type: string, id: string) =>
      fireEvent.drop(screen.getByRole("region", { name: "Alpha" }), {
        dataTransfer: { getData: (asked: string) => (asked === type ? id : "") },
      });
    drop("application/x-octant-thread-id", "t-1");
    drop("application/x-octant-thread-group", beta?.id ?? "");
    await waitFor(() => expect(groups().groups.map(({ id }) => id)).toEqual([beta?.id, alpha?.id]));
  });

  it("keeps the endings of two titles that start alike when one is in a group and the other is not", async () => {
    const grouped = makeThread({ threadId: "t-in", title: "Fix the sidebar scroll position" });
    const loose = makeThread({ threadId: "t-out", title: "Fix the sidebar title cut rule" });
    const alone = makeThread({ threadId: "t-alone", title: "Write the notes for the preview" });
    const { store } = await openGroups({ Sidebar: [grouped] });
    render(<List store={store} threads={[grouped, loose, alone]} />);
    const ending = (threadId: string) =>
      document.querySelector(`[data-thread-id="${threadId}"] .middle-truncated-text__tail`);
    expect(ending("t-in")).not.toBeNull();
    expect(ending("t-out")).not.toBeNull();
    // A title with no look-alike is one run of text, cut at its end.
    expect(ending("t-alone")).toBeNull();
  });
});

describe("what a group is made of", () => {
  it("lets the person edit an agent's groups before approving them, or dismiss them", () => {
    const onApprove = vi.fn();
    const onDismiss = vi.fn();
    const titles = new Map([
      ["t-1", "Sidebar groups"],
      ["t-2", "Icon alignment"],
      ["t-3", "SQLite projection"],
    ]);
    render(
      <ThreadFolderProposalCard
        onApprove={onApprove}
        onDismiss={onDismiss}
        proposal={PROPOSAL}
        titleOf={(threadId) => titles.get(threadId)}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Edit groups" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Group name for Frontend" }), {
      target: { value: "Sidebar UI" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: "Include Icon alignment" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(onApprove).toHaveBeenCalledWith([
      expect.objectContaining({ groupId: "g-1", folderName: "Sidebar UI", threadIds: ["t-1"] }),
      expect.objectContaining({ groupId: "g-2", folderName: "Backend", threadIds: ["t-3"] }),
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("takes a name, a colour and a monogram", () => {
    const onSave = vi.fn();
    render(
      <ThreadFolderCustomizeDialog
        group={{ name: "Bills", icon: { kind: "icon", name: "folder" }, colour: "blue" }}
        onClose={vi.fn()}
        onSave={onSave}
        open
      />,
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), {
      target: { value: "Billing" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Purple" }));
    fireEvent.click(screen.getByRole("button", { name: "Monogram" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Monogram letters" }), {
      target: { value: "BIL" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith({
      name: "Billing",
      colour: "purple",
      icon: { kind: "monogram", text: "BIL" },
    });
  });

  it("previews what a rule collects before it is saved, and asks before adding related threads", async () => {
    const { groups } = await openGroups({ Sidebar: [] });
    const [group] = groups().groups;
    if (group === undefined) throw new Error("Expected the group.");
    const onSave = vi.fn();
    const { unmount } = render(
      <ThreadFolderRuleDialog
        group={group}
        onClose={vi.fn()}
        onPreviewRule={async () => ({
          matching: [{ mode: "code", threadId: "t-1" }],
          alreadyHere: 0,
          skippedManual: 0,
          skippedPinned: 0,
        })}
        onSave={onSave}
        open
        projects={[{ id: "proj-1", name: "Octant" }]}
        titleOf={() => "Sidebar keyboard nav"}
      />,
    );
    expect(await screen.findByText("Sidebar keyboard nav")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Save rule" }));
    expect(onSave).toHaveBeenCalledTimes(1);
    unmount();

    const onConfirmAdd = vi.fn();
    render(
      <ThreadFolderRelatedDialog
        group={group}
        onClose={vi.fn()}
        onConfirmAdd={onConfirmAdd}
        onLoadSuggestions={async () => [
          { mode: "work", threadId: "t-2", reason: "Same Project (Octant)" },
        ]}
        open
        titleOf={() => "Related sidebar polish"}
      />,
    );
    expect(await screen.findByText("Related sidebar polish")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Add 1" }));
    expect(onConfirmAdd).toHaveBeenCalledWith([
      expect.objectContaining({ mode: "work", threadId: "t-2" }),
    ]);
  });
});

describe("groups in the sidebar", () => {
  it("offers Groups beside Activity and Projects, and turns groups on when it is chosen", async () => {
    const user = userEvent.setup();
    const onTurnOn = vi.fn();
    const { rerender } = render(<ProjectSidebarSection {...SIDEBAR} />);
    const names = (menu: HTMLElement) =>
      within(menu)
        .getAllByRole("menuitemradio")
        .map((item) => item.textContent);
    // A computer that keeps no groups offers none.
    expect(names(await openViewMenu(user))).toEqual(["Activity", "Projects"]);
    await user.keyboard("{Escape}");

    rerender(
      <ProjectSidebarSection
        {...SIDEBAR}
        ownGroups={{ agentProposalsEnabled: true, onTurnOn, onNewGroup: vi.fn() }}
      />,
    );
    const menu = await openViewMenu(user);
    expect(names(menu)).toEqual(["Activity", "Projects", "Groups"]);
    await user.click(within(menu).getByRole("menuitemradio", { name: "Groups" }));
    expect(onTurnOn).toHaveBeenCalledTimes(1);

    const { groups } = await openThreadGroups();
    rerender(
      <ProjectSidebarSection
        {...SIDEBAR}
        ownGroups={{
          controller: groups(),
          agentProposalsEnabled: true,
          onTurnOn,
          onNewGroup: vi.fn(),
        }}
      />,
    );
    expect(await screen.findByText("Drag a thread onto another to group them")).toBeVisible();
    expect(onTurnOn).toHaveBeenCalledTimes(1);
  });

  it("leads the list with the person's groups, each thread in its own whatever its state, then the pins", async () => {
    window.localStorage.clear();
    const row = (threadId: string, title: string, rest: Partial<SidebarActivityThread> = {}) =>
      makeThread({ threadId, title, ...rest });
    const running = row("g-run", "Redraw the map", { activity: "working", pinned: true });
    const quiet = row("g-rest", "Order database");
    const pinned = row("l-pin", "Release plan", { pinned: true });
    const loose = row("l-rest", "Compare printers");
    const busy = row("l-run", "Planner", { activity: "working" });
    const { groups } = await openGroups({ Shop: [quiet, running], Empty: [] });
    render(
      <ProjectSidebarSection
        {...SIDEBAR}
        ownGroups={{
          controller: groups(),
          agentProposalsEnabled: true,
          onTurnOn: vi.fn(),
          onNewGroup: vi.fn(),
        }}
        threads={[quiet, running, pinned, loose, busy]}
      />,
    );
    const shop = await screen.findByRole("region", { name: "Shop" }, { timeout: 5_000 });
    const order = [...document.querySelectorAll("button[data-thread-id]")].map((button) =>
      button.getAttribute("data-thread-id"),
    );
    // Each thread once: in its group, among the pins, in the list, at the foot.
    expect(order).toEqual([...order.slice(0, 2), "l-pin", "l-rest", "l-run"]);
    expect(new Set(order.slice(0, 2))).toEqual(new Set(["g-run", "g-rest"]));
    expect(within(shop).getByRole("button", { name: "Collapse Shop" })).toHaveAccessibleDescription(
      "2",
    );
    // An empty group is still a place to drop a thread.
    expect(screen.getByRole("region", { name: "Empty" })).toHaveAttribute(
      "data-sidebar-row-drop",
      expect.stringMatching(/^group:/),
    );
    // No heading stands over the pins or the threads in no group.
    expect(screen.queryByRole("heading", { name: /Pinned|Ungrouped/ })).toBeNull();
    // The state is its mark alone on a group's row; the word is in the row's name.
    const mapped = within(shop).getByRole("button", { name: /Redraw the map.*Pinned, Working/ });
    expect(mapped.querySelector(".status-mark")).not.toBeNull();
    expect(mapped).not.toHaveTextContent("Working");
    expect(mapped.querySelector(".sidebar-navigation__thread-pin")).not.toBeNull();
  });

  it("counts each pull request of a group once on its row", async () => {
    window.localStorage.clear();
    const request = (number: number) =>
      ({
        mode: "code",
        pullRequests: {
          items: [
            {
              identity: { host: "github.com", owner: "ogard", repository: "shop", number },
              state: "open",
            },
          ],
          hiddenCount: 0,
        },
      }) as unknown as Partial<SidebarActivityThread>;
    const threads = [
      makeThread({ threadId: "a", title: "One", ...request(301) }),
      makeThread({ threadId: "b", title: "Two", ...request(301) }),
      makeThread({ threadId: "c", title: "Three", ...request(302) }),
    ];
    const { store } = await openGroups({ Shop: threads });
    render(<List store={store} threads={threads} />);
    expect(screen.getByRole("button", { name: "Collapse Shop" })).toHaveAccessibleDescription(
      "2 pull requests, 3",
    );
  });

  it("offers a new group from the list while groups are off", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    const onNewGroup = vi.fn();
    render(
      <ProjectSidebarSection
        {...SIDEBAR}
        ownGroups={{ agentProposalsEnabled: true, onTurnOn: vi.fn(), onNewGroup }}
      />,
    );
    await openViewMenu(user);
    await user.click(screen.getByRole("menuitem", { name: "New group…" }));
    expect(onNewGroup).toHaveBeenCalledWith([]);
  });

  it.each(["status", "off", "folders"])(
    "shows an agent's proposal once, and its Undo, over the %s arrangement",
    async (arrangement) => {
      window.localStorage.setItem("octant.sidebar.activity-view.v1.code", arrangement);
      const host = new ThreadGroupsHost();
      host.proposals = [PROPOSAL];
      const { groups } = await openThreadGroups(host);
      const undoLastProposal = vi.fn(async () => undefined);
      const onTurnOn = vi.fn();
      render(
        <ProjectSidebarSection
          {...SIDEBAR}
          ownGroups={{
            controller: {
              ...groups(),
              undoLastProposal,
              undoNotice: { summary: "Grouped 2 threads into Release" },
            },
            agentProposalsEnabled: true,
            onTurnOn,
            onNewGroup: vi.fn(),
          }}
        />,
      );
      expect(await screen.findAllByRole("button", { name: "Approve" })).toHaveLength(1);
      expect(screen.getByText("Threads organized into groups")).toBeVisible();
      expect(screen.getByText("Grouped 2 threads into Release")).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      expect(undoLastProposal).toHaveBeenCalledTimes(1);
    },
  );

  it("keeps a settled thread at the foot on one line, under rows that take three", async () => {
    window.localStorage.setItem("octant.sidebar.activity-view.v1.code", "folders");
    const { groups } = await openThreadGroups();
    render(
      <ProjectSidebarSection
        {...SIDEBAR}
        ownGroups={{
          controller: groups(),
          agentProposalsEnabled: false,
          onTurnOn: vi.fn(),
          onNewGroup: vi.fn(),
        }}
        threads={[
          ...SIDEBAR.threads,
          {
            completedAt: NOW,
            mode: "code",
            shelf: "completed",
            threadId: "t-2",
            title: "Shipped the fix",
            updatedAt: NOW,
          },
        ]}
      />,
    );
    const lines = (name: RegExp) =>
      screen.getByRole("button", { name }).querySelectorAll("[data-line]");
    expect(await screen.findByText("Ungrouped")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Settled 1" }));
    expect(lines(/^Shipped the fix/)).toHaveLength(1);
    expect(lines(/^Open thread/).length).toBeGreaterThan(1);
  });

  it("says why a group could not be changed", async () => {
    const { groups } = await openThreadGroups();
    const dismissNotice = vi.fn();
    render(
      <ProjectSidebarSection
        {...SIDEBAR}
        ownGroups={{
          controller: { ...groups(), dismissNotice, failure: "That group has been deleted." },
          agentProposalsEnabled: true,
          onTurnOn: vi.fn(),
          onNewGroup: vi.fn(),
        }}
      />,
    );
    expect(screen.getByText("Couldn’t change the group")).toBeVisible();
    expect(screen.getByText("That group has been deleted.")).toBeVisible();
  });
});
