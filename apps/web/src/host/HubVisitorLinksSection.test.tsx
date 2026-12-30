import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { HubAdministrationOperation } from "../shell/hostBridge";
import HubVisitorLinksSection from "./HubVisitorLinksSection";

const NOW = Date.parse("2026-11-27T10:00:00.000Z");

function renderSection(options: { readonly threadTitles?: ReadonlyMap<string, string> } = {}) {
  const calls: Array<{ operation: HubAdministrationOperation; body: unknown }> = [];
  const request = vi.fn(async (operation: HubAdministrationOperation, sent?: unknown) => {
    calls.push({ operation, body: sent });
    return { status: 200, body: { status: "changed", enabled: true } };
  });
  render(
    <HubVisitorLinksSection
      body={{
        hub: { enabled: false, grants: 0, streams: 0 },
        spoke: {
          links: [
            {
              linkId: "L".repeat(22),
              mode: "chat",
              threadId: "abcdef123456",
              scope: "read",
              expiresAt: NOW + 60_000,
              opened: false,
            },
          ],
          published: false,
        },
      }}
      now={() => NOW}
      onChanged={vi.fn(async () => undefined)}
      request={request}
      {...(options.threadTitles === undefined ? {} : { threadTitles: options.threadTitles })}
    />,
  );
  return { calls };
}

describe("HubVisitorLinksSection", () => {
  it("turns visitor links on", async () => {
    const user = userEvent.setup();
    const { calls } = renderSection();
    await user.click(screen.getByRole("switch", { name: "Visitor links" }));
    expect(calls).toEqual([{ operation: "visitors", body: { enabled: true } }]);
    expect(
      await screen.findByText("Visitor links are on. Only threads you share can be opened."),
    ).toBeInTheDocument();
  });

  it("lists the shared threads, and says when the public entrance does not have them yet", () => {
    renderSection();
    expect(screen.getByText("Thread abcdef12")).toBeInTheDocument();
    expect(
      screen.getByText(
        "The public entrance does not have the latest links yet; this computer tries again shortly.",
      ),
    ).toBeInTheDocument();
  });

  it("names a shared thread by its title, in the row and in Stop sharing", () => {
    renderSection({
      threadTitles: new Map([["chat:abcdef123456", "Plan the launch"]]),
    });
    expect(screen.getByText("Plan the launch")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Stop sharing Plan the launch, read only" }),
    ).toBeInTheDocument();
  });
});
