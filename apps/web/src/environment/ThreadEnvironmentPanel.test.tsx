import { decodeEnvironmentCompactIdentity, LOCAL_HOST_ID } from "@octant/contracts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ContextClient } from "@octant/client-runtime/context-client";
import { decodeThreadExternalContentState } from "@octant/contracts/content-provenance";
import { useState, type ComponentProps } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { OutsideContentProvider } from "../composer/OutsideContentNotice";
import { setEnvironmentCardHost, THREAD_MOVE_ASKED_EVENT } from "../shell/environmentCardHost";
import { FloatingEnvironment } from "../shell/FloatingEnvironment";
import { ThreadEnvironmentPanel } from "./ThreadEnvironmentPanel";

const identity = decodeEnvironmentCompactIdentity({
  host: LOCAL_HOST_ID,
  label: "Octant",
  detail: "feature/name",
  status: "available",
});

const threadId = "40000000-0000-4000-8000-000000000001";

type PanelProps = ComponentProps<typeof ThreadEnvironmentPanel>;

/** A Code thread's panel; each test names only what it is about. */
function Panel(props: Partial<PanelProps>) {
  return (
    <ThreadEnvironmentPanel
      mode="code"
      open
      summary={{ identity }}
      threadId={threadId}
      threadTitle="Release notes"
      {...props}
    />
  );
}

/** A thread on this computer that one paired computer can take. */
const movable: NonNullable<PanelProps["threadMove"]> = {
  hostName: "Studio",
  isThisComputer: true,
  transfer: {
    busy: false,
    uncertain: false,
    notice: undefined,
    readAttachment: vi.fn(),
    run: vi.fn(),
    result: {
      status: "available",
      computers: [{ memberId: "88888888-8888-4888-8888-888888888888", name: "Devbox" }],
    },
  },
};

