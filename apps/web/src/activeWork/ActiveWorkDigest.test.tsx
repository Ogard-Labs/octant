import type { ActiveWorkAnswer, ActiveWorkClient } from "@octant/client-runtime/active-work-client";
import { decodeActiveWorkRow, type ActiveWorkRow } from "@octant/contracts/active-work";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ActiveWorkDigest } from "./ActiveWorkDigest";
import type { ActiveWorkHost } from "./useActiveWork";

const id = (tail: string) => `00000000-0000-4000-8000-0000000000${tail}`;

function row(overrides: Partial<Record<keyof ActiveWorkRow, unknown>>): ActiveWorkRow {
  return decodeActiveWorkRow({
    kind: "thread",
    mode: "code",
    threadId: id("21"),
    title: "Fix the parser",
    board: { status: "ready", reason: "idle-unmet-delivery" },
    pullRequests: [],
    issues: [],
    updatedAt: "2026-11-25T10:00:00.000Z",
    ...overrides,
  });
}

function host(rows: ReadonlyArray<ActiveWorkRow>): ActiveWorkHost {
  const answer: ActiveWorkAnswer = { status: "answered", work: { rows, truncated: false } };
  const client = { read: vi.fn(async () => answer) } satisfies ActiveWorkClient;
  return { hostId: "studio", name: "studio", reach: "ready", revision: 0, client };
}

describe("the active-work digest", () => {
  it("counts what needs the person and what works, lists the asking threads, and opens one", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const onShowAll = vi.fn();
    const waiting = row({
      threadId: id("31"),
      title: "Release notes",
      board: { status: "waiting", reason: "decision-pending" },
    });
    render(
      <ActiveWorkDigest
        canOpen={() => true}
        hosts={[
          host([
            waiting,
            row({
              threadId: id("32"),
              title: "Index rebuild",
              board: { status: "in-progress", reason: "executing" },
            }),
            row({ threadId: id("33"), title: "Idle draft" }),
          ]),
        ]}
        onOpen={onOpen}
        onShowAll={onShowAll}
      />,
    );

    const digest = await screen.findByRole("region", { name: "Active work" });
    expect(within(digest).getByRole("heading")).toHaveTextContent("1 needs you · 1 working");
    // Only what asks something takes a row; the rest is a count and the overview.
    expect(within(digest).queryByText("Index rebuild")).not.toBeInTheDocument();
    expect(within(digest).queryByText("Idle draft")).not.toBeInTheDocument();

    await user.click(within(digest).getByRole("button", { name: /Release notes/ }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ hostId: "studio" }), waiting);

    await user.click(within(digest).getByRole("button", { name: "Show all" }));
    expect(onShowAll).toHaveBeenCalledOnce();
  });

  it("counts a finished thread the Inbox lists as waiting under Needs you", async () => {
    const asked = row({
      threadId: id("35"),
      title: "Build times",
      board: { status: "waiting", reason: "delivery-waiting" },
    });
    render(
      <ActiveWorkDigest
        inbox={{ waiting: [{ source: "code", threadId: id("35"), asks: "Which one?" }] }}
        canOpen={() => true}
        hosts={[
          {
            ...host([asked, row({ ...asked, threadId: id("36"), title: "Plain answer" })]),
            hostId: String(LOCAL_HOST_ID),
          },
        ]}
        onOpen={vi.fn()}
        whole
      />,
    );

    const needsYou = await screen.findByRole("region", { name: "Needs you (1)" });
    expect(within(needsYou).getByText("Build times")).toBeVisible();
    expect(within(needsYou).getByText("Which one?")).toBeVisible();
    const finished = screen.getByRole("region", { name: "Finished (1)" });
    expect(within(finished).getByText("Plain answer")).toBeVisible();
  });

  it("says how many rows a group leaves to the Agents page, and opens it", async () => {
    const user = userEvent.setup();
    const onShowAll = vi.fn();
    const rows = ["51", "52", "53", "54", "55"].map((tail) =>
      row({
        threadId: id(tail),
        title: `Ask ${tail}`,
        board: { status: "waiting", reason: "decision-pending" },
      }),
    );
    render(
      <ActiveWorkDigest
        canOpen={() => true}
        hosts={[host(rows)]}
        onOpen={vi.fn()}
        onShowAll={onShowAll}
        whole
      />,
    );

    const needsYou = await screen.findByRole("region", { name: "Needs you (5)" });
    expect(within(needsYou).getAllByRole("listitem")).toHaveLength(4);
    await user.click(within(needsYou).getByRole("button", { name: "1 more in Agents" }));
    expect(onShowAll).toHaveBeenCalledOnce();
  });

  it("offers to pin an asking row only where the surface says the desk can hold it", async () => {
    const user = userEvent.setup();
    const onPin = vi.fn();
    const pinnable = row({
      threadId: id("41"),
      title: "Release notes",
      board: { status: "waiting", reason: "decision-pending" },
    });
    const elsewhere = row({
      threadId: id("42"),
      title: "Docs review",
      board: { status: "waiting", reason: "decision-pending" },
    });
    render(
      <ActiveWorkDigest
        canOpen={() => true}
        canPin={(_host, candidate) => candidate.threadId === pinnable.threadId}
        hosts={[host([pinnable, elsewhere])]}
        isPinned={(_host, candidate) => candidate.threadId === elsewhere.threadId}
        onOpen={() => undefined}
        onPin={onPin}
      />,
    );

    const digest = await screen.findByRole("region", { name: "Active work" });
    expect(
      within(digest).queryByRole("button", { name: "Pin Docs review to the desk" }),
    ).not.toBeInTheDocument();
    // The thread the desk already shows says so.
    expect(within(digest).getAllByText("On desk")).toHaveLength(1);
    expect(within(digest).getByText("Docs review")).toHaveClass("active-work__title");
    await user.click(within(digest).getByRole("button", { name: "Pin Release notes to the desk" }));
    expect(onPin).toHaveBeenCalledWith(expect.objectContaining({ hostId: "studio" }), pinnable);
  });

  it("says nothing when nothing asks and nothing works", async () => {
    const quiet = host([row({ title: "Idle draft" })]);
    render(<ActiveWorkDigest canOpen={() => true} hosts={[quiet]} onOpen={() => undefined} />);

    await vi.waitFor(() => expect(quiet.client?.read).toHaveBeenCalled());
    expect(screen.queryByRole("region", { name: "Active work" })).not.toBeInTheDocument();
  });
});
