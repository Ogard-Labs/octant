import type { MovedThreadReference } from "@octant/contracts";
import type { ThreadMoveRequestClient } from "@octant/client-runtime/thread-move-request-client";
import {
  decodeThreadMoveRequestsRead,
  type ThreadMoveRequestCommand,
  type ThreadMoveRequestsRead,
} from "@octant/contracts/thread-move-requests";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ThreadMoveRequestCards } from "./ThreadMoveRequestCards";

const THREAD: MovedThreadReference = {
  mode: "work",
  threadId: "77777777-7777-4777-8777-777777777777",
};
const REQUEST = "66666666-6666-4666-8666-666666666666";
const OFFICE = "11111111-1111-4111-8111-111111111111";
const PROJECT = "22222222-2222-4222-8222-222222222222";

function fakeClient(initial: unknown) {
  let read: ThreadMoveRequestsRead = decodeThreadMoveRequestsRead(initial);
  const answered: ThreadMoveRequestCommand[] = [];
  const client: ThreadMoveRequestClient = {
    read: async () => read,
    answer: async (command) => {
      answered.push(command);
      read = decodeThreadMoveRequestsRead({ status: "read", requests: [] });
      return command.kind === "adopt"
        ? { status: "adopted" }
        : command.kind === "dismiss-continuation"
          ? { status: "dismissed" }
          : command.kind === "link-answer"
            ? { status: "answered" }
            : command.kind === "decline"
              ? { status: "declined" }
              : { status: "waiting-for-turn" };
    },
  };
  return { client, answered };
}

const request = (fields: Record<string, unknown> = {}) => ({
  requestId: REQUEST,
  thread: THREAD,
  memberId: OFFICE,
  memberName: "Office iMac",
  projectId: PROJECT,
  projectName: "Migrations",
  continuation: "Run the migration tests on the iMac.",
  requestedAt: "2026-12-09T10:00:00.000Z",
  ...fields,
});

