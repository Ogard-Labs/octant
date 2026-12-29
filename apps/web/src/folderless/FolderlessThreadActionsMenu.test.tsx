import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FolderlessThreadActionsMenu } from "./FolderlessThreadActionsMenu";

const view = {
  thread: { id: "00000000-0000-4000-8000-000000000901", title: "Launch plan" },
} as never;

it.each(["browser", "desktop"])(
  "shows an archive's size and downloads only when confirmed in %s",
  async (surface) => {
    const user = userEvent.setup();
    const url = `http://127.0.0.1:3100/api/threads/export/video-archive?ticket=${"a".repeat(43)}`;
    const offerArchive = vi.fn(
      async () => ({ kind: "archive-ready", url, size: 3072, clipCount: 1 }) as const,
    );
    const exportThread = vi.fn();
    const clicked: string[] = [];
    const downloadThreadVideoArchive = vi.fn(async () => true);
    const bridge = Object.getOwnPropertyDescriptor(window, "octantHost");
    if (surface === "desktop")
      Object.defineProperty(window, "octantHost", {
        configurable: true,
        value: { downloadThreadVideoArchive },
      });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(this.href);
    });
    try {
      render(
        <FolderlessThreadActionsMenu
          exportClient={{ exportThread, offerArchive, readToolCallRecords: vi.fn() }}
          view={view}
        />,
      );
      await user.click(screen.getByRole("button", { name: "Thread actions" }));
      await user.click(await screen.findByRole("menuitem", { name: "Export…" }));
      const dialog = await screen.findByRole("dialog", {
        name: "Download this thread as an archive?",
      });
      expect(
        within(dialog).getByText(/3 KB archive includes the transcript and 1 video clip/i),
      ).toBeVisible();
      expect(within(dialog).getByText(/exact size 3,072 bytes/i)).toBeVisible();
      expect(clicked).toEqual([]);
      expect(downloadThreadVideoArchive).not.toHaveBeenCalled();
      await user.click(within(dialog).getByRole("button", { name: "Download archive" }));
      await screen.findByText("Started the thread archive download.");
      if (surface === "desktop") {
        expect(downloadThreadVideoArchive).toHaveBeenCalledExactlyOnceWith("a".repeat(43));
        expect(clicked).toEqual([]);
      } else {
        expect(clicked).toEqual([url]);
      }
      expect(exportThread).not.toHaveBeenCalled();
    } finally {
      click.mockRestore();
      if (bridge !== undefined) Object.defineProperty(window, "octantHost", bridge);
      else Reflect.deleteProperty(window, "octantHost");
    }
  },
);

const projectView = {
  thread: {
    id: "00000000-0000-4000-8000-000000000901",
    title: "Launch plan",
    projectId: "20000000-0000-4000-8000-000000000001",
  },
} as never;

/** An export client, so the thread has more actions than Copy and Save. */
const exporting = { exportThread: vi.fn(), readToolCallRecords: vi.fn() };

