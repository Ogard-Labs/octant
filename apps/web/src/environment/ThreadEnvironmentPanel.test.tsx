import { decodeEnvironmentCompactIdentity, LOCAL_HOST_ID } from "@octant/contracts";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ContextClient } from "@octant/client-runtime/context-client";
import { decodeThreadExternalContentState } from "@octant/contracts/content-provenance";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { OutsideContentProvider } from "../composer/OutsideContentNotice";
import { ThreadEnvironmentPanel } from "./ThreadEnvironmentPanel";

const identity = decodeEnvironmentCompactIdentity({
  host: LOCAL_HOST_ID,
  label: "Octant",
  detail: "feature/name",
  status: "available",
});

describe("the thread environment panel", () => {
  it("renders the active pane's Environment inside the dock host with the truthful summary", async () => {
    render(
      <>
        <div data-octant-environment-dock />
        <ThreadEnvironmentPanel
          open
          summary={{ identity, branch: "feature/name", changes: "dirty", runningServerCount: 2 }}
        >
          <p>Checkout facts</p>
        </ThreadEnvironmentPanel>
      </>,
    );
    const region = await screen.findByRole("region", { name: "Environment details" });
    expect(region).toHaveAttribute("data-environment-status", "available");
    expect(screen.getByText("Octant · feature/name · Dirty · 2 servers")).toBeVisible();
    expect(screen.getByText("Checkout facts")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Open Environment" })).not.toBeInTheDocument();
  });

  it("leads with the branch, whether the checkout has changes and the thread's pull requests", async () => {
    render(
      <>
        <div data-octant-environment-dock />
        <ThreadEnvironmentPanel
          open
          summary={{ identity, branch: "feature/name", changes: "clean", pullRequests: 0 }}
        />
      </>,
    );
    const region = await screen.findByRole("region", { name: "Environment details" });
    const lead = region.querySelector(".environment-summary");
    expect(lead).toHaveTextContent("feature/nameNo uncommitted changes · No pull request");
    // Drawn for the eye: the summary sentence already says it to assistive technology.
    expect(lead).toHaveAttribute("aria-hidden", "true");
  });

  it("leaves the name Environment to the card that holds it, with no heading or caption of its own", async () => {
    render(
      <>
        <div data-octant-environment-dock />
        <ThreadEnvironmentPanel open summary={{ identity, branch: "feature/name" }}>
          <p>Checkout facts</p>
        </ThreadEnvironmentPanel>
      </>,
    );
    const region = await screen.findByRole("region", { name: "Environment details" });
    expect(within(region).queryByRole("heading", { name: "Environment" })).toBeNull();
    expect(within(region).queryByRole("button", { name: "Environment" })).toBeNull();
    expect(within(region).queryByText("Environment")).toBeNull();
    // The checkout's rows are still there, folded under one row that starts
    // closed: the lead above already names the branch.
    const fold = within(region).getByRole("button", { name: /^Checkout details/ });
    expect(fold).toHaveAttribute("aria-expanded", "false");
    expect(within(region).queryByText("Octant")).toBeNull();
    fireEvent.click(fold);
    expect(within(region).getByText("Octant")).toBeVisible();
  });

  it("moves into a dock host that mounts after the panel opened", async () => {
    const { rerender } = render(
      <ThreadEnvironmentPanel open summary={{ identity }}>
        <p>Checkout facts</p>
      </ThreadEnvironmentPanel>,
    );
    // Without a host the panel renders in place, which is the inline fallback.
    expect(screen.getByRole("region", { name: "Environment details" })).toBeVisible();

    rerender(
      <>
        <div data-octant-environment-dock data-testid="dock-host" />
        <ThreadEnvironmentPanel open summary={{ identity }}>
          <p>Checkout facts</p>
        </ThreadEnvironmentPanel>
      </>,
    );
    await waitFor(() =>
      expect(
        within(screen.getByTestId("dock-host")).getByRole("region", {
          name: "Environment details",
        }),
      ).toBeVisible(),
    );

    // The dock re-keys its tool body; the panel follows the new host instead
    // of staying in the detached one, where it rendered to no one.
    rerender(
      <>
        <div data-octant-environment-dock data-testid="dock-host-2" key="second" />
        <ThreadEnvironmentPanel open summary={{ identity }}>
          <p>Checkout facts</p>
        </ThreadEnvironmentPanel>
      </>,
    );
    await waitFor(() =>
      expect(
        within(screen.getByTestId("dock-host-2")).getByRole("region", {
          name: "Environment details",
        }),
      ).toBeVisible(),
    );
  });

  it("keeps what a person opened inside it when the window moves it to another dock host", async () => {
    function ShareRow() {
      const [open, setOpen] = useState(false);
      return open ? (
        <p>Share with visitor is open</p>
      ) : (
        <button onClick={() => setOpen(true)} type="button">
          Share with visitor…
        </button>
      );
    }
    const panel = <ThreadEnvironmentPanel computer={<ShareRow />} open summary={{ identity }} />;
    const { rerender } = render(
      <>
        <div data-octant-environment-dock data-testid="docked" key="docked" />
        {panel}
      </>,
    );
    fireEvent.click(
      await within(await screen.findByTestId("docked")).findByRole("button", {
        name: "Share with visitor…",
      }),
    );
    expect(screen.getByText("Share with visitor is open")).toBeVisible();

    // A narrow window shows the Environment as a floating card: another host.
    rerender(
      <>
        <div data-octant-environment-dock data-testid="floating" key="floating" />
        {panel}
      </>,
    );
    await waitFor(() =>
      expect(
        within(screen.getByTestId("floating")).getByText("Share with visitor is open"),
      ).toBeVisible(),
    );
  });

  it("renders in place again when its dock host goes away while it is shown", async () => {
    const panel = (
      <ThreadEnvironmentPanel open summary={{ identity }}>
        <p>Checkout facts</p>
      </ThreadEnvironmentPanel>
    );
    const { rerender } = render(
      <>
        <div data-octant-environment-dock data-testid="dock-host" />
        {panel}
      </>,
    );
    await waitFor(() =>
      expect(within(screen.getByTestId("dock-host")).getByText("Checkout facts")).toBeVisible(),
    );

    // The host is removed and none replaces it: the panel (kept mounted in the
    // same place) shows in place, not in the container the host took with it.
    rerender(
      <>
        {null}
        {panel}
      </>,
    );
    expect(screen.queryByTestId("dock-host")).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Environment details" })).toBeVisible(),
    );
    expect(screen.getByText("Checkout facts")).toBeVisible();
  });

  it("copies the full checkout path without opening the project action", async () => {
    const user = userEvent.setup();
    const onProject = vi.fn();
    const path = "/Users/ada/Dev/Octant/.worktrees/blue";
    render(
      <ThreadEnvironmentPanel
        computer={<span>Build host</span>}
        open
        openIn={<span>Open in editor</span>}
        projectAction={onProject}
        summary={{ identity, branch: "feature/name", path }}
      />,
    );
    const workspace = screen.getByRole("group", { name: "Workspace" });
    expect(within(workspace).queryByText("Workspace")).toBeNull();
    await user.click(within(workspace).getByRole("button", { name: /^Checkout details/ }));
    expect(workspace).toHaveTextContent(/Octant.*feature\/name.*Build host.*Open in editor/);
    expect(screen.queryByText("~/Dev/Octant/.worktrees/blue")).toBeNull();
    await user.tab();
    await user.tab();
    expect(await screen.findByRole("tooltip")).toHaveTextContent(path);
    await user.click(screen.getByRole("button", { name: "Copy checkout path" }));
    expect(await navigator.clipboard.readText()).toBe(path);
    expect(onProject).not.toHaveBeenCalled();
  });

  it("does not repeat a Project that is named after its folder", () => {
    const sameName = decodeEnvironmentCompactIdentity({
      host: LOCAL_HOST_ID,
      label: "octant",
      detail: "octant",
      status: "available",
    });
    render(
      <ThreadEnvironmentPanel open summary={{ identity: sameName, changes: "clean" }}>
        <p>Checkout facts</p>
      </ThreadEnvironmentPanel>,
    );
    expect(screen.getByText("octant · Clean")).toBeVisible();
    expect(screen.queryByText("octant · octant · Clean")).not.toBeInTheDocument();
  });

  it("labels servers in this checkout separately from servers elsewhere", async () => {
    render(
      <ThreadEnvironmentPanel
        open
        summary={{ identity, runningServerCounts: { currentCheckout: 0, other: 1 } }}
      >
        <p>Checkout facts</p>
      </ThreadEnvironmentPanel>,
    );
    expect(
      await screen.findByText(
        "Octant · feature/name · 0 servers in this checkout · 1 server elsewhere",
      ),
    ).toBeVisible();
  });

  it("renders nothing while closed and nothing for an inactive pane", () => {
    const { rerender } = render(
      <>
        <div data-octant-environment-dock />
        <ThreadEnvironmentPanel open={false} summary={{ identity }}>
          <p>Closed facts</p>
        </ThreadEnvironmentPanel>
      </>,
    );
    expect(screen.queryByRole("region", { name: "Environment details" })).not.toBeInTheDocument();
    rerender(
      <>
        <div data-octant-environment-dock />
        <ThreadEnvironmentPanel active={false} open summary={{ identity }}>
          <p>Previous pane facts</p>
        </ThreadEnvironmentPanel>
      </>,
    );
    expect(screen.queryByText("Previous pane facts")).not.toBeInTheDocument();
  });

  it("says in the panel that a marked thread read outside content, with a Review action", async () => {
    const threadId = "40000000-0000-4000-8000-000000000001";
    const client = {
      externalContentAvailable: true,
      readExternalContent: vi.fn(async () =>
        decodeThreadExternalContentState({
          threadId,
          externalContentIngested: true,
          version: 1,
          ingestionCount: 2,
          sources: [{ sourceLabel: "bash", ingestionCount: 2 }],
        }),
      ),
      clearExternalContent: vi.fn(),
    } as unknown as ContextClient;
    render(
      <OutsideContentProvider thread={{ client, mode: "code", threadId }}>
        <ThreadEnvironmentPanel open summary={{ identity }} />
      </OutsideContentProvider>,
    );
    const row = await screen.findByRole("region", { name: "Outside content" });
    expect(row).toHaveTextContent("Outside content · read 2 times");
    expect(within(row).getByRole("button", { name: "Review" })).toBeInTheDocument();
  });
});
