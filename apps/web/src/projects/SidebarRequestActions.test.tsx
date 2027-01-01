import type { PendingRequestClient } from "@octant/client-runtime/pending-request-client";
import type { ThreadPendingRequest } from "@octant/contracts/pending-requests";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  answerClients,
  BOARD_NOW,
  codeRequest,
  pendingReader,
  workRequest,
} from "../threadBoard/boardPendingRequests.test-fixtures";
import { DEFAULT_SIDEBAR_ROW_PROPERTIES } from "@octant/contracts/shell";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import { useMemo } from "react";
import { usePendingRequests } from "../pendingRequests/usePendingRequests";
import { decodeProjectId } from "@octant/contracts/projects";
import { ProjectSidebarSection } from "./ProjectSidebarSection";
import { ServerCodeProjectsContext } from "./serverProjectEntries";
import {
  SidebarPendingRequestsProvider,
  type SidebarPendingRequestSource,
} from "./sidebarPendingRequests";

const waiting: ThreadNavigationItem = {
  threadId: "thread-waiting",
  title: "Rotate the dev API keys",
  activity: "attention",
  updatedAt: new Date(BOARD_NOW - 2 * 60_000).toISOString(),
};

/** One line that says the whole call, so the card may offer Allow once beside it. */
const ASK = "Bash · gh secret set STAGING_KEY";

const approval = codeRequest({
  threadId: "thread-waiting",
  threadTitle: "Rotate the dev API keys",
  kind: "approval",
  text: ASK,
  minutesAgo: 2,
});

/**
 * The window around the sidebar, as the shell wires it: one pending-request
 * read that follows the Work, Code and tool-approval signals, lent to the
 * sidebar, and the Chat navigation revision the sidebar may follow itself.
 */
interface HostWindow {
  readonly reader: PendingRequestClient;
  readonly clients: ReturnType<typeof answerClients>;
  /** The Work, Code and tool-approval signals the window's read follows. */
  readonly feedRevision: number;
  readonly textRevision: number;
}

function source(
  requests: ReadonlyArray<ThreadPendingRequest>,
  clients = answerClients(),
  feedRevision = 0,
  textRevision = 0,
): HostWindow {
  return { reader: pendingReader(requests), clients, feedRevision, textRevision };
}

function Sidebar(props: {
  readonly source?: HostWindow;
  readonly activeThreadId?: string;
  readonly openThreadIds?: ReadonlyArray<string>;
  /** The threads whose panes are on screen; defaults to every open one. */
  readonly shownThreadIds?: ReadonlyArray<string>;
  readonly onSelectThread?: (threadId: string) => void;
  readonly thread?: ThreadNavigationItem;
  /** False while the sidebar is collapsed: the window's read goes on without it. */
  readonly sidebarShown?: boolean;
  /** The row properties the person chose for the Activity and Status views. */
  readonly activityRowProperties?: typeof DEFAULT_SIDEBAR_ROW_PROPERTIES.activity;
}) {
  const host = props.source;
  const shared = usePendingRequests(host?.reader, {
    feedRevision: host?.feedRevision ?? 0,
    settings: undefined,
    workspace: undefined,
  });
  const lent = useMemo(
    (): SidebarPendingRequestSource | undefined =>
      host === undefined
        ? undefined
        : {
            answerClients: host.clients as never,
            textRevision: host.textRevision,
            now: BOARD_NOW,
            shared,
          },
    [host, shared],
  );
  if (props.sidebarShown === false) return null;
  return (
    <SidebarPendingRequestsProvider
      shownThreadIds={props.shownThreadIds ?? props.openThreadIds ?? []}
      source={lent}
    >
      <ProjectSidebarSection
        {...(props.activeThreadId === undefined ? {} : { activeThreadId: props.activeThreadId })}
        {...(props.openThreadIds === undefined ? {} : { openThreadIds: props.openThreadIds })}
        archivedProjects={[]}
        availabilityByProject={new Map()}
        now={new Date(BOARD_NOW)}
        onArchive={vi.fn()}
        onMove={vi.fn()}
        onProjectOpen={vi.fn()}
        onReorder={vi.fn()}
        onRestore={vi.fn()}
        onSelectThread={props.onSelectThread ?? vi.fn()}
        projects={[]}
        {...(props.activityRowProperties === undefined
          ? {}
          : {
              rowProperties: {
                ...DEFAULT_SIDEBAR_ROW_PROPERTIES,
                activity: props.activityRowProperties,
              },
            })}
        threadActions={{ onPinThread: vi.fn(), onArchiveThread: vi.fn() }}
        threads={[props.thread ?? waiting]}
      />
    </SidebarPendingRequestsProvider>
  );
}

