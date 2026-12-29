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
  it("saves Accept edits as the default access", () => {
    const work = controller();
    render(<FolderSettingsView controller={work} />);

    expect(screen.getByText("You approve each command and file change.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Accept edits" }));
    expect(work.update).toHaveBeenCalledWith({ defaultAccess: "auto-accept-edits" });
  });

  it("says about each level what Default access says, by Strict or a sandbox kept before it", () => {
    const access = (stored: Partial<NonNullable<FolderSettingsController["settings"]>>) => {
      const { unmount } = render(
        <FolderSettingsView
          controller={controller({
            settings: {
              defaultAccess: "ask-first",
              version: 4 as never,
              updatedAt: "2026-09-25T12:01:00.000Z" as never,
              ...stored,
            },
          })}
        />,
      );
      const row = screen.getByRole("group", { name: "Access setting" });
      const sentence = document
        .getElementById("folder-default-access-description")
        ?.querySelector("span")
        ?.textContent?.trim();
      const read = { sentence: sentence ?? "", row: row.textContent ?? "" };
      unmount();
      return read;
    };
    const acceptEdits = access({ defaultAccess: "auto-accept-edits" });
    const open = access({ defaultAccess: "full-access" });
    const strict = access({ defaultAccess: "full-access", defaultStrict: true });
    const kept = access({ defaultAccess: "full-access", defaultFullAccessSandbox: true });
    const sentences = [
      access({ defaultAccess: "auto" }),
      acceptEdits,
      access({ defaultAccess: "plan" }),
      open,
      strict,
      kept,
    ].map(({ sentence }) => sentence);
    expect(sentences).toEqual([
      "A reviewer approves actions for you, and you decide when it cannot.",
      "Agents change files in the thread's folder, and may ask you before a command.",
      "Agents only read and propose a plan, and change nothing until you approve it.",
      "Agents change any file and run any command without asking, with no sandbox.",
      "Agents change files and run commands without asking, inside a sandbox.",
      "Agents change files and run commands without asking, inside a sandbox.",
    ]);
    // Outside Strict a provider can run a command unasked, so no level promises more.
    expect(acceptEdits.row).toContain("Codex runs them in its own sandbox");
    expect(access({}).row).toContain("can let some actions run without asking");
    expect(open.row).toContain("read protected files such as SSH and cloud keys");
    expect(strict.row).not.toContain("no sandbox");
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
