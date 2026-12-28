import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { FolderSettingsController } from "./useFolderSettings";
import { FolderSettingsView } from "./FolderSettingsView";

function controller(overrides: Partial<FolderSettingsController> = {}): FolderSettingsController {
  return {
    status: "ready",
    settings: {
      defaultAccess: "ask-first",
      version: 3 as never,
      updatedAt: "2026-09-25T12:00:00.000Z" as never,
    },
    message: undefined,
    busy: false,
    update: vi.fn(async () => true),
    ...overrides,
  };
}

describe("FolderSettingsView", () => {
  it("saves Accept edits as the default access and says what it allows", () => {
    const work = controller();
    const { rerender } = render(<FolderSettingsView controller={work} />);

    expect(screen.getByText(/Asks before running a command or changing a file/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Accept edits" }));
    expect(work.update).toHaveBeenCalledWith({ defaultAccess: "auto-accept-edits" });

    rerender(
      <FolderSettingsView
        controller={controller({
          settings: {
            defaultAccess: "auto-accept-edits",
            version: 4 as never,
            updatedAt: "2026-09-25T12:01:00.000Z" as never,
          },
        })}
      />,
    );
    expect(screen.getByText(/refuses anything outside the folder/)).toBeVisible();
  });

  it("offers Auto and Full access as the Work default, warning once before Full access", () => {
    localStorage.removeItem("octant.full-access-warned.machine");
    const work = controller();
    render(<FolderSettingsView controller={work} />);

    fireEvent.click(screen.getByRole("button", { name: "Auto" }));
    expect(work.update).toHaveBeenCalledWith({ defaultAccess: "auto" });

    fireEvent.click(screen.getByRole("button", { name: "Full access" }));
    expect(work.update).not.toHaveBeenCalledWith({ defaultAccess: "full-access" });
    fireEvent.click(screen.getByRole("button", { name: "Use Full access" }));
    expect(work.update).toHaveBeenCalledWith({ defaultAccess: "full-access" });
  });

  it("saves Plan as the default access, so new folder threads start read-only", () => {
    const work = controller();
    render(<FolderSettingsView controller={work} />);

    fireEvent.click(screen.getByRole("button", { name: "Plan" }));
    expect(work.update).toHaveBeenCalledWith({ defaultAccess: "plan" });
  });

  it("turns off Continue after restart for every folder thread and shows the stored choice", () => {
    const work = controller();
    const { rerender } = render(<FolderSettingsView controller={work} />);

    const toggle = screen.getByRole("switch", {
      name: "Continue folder threads after restart",
    });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(work.update).toHaveBeenCalledWith({ restartContinuation: false });

    rerender(
      <FolderSettingsView
        controller={controller({
          settings: {
            defaultAccess: "ask-first",
            restartContinuation: false,
            version: 4 as never,
            updatedAt: "2026-09-25T12:01:00.000Z" as never,
          },
        })}
      />,
    );
    expect(
      screen.getByRole("switch", { name: "Continue folder threads after restart" }),
    ).not.toBeChecked();
  });

  it("says so while the host has not answered, instead of showing controls that cannot save", () => {
    render(<FolderSettingsView controller={controller({ settings: undefined })} />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading settings for folder threads");
    expect(screen.queryByRole("group", { name: "Default access for folder threads" })).toBeNull();
  });
});