describe("a thread's move cards", () => {
  it("shows the agent's request with what it continues with, and moves it only when the person accepts", async () => {
    const { client, answered } = fakeClient({ status: "read", requests: [request()] });
    render(<ThreadMoveRequestCards client={client} serverUrl="" thread={THREAD} />);

    expect(await screen.findByText("Move this thread to Migrations on Office iMac?")).toBeTruthy();
    expect(screen.getByText("Run the migration tests on the iMac.")).toBeTruthy();
    expect(answered).toEqual([]);

    await userEvent.click(screen.getByRole("button", { name: "Move" }));
    expect(answered).toEqual([{ kind: "accept", thread: THREAD, requestId: REQUEST }]);
    await waitFor(() =>
      expect(screen.queryByText("Move this thread to Migrations on Office iMac?")).toBeNull(),
    );
  });

  it("names the Project by its id when that computer gave no name", async () => {
    const { client } = fakeClient({
      status: "read",
      requests: [request({ projectName: undefined })],
    });
    render(<ThreadMoveRequestCards client={client} serverUrl="" thread={THREAD} />);
    expect(await screen.findByText(`Move this thread to ${PROJECT} on Office iMac?`)).toBeTruthy();
  });

  it("keeps the thread here on Keep here, and offers no Move when the agent named no Project", async () => {
    const { client, answered } = fakeClient({
      status: "read",
      requests: [request({ projectId: undefined, projectName: undefined })],
    });
    render(<ThreadMoveRequestCards client={client} serverUrl="" thread={THREAD} />);

    await screen.findByText("Move this thread to Office iMac?");
    expect(screen.queryByRole("button", { name: "Move" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Keep here" }));
    expect(answered).toEqual([{ kind: "decline", thread: THREAD, requestId: REQUEST }]);
  });

  it("says which computer a limited thread works for and at what level, and lets the person make it theirs", async () => {
    const { client, answered } = fakeClient({
      status: "read",
      requests: [],
      limited: { memberName: "Laptop", level: "ask-first" },
    });
    render(<ThreadMoveRequestCards client={client} serverUrl="" thread={THREAD} />);

    expect(await screen.findByText("This thread moved here from Laptop.")).toBeTruthy();
    expect(screen.getByText(/at Ask first at most/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Make it mine" }));
    expect(answered).toEqual([{ kind: "adopt", thread: THREAD }]);
  });

  it("keeps the agent's note from the computer it moved from while its turn waits, and after this computer refused it", async () => {
    const waiting = fakeClient({
      status: "read",
      requests: [],
      continuation: { memberName: "Laptop", status: "waiting", text: "Run the migration tests." },
    });
    const { unmount } = render(
      <ThreadMoveRequestCards client={waiting.client} serverUrl="" thread={THREAD} />,
    );
    expect(
      await screen.findByText("The agent's next step from Laptop waits for this thread."),
    ).toBeTruthy();
    expect(screen.getByText("Run the migration tests.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
    unmount();

    const refused = fakeClient({
      status: "read",
      requests: [],
      continuation: { memberName: "Laptop", status: "refused", text: "Run the migration tests." },
    });
    render(<ThreadMoveRequestCards client={refused.client} serverUrl="" thread={THREAD} />);
    expect(
      await screen.findByText("This computer did not start the agent's next step from Laptop."),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(refused.answered).toEqual([{ kind: "dismiss-continuation", thread: THREAD }]);
  });

  it("asks the person to link a computer in Settings, then to say which computer they linked, or to decline", async () => {
    const link = {
      requestId: "88888888-8888-4888-8888-888888888888",
      name: "the build box",
      reason: "Its tests need Linux.",
      address: "100.64.0.9",
      level: "auto",
      joined: [],
      requestedAt: "2026-12-09T10:00:00.000Z",
    };
    const waiting = fakeClient({ status: "read", requests: [], link });
    const { unmount } = render(
      <ThreadMoveRequestCards client={waiting.client} serverUrl="" thread={THREAD} />,
    );
    expect(await screen.findByText("The agent asks you to link the build box.")).toBeTruthy();
    expect(screen.getByText("Its tests need Linux.")).toBeTruthy();
    expect(
      screen.getByText(
        "Link it with a hub join code in Settings › Remote access, then come back to say which computer it was. The agent says it is at 100.64.0.9. It suggests Auto.",
      ),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Decline" }));
    expect(waiting.answered).toEqual([
      { kind: "link-answer", thread: THREAD, requestId: link.requestId, answer: "declined" },
    ]);
    unmount();

    const joined = fakeClient({
      status: "read",
      requests: [],
      link: { ...link, joined: [{ memberId: OFFICE, name: "Build box" }] },
    });
    render(<ThreadMoveRequestCards client={joined.client} serverUrl="" thread={THREAD} />);
    await userEvent.click(await screen.findByRole("button", { name: "Linked Build box" }));
    expect(joined.answered).toEqual([
      {
        kind: "link-answer",
        thread: THREAD,
        requestId: link.requestId,
        answer: "linked",
        memberId: OFFICE,
      },
    ]);
  });

  it("lets the person pick any of the computers that joined, not only the first three", async () => {
    const fourth = "44444444-4444-4444-8444-444444444444";
    const requestId = "88888888-8888-4888-8888-888888888888";
    const { client, answered } = fakeClient({
      status: "read",
      requests: [],
      link: {
        requestId,
        name: "the build box",
        reason: "Its tests need Linux.",
        requestedAt: "2026-12-09T10:00:00.000Z",
        joined: [
          { memberId: OFFICE, name: "Build box 1" },
          { memberId: "11111111-1111-4111-8111-111111111112", name: "Build box 2" },
          { memberId: "11111111-1111-4111-8111-111111111113", name: "Build box 3" },
          { memberId: fourth, name: "Build box 4" },
        ],
      },
    });
    render(<ThreadMoveRequestCards client={client} serverUrl="" thread={THREAD} />);
    await userEvent.click(await screen.findByRole("button", { name: "Linked Build box 4" }));
    expect(answered).toEqual([
      {
        kind: "link-answer",
        thread: THREAD,
        requestId,
        answer: "linked",
        memberId: fourth,
      },
    ]);
  });

  it("shows nothing when nothing waits", async () => {
    const { client } = fakeClient({ status: "read", requests: [] });
    const { container } = render(
      <ThreadMoveRequestCards client={client} serverUrl="" thread={THREAD} />,
    );
    await waitFor(() => expect(container.childElementCount).toBe(0));
  });
});
