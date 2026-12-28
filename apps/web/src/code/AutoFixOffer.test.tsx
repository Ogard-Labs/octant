import { CheckoutThreadClientFailure } from "@octant/client-runtime/checkout-thread-client";
import {
  CODE_PROJECT_PULL_REQUEST_AUTO_FIX_MAX_ATTEMPTS,
  decodeThreadId,
  decodeProjectId,
} from "@octant/contracts";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AutoFixOffer, type AutoFixOfferClient } from "./AutoFixOffer";

const target = {
  projectId: decodeProjectId("00000000-0000-4000-8000-000000000901"),
  repositoryOwner: "acme",
  repositoryName: "app",
  number: 9,
};
const threadId = decodeThreadId("40000000-0000-4000-8000-0000000000a1");
const start = () => screen.findByRole("button", { name: "Start Auto-fix for acme/app#9" });

function setup() {
  const client = {
    queryProjectPullRequestSwitches: vi
      .fn()
      .mockResolvedValue({ autoFix: { status: "off" }, autoFixAttempts: 2 }),
    setProjectPullRequestAutoFix: vi.fn().mockResolvedValue({ status: "applied" }),
  } satisfies AutoFixOfferClient;
  return {
    client,
    target,
    threadId,
    mayStartAutoFix: true,
    onAnswered: vi.fn().mockResolvedValue(true),
  };
}

describe("AutoFixOffer", () => {
  it("starts Auto-fix with one request for this pull request and thread, then answers the offer", async () => {
    const props = setup();
    const { rerender } = render(<AutoFixOffer {...props} />, { reactStrictMode: true });
    rerender(<AutoFixOffer {...props} target={{ ...target }} />);
    await userEvent.dblClick(await start());
    expect(props.client.queryProjectPullRequestSwitches).toHaveBeenCalledExactlyOnceWith(target);
    expect(props.client.setProjectPullRequestAutoFix).toHaveBeenCalledExactlyOnceWith({
      kind: "enable",
      target,
      threadId,
    });
    expect(props.onAnswered).toHaveBeenCalledOnce();
    expect(await screen.findByRole("status")).toHaveTextContent("Auto-fix is on for acme/app#9.");
  });

  it("retains the success receipt if acknowledging the offer fails", async () => {
    const props = setup();
    props.onAnswered.mockRejectedValue(new Error("Offline"));
    render(<AutoFixOffer {...props} />);
    await userEvent.click(await start());
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Auto-fix is on for acme/app#9. Octant could not dismiss the offer.",
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("Not now answers the offer without changing any switch", async () => {
    const props = setup();
    render(<AutoFixOffer {...props} />);
    await userEvent.click(await screen.findByRole("button", { name: "Not now for acme/app#9" }));
    expect(props.onAnswered).toHaveBeenCalledOnce();
    expect(props.client.setProjectPullRequestAutoFix).not.toHaveBeenCalled();
  });

  it("allows Space and ignores Enter on the focused start button", async () => {
    const props = setup();
    const user = userEvent.setup();
    render(<AutoFixOffer {...props} />);
    (await start()).focus();
    expect(screen.getByText(/at most 2 times/)).toBeVisible();
    await user.keyboard("{Enter}");
    expect(props.client.setProjectPullRequestAutoFix).not.toHaveBeenCalled();
    await user.keyboard(" ");
    expect(props.client.setProjectPullRequestAutoFix).toHaveBeenCalledOnce();
  });

  it("explains a refused or unauthorized start and keeps the offer", async () => {
    const props = setup();
    props.client.setProjectPullRequestAutoFix
      .mockResolvedValueOnce({ status: "refused", reason: "thread-not-linked" })
      .mockRejectedValueOnce(
        new CheckoutThreadClientFailure({ category: "unauthorized", message: "Forbidden." }, 403),
      );
    render(<AutoFixOffer {...props} />);
    await userEvent.click(await start());
    expect(await screen.findByRole("status")).toHaveTextContent("the thread is not linked");
    await userEvent.click(await start());
    expect(screen.getByRole("status")).toHaveTextContent(
      "Auto-fix can be started only from this computer's Octant window or a device you paired at Full.",
    );
    expect(props.onAnswered).not.toHaveBeenCalled();
    expect(await start()).toBeEnabled();
  });

  it("shows the default cap and still offers a choice after a failed read", async () => {
    const props = setup();
    props.client.queryProjectPullRequestSwitches.mockRejectedValueOnce(new Error("Offline"));
    render(<AutoFixOffer {...props} />);
    expect(await start()).toBeEnabled();
    expect(
      screen.getByText(
        new RegExp("at most " + CODE_PROJECT_PULL_REQUEST_AUTO_FIX_MAX_ATTEMPTS + " times"),
      ),
    ).toBeVisible();
  });

  it("shows Auto-fix as on without buttons when it is already on", async () => {
    const props = setup();
    props.client.queryProjectPullRequestSwitches.mockResolvedValueOnce({
      autoFix: { status: "on" },
    });
    render(<AutoFixOffer {...props} />);
    expect(await screen.findByRole("status")).toHaveTextContent("Auto-fix is on for #9.");
    expect(screen.queryByRole("button")).toBeNull();
    expect(props.onAnswered).not.toHaveBeenCalled();
  });

  it("shows no buttons where this client cannot start Auto-fix", async () => {
    render(<AutoFixOffer {...setup()} mayStartAutoFix={false} />);
    expect(await screen.findByText(/at most 2 times/)).toBeVisible();
    expect(screen.getByText(/Start it from this computer's Octant window/)).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
