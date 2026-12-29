import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { decodeAggregateVersion } from "@octant/contracts";
import { decodeProjectId } from "@octant/contracts/projects";
import type { ThreadRestRow } from "../app/threadRestRowActions";
import { FolderlessThreadActionsMenu } from "../folderless/FolderlessThreadActionsMenu";
import { ThreadSnoozeHost, ThreadSnoozeProvider } from "../projects/ThreadSnooze";
import { ThreadRestMenuContext } from "../shell/draftHeaderTools";
import { ThreadHeaderActionsMenu } from "./ThreadHeaderActionsMenu";

const threadId = "00000000-0000-4000-8000-000000000901";
const folderlessView = {
  thread: { id: threadId, title: "Launch plan" },
} as never;

function handlers() {
  return {
    onPinThread: vi.fn(),
    onCompleteThread: vi.fn(),
    onReopenThread: vi.fn(),
    onSnoozeThread: vi.fn(),
    onWakeThread: vi.fn(),
    onArchiveThread: vi.fn(),
  };
}

const exportClient = { exportThread: vi.fn(), readToolCallRecords: vi.fn() };
const chatMenu = <FolderlessThreadActionsMenu exportClient={exportClient} view={folderlessView} />;
const codeMenu = <ThreadHeaderActionsMenu mode="code" threadId={threadId} title="Launch plan" />;

function headerMenu(
  menu: ReactNode,
  row: ThreadRestRow | undefined,
  actions = handlers(),
): ReturnType<typeof handlers> {
  render(
    <ThreadSnoozeProvider>
      <ThreadRestMenuContext
        value={{ actions: { chat: actions, work: actions, code: actions }, row: () => row }}
      >
        {menu}
      </ThreadRestMenuContext>
      <ThreadSnoozeHost />
    </ThreadSnoozeProvider>,
  );
  return actions;
}

async function openedItems(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Thread actions" }));
  return (await screen.findAllByRole("menuitem")).map((item) => item.textContent);
}

describe("the row's actions in a thread header's menu", () => {
  it.each([
    ["Chat", chatMenu],
    ["Code", codeMenu],
  ])(
    "leads a %s thread's menu with Pin, Settle and Snooze, and ends it with Archive",
    async (_, menu) => {
      const user = userEvent.setup();
      headerMenu(menu, { title: "Launch plan" });
      const items = await openedItems(user);
      expect(items.slice(0, 3)).toEqual(["Pin to sidebar", "Settle", "Snooze…"]);
      expect(items.at(-1)).toBe("Archive");
    },
  );

  it.each([
    [{ title: "Launch plan" }, "Pin to sidebar", "onPinThread", [threadId, true]],
    [
      { title: "Launch plan", pinned: true },
      "Unpin from sidebar",
      "onPinThread",
      [threadId, false],
    ],
    [{ title: "Launch plan" }, "Settle", "onCompleteThread", [threadId]],
    [
      { title: "Launch plan", completedAt: "2026-08-14T12:00:00.000Z", shelf: "completed" },
      "Un-settle",
      "onReopenThread",
      [threadId],
    ],
    [{ title: "Launch plan", markedDone: true }, "Reopen", "onReopenThread", [threadId]],
    [{ title: "Launch plan", shelf: "snoozed" }, "Wake", "onWakeThread", [threadId]],
    [{ title: "Launch plan" }, "Archive", "onArchiveThread", [threadId]],
  ] as const)("acts on the thread %o from %s", async (row, name, handler, args) => {
    const user = userEvent.setup();
    const actions = headerMenu(chatMenu, row);
    await user.click(screen.getByRole("button", { name: "Thread actions" }));
    await user.click(await screen.findByRole("menuitem", { name }));
    expect(actions[handler]).toHaveBeenCalledExactlyOnceWith(...args);
  });

  it("offers a checkout thread's pending checks beside the times, and snoozes the version it opened on", async () => {
    const user = userEvent.setup();
    const codeVersion = decodeAggregateVersion(8);
    const choice = {
      target: {
        projectId: decodeProjectId("10000000-0000-4000-8000-000000000001"),
        forge: "github",
        host: "github.com",
        repositoryOwner: "example",
        repositoryName: "app",
        number: 12,
        headSha: "a".repeat(40),
      },
      expectedVersion: codeVersion,
    } as const;
    const choose = vi.fn();
    const actions = {
      ...handlers(),
      checkChoicesFor: () => ({ threadId, load: async () => [choice], choose }),
    };
    headerMenu(codeMenu, { title: "Launch plan", codeVersion }, actions);
    const pick = async (name: RegExp) => {
      await user.click(screen.getByRole("button", { name: "Thread actions" }));
      await user.click(await screen.findByRole("menuitem", { name: "Snooze…" }));
      await user.click(await screen.findByRole("button", { name }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    };
    await pick(/^Until checks finish/);
    expect(choose).toHaveBeenCalledExactlyOnceWith(threadId, choice);
    await pick(/^Tomorrow/);
    expect(actions.onSnoozeThread).toHaveBeenCalledExactlyOnceWith(
      threadId,
      expect.any(String),
      codeVersion,
    );
  });

  it("draws a line between the row's actions, the thread's own and Archive", async () => {
    const user = userEvent.setup();
    headerMenu(chatMenu, { title: "Launch plan" });
    await openedItems(user);
    const words = [
      ...screen.getByRole("menu").querySelectorAll('[role="menuitem"], [role="separator"]'),
    ]
      .map((part) => (part.getAttribute("role") === "separator" ? "line" : part.textContent))
      .join(", ");
    expect(words).toMatch(/^Pin to sidebar, Settle, Snooze…, line, .*Export…, line, Archive$/);
  });

  it("offers none of them for a thread with no row in this window", async () => {
    const user = userEvent.setup();
    headerMenu(chatMenu, undefined);
    expect(await openedItems(user)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/Pin|Settle|Snooze|Archive/)]),
    );
  });
});
