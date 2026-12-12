import type { MovedThreadReference } from "@octant/contracts";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ThreadMoveComputerCard } from "./ThreadMoveComputerCard";

const THREAD: MovedThreadReference = {
  mode: "code",
  threadId: "77777777-7777-4777-8777-777777777777",
};

describe("Computer card in Environment", () => {
  it("shows this computer's name with the badge and offers read-only Share with visitor", async () => {
    const hubRequest = vi.fn(async () => ({
      status: 200,
      body: { visitors: { spoke: { links: [], published: true } } },
    }));
    render(
      <ThreadMoveComputerCard
        hostName="Mac Studio"
        hubRequest={hubRequest}
        isThisComputer
        thread={THREAD}
        threadTitle="Fix the login page"
      />,
    );

    expect(screen.getByText("Mac Studio")).toBeTruthy();
    expect(screen.getByText("This computer")).toBeTruthy();
    const shareButton = screen.getByRole("button", { name: "Share with visitor…" });
    await userEvent.click(shareButton);
    expect(await screen.findByRole("heading", { name: "Share with visitor" })).toBeTruthy();
  });

  it("shows only the computer name without Share with visitor for a thread on another computer", () => {
    const hubRequest = vi.fn(async () => ({ status: 200, body: {} }));
    render(
      <ThreadMoveComputerCard
        hostName="Office iMac"
        hubRequest={hubRequest}
        isThisComputer={false}
        thread={THREAD}
        threadTitle="Fix the login page"
      />,
    );

    expect(screen.getAllByText("Office iMac")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Share with visitor…" })).toBeNull();
  });

  it("does not duplicate the This computer label when the host name is already This computer", () => {
    render(
      <ThreadMoveComputerCard
        hostName="This computer"
        isThisComputer
        thread={THREAD}
        threadTitle="Fix the login page"
      />,
    );

    expect(screen.getAllByText("This computer")).toHaveLength(1);
    expect(screen.getByRole("group", { name: "Computer" })).toBeVisible();
    expect(screen.queryByText("Computer")).toBeNull();
  });
});