const answers = () => screen.queryByRole("group", { name: "Answer Rotate the dev API keys" });
const row = () => screen.getByRole("button", { name: /^Rotate the dev API keys/ });

/** Rests the pointer on the row until its hover card has opened and loaded. */
async function openCard(): Promise<HTMLElement> {
  await userEvent.setup().hover(row());
  const card = await screen.findByRole("group", { name: "Thread details" });
  await waitFor(() => expect(card).not.toBeEmptyDOMElement());
  return card;
}

/** The card's answers once the first read has listed the approval. */
async function answersOnceRead(): Promise<HTMLElement> {
  await openCard();
  await screen.findByRole("button", { name: "Allow once" });
  return screen.getByRole("group", { name: "Answer Rotate the dev API keys" });
}

/** What the thread asks is read aloud with the row's name once the host has listed it. */
async function rowSays(text: string | RegExp): Promise<void> {
  await waitFor(() => expect(row().getAttribute("aria-label")).toMatch(text));
}

describe("answering a Needs-you row from the sidebar", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.useFakeTimers({ toFake: ["Date"], now: BOARD_NOW });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("names the computer on a Needs you row and puts the request and answers on its hover card", async () => {
    render(
      <ServerCodeProjectsContext.Provider
        value={{
          catalog: "ready",
          projects: [
            {
              projectId: decodeProjectId("00000000-0000-4000-8000-0000000008a1"),
              name: "Build box",
              location: "devbox:/srv/app",
              serverName: "devbox",
            },
          ],
          folderProjects: [],
          refresh: () => undefined,
        }}
      >
        <Sidebar source={source([approval])} />
      </ServerCodeProjectsContext.Provider>,
    );
    await rowSays(ASK);
    expect(within(row()).getByText("Needs you")).toBeVisible();
    expect(row()).not.toHaveTextContent(ASK);
    expect(row()).toHaveTextContent("This computer");
    expect(answers()).toBeNull();
    const card = await openCard();
    expect(card).toHaveTextContent(ASK);
    const group = await answersOnceRead();
    // Open thread first, then the two answers with the approving one last.
    expect(
      within(group)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Open thread", "Deny", "Allow once"]);
  });

  it("draws the card's answers as a quiet Deny and a solid Allow once, no smaller than 72 by 28", async () => {
    render(<Sidebar source={source([approval])} />);
    const group = await answersOnceRead();
    const deny = within(group).getByRole("button", { name: "Deny" });
    const allow = within(group).getByRole("button", { name: "Allow once" });
    expect(deny).toHaveAttribute("data-variant", "secondary");
    expect(allow).toHaveAttribute("data-variant", "solid");
    for (const button of [deny, allow]) {
      expect(button).toHaveAttribute("data-size", "default");
    }
    // jsdom lays nothing out, so the width is read from the stylesheet.
    const css = readFileSync(
      resolve(import.meta.dirname, "../styles/thread-row-info-card.css"),
      "utf8",
    );
    expect(css).toMatch(/\.sidebar-request__actions > button \{[^}]*min-width: 72px;/);
    expect(css).not.toMatch(/\.sidebar-request[^{]*\{[^}]*accent/);
  });

  it("offers both answers in the row's overflow menu, for the keyboard and the pointer alike", async () => {
    const user = userEvent.setup();
    const clients = answerClients();
    render(<Sidebar source={source([approval], clients)} />);
    await rowSays(ASK);
    await user.click(await screen.findByRole("button", { name: "Thread actions" }));
    expect(await screen.findByRole("menuitem", { name: "Allow once" })).toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "Deny" }));
    expect(clients.checkoutThreadClient.executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "answer-provider-approval", decision: "denied" }),
    );
  });

  it("offers the same two answers in the row's menu, for the keyboard", async () => {
    const user = userEvent.setup();
    const clients = answerClients();
    render(<Sidebar source={source([approval], clients)} />);
    await rowSays(ASK);
    await user.pointer({ keys: "[MouseRight>]", target: row() });
    await user.click(await screen.findByRole("menuitem", { name: "Allow once" }));
    expect(clients.checkoutThreadClient.executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "answer-provider-approval", decision: "approved" }),
    );
  });

  it("allows once through the same answer command the thread's approval card sends", async () => {
    const user = userEvent.setup();
    const clients = answerClients();
    render(<Sidebar source={source([approval], clients)} />);
    const group = await answersOnceRead();
    // The second press of a double click on the thread's request before this one.
    for (const name of ["Deny", "Allow once"])
      fireEvent.click(within(group).getByRole("button", { name }), { detail: 2 });
    expect(clients.checkoutThreadClient.executeOperation).not.toHaveBeenCalled();
    await user.click(within(group).getByRole("button", { name: "Allow once" }));
    expect(clients.checkoutThreadClient.executeOperation).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        kind: "answer-provider-approval",
        approvalId: "approval-thread-waiting",
        decision: "approved",
      }),
    );
  });

  it("denies through the same answer command, and shows the host's refusal in one quiet line", async () => {
    const user = userEvent.setup();
    const clients = answerClients();
    clients.checkoutThreadClient.executeOperation.mockResolvedValue({
      kind: "operation-failed",
      failure: { message: "The approval was already answered." },
    } as never);
    render(<Sidebar source={source([approval], clients)} />);
    const group = await answersOnceRead();
    await user.click(within(group).getByRole("button", { name: "Deny" }));
    expect(clients.checkoutThreadClient.executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "answer-provider-approval", decision: "denied" }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "The approval was already answered.",
    );
  });

  it("opens the thread from Open thread, as the row itself does", async () => {
    const user = userEvent.setup();
    const onSelectThread = vi.fn();
    render(<Sidebar onSelectThread={onSelectThread} source={source([approval])} />);
    const group = await answersOnceRead();
    await user.click(within(group).getByRole("button", { name: "Open thread" }));
    expect(onSelectThread).toHaveBeenCalledWith("thread-waiting");
  });

  it("says how long the thread has waited in the row's name", async () => {
    render(<Sidebar source={source([approval])} />);
    await answersOnceRead();
    expect(
      screen.getByRole("button", { name: /^Rotate the dev API keys/ }).getAttribute("aria-label"),
    ).toContain("Needs you: permission, 2 minutes");
  });

  it("offers only Open thread, with what it asks, when the thread asks to enter or leave Plan or its host does not say the approval is one tool call", async () => {
    const enterPlan = codeRequest({
      threadId: "thread-waiting",
      threadTitle: "Rotate the dev API keys",
      kind: "approval",
      text: "Claude asks to plan first.",
      minutesAgo: 2,
      approves: "level-change",
    });
    const leavePlan = workRequest({
      threadId: "thread-waiting",
      threadTitle: "Rotate the dev API keys",
      kind: "approval",
      text: "Claude asks to leave Plan and carry out its plan.",
      minutesAgo: 2,
      approves: "level-change",
    });
    const unnamed = { ...approval, approves: undefined } as unknown as ThreadPendingRequest;
    for (const request of [enterPlan, leavePlan, unnamed]) {
      const clients = answerClients();
      const { unmount } = render(<Sidebar source={source([request], clients)} />);
      await rowSays(request.text);
      expect(await openCard()).toHaveTextContent(request.text);
      expect(
        within(answers() as HTMLElement)
          .getAllByRole("button")
          .map((button) => button.textContent),
      ).toEqual(["Open thread"]);
      expect(clients.checkoutThreadClient.executeOperation).not.toHaveBeenCalled();
      expect(clients.workRequestClient.execute).not.toHaveBeenCalled();
      unmount();
    }
  });

  /** An approval that is one tool call, with these words. */
  const asking = (text: string, more: object = {}) =>
    ({ ...approval, text, ...more }) as ThreadPendingRequest;
  const names = (group: HTMLElement, role = "button") =>
    within(group)
      .getAllByRole(role)
      .map((item) => item.textContent);

  it.each([
    ["a long call", asking(`Bash · ${"a".repeat(114)}`, { answers: { reason: true } })],
    ["a long call from a host that takes no reason", asking(`Bash · ${"a".repeat(114)}`)],
    ["a call of two lines", asking("Bash · # tidy\nrm -rf dist")],
    ["a force-push", asking("Force-push feature/x to origin?\norigin/feature/x: 1a2b3c → 4d5e6f")],
    ["a sentence that names no call", asking("Claude requests permission to use Write.")],
    ["a connector's tool", asking("mcp__github__delete_file · README.md")],
    ["a hidden path", asking("Bash · rm -rf [redacted path]")],
    ["files the host did not list", asking("File change · a.md, b.md and 3 more")],
    ["a call the host cut", asking("Bash · npm te…")],
  ])("offers no Allow once where the card shows only part of it: %s", async (_case, request) => {
    const user = userEvent.setup();
    const clients = answerClients();
    render(<Sidebar source={source([request], clients)} />);
    await openCard();
    await screen.findByRole("button", { name: "Deny" });
    const group = answers() as HTMLElement;
    expect(names(group)).toEqual(["Open thread", "Deny"]);
    expect(group.previousElementSibling).not.toHaveAttribute("data-whole");
    await user.click(within(group).getByRole("button", { name: "Deny" }));
    expect(clients.checkoutThreadClient.executeOperation).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ kind: "answer-provider-approval", decision: "denied" }),
    );
  });

  it("offers no Allow once for a file in Work, which is named without its folder", async () => {
    const user = userEvent.setup();
    const clients = answerClients();
    const request = workRequest({
      threadId: "thread-waiting",
      threadTitle: "Rotate the dev API keys",
      kind: "approval",
      text: "Edit · .zshrc",
      minutesAgo: 2,
    });
    render(<Sidebar source={source([request], clients)} />);
    await openCard();
    await screen.findByRole("button", { name: "Deny" });
    const group = answers() as HTMLElement;
    expect(names(group)).toEqual(["Open thread", "Deny"]);
    await user.click(within(group).getByRole("button", { name: "Deny" }));
    expect(clients.workRequestClient.execute).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        kind: "resolve-work-request",
        resolution: expect.objectContaining({ approved: false }),
      }),
    );
  });

  it("shows an ask of 120 characters whole beside Allow once, and never cuts the words there", async () => {
    const text = `Bash · ${"a".repeat(113)}`;
    render(<Sidebar source={source([asking(text, { answers: { reason: true } })])} />);
    const group = await answersOnceRead();
    expect(group.previousElementSibling).toHaveTextContent(text);
    expect(group.previousElementSibling).toHaveAttribute("data-whole", "true");
    // jsdom lays nothing out, so the lifted cut is read from the stylesheet.
    const css = readFileSync(
      resolve(import.meta.dirname, "../styles/thread-row-info-card.css"),
      "utf8",
    );
    expect(css).toMatch(
      /\.sidebar-request__ask\[data-whole\] \{[^}]*overflow: visible;[^}]*-webkit-line-clamp: none;/,
    );
  });

  it.each(["the row's menu", "the overflow menu"])(
    "puts Open thread in the place of Allow once in %s where the card shows only part of the ask",
    async (menu) => {
      const user = userEvent.setup();
      const clients = answerClients();
      const onSelectThread = vi.fn();
      const request = asking("Force-push feature/x to origin?\norigin/feature/x: 1a2b3c → 4d5e6f");
      render(<Sidebar onSelectThread={onSelectThread} source={source([request], clients)} />);
      await rowSays("Force-push feature/x to origin?");
      const open = async () => {
        if (menu === "the row's menu") await user.pointer({ keys: "[MouseRight>]", target: row() });
        else await user.click(await screen.findByRole("button", { name: "Thread actions" }));
        return screen.findByRole("menuitem", { name: "Deny" });
      };
      await open();
      expect(screen.queryByRole("menuitem", { name: "Allow once" })).toBeNull();
      await user.click(screen.getByRole("menuitem", { name: "Open thread" }));
      expect(onSelectThread).toHaveBeenCalledWith("thread-waiting");
      expect(clients.checkoutThreadClient.executeOperation).not.toHaveBeenCalled();
      await user.click(await open());
      expect(clients.checkoutThreadClient.executeOperation).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ kind: "answer-provider-approval", decision: "denied" }),
      );
    },
  );

  it("still answers from a Needs-you row when the person hides the Status row property", async () => {
    const user = userEvent.setup();
    const clients = answerClients();
    render(
      <Sidebar
        activityRowProperties={{ ...DEFAULT_SIDEBAR_ROW_PROPERTIES.activity, status: false }}
        source={source([approval], clients)}
      />,
    );
    const group = await answersOnceRead();
    expect(group.parentElement).toHaveTextContent(ASK);
    await user.click(within(group).getByRole("button", { name: "Allow once" }));
    expect(clients.checkoutThreadClient.executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "answer-provider-approval", decision: "approved" }),
    );
  });

  it("reads once for a Chat row that started waiting while the sidebar was collapsed", async () => {
    const question = codeRequest({
      threadId: "thread-waiting",
      threadTitle: "Rotate the dev API keys",
      kind: "question",
      text: "Which key should go first?",
      minutesAgo: 1,
      options: [{ label: "Staging" }],
    });
    // The window read before the thread asked; only Chat moved since.
    const host = { ...source([]), reader: pendingReader([], [question]) };
    const { rerender } = render(<Sidebar sidebarShown={false} source={host} />);
    await waitFor(() => expect(host.reader.list).toHaveBeenCalledOnce());
    rerender(<Sidebar source={host} />);
    await rowSays("Which key should go first?");
    expect(host.reader.list).toHaveBeenCalledTimes(2);
  });

  it("offers Allow once on the card of a thread whose pane sits behind Board", async () => {
    // Board covers the workspace: the waiting thread stays in a pane, so it
    // is still open, but its approval card is not on screen.
    render(
      <Sidebar
        openThreadIds={["thread-waiting"]}
        shownThreadIds={[]}
        source={source([approval])}
      />,
    );
    const group = await answersOnceRead();
    expect(within(group).getByRole("button", { name: "Deny" })).toBeInTheDocument();
  });

  it("reads for a row that can only open its thread only when Chat moved, since every other change reaches the window's read", async () => {
    const question = codeRequest({
      threadId: "thread-waiting",
      threadTitle: "Rotate the dev API keys",
      kind: "question",
      text: "Which key should go first?",
      minutesAgo: 1,
      options: [{ label: "Staging" }],
    });
    const clients = answerClients();
    const reader = pendingReader([question]);
    const at = (feedRevision: number, textRevision: number) => ({
      ...source([], clients, feedRevision, textRevision),
      reader,
    });
    const settled = () => new Promise((resolve) => setTimeout(resolve, 20));
    const { rerender } = render(<Sidebar source={at(0, 0)} />);
    await rowSays("Which key should go first?");
    expect(reader.list).toHaveBeenCalledOnce();
    // Chat streaming elsewhere moves no waiting row, so nothing is read.
    rerender(<Sidebar source={at(0, 1)} />);
    rerender(<Sidebar source={at(0, 2)} />);
    await settled();
    expect(reader.list).toHaveBeenCalledOnce();
    // A text thread that moves while it waits reaches no other read.
    const movedInChat = { ...waiting, updatedAt: new Date(BOARD_NOW - 60_000).toISOString() };
    rerender(<Sidebar source={at(0, 3)} thread={movedInChat} />);
    await waitFor(() => expect(reader.list).toHaveBeenCalledTimes(2));
    // A checkout thread that moves arrives with a Code change, which the window's
    // read already follows: one read, not one from each.
    const movedInCode = { ...waiting, updatedAt: new Date(BOARD_NOW - 30_000).toISOString() };
    rerender(<Sidebar source={at(1, 3)} thread={movedInCode} />);
    await waitFor(() => expect(reader.list).toHaveBeenCalledTimes(3));
    await settled();
    expect(reader.list).toHaveBeenCalledTimes(3);

    const following = pendingReader([approval]);
    const answering = (textRevision: number) => ({
      ...source([], clients, 0, textRevision),
      reader: following,
    });
    rerender(<Sidebar source={answering(0)} />);
    await answersOnceRead();
    const reads = vi.mocked(following.list).mock.calls.length;
    rerender(<Sidebar source={answering(1)} />);
    await waitFor(() => expect(following.list).toHaveBeenCalledTimes(reads + 1));
  });

  it("makes one read for one Code navigation change, shared with the window's own read, while a row offers answers", async () => {
    const clients = answerClients();
    const reader = pendingReader([approval]);
    const at = (feedRevision: number) => ({ ...source([], clients, feedRevision), reader });
    const { rerender } = render(<Sidebar source={at(0)} />);
    await answersOnceRead();
    const reads = vi.mocked(reader.list).mock.calls.length;
    rerender(<Sidebar source={at(1)} />);
    await waitFor(() => expect(reader.list).toHaveBeenCalledTimes(reads + 1));
    // Let any second read the sidebar might have queued start and land.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(reader.list).toHaveBeenCalledTimes(reads + 1);
    expect(
      within(answers() as HTMLElement).getByRole("button", { name: "Allow once" }),
    ).toBeEnabled();
  });

  it("offers nothing on the card of a thread the window already shows, and adds no read to the window's own", async () => {
    const shown = source([approval]);
    const { rerender } = render(
      <Sidebar
        activeThreadId="thread-waiting"
        shownThreadIds={["thread-waiting"]}
        source={shown}
      />,
    );
    await waitFor(() => expect(within(row()).getByText("Needs you")).toBeVisible());
    await openCard();
    expect(answers()).toBeNull();
    rerender(<Sidebar openThreadIds={["thread-waiting"]} source={shown} />);
    expect(answers()).toBeNull();
    await waitFor(() => expect(shown.reader.list).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(shown.reader.list).toHaveBeenCalledOnce();
  });

  it("offers only Open thread without a reader, and when the thread waits on a question or on two requests", async () => {
    const { unmount } = render(<Sidebar />);
    await openCard();
    const group = screen.getByRole("group", { name: "Answer Rotate the dev API keys" });
    expect(
      within(group)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Open thread"]);
    unmount();

    const question = codeRequest({
      threadId: "thread-waiting",
      threadTitle: "Rotate the dev API keys",
      kind: "question",
      text: "Which key should go first?",
      minutesAgo: 1,
      options: [{ label: "Staging" }],
    });
    for (const requests of [[question], [approval, { ...question, kind: "approval" }]]) {
      const { unmount: next } = render(<Sidebar source={source(requests as never)} />);
      await rowSays(/Which key should go first\?|gh secret set STAGING_KEY/);
      await openCard();
      expect(
        within(answers() as HTMLElement)
          .getAllByRole("button")
          .map((button) => button.textContent),
      ).toEqual(["Open thread"]);
      next();
    }
  });
});
