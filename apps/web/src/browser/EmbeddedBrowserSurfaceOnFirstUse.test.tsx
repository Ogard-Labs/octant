import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

const chunk = vi.hoisted(() => ({ available: false }));

// The module's export throws while the chunk is unavailable, so the lazy load
// itself rejects; React keeps that rejection, and only a new load recovers.
vi.mock("./EmbeddedBrowserSurface", () => ({
  get EmbeddedBrowserSurface() {
    if (!chunk.available) throw new Error("chunk unavailable");
    return () => <div>Embedded page</div>;
  },
}));

import { EmbeddedBrowserSurfaceOnFirstUse } from "./EmbeddedBrowserSurfaceOnFirstUse";

describe("EmbeddedBrowserSurfaceOnFirstUse", () => {
  afterEach(() => vi.restoreAllMocks());

  it("says in its own slot that the Browser page could not load, and loads it on Retry", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(
      <div>
        <p>Pane toolbar</p>
        <EmbeddedBrowserSurfaceOnFirstUse
          bridge={{}}
          contextId="context"
          onState={vi.fn()}
          overlaySelector=".overlay"
          threadId="thread"
        />
      </div>,
    );
    expect(await screen.findByText("The Browser page could not load.")).toBeVisible();
    expect(screen.getByText("Pane toolbar")).toBeVisible();
    chunk.available = true;
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Embedded page")).toBeVisible();
    expect(screen.queryByText("The Browser page could not load.")).toBeNull();
  });

  it("asks for a reload once Retry failed too, since the Browser may keep the failed load", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    chunk.available = false;
    vi.resetModules();
    const { EmbeddedBrowserSurfaceOnFirstUse: Fresh } =
      await import("./EmbeddedBrowserSurfaceOnFirstUse");
    render(
      <Fresh
        bridge={{}}
        contextId="context"
        onState={vi.fn()}
        overlaySelector=".overlay"
        threadId="thread"
      />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(
      await screen.findByText("The Browser page could not load. Reload Octant to try again."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Reload Octant" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });
});
