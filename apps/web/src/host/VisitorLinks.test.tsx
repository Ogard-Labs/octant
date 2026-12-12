import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { HubEntranceAction } from "./hubEntranceAction";
import { readVisitors, VisitorLinkList, type VisitorsView } from "./VisitorLinks";

const NOW = Date.parse("2026-11-27T10:00:00.000Z");
const LINK_ID = "L".repeat(22);

function viewFixture(): VisitorsView {
  return {
    links: [
      {
        linkId: LINK_ID,
        mode: "code",
        threadId: "thread-1",
        scope: "read",
        expiresAt: NOW + 3_600_000,
        opened: true,
      },
    ],
    published: true,
  };
}

describe("VisitorLinkList", () => {
  it("lists read-only visitor links and revokes one through visitor-stop", async () => {
    const user = userEvent.setup();
    const run = vi.fn<HubEntranceAction["run"]>(async () => ({ status: "stopped" }));
    const say = vi.fn<HubEntranceAction["say"]>();
    const onChanged = vi.fn(async () => undefined);
    const onStopped = vi.fn();

    render(
      <VisitorLinkList
        action={{ busy: false, notice: undefined, run, say }}
        onChanged={onChanged}
        onStopped={onStopped}
        view={viewFixture()}
      />,
    );

    const links = screen.getByRole("list", { name: "Visitor links" });
    expect(within(links).getByText("Read only")).toBeVisible();
    await user.click(
      within(links).getByRole("button", { name: "Stop sharing this link, read only" }),
    );

    expect(run).toHaveBeenCalledWith(
      "visitor-stop",
      { linkId: LINK_ID },
      "stopped",
      "Octant could not stop sharing that link.",
      expect.any(Object),
    );
    expect(onStopped).toHaveBeenCalledWith(LINK_ID);
    expect(say).toHaveBeenCalledWith({
      kind: "success",
      text: "Stopped sharing. The link's next request is refused.",
    });
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("ignores legacy non-read link entries when parsing visitor status", () => {
    const parsed = readVisitors({
      spoke: {
        links: [
          {
            linkId: LINK_ID,
            mode: "code",
            threadId: "thread-1",
            scope: "read",
            expiresAt: NOW + 3_600_000,
            opened: false,
          },
          {
            linkId: "M".repeat(22),
            mode: "code",
            threadId: "thread-2",
            scope: "comment",
            expiresAt: NOW + 3_600_000,
            opened: false,
          },
        ],
        published: true,
      },
    });
    expect(parsed?.links.map((link) => link.linkId)).toEqual([LINK_ID]);
  });
});
