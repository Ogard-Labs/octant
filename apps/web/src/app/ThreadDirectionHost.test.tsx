// @vitest-environment jsdom
import type { ThreadId } from "@octant/contracts/thread-id";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThreadDirectionHost } from "./ThreadDirectionHost";

afterEach(cleanup);

const id = (last: string) => `40000000-0000-4000-8000-0000000000${last}` as ThreadId;
const row = (last: string, title: string, extra: object = {}) => ({
  id: id(last),
  title,
  projectId: "octant",
  lifecycle: "active",
  version: 1,
  ...extra,
});

function setup(
  threads: ReadonlyArray<object>,
  threadIds: ReadonlyArray<ThreadId>,
  drop?: ThreadId,
) {
  const previewThreadDirection = vi.fn(async () => ({
    status: "refused" as const,
    message: "Not now.",
  }));
  const onClose = vi.fn();
  render(
    <ThreadDirectionHost
      controller={{ bootstrap: { threads } as never, previewThreadDirection }}
      onClose={onClose}
      onCoordinate={vi.fn()}
      projects={[{ id: "octant", name: "Octant" }] as never}
      request={{ threadIds, ...(drop === undefined ? {} : { coordinatorId: drop }) }}
    />,
  );
  return { onClose, previewThreadDirection };
}

describe("the Coordinate review of this computer's threads", () => {
  it("asks the host about the coordinator the thread was dropped on, and no other Project's", async () => {
    const { previewThreadDirection } = setup(
      [
        row("01", "Login"),
        row("c1", "Backlog", { coordinator: true }),
        row("c2", "Release train", { coordinator: true }),
        row("c3", "Site lead", { coordinator: true, projectId: "site" }),
      ],
      [id("01")],
      id("c2"),
    );
    await waitFor(() =>
      expect(previewThreadDirection).toHaveBeenCalledExactlyOnceWith(id("c2"), [id("01")]),
    );
    expect(screen.getByRole("dialog")).toHaveTextContent("Login");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("Site lead");
  });

  it("asks for a smaller selection before it asks the host", async () => {
    const threads = Array.from({ length: 51 }, (_, index) => row(String(10 + index), "Thread"));
    const { previewThreadDirection } = setup(
      [...threads, row("c1", "Backlog", { coordinator: true })],
      threads.map((thread) => thread.id),
    );
    expect(await screen.findByText(/Select at most 50 threads at a time\./)).toBeVisible();
    expect(previewThreadDirection).not.toHaveBeenCalled();
  });

  it("stays and says so when no coordinator is left to choose", async () => {
    const { onClose } = setup([row("01", "Login")], [id("01")]);
    expect(await screen.findByText(/No coordinator is left that can take/)).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
  });
});
