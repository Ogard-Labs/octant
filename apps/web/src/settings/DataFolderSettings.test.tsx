import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { DataFolderState } from "../shell/hostBridge";
import { DataFolderSettings } from "./DataFolderSettings";

const usual: DataFolderState = {
  status: "available",
  current: "/Users/ada/Library/Application Support/Octant",
  usual: true,
};

describe("DataFolderSettings", () => {
  it("shows where the data is and draws nothing where the desktop cannot move it", async () => {
    const { unmount } = render(
      <DataFolderSettings bridge={{ readDataFolder: async () => usual }} />,
    );
    expect(
      await screen.findByTitle("/Users/ada/Library/Application Support/Octant"),
    ).toHaveTextContent(/^Octant$/);
    unmount();

    const readUnsupported = vi.fn(
      async (): Promise<DataFolderState> => ({ status: "unsupported" }),
    );
    const { container } = render(
      <DataFolderSettings bridge={{ readDataFolder: readUnsupported }} />,
    );
    await waitFor(() => expect(readUnsupported).toHaveBeenCalledOnce());
    await act(async () => undefined);
    expect(container).toBeEmptyDOMElement();
  });

  it("offers Show in Finder only where the desktop can show the folder", async () => {
    const user = userEvent.setup();
    const revealDataFolder = vi.fn(async () => undefined);
    const { unmount } = render(
      <DataFolderSettings bridge={{ readDataFolder: async () => usual, revealDataFolder }} />,
    );
    await user.click(await screen.findByRole("button", { name: "Show in Finder" }));
    expect(revealDataFolder).toHaveBeenCalledWith();
    unmount();

    render(<DataFolderSettings bridge={{ readDataFolder: async () => usual }} />);
    expect(await screen.findByRole("button", { name: "Move…" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show in Finder" })).not.toBeInTheDocument();
  });

  it("asks before moving, naming the size, the destination and that the old folder stays", async () => {
    const user = userEvent.setup();
    const moveDataFolder = vi.fn(async () => ({ kind: "relaunching" as const }));
    const states = [usual, { ...usual, moveTo: "/Volumes/Data/Octant" }];
    render(
      <DataFolderSettings
        bridge={{
          readDataFolder: async () => states.shift() ?? usual,
          chooseDataFolder: async () => ({
            kind: "ready",
            destination: "/Volumes/Data/Octant",
            bytes: 31 * 1024 ** 3,
            freeBytes: 800 * 1024 ** 3,
          }),
          moveDataFolder,
        }}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Move…" }));
    const dialog = await screen.findByRole("dialog", { name: "Move Octant's data?" });
    expect(dialog).toHaveTextContent("copies 31.0 GB to /Volumes/Data/Octant");
    expect(dialog).toHaveTextContent("that folder stays until you move it to the Trash");
    expect(dialog).toHaveTextContent("800.0 GB free on that disk.");
    expect(moveDataFolder).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Move and relaunch" }));
    expect(moveDataFolder).toHaveBeenCalledOnce();
    // A quit that the person cancels leaves the move pending, with its buttons usable.
    expect(
      await screen.findByText(
        "Octant moves its data to /Volumes/Data/Octant the next time it opens.",
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Move…" })).toBeEnabled());
  });

  it("says why a picked folder cannot take the data", async () => {
    const user = userEvent.setup();
    render(
      <DataFolderSettings
        bridge={{
          readDataFolder: async () => usual,
          chooseDataFolder: async () => ({ kind: "refused", reason: "no-permissions" }),
          moveDataFolder: vi.fn(),
        }}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Move…" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That disk cannot keep a folder private to your account",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lets a pending move be dropped", async () => {
    const user = userEvent.setup();
    const cancelDataFolderMove = vi.fn(async () => usual);
    render(
      <DataFolderSettings
        bridge={{
          readDataFolder: async () => ({ ...usual, moveTo: "/Volumes/Data/Octant" }),
          cancelDataFolderMove,
        }}
      />,
    );

    expect(
      await screen.findByText(
        "Octant moves its data to /Volumes/Data/Octant the next time it opens.",
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Don't move" }));
    expect(cancelDataFolderMove).toHaveBeenCalledOnce();
    expect(screen.queryByText(/the next time it opens/)).toBeNull();
  });

  it("moves the previous folder to the Trash only after a confirmation", async () => {
    const user = userEvent.setup();
    const moved: DataFolderState = {
      status: "available",
      current: "/Volumes/Data/Octant",
      usual: false,
      previous: "/Users/ada/Library/Application Support/Octant",
    };
    const trashPreviousDataFolder = vi.fn(async () => ({
      status: "available" as const,
      current: "/Volumes/Data/Octant",
      usual: false,
      removal: "trashed" as const,
    }));
    render(
      <DataFolderSettings
        bridge={{ readDataFolder: async () => moved, trashPreviousDataFolder }}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Move to Trash…" }));
    expect(trashPreviousDataFolder).not.toHaveBeenCalled();
    await user.click(
      within(
        await screen.findByRole("dialog", {
          name: "Move the previous data folder to the Trash?",
        }),
      ).getByRole("button", { name: "Move to Trash" }),
    );
    expect(trashPreviousDataFolder).toHaveBeenCalledOnce();
    expect(screen.queryByText("Previous data folder")).toBeNull();
  });

  it("hands a holding section its rows for the group and its notice for after it", async () => {
    const stuck: DataFolderState = {
      status: "available",
      current: "/Volumes/Data/Octant",
      usual: false,
      previous: "/Users/ada/Library/Application Support/Octant",
      removal: "in-use",
    };
    const frame = vi.fn(({ rows, notice }: { rows: ReactNode; notice: ReactNode }) => (
      <section aria-label="Your data">
        <div className="setgroup" data-testid="group">
          {rows}
        </div>
        {notice}
      </section>
    ));
    render(<DataFolderSettings bridge={{ readDataFolder: async () => stuck }} frame={frame} />);

    // Drawn while the folder loads, so the section's other rows do not wait.
    expect(frame).toHaveBeenCalledWith({ rows: null, notice: null });
    const alert = await screen.findByText(/still running on the previous data folder/);
    const group = screen.getByTestId("group");
    expect(within(group).getByText("Previous data folder")).toBeInTheDocument();
    expect(group).not.toContainElement(alert);
    expect(screen.getByRole("region", { name: "Your data" })).toContainElement(alert);
  });
});
