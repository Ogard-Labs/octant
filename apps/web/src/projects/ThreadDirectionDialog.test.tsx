// @vitest-environment jsdom
import type { ThreadId } from "@octant/contracts/thread-id";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ThreadDirectionPreview,
  ThreadsDirectedRefusal,
} from "../checkout/useCheckoutThreadController";
import { ThreadDirectionDialog } from "./ThreadDirectionDialog";

afterEach(cleanup);

const [ONE, TWO] = ["one", "two"] as unknown as readonly [ThreadId, ThreadId];
const THREADS = [
  { id: ONE, title: "Login" },
  { id: TWO, title: "Docs" },
];
const DESTINATIONS = [
  { id: "lead", label: "Release train" },
  { id: "talk", label: "Project conversation" },
];
const ready = (wake: "available" | "switched-off" = "available"): ThreadDirectionPreview => ({
  status: "ready",
  version: 7 as never,
  wake,
  threads: [
    { status: "eligible", threadId: ONE, version: 5 as never, state: "waiting-for-person" },
    { status: "refused", threadId: TWO, reason: "directed" },
  ],
});

function setup(input: Partial<Parameters<typeof ThreadDirectionDialog>[0]> = {}) {
  const props = {
    threads: THREADS,
    destinations: DESTINATIONS,
    preview: vi.fn(async () => ready()),
    onCoordinate: vi.fn(async (): Promise<ThreadsDirectedRefusal | undefined> => undefined),
    onClose: vi.fn(),
    ...input,
  };
  const view = render(<ThreadDirectionDialog {...props} />);
  return {
    ...props,
    relist: (next: object) => view.rerender(<ThreadDirectionDialog {...props} {...next} />),
  };
}
const confirm = () => screen.getByRole("button", { name: "Coordinate" });
const wake = () => screen.getByRole("checkbox", { name: /Wake automatically/ });

describe("the Coordinate review", () => {
  it("shows the coordinator, each thread as the host sees it and what follows, and changes nothing yet", async () => {
    const { onCoordinate, preview } = setup({ destination: "talk" });
    expect(confirm()).toBeDisabled();
    expect(await screen.findByText("Waiting for you. Its question stays with it.")).toBeVisible();
    expect(preview).toHaveBeenCalledExactlyOnceWith("talk");
    expect(screen.getByRole("combobox", { name: "Coordinator" })).toHaveTextContent(
      "Project conversation",
    );
    const list = within(screen.getByRole("list", { name: "Threads" }));
    expect(list.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "LoginWaiting for you. Its question stays with it.",
      "DocsStays as it is. A coordinator directs it already.",
    ]);
    expect(screen.getByText(/Approvals stay with you/)).toBeVisible();
    expect(wake()).not.toBeChecked();
    expect(onCoordinate).not.toHaveBeenCalled();
  });

  it("coordinates only the eligible threads, at the versions reviewed and without waking", async () => {
    const user = userEvent.setup();
    const { onClose, onCoordinate } = setup();
    await waitFor(() => expect(confirm()).toBeEnabled());
    await user.click(confirm());
    expect(onCoordinate).toHaveBeenCalledExactlyOnceWith({
      coordinatorId: "lead",
      version: 7,
      threads: [{ threadId: ONE, expectedVersion: 5 }],
      wake: false,
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("sends the wake choice only when the person made it", async () => {
    const user = userEvent.setup();
    const { onCoordinate } = setup();
    await waitFor(() => expect(wake()).toBeEnabled());
    await user.click(wake());
    await user.click(confirm());
    expect(onCoordinate).toHaveBeenCalledWith(expect.objectContaining({ wake: true }));
  });

  it("cannot let threads wake a coordinator whose own switch is off", async () => {
    setup({ preview: async () => ready("switched-off") });
    expect(
      await screen.findByText(/Turn on Wake when a message arrives for this coordinator first/),
    ).toBeVisible();
    expect(wake()).toBeDisabled();
  });

  it("drops the wake choice for a coordinator that does not allow it", async () => {
    const user = userEvent.setup();
    const { onCoordinate } = setup({
      preview: async (of) => ready(of === "talk" ? "switched-off" : "available"),
    });
    await waitFor(() => expect(wake()).toBeEnabled());
    await user.click(wake());
    await user.click(screen.getByRole("combobox", { name: "Coordinator" }));
    await user.click(await screen.findByRole("option", { name: "Project conversation" }));
    await waitFor(() => expect(confirm()).toBeEnabled());
    await user.click(confirm());
    expect(onCoordinate).toHaveBeenCalledWith(
      expect.objectContaining({ coordinatorId: "talk", wake: false }),
    );
  });

  it("reviews again after a refusal, with the reason and the thread it was for on screen", async () => {
    const user = userEvent.setup();
    const { onClose, preview } = setup({
      onCoordinate: async () => ({
        message: "One of these threads changed. Review them again.",
        threadIds: [ONE],
      }),
    });
    await waitFor(() => expect(confirm()).toBeEnabled());
    await user.click(confirm());
    expect(await screen.findByText(/One of these threads changed/)).toBeVisible();
    await waitFor(() => expect(preview).toHaveBeenCalledTimes(2));
    expect(
      await screen.findByText(/^Changed since you reviewed it\. Waiting for you/),
    ).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("asks again when the computer did not answer", async () => {
    const user = userEvent.setup();
    const preview = vi.fn(async () => ready()).mockRejectedValueOnce(new Error("offline"));
    setup({ preview });
    await user.click(await screen.findByRole("button", { name: "Check again" }));
    await waitFor(() => expect(confirm()).toBeEnabled());
  });

  it("reads no answer for a coordinator the person has moved on from", async () => {
    const answers = new Map<string, (answer: ThreadDirectionPreview) => void>();
    const user = userEvent.setup();
    setup({
      preview: (of) => new Promise((resolve) => answers.set(of, resolve)),
    });
    await user.click(screen.getByRole("combobox", { name: "Coordinator" }));
    await user.click(await screen.findByRole("option", { name: "Project conversation" }));
    await act(async () => answers.get("lead")?.(ready()));
    expect(confirm()).toBeDisabled();
    await act(async () => answers.get("talk")?.(ready()));
    expect(confirm()).toBeEnabled();
  });

  it("does not swap a coordinator that left for another one", async () => {
    const { relist } = setup({ destination: "talk" });
    await waitFor(() => expect(confirm()).toBeEnabled());
    relist({ destinations: DESTINATIONS.slice(0, 1) });
    expect(await screen.findByText(/takes on no threads now/)).toBeVisible();
    expect(confirm()).toBeDisabled();
    const list = screen.getByRole("list", { name: "Threads" });
    expect(list).toHaveAttribute("aria-busy", "false");
    expect(list).not.toHaveTextContent("Checking…");
  });

  it("stays until the host answers a save, whatever is pressed and whoever leaves the list", async () => {
    const user = userEvent.setup();
    let answer: (refusal: ThreadsDirectedRefusal) => void = () => undefined;
    const { onClose, relist } = setup({
      onCoordinate: () => new Promise((resolve) => (answer = resolve)),
    });
    await waitFor(() => expect(confirm()).toBeEnabled());
    await user.click(confirm());
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await user.keyboard("{Escape}");
    relist({ destinations: DESTINATIONS.slice(1) });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => answer({ message: "This coordinator changed." }));
    expect(screen.getByText(/This coordinator changed/)).toBeVisible();
    await waitFor(() => expect(confirm()).toBeEnabled());
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });
});
