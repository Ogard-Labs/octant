import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { HubAdministrationOperation } from "../shell/hostBridge";
import VisitorShareDialog from "./VisitorShareDialog";

const NOW = Date.parse("2026-11-27T10:00:00.000Z");
const LINK = "L".repeat(22);
const OTHER_LINK = "M".repeat(22);

type Answer = { readonly status: number; readonly body: unknown };
type Answers = Partial<
  Record<HubAdministrationOperation, Answer | (() => Answer | Promise<Answer>)>
>;

function statusWith(spoke: Record<string, unknown>) {
  return {
    status: 200,
    body: {
      hub: { enabled: false },
      visitors: { hub: { enabled: false, grants: 0, streams: 0 }, spoke },
    },
  };
}

const shared = {
  links: [
    {
      linkId: LINK,
      mode: "code",
      threadId: "thread-1",
      scope: "read",
      expiresAt: NOW + 3_600_000,
      opened: true,
    },
    {
      linkId: OTHER_LINK,
      mode: "chat",
      threadId: "thread-2",
      scope: "read",
      expiresAt: NOW + 3_600_000,
      opened: false,
    },
  ],
  published: true,
};

function renderDialog(answers: Answers) {
  const calls: Array<{ operation: HubAdministrationOperation; body: unknown }> = [];
  const request = vi.fn(async (operation: HubAdministrationOperation, sent?: unknown) => {
    calls.push({ operation, body: sent });
    const answer = answers[operation];
    return (typeof answer === "function" ? answer() : answer) ?? { status: 200, body: {} };
  });
  const onClose = vi.fn();
  const view = render(
    <VisitorShareDialog
      mode="code"
      now={() => NOW}
      onClose={onClose}
      request={request}
      threadId="thread-1"
      title="Fix the login page"
    />,
  );
  return { calls, onClose, unmount: view.unmount };
}

