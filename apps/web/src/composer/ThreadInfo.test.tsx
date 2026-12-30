import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ThreadSubagentOpenContext, ThreadSubagentsContext } from "../agents/threadSubagents";
import { ComposerAttachButton } from "./ComposerAttachButton";
import { ComposerMenuActionProvider } from "./ComposerMenuActions";
import {
  ThreadInfo,
  ThreadInfoGroup,
  useThreadInfoAttention,
  useThreadInfoPanel,
} from "./ThreadInfo";

function PendingReview(props: { readonly pending: boolean }) {
  useThreadInfoAttention("review", props.pending);
  return <p>Saved commands</p>;
}

function OpensPanel() {
  const panel = useThreadInfoPanel();
  return (
    <button onClick={() => panel?.open()} type="button">
      Show access
    </button>
  );
}

describe("ThreadInfo", () => {
  it("says on its button that a row inside the closed panel waits for the person", () => {
    const { rerender } = render(
      <ThreadInfo>
        <PendingReview pending />
      </ThreadInfo>,
    );

    expect(screen.getByText("Saved commands")).not.toBeVisible();
    // The button is an icon; a waiting review is the one thing it says in words.
    expect(screen.getByRole("button", { name: "Thread info, review required" })).toHaveTextContent(
      "Review required",
    );

    rerender(
      <ThreadInfo>
        <PendingReview pending={false} />
      </ThreadInfo>,
    );

    expect(screen.getByRole("button", { name: "Thread info" })).toHaveTextContent("");
  });

  it("keeps its rows mounted while closed and closes on a press outside it", () => {
    render(
      <>
        <ThreadInfo>
          <PendingReview pending={false} />
        </ThreadInfo>
        <p>Transcript</p>
      </>,
    );
    const row = screen.getByText("Saved commands");

    fireEvent.click(screen.getByRole("button", { name: "Thread info" }));
    expect(row).toBeVisible();

    fireEvent.pointerDown(screen.getByText("Transcript"));
    expect(row).not.toBeVisible();
    expect(screen.getByText("Saved commands")).toBe(row);
  });

  it("names itself in a menu's group label, not in the ink and size of its rows", () => {
    render(
      <ThreadInfo>
        <OpensPanel />
      </ThreadInfo>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Thread info" }));
    expect(screen.getByRole("heading", { name: "Thread info" })).toHaveClass("oct-nav-group");
    // A size or an ink of its own would win over the label's.
    const styles = readFileSync(resolve(process.cwd(), "src/styles/octant.css"), "utf8");
    expect(/\n\.thread-info__title \{([^}]*)\}/u.exec(styles)?.[1]?.trim()).toMatch(
      /^padding: [^;]+;$/u,
    );
  });

  it("draws nothing for a group whose rows show nothing", () => {
    render(
      <ThreadInfo>
        <ThreadInfoGroup label="Access">{null}</ThreadInfoGroup>
      </ThreadInfo>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Thread info" }));
    expect(screen.getByRole("group", { name: "Access" })).toBeEmptyDOMElement();
    const styles = readFileSync(resolve(process.cwd(), "src/styles/octant.css"), "utf8");
    expect(styles).toMatch(/\.thread-info__group:empty \{\s*display: none;/u);
  });

  it("opens for a control that leads to one of its rows", () => {
    render(
      <ThreadInfo>
        <OpensPanel />
      </ThreadInfo>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Show access", hidden: true }));

    expect(screen.getByRole("region", { name: "Thread info" })).toBeVisible();
  });

  it("leaves the panel open when Escape closes a menu one of its rows opened", () => {
    render(
      <ThreadInfo>
        <div role="menu">
          <button type="button">Low</button>
        </div>
      </ThreadInfo>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Thread info" }));

    fireEvent.keyDown(screen.getByRole("button", { name: "Low" }), { key: "Escape" });
    expect(screen.getByRole("region", { name: "Thread info" })).toBeVisible();

    fireEvent.keyDown(screen.getByRole("region", { name: "Thread info" }), { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Thread info" })).toBeNull();
    expect(screen.getByRole("button", { name: "Thread info" })).toHaveFocus();
  });

  it("hands the focus back to the plus that opened it when it has no button of its own", async () => {
    const user = userEvent.setup();
    render(
      <div className="composer-frame">
        <ComposerMenuActionProvider offered>
          <ComposerAttachButton onFileSelected={vi.fn()} onRefused={vi.fn()} />
          <ThreadInfo>
            <p>Saved commands</p>
          </ThreadInfo>
        </ComposerMenuActionProvider>
      </div>,
    );
    const plus = await screen.findByRole("button", { name: "Add attachment or thread action" });
    await user.click(plus);
    await user.click(await screen.findByRole("menuitem", { name: "Thread info" }));
    // The panel has the keyboard, so the next Tab reaches its first row.
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    expect(screen.getByRole("region", { name: "Thread info" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("region", { name: "Thread info" }), { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Thread info" })).toBeNull();
    expect(plus).toHaveFocus();
  });

  it("lists the thread's running subagents, then the earlier ones, and opens each", () => {
    const entry = (runId: string, task: string, lifecycleStatus: string) => ({
      runId,
      requestId: `request-${runId}`,
      parentThreadId: "11111111-1111-4111-8111-111111111111",
      role: "research",
      task,
      lifecycleStatus,
      executionKind: "octant-managed",
      usageQuality: "provider-reported",
      resultAcknowledgement: { required: false, acknowledged: false },
      version: 1,
      updatedAt: "2026-11-26T10:00:00.000Z",
    });
    const onOpen = vi.fn();
    render(
      <ThreadSubagentsContext
        value={
          {
            status: "ready",
            entries: [
              entry("22222222-2222-4222-8222-222222222221", "Find the flaky test", "running"),
              entry("22222222-2222-4222-8222-222222222222", "Read the changelog", "completed"),
            ],
            observations: [],
          } as never
        }
      >
        <ThreadSubagentOpenContext value={onOpen}>
          <ThreadInfo>
            <p>Other rows</p>
          </ThreadInfo>
        </ThreadSubagentOpenContext>
      </ThreadSubagentsContext>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Thread info" }));
    expect(screen.getByText("1 working")).toBeVisible();
    expect(screen.getByText("Previous")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /^Open Read the changelog/ }));
    expect(onOpen).toHaveBeenCalledWith("22222222-2222-4222-8222-222222222222");
  });
});