describe("the thread environment panel", () => {
  it("renders the active pane's Environment inside the dock host with the truthful summary", async () => {
    render(
      <>
        <div data-octant-environment-dock />
        <Panel
          git={<p>Checkout facts</p>}
          summary={{
            identity,
            branch: "feature/name",
            changes: "dirty",
            runningServerCounts: { currentCheckout: 2, other: 0 },
          }}
        />
      </>,
    );
    const region = await screen.findByRole("region", { name: "Environment details" });
    expect(region).toHaveAttribute("data-environment-status", "available");
    expect(
      screen.getByText(
        "Octant · feature/name · Dirty · 2 servers in this checkout · 0 servers elsewhere",
      ),
    ).toBeVisible();
    expect(screen.getByText("Checkout facts")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Open Environment" })).not.toBeInTheDocument();
  });

  it("says the thread's facts in the line that stands for the card beside a tool", async () => {
    const pane = document.createElement("section");
    pane.className = "workspace-pane";
    const host = document.createElement("div");
    host.className = "workspace-pane__environment";
    pane.append(host);
    document.body.append(pane);
    onTestFinished(() => {
      act(() => setEnvironmentCardHost(null));
      pane.remove();
    });
    act(() => setEnvironmentCardHost(host));
    const view = (summary: PanelProps["summary"]) => (
      <>
        <FloatingEnvironment onClose={vi.fn()} tools="busy">
          <div data-octant-environment-dock />
        </FloatingEnvironment>
        <Panel summary={summary} threadMove={movable} />
      </>
    );
    const { rerender } = render(
      view({
        identity,
        branch: "feature/name",
        changes: "dirty",
        changesRead: { value: "4 files", spoken: "4 files" },
        commitsToPush: 2,
      }),
    );
    const line = await within(host).findByRole("button", { name: /^Environment/ });
    await waitFor(() => expect(line).toHaveTextContent("Studio"));
    expect(line).toHaveTextContent("feature/name");
    expect(line).toHaveTextContent("2 to push");
    expect(line).toHaveTextContent("4 files");
    // A fact with nothing to say is not drawn.
    rerender(
      view({
        identity,
        branch: "feature/name",
        changes: "clean",
        changesRead: { value: "None", spoken: "none" },
      }),
    );
    expect(line).not.toHaveTextContent("to push");
    expect(line).not.toHaveTextContent("None");
  });

  it("reads in four parts: the computer, the folder with its Git, what runs, and usage", () => {
    render(
      <Panel
        git={<p>Branch and changes</p>}
        running={<p>Two agents</p>}
        summary={{ identity, branch: "feature/name", checkout: "Worktree" }}
        threadMove={movable}
      />,
    );
    const parts = ["Computer", "Folder and Git", "Running", "Usage"].map((name) =>
      screen.getByRole("group", { name }),
    );
    expect(parts.map((part) => part.getAttribute("data-environment-group"))).toEqual([
      "place",
      "folder",
      "running",
      "usage",
    ]);
    expect(
      [...document.querySelectorAll(".environment-list > .environment-part")].map((part) =>
        part.getAttribute("aria-label"),
      ),
    ).toEqual(["Computer", "Folder and Git", "Running", "Usage"]);
    const [computer, folder, running] = parts;
    expect(computer).toHaveTextContent("Studio");
    expect(folder).toHaveTextContent(/Octant.*Worktree.*Branch and changes/);
    expect(running).toHaveTextContent("Two agents");
  });

  it("draws no caption over any part and no lead above the rows", async () => {
    render(
      <>
        <div data-octant-environment-dock />
        <Panel summary={{ identity, branch: "feature/name" }} threadMove={movable} />
      </>,
    );
    const region = await screen.findByRole("region", { name: "Environment details" });
    expect(within(region).queryByRole("heading")).toBeNull();
    expect(within(region).queryByRole("button", { name: "Environment" })).toBeNull();
    for (const caption of ["Environment", "Computer", "Folder and Git", "Running", "Usage"]) {
      expect(within(region).queryByText(caption)).toBeNull();
    }
  });

  it("folds the rare things about the folder under its row, closed until pressed", () => {
    render(
      <Panel
        folder={<p>Working folder</p>}
        summary={{
          identity,
          branch: "feature/name",
          checkout: "Worktree",
          path: "/Users/ada/Dev/Octant",
          workingLocation: "apps/web",
        }}
      />,
    );
    const row = screen.getByRole("button", { name: "Folder Octant, Worktree, apps/web" });
    expect(row).toHaveAttribute("aria-expanded", "false");
    expect(row).toHaveAttribute("title", "/Users/ada/Dev/Octant");
    // The subfolder commands run in stands under the name.
    expect(within(row).getByText("apps/web")).toBeVisible();
    expect(screen.queryByText("Working folder")).toBeNull();
    fireEvent.click(row);
    expect(row).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Working folder")).toBeVisible();
  });

  it("leaves the folder's row plain where there is nothing to open", () => {
    render(<Panel summary={{ identity, checkout: "Main checkout", workingLocation: "." }} />);
    expect(screen.queryByRole("button", { name: /^Folder/ })).toBeNull();
    const row = screen.getByText("Octant").closest("p");
    expect(row).toHaveTextContent("Octant Main checkout");
  });

  it("opens the folder's row and hands the keyboard to the move when it is asked for elsewhere", async () => {
    render(<Panel summary={{ identity }} threadMove={movable} />);
    expect(screen.queryByRole("group", { name: "Move and share" })).toBeNull();

    window.dispatchEvent(new Event(THREAD_MOVE_ASKED_EVENT));

    const move = await screen.findByRole("button", { name: "Move to Devbox…" });
    expect(screen.getByRole("button", { name: /^Folder Octant/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await waitFor(() => expect(move).toHaveFocus());
  });

  it("opens the folder's row by itself for a move that holds the thread", () => {
    const { transfer } = movable;
    if (transfer === undefined) throw new Error("The fixture has a move.");
    const { rerender } = render(<Panel summary={{ identity }} threadMove={movable} />);
    expect(screen.queryByRole("group", { name: "Move and share" })).toBeNull();
    rerender(
      <Panel
        summary={{ identity }}
        threadMove={{
          ...movable,
          transfer: {
            ...transfer,
            result: {
              status: "pending",
              destination: "88888888-8888-4888-8888-888888888888",
              name: "Devbox",
              canCancel: true,
            },
          },
        }}
      />,
    );
    expect(screen.getByRole("group", { name: "Move and share" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Cancel move" })).toBeVisible();
  });

  it("ends with one Add row, in the place the floating card keeps for it", async () => {
    const user = userEvent.setup();
    const run = vi.fn();
    const add = [{ value: "issue", label: "Link an issue…", icon: null, run }];
    const { rerender } = render(<Panel add={add} />);
    // In a panel that scrolls to its end the row closes the list.
    expect(document.querySelector(".environment-list")?.lastElementChild).toContainElement(
      screen.getByRole("button", { name: "Add to this thread" }),
    );

    rerender(
      <>
        <div className="floating-environment">
          <div data-octant-environment-dock />
          <div data-octant-environment-foot data-testid="foot" />
        </div>
        <Panel add={add} />
      </>,
    );
    const foot = screen.getByTestId("foot");
    await user.click(await within(foot).findByRole("button", { name: "Add to this thread" }));
    expect(
      screen.getAllByRole("button", { name: "Add to this thread", hidden: true }),
    ).toHaveLength(1);
    await user.click(await screen.findByRole("menuitem", { name: "Link an issue…" }));
    expect(run).toHaveBeenCalledTimes(1);
  });

  // Over the thread the card stands in the pane's own place, and there its
  // rows' keys reach the card as well as the panel.
  it.each([
    ["where the dock draws it", false],
    ["in the thread's pane", true],
  ])("closes its card %s on Escape from a row, never from a menu or a form", async (_, inPane) => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const place = document.createElement("div");
    document.body.append(place);
    onTestFinished(() => {
      act(() => setEnvironmentCardHost(null));
      place.remove();
    });
    act(() => setEnvironmentCardHost(inPane ? place : null));
    render(
      <>
        <button type="button">Thread</button>
        <FloatingEnvironment onClose={onClose}>
          <div data-octant-environment-dock />
        </FloatingEnvironment>
        <Panel
          add={[{ value: "issue", label: "Link an issue…", icon: null, run: vi.fn() }]}
          folder={<p>Where it stands</p>}
          running={
            <form aria-label="New automation">
              <input aria-label="Name" />
              <button type="button">Weekdays</button>
            </form>
          }
        />
      </>,
    );
    const row = await screen.findByRole("button", { name: /^Folder Octant/ });
    const add = screen.getByRole("button", { name: "Add to this thread" });
    await user.click(add);
    await screen.findByRole("menuitem", { name: "Link an issue…" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menuitem")).toBeNull());
    expect(onClose).not.toHaveBeenCalled();

    await user.type(screen.getByRole("textbox", { name: "Name" }), "Nightly{Escape}");
    expect(onClose).not.toHaveBeenCalled();
    // What is typed is the form's until its own Close: a button beside the field keeps it too.
    screen.getByRole("button", { name: "Weekdays" }).focus();
    await user.keyboard("{Escape}");
    expect(onClose).not.toHaveBeenCalled();

    row.focus();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("has no Add row where nothing can be added", () => {
    render(<Panel add={[]} />);
    expect(screen.queryByRole("button", { name: "Add to this thread" })).toBeNull();
  });

  it("moves into a dock host that mounts after the panel opened", async () => {
    const { rerender } = render(<Panel git={<p>Checkout facts</p>} />);
    // Without a host the panel renders in place, which is the inline fallback.
    expect(screen.getByRole("region", { name: "Environment details" })).toBeVisible();

    rerender(
      <>
        <div data-octant-environment-dock data-testid="dock-host" />
        <Panel git={<p>Checkout facts</p>} />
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
        <Panel git={<p>Checkout facts</p>} />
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
    const panel = <Panel git={<ShareRow />} />;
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
    const panel = <Panel git={<p>Checkout facts</p>} />;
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

  it("does not repeat a Project that is named after its folder", () => {
    const sameName = decodeEnvironmentCompactIdentity({
      host: LOCAL_HOST_ID,
      label: "octant",
      detail: "octant",
      status: "available",
    });
    render(<Panel summary={{ identity: sameName, changes: "clean" }} />);
    expect(screen.getByText("octant · Clean")).toBeVisible();
    expect(screen.queryByText("octant · octant · Clean")).not.toBeInTheDocument();
  });

  it("labels servers in this checkout separately from servers elsewhere", async () => {
    render(<Panel summary={{ identity, runningServerCounts: { currentCheckout: 0, other: 1 } }} />);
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
        <Panel git={<p>Closed facts</p>} open={false} />
      </>,
    );
    expect(screen.queryByRole("region", { name: "Environment details" })).not.toBeInTheDocument();
    rerender(
      <>
        <div data-octant-environment-dock />
        <Panel active={false} git={<p>Previous pane facts</p>} />
      </>,
    );
    expect(screen.queryByText("Previous pane facts")).not.toBeInTheDocument();
  });

  it("says in the panel that a marked thread read outside content, with a Review action", async () => {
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
        <Panel />
      </OutsideContentProvider>,
    );
    const row = await screen.findByRole("region", { name: "Outside content" });
    expect(row).toHaveTextContent("Outside content · read 2 times");
    expect(within(row).getByRole("button", { name: "Review" })).toBeInTheDocument();
  });
});