describe("VisitorShareDialog", () => {
  it("makes a read-only link for this thread with the chosen expiry, and shows it once", async () => {
    const user = userEvent.setup();
    const { calls } = renderDialog({
      "visitor-list": statusWith({ links: [], published: true }),
      "visitor-share": {
        status: 200,
        body: {
          status: "shared",
          linkId: LINK,
          url: `/v/${LINK}#secret-part`,
          expiresAt: NOW + 3_600_000,
          published: true,
        },
      },
    });
    expect(await screen.findByText("Nothing is shared with a visitor.")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Visitor may" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "Link ends after" }));
    await user.click(await screen.findByRole("option", { name: "1 hour" }));
    await user.click(screen.getByRole("button", { name: "Make link" }));

    const link = await screen.findByRole("group", { name: "New visitor link" });
    expect(within(link).getByText(`/v/${LINK}#secret-part`)).toBeInTheDocument();
    expect(calls).toContainEqual({
      operation: "visitor-share",
      body: { mode: "code", threadId: "thread-1", scope: "read", lifetimeMs: 3_600_000 },
    });
  });

  const madeLink = {
    status: 200,
    body: {
      status: "shared",
      linkId: LINK,
      url: `/v/${LINK}#k=secret-part`,
      expiresAt: NOW + 3_600_000,
      published: true,
    },
  };

  it("shows a new link as a path to put the hub's public address in front of, and copies the path", async () => {
    const user = userEvent.setup();
    renderDialog({
      // The hub named no public address, so the host answers the path alone.
      "visitor-list": {
        status: 200,
        body: { visitors: { spoke: { links: [], published: true } } },
      },
      "visitor-share": madeLink,
    });
    await screen.findByText("Nothing is shared with a visitor.");
    await user.click(screen.getByRole("button", { name: "Make link" }));
    const link = await screen.findByRole("group", { name: "New visitor link" });
    expect(within(link).getByText(/Put your public address in front of it/)).toBeInTheDocument();
    expect(within(link).getByText(`/v/${LINK}#k=secret-part`)).toBeInTheDocument();
    expect(within(link).queryByRole("button", { name: "Copy link" })).not.toBeInTheDocument();
    await user.click(within(link).getByRole("button", { name: "Copy path" }));
    expect(await navigator.clipboard.readText()).toBe(`/v/${LINK}#k=secret-part`);
  });

  it("shows a whole link as a link to send, and copies it", async () => {
    const user = userEvent.setup();
    const url = `https://octant.example.com/v/${LINK}#k=secret-part`;
    renderDialog({
      "visitor-list": statusWith({ links: [], published: true }),
      "visitor-share": { status: 200, body: { ...madeLink.body, url } },
    });
    await screen.findByText("Nothing is shared with a visitor.");
    await user.click(screen.getByRole("button", { name: "Make link" }));
    const link = await screen.findByRole("group", { name: "New visitor link" });
    expect(within(link).getByText(url)).toBeInTheDocument();
    expect(within(link).getByText(/Send this link to your visitor now/)).toBeInTheDocument();
    expect(within(link).queryByText(/public address in front/)).not.toBeInTheDocument();
    expect(within(link).queryByRole("button", { name: "Copy path" })).not.toBeInTheDocument();
    await user.click(within(link).getByRole("button", { name: "Copy link" }));
    expect(await navigator.clipboard.readText()).toBe(url);
    expect(await screen.findByText("Link copied.")).toBeInTheDocument();
  });

  it("holds back row actions while the links cannot be read again, until a read succeeds", async () => {
    const user = userEvent.setup();
    let answer: Answer = statusWith(shared);
    renderDialog({
      "visitor-list": () => answer,
      "visitor-stop": () => {
        answer = { status: 503, body: {} };
        return { status: 200, body: { status: "stopped" } };
      },
    });
    const links = await screen.findByRole("list", { name: "Visitor links" });
    await user.click(within(links).getByRole("button", { name: /^Stop sharing/ }));
    await screen.findByText(/This computer is not set up for visitor links/);

    const stopButton = screen.getByRole("button", { name: /^Stop sharing/ });
    expect(stopButton).toBeDisabled();
    expect(stopButton).toHaveAccessibleDescription(/may be out of date/);

    answer = statusWith(shared);
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await waitFor(() => {
      expect(stopButton).toBeEnabled();
    });
    expect(screen.queryByText(/may be out of date/)).not.toBeInTheDocument();
  });

  it("lists only this thread's links, and stops sharing one", async () => {
    const user = userEvent.setup();
    const { calls } = renderDialog({
      "visitor-list": statusWith(shared),
      "visitor-stop": { status: 200, body: { status: "stopped" } },
    });
    const links = await screen.findByRole("list", { name: "Visitor links" });
    expect(within(links).getAllByRole("listitem")).toHaveLength(1);
    expect(within(links).getByText(/opened/)).toBeInTheDocument();
    await user.click(within(links).getByRole("button", { name: /^Stop sharing/ }));
    expect(calls).toContainEqual({ operation: "visitor-stop", body: { linkId: LINK } });
    expect(
      await screen.findByText("Stopped sharing. The link's next request is refused."),
    ).toBeInTheDocument();
  });

  it("keeps a new link until Done, makes no other link over it, and says Cancel until then and Close after", async () => {
    const user = userEvent.setup();
    renderDialog({
      "visitor-list": statusWith({ links: [], published: true }),
      "visitor-share": madeLink,
    });
    await screen.findByText("Nothing is shared with a visitor.");
    const make = screen.getByRole("button", { name: "Make link" });
    // Beside a link still to make, the way out is Cancel; once made, Close.
    expect(screen.getByRole("button", { name: "Cancel" })).toBeVisible();
    await user.click(make);
    const link = await screen.findByRole("group", { name: "New visitor link" });
    expect(screen.getByRole("button", { name: "Close" })).toBeVisible();
    expect(make).toBeDisabled();
    expect(make).toHaveAccessibleDescription(/press Done/);
    await user.click(within(link).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("group", { name: "New visitor link" })).not.toBeInTheDocument();
    expect(make).toBeEnabled();
    expect(make).toHaveFocus();
  });

  it("moves focus to a new link, and forgets it once that link is stopped", async () => {
    const user = userEvent.setup();
    let reads = 0;
    renderDialog({
      "visitor-list": () => {
        reads += 1;
        return statusWith(
          reads === 1
            ? { links: [], published: true }
            : { ...shared, links: shared.links.slice(0, 1) },
        );
      },
      "visitor-share": {
        status: 200,
        body: {
          status: "shared",
          linkId: LINK,
          url: `/v/${LINK}#secret-part`,
          expiresAt: NOW + 3_600_000,
          published: true,
        },
      },
      "visitor-stop": { status: 200, body: { status: "stopped" } },
    });
    await screen.findByText("Nothing is shared with a visitor.");
    await user.click(screen.getByRole("button", { name: "Make link" }));
    const link = await screen.findByRole("group", { name: "New visitor link" });
    await waitFor(() => expect(link).toHaveFocus());
    const links = await screen.findByRole("list", { name: "Visitor links" });
    await user.click(within(links).getByRole("button", { name: /^Stop sharing/ }));
    await screen.findByText("Stopped sharing. The link's next request is refused.");
    expect(screen.queryByRole("group", { name: "New visitor link" })).not.toBeInTheDocument();
  });

  it("says why the host refused to share, and offers nothing to make where visitor links are not set up", async () => {
    const user = userEvent.setup();
    renderDialog({
      "visitor-list": statusWith({ links: [], published: true }),
      "visitor-share": { status: 409, body: { status: "refused", kind: "public-not-granted" } },
    });
    await screen.findByText("Nothing is shared with a visitor.");
    await user.click(screen.getByRole("button", { name: "Make link" }));
    expect(
      await screen.findByText(
        "Check Public entrance and Visitor links in Settings on this computer.",
      ),
    ).toBeInTheDocument();
  });

  it("explains a computer that is not in a hub instead of offering a link", async () => {
    renderDialog({ "visitor-list": { status: 200, body: { hub: { enabled: false } } } });
    expect(
      await screen.findByText(
        "This computer is not set up for visitor links. Check Public entrance in Settings.",
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Make link" })).toBeDisabled());
  });
});

describe("VisitorShareDialog while it stays open", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const nothing = statusWith({ links: [], published: true });

  it("reads only the visitor links each time, never the whole hub status", async () => {
    vi.useFakeTimers();
    const { calls } = renderDialog({ "visitor-list": nothing });
    await pass(0);
    await pass(15_000);
    await pass(15_000);
    expect(calls.map((call) => call.operation)).toEqual([
      "visitor-list",
      "visitor-list",
      "visitor-list",
    ]);
  });

  it("starts no read while one is still unanswered", async () => {
    vi.useFakeTimers();
    let finish: (answer: Answer) => void = () => undefined;
    const { calls } = renderDialog({
      "visitor-list": () =>
        new Promise<Answer>((resolve) => {
          finish = resolve;
        }),
    });
    await pass(60_000);
    expect(calls).toHaveLength(1);
    await act(async () => finish(nothing));
    await pass(15_000);
    expect(calls).toHaveLength(2);
  });

  it("reads nothing while the window is hidden, and at once when it is shown again", async () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const { calls } = renderDialog({ "visitor-list": nothing });
    await pass(0);

    visibility.mockReturnValue("hidden");
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await pass(60_000);
    expect(calls).toHaveLength(1);

    visibility.mockReturnValue("visible");
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await pass(0);
    expect(calls).toHaveLength(2);
  });

  it("waits to read until the window is shown when it opens hidden", async () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const { calls } = renderDialog({ "visitor-list": nothing });
    await pass(60_000);
    expect(calls).toHaveLength(0);

    visibility.mockReturnValue("visible");
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await pass(0);
    expect(calls).toHaveLength(1);
    expect(screen.getByText("Nothing is shared with a visitor.")).toBeInTheDocument();
  });

  it("stops reading once it is closed", async () => {
    vi.useFakeTimers();
    const { calls, unmount } = renderDialog({ "visitor-list": nothing });
    await pass(0);
    unmount();
    await pass(60_000);
    expect(calls).toHaveLength(1);
  });
});
