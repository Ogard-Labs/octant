import type { ActiveWorkAnswer } from "@octant/client-runtime/active-work-client";
import { decodeActiveWorkRow, type ActiveWorkRow } from "@octant/contracts/active-work";
import { decodeNavigatorFollowedThread, type NavigatorFollowedThread } from "@octant/contracts";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NavigatorFollowing, type NavigatorFollowingClients } from "./NavigatorFollowing";

afterEach(cleanup);

const upload = decodeNavigatorFollowedThread({
  mode: "code",
  threadId: "dd000000-0000-4000-8000-000000000001",
  title: "Flaky upload test",
  act: "started",
  actedAt: "2026-12-01T10:00:00.000Z",
});
const incidents = decodeNavigatorFollowedThread({
  mode: "work",
  threadId: "dd000000-0000-4000-8000-000000000002",
  title: "Upload incidents",
  act: "messaged",
  actedAt: "2026-12-01T10:01:00.000Z",
});

function row(
  thread: NavigatorFollowedThread,
  status: "in-progress" | "waiting",
  reason: ActiveWorkRow["board"]["reason"] = status === "in-progress"
    ? "executing"
    : "awaiting-input",
): ActiveWorkRow {
  return decodeActiveWorkRow({
    kind: "thread",
    mode: thread.mode,
    threadId: thread.threadId,
    title: thread.title,
    board: { status, reason },
    pullRequests: [],
    issues: [],
    updatedAt: "2026-12-01T10:02:00.000Z",
  });
}

function clients(
  threads: ReadonlyArray<NavigatorFollowedThread>,
  rows: ReadonlyArray<ActiveWorkRow>,
) {
  return {
    client: {
      listFollowed: vi.fn(async () => threads),
      clearFollowed: vi.fn(async () => []),
    },
    activeWork: {
      read: vi.fn(
        async (): Promise<ActiveWorkAnswer> => ({
          status: "answered",
          work: { rows, truncated: false },
        }),
      ),
    },
    openThread: vi.fn(),
  } satisfies NavigatorFollowingClients;
}

function following(lent: NavigatorFollowingClients, onReport = vi.fn(async () => true)) {
  render(
    <NavigatorFollowing
      className="prompt"
      following={lent}
      onReport={onReport}
      turnActive={false}
    />,
  );
  return onReport;
}

describe("Navigator's Following list", () => {
  it("shows each followed thread with how it is doing, and opens one on a press", async () => {
    const lent = clients([incidents, upload], [row(upload, "in-progress")]);
    following(lent);

    const finished = await screen.findByRole("button", { name: /Upload incidents/ });
    expect(finished).toHaveTextContent("Finished");
    expect(screen.getByRole("button", { name: /Flaky upload test/ })).toHaveTextContent("Working");

    await userEvent.click(finished);

    expect(lent.openThread).toHaveBeenCalledWith({
      mode: "work",
      threadId: incidents.threadId,
    });
  });

  it("asks Navigator for the report as the person's turn once a thread has stopped", async () => {
    const onReport = following(clients([incidents, upload], [row(upload, "in-progress")]));

    const report = await screen.findByRole("button", { name: "Report back" });
    await waitFor(() => expect(report).toBeEnabled());
    await userEvent.click(report);

    expect(onReport).toHaveBeenCalledWith(
      'Report on the threads you started or messaged: "Upload incidents", "Flaky upload test".',
    );
  });

  it("offers no report while every followed thread is still working", async () => {
    const lent = clients([upload], [row(upload, "in-progress")]);
    following(lent);

    expect(await screen.findByRole("button", { name: /Flaky upload test/ })).toHaveTextContent(
      "Working",
    );
    expect(screen.getByRole("button", { name: "Report back" })).toBeDisabled();
  });

  it("says a thread that was cut off is Paused, as the Board does, and lets a report be asked", async () => {
    following(clients([upload], [row(upload, "waiting", "interrupted")]));

    const cutOff = await screen.findByRole("button", { name: /Flaky upload test/ });
    await waitFor(() => expect(cutOff).toHaveTextContent("Paused"));
    expect(screen.queryByText("Finished")).toBeNull();
    expect(screen.getByRole("button", { name: "Report back" })).toBeEnabled();
  });

  it("claims no state before this computer's work has been read", async () => {
    const lent = clients([upload], []);
    lent.activeWork.read.mockResolvedValue({ status: "unreachable" });
    following(lent);

    expect(await screen.findByRole("button", { name: /Flaky upload test/ })).toHaveTextContent(
      "Checking…",
    );
    expect(screen.getByRole("button", { name: "Report back" })).toBeDisabled();
  });

  it("claims no state for a thread a cut-off reading of this computer's work leaves out", async () => {
    const lent = clients([upload], []);
    lent.activeWork.read.mockResolvedValue({
      status: "answered",
      work: { rows: [], truncated: true },
    });
    following(lent);

    expect(await screen.findByRole("button", { name: /Flaky upload test/ })).toHaveTextContent(
      "Checking…",
    );
    expect(screen.getByRole("button", { name: "Report back" })).toBeDisabled();
  });

  it("forgets the list on Clear", async () => {
    const lent = clients([upload], []);
    following(lent);

    await userEvent.click(await screen.findByRole("button", { name: "Clear" }));

    expect(lent.client.clearFollowed).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Clear" })).toBeNull());
    expect(screen.queryByText("Flaky upload test")).toBeNull();
  });
});