describe("handing off a text thread from its actions menu", () => {
  it("names its lone ellipsis in a tooltip", async () => {
    const user = userEvent.setup();
    render(<FolderlessThreadActionsMenu exportClient={exporting} view={projectView} />);
    await user.hover(screen.getByRole("button", { name: "Thread actions" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Thread actions");
  });

  it("says what the hand-off makes and writes nothing until confirmed", async () => {
    const user = userEvent.setup();
    const handOffThread = vi.fn(async () => ({ kind: "refused", reason: "turn-running" }) as const);
    render(<FolderlessThreadActionsMenu handOffClient={{ handOffThread }} view={projectView} />);
    await user.click(screen.getByRole("button", { name: "Thread actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Hand off…" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Write a hand-off for this conversation?",
    });
    expect(within(dialog).getByText(/writes a hand-off document/)).toBeVisible();
    expect(handOffThread).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(handOffThread).not.toHaveBeenCalled();
  });

  it("asks for a Project first instead of offering a hand-off the host would refuse", async () => {
    const user = userEvent.setup();
    const handOffThread = vi.fn();
    render(<FolderlessThreadActionsMenu handOffClient={{ handOffThread }} view={view} />);
    await user.click(screen.getByRole("button", { name: "Thread actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Hand off…" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Write a hand-off for this conversation?",
    });
    expect(within(dialog).getByText(/Move the conversation into a Project first/)).toBeVisible();
    expect(within(dialog).getByRole("button", { name: "Write hand-off" })).toBeDisabled();
  });

  it("starts on Move to Project when a hand-off needs a Project first", async () => {
    const user = userEvent.setup();
    render(
      <FolderlessThreadActionsMenu
        handOffClient={{ handOffThread: vi.fn() }}
        moveToProject={{ projects: [], onMove: vi.fn(async () => true) }}
        view={view}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Thread actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Hand off…" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Write a hand-off for this conversation?",
    });
    const move = within(dialog).getByRole("button", { name: "Move to Project…" });
    await vi.waitFor(() => expect(move).toHaveFocus());
    // The way out and the one step that leads on: a hand-off that cannot be
    // written here is not offered beside them.
    expect(
      within(dialog)
        .getAllByRole("button")
        .filter((button) => button.closest(".octant-dialog__actions") !== null)
        .map((button) => button.textContent),
    ).toEqual(["Cancel", "Move to Project…"]);
    await user.click(move);
    expect(await screen.findByRole("dialog", { name: "Move to Project" })).toBeVisible();
  });

  it("shows why the host refused and hands nothing to the shell", async () => {
    const user = userEvent.setup();
    const handOffThread = vi.fn(async () => ({ kind: "refused", reason: "turn-running" }) as const);
    const onHandedOff = vi.fn();
    render(
      <FolderlessThreadActionsMenu
        handOffClient={{ handOffThread }}
        onHandedOff={onHandedOff}
        view={projectView}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Thread actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Hand off…" }));
    await user.click(await screen.findByRole("button", { name: "Write hand-off" }));
    expect(
      await screen.findByText("Wait for the running turn to finish before handing off."),
    ).toBeVisible();
    expect(handOffThread).toHaveBeenCalledWith({
      mode: "chat",
      threadId: "00000000-0000-4000-8000-000000000901",
    });
    expect(onHandedOff).not.toHaveBeenCalled();
  });

  it("tells the shell which Canvas the host wrote so it can open beside the transcript", async () => {
    const user = userEvent.setup();
    const outcome = {
      kind: "handed-off",
      canvasId: "30000000-0000-4000-8000-000000000001",
      versionId: "30000000-0000-4000-8000-000000000002",
      projectId: "20000000-0000-4000-8000-000000000001",
      title: "Hand-off: Launch plan",
    } as const;
    const onHandedOff = vi.fn();
    render(
      <FolderlessThreadActionsMenu
        handOffClient={{ handOffThread: vi.fn(async () => outcome as never) }}
        onHandedOff={onHandedOff}
        view={projectView}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Thread actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Hand off…" }));
    await user.click(await screen.findByRole("button", { name: "Write hand-off" }));
    expect(await screen.findByText("Hand-off: Launch plan is open in the dock.")).toBeVisible();
    expect(
      screen.queryByRole("dialog", { name: "Write a hand-off for this conversation?" }),
    ).toBeNull();
    expect(onHandedOff).toHaveBeenCalledWith(outcome);
  });

  it("offers no Hand off when this window resolves no hand-off client", async () => {
    const user = userEvent.setup();
    render(<FolderlessThreadActionsMenu exportClient={exporting} view={view} />);
    await user.click(screen.getByRole("button", { name: "Thread actions" }));
    expect(await screen.findByRole("menuitem", { name: "Copy conversation" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Hand off…" })).toBeNull();
  });

  it("shows Copy and Save as two buttons where they are the thread's only actions", async () => {
    const user = userEvent.setup();
    render(<FolderlessThreadActionsMenu view={view} />);
    // A "…" that opened a menu of two rows hid both behind one more press.
    // FolderlessWorkspace's copy tests press the button itself.
    expect(screen.queryByRole("button", { name: "Thread actions" })).toBeNull();
    expect(screen.getByRole("button", { name: "Save as Markdown" })).toBeVisible();
    await user.hover(screen.getByRole("button", { name: "Copy conversation" }));
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Copy conversation");
  });

  it("announces every thread action as a menu item, never as a radio choice", async () => {
    const user = userEvent.setup();
    render(<FolderlessThreadActionsMenu exportClient={exporting} view={view} />);
    await user.click(screen.getByRole("button", { name: "Thread actions" }));
    expect(await screen.findByRole("menuitem", { name: "Copy conversation" })).toBeVisible();
    expect(screen.queryAllByRole("menuitemradio")).toEqual([]);
  });
});

describe("where the text thread actions button stands", () => {
  it("stands in the pane header's place when one is offered, and is not drawn before that place exists", () => {
    const place = document.createElement("span");
    document.body.append(place);
    const { container, rerender } = render(
      <FolderlessThreadActionsMenu exportClient={exporting} triggerPlace={null} view={view} />,
    );
    expect(screen.queryByRole("button", { name: "Thread actions" })).toBeNull();

    rerender(
      <FolderlessThreadActionsMenu exportClient={exporting} triggerPlace={place} view={view} />,
    );
    expect(within(place).getByRole("button", { name: "Thread actions" })).toBeVisible();
    expect(within(container).queryByRole("button", { name: "Thread actions" })).toBeNull();
    place.remove();
  });
});

describe("moving a No-project text thread into a Project from its actions menu", () => {
  const projectId = "20000000-0000-4000-8000-000000000001" as never;
  const projects = [{ id: projectId, name: "Trip planning" }];

  it("moves the thread into the Project the person picks and says it gets no folder access", async () => {
    const user = userEvent.setup();
    const onMove = vi.fn(async () => true);
    render(<FolderlessThreadActionsMenu moveToProject={{ projects, onMove }} view={view} />);
    await user.click(screen.getByRole("button", { name: "Thread actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move to Project…" }));
    expect(await screen.findByText(/gets no folder access/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Trip planning" }));
    expect(onMove).toHaveBeenCalledWith(projectId);
  });

  it("creates a Project and moves the thread into it", async () => {
    const user = userEvent.setup();
    const onMove = vi.fn(async () => true);
    const onCreateProject = vi.fn(async () => projectId);
    render(
      <FolderlessThreadActionsMenu
        moveToProject={{ projects: [], onCreateProject, onMove }}
        view={view}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Thread actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move to Project…" }));
    await user.type(await screen.findByLabelText("New Project name"), "Garden");
    await user.click(screen.getByRole("button", { name: "Create and move" }));
    expect(onCreateProject).toHaveBeenCalledWith("Garden");
    expect(onMove).toHaveBeenCalledWith(projectId);
  });

  it("keeps the dialog open and says nothing changed when the host refuses the move", async () => {
    const user = userEvent.setup();
    render(
      <FolderlessThreadActionsMenu
        moveToProject={{ projects, onMove: async () => false }}
        view={view}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Thread actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move to Project…" }));
    await user.click(screen.getByRole("button", { name: "Trip planning" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Nothing changed");
  });

  it("offers no move for a thread that already lives in a Project", () => {
    const filed = {
      thread: { ...(view as { thread: object }).thread, projectId },
    } as never;
    render(
      <FolderlessThreadActionsMenu
        moveToProject={{ projects, onMove: async () => true }}
        view={filed}
      />,
    );
    // Copy and Save are all that is left, so they stand as two buttons.
    expect(screen.getByRole("button", { name: "Copy conversation" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Thread actions" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Move to Project…" })).toBeNull();
  });
});

describe("moving a text thread to another account from its actions menu", () => {
  const personal = "84000000-0000-4000-8000-0000000000b2" as never;
  const accounts = [{ id: personal, name: "Personal" }];

  it("moves the thread to the account the person picks and says the session comes along when it can, as text otherwise", async () => {
    const user = userEvent.setup();
    const onMove = vi.fn(async () => undefined);
    render(
      <FolderlessThreadActionsMenu
        moveToAccount={{ accounts, copiesSession: true, onMove }}
        view={view}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Thread actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move to account…" }));
    const copy = await screen.findByText(/handed over as text/);
    expect(copy).toBeVisible();
    expect(copy).toHaveTextContent("The provider's own session is copied there when it can be");
    await user.click(screen.getByRole("button", { name: "Personal" }));
    expect(onMove).toHaveBeenCalledWith(personal);
  });

  it("promises only a text handoff for a provider whose sessions cannot be copied between accounts", async () => {
    const user = userEvent.setup();
    render(
      <FolderlessThreadActionsMenu
        moveToAccount={{ accounts, copiesSession: false, onMove: vi.fn(async () => undefined) }}
        view={view}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Thread actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move to account…" }));
    const copy = await screen.findByText(/handed over as text/);
    expect(copy).toHaveTextContent(
      "Your next message starts a new session on the account you pick",
    );
    expect(copy).not.toHaveTextContent("copied");
  });

  it("shows the move disabled with its reason while the thread's model pool is on", async () => {
    const user = userEvent.setup();
    const onMove = vi.fn(async () => undefined);
    render(
      <FolderlessThreadActionsMenu
        moveToAccount={{
          accounts,
          copiesSession: true,
          onMove,
          unavailableReason: "Turn off the model pool first.",
        }}
        view={view}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Thread actions" }));
    const item = await screen.findByRole("menuitem", { name: /Move to account…/ });
    expect(item).toHaveAttribute("aria-disabled", "true");
    expect(item).toHaveTextContent("Turn off the model pool first.");
    await user.click(item);
    expect(screen.queryByRole("dialog", { name: "Move to account" })).toBeNull();
  });

  it("keeps the dialog open with the host's refusal", async () => {
    const user = userEvent.setup();
    const onMove = vi.fn(
      async () => "Wait for the running answer to finish before moving this thread.",
    );
    render(
      <FolderlessThreadActionsMenu
        moveToAccount={{ accounts, copiesSession: true, onMove }}
        view={view}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Thread actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Move to account…" }));
    await user.click(screen.getByRole("button", { name: "Personal" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Wait for the running answer");
  });
});
