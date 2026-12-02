import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { HubEntranceAction } from "./hubEntranceAction";
import { VisitorLinkList, type VisitorsView } from "./VisitorLinks";

const NOW = Date.parse("2026-11-27T10:00:00.000Z");
const LINK_ID = "L".repeat(22);

function viewFixture(): VisitorsView {
  return {
    links: [
      {
        linkId: LINK_ID,
        mode: "code",
        threadId: "thread-1",
        scope: "comment",
        expiresAt: NOW + 3_600_000,
        opened: true,
      },
    ],
    comments: [
      {
        commentId: "C".repeat(22),
        linkId: LINK_ID,
        text: "Please check the release notes.",
        at: NOW - 60_000,
      },
      {
        commentId: "D".repeat(22),
        linkId: LINK_ID,
        text: "Also verify dark theme contrast.",
        at: NOW - 30_000,
      },
    ],
    published: true,
  };
}

describe("VisitorLinkList", () => {
  it("labels visitor request actions honestly as preparing a comment to copy and paste instead of auto-sending", async () => {
    const user = userEvent.setup();
    const run = vi.fn<HubEntranceAction["run"]>(async () => ({
      status: "sent",
      text: "A visitor wrote:\nPlease check the release notes.",
    }));
    const say = vi.fn<HubEntranceAction["say"]>();
    const onChanged = vi.fn(async () => undefined);

    render(
      <VisitorLinkList
        action={{ busy: false, notice: undefined, run, say }}
        now={NOW}
        onChanged={onChanged}
        view={viewFixture()}
      />,
    );

    const requests = screen.getByRole("list", { name: "Visitor requests" });
    expect(within(requests).queryByRole("button", { name: /^Send\b/ })).toBeNull();

    const firstPrepare = within(requests).getByRole("button", {
      name: /^Prepare comment for the visitor's request: Please check/,
    });
    const secondPrepare = within(requests).getByRole("button", {
      name: /^Prepare comment for the visitor's request: Also verify/,
    });
    expect(firstPrepare).toHaveTextContent("Prepare comment");

    await user.click(firstPrepare);

    expect(run).toHaveBeenCalledWith(
      "visitor-comment",
      { commentId: "C".repeat(22), action: "send" },
      ["sent", "dismissed"],
      "Octant could not prepare that comment.",
      expect.any(Object),
    );

    const prepared = await screen.findByRole("group", { name: "Prepared comment for thread" });
    expect(within(prepared).getByText(/has not been posted automatically/i)).toBeVisible();
    expect(within(prepared).getByText(/Copy this comment before pressing Done/i)).toBeVisible();
    expect(secondPrepare).toBeDisabled();
    expect(secondPrepare).toHaveAccessibleDescription(/pressing Done/i);

    await user.click(within(prepared).getByRole("button", { name: "Copy for thread" }));
    expect(await navigator.clipboard.readText()).toBe(
      "A visitor wrote:\nPlease check the release notes.",
    );
    expect(say).toHaveBeenCalledWith({
      kind: "success",
      text: "Comment copied. Paste it into the thread.",
    });

    await user.click(within(prepared).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("group", { name: "Prepared comment for thread" })).toBeNull();
    expect(secondPrepare).toBeEnabled();
  });
});
