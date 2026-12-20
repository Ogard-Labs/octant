import { DEFAULT_SIDEBAR_ROW_LAYOUTS, type SidebarRowLayouts } from "@octant/contracts/shell";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  SidebarRowLayoutDialog,
  SidebarRowLayoutEditor,
  type SidebarRowPreviewThread,
} from "./SidebarRowLayoutDialog";

function ControlledDialog(props: {
  readonly initialView?: "activity" | "projects";
  readonly onClose?: () => void;
  readonly previewThreads?: ReadonlyArray<SidebarRowPreviewThread>;
}) {
  const [layouts, setLayouts] = useState<SidebarRowLayouts>(DEFAULT_SIDEBAR_ROW_LAYOUTS);
  return (
    <SidebarRowLayoutDialog
      {...(props.initialView === undefined ? {} : { initialView: props.initialView })}
      layouts={layouts}
      onChange={setLayouts}
      onClose={props.onClose ?? vi.fn()}
      open
      {...(props.previewThreads === undefined ? {} : { previewThreads: props.previewThreads })}
    />
  );
}

function ControlledPage(props: {
  readonly previewThreads?: ReadonlyArray<SidebarRowPreviewThread>;
}) {
  const [layouts, setLayouts] = useState<SidebarRowLayouts>(DEFAULT_SIDEBAR_ROW_LAYOUTS);
  return (
    <SidebarRowLayoutEditor
      layouts={layouts}
      onChange={setLayouts}
      placement="page"
      {...(props.previewThreads === undefined ? {} : { previewThreads: props.previewThreads })}
    />
  );
}

function previewRowTexts(): ReadonlyArray<string> {
  return Array.from(
    screen
      .getByRole("region", { name: "Row preview" })
      .querySelectorAll(".sidebar-row-layout-preview__row"),
  ).map((row) => row.textContent ?? "");
}

const LIVE_THREAD: SidebarRowPreviewThread = {
  id: "real-1",
  title: "My actual sidebar thread",
  projectName: "real-repo",
  environment: { label: "This computer", kind: "local" },
};

describe("SidebarRowLayoutDialog", () => {
  it("draws the same editor on the Settings page as in the dialog, without a fold", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<ControlledDialog previewThreads={[LIVE_THREAD]} />);
    const dialogControls = screen
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label") ?? button.textContent)
      .filter((name) => name !== "Done");
    expect(screen.getByRole("heading", { name: "Thread rows" })).toBeVisible();
    unmount();

    render(<ControlledPage previewThreads={[LIVE_THREAD]} />);
    const pageControls = screen
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label") ?? button.textContent);
    expect(pageControls).toEqual(dialogControls);
    expect(screen.queryByRole("button", { name: /Customize fields/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
    expect(screen.getByText("Layout · drag items to move them")).toBeVisible();

    // A layout no preset matches presses none of them, and nothing calls it Custom.
    await user.click(screen.getByRole("button", { name: "Hide Linked issues" }));
    const presets = screen.getByRole("group", { name: "Layout preset" });
    for (const preset of within(presets).getAllByRole("button")) {
      expect(preset).toHaveAttribute("aria-pressed", "false");
    }
    expect(screen.queryByText("Custom")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Your threads" }));
    expect(previewRowTexts()).toEqual([expect.stringContaining("My actual sidebar thread")]);
  });

  it("names every row's Project and computer in Activity & Status whatever the row height", async () => {
    const user = userEvent.setup();
    render(<ControlledDialog initialView="activity" />);
    const rows = () => previewRowTexts();
    expect(rows()).toHaveLength(5);
    const computers = /Studio|build-linux|Laptop/;
    const projects = /octant|website|docs/;
    for (const row of rows()) {
      expect(row).toMatch(computers);
      expect(row).toMatch(projects);
    }
    // Same height once made the preview leave this computer off three of five rows.
    await user.click(screen.getByRole("radio", { name: /Same height/ }));
    for (const row of rows()) {
      expect(row).toMatch(computers);
      expect(row).toMatch(projects);
    }

    // A Projects row sits under its Project on this computer and names only a server.
    await user.click(screen.getByRole("button", { name: "Projects" }));
    await user.click(screen.getByRole("button", { name: "Copy from Activity & Status" }));
    expect(rows().filter((row) => /Studio|build-linux/.test(row))).toHaveLength(2);
    expect(rows().some((row) => row.includes("Laptop"))).toBe(false);
  });

  it("updates the live preview when items move out of Hidden and change display style", async () => {
    const user = userEvent.setup();
    render(<ControlledDialog initialView="activity" />);

    // The default row names a remote computer on its third line; hidden, the
    // preview drops it.
    const preview = screen.getByRole("region", { name: "Row preview" });
    expect(preview.querySelector("[data-activity-feed] .sidebar-navigation__thread")).toBeVisible();
    expect(within(preview).getAllByText("Studio").length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Hide Environment" }));
    expect(within(preview).queryByText("Studio")).toBeNull();

    // Reveal Environment on the row and confirm it appears in the live preview.
    await user.click(screen.getByRole("button", { name: "Show Environment" }));
    expect(within(preview).getAllByText("Studio").length).toBeGreaterThan(0);

    // Switch Environment to Icon only and verify the text name disappears from the preview.
    await user.click(screen.getByRole("combobox", { name: "Environment display" }));
    await user.click(await screen.findByRole("option", { name: "Icon only" }));
    expect(within(preview).queryByText("Studio")).toBeNull();
    expect(within(preview).getAllByRole("img", { name: "Studio" }).length).toBeGreaterThan(0);
  });

  it("toggles row height mode, adds and removes spacers, and resets the active view", async () => {
    const user = userEvent.setup();
    render(<ControlledDialog initialView="activity" />);

    const sameHeight = screen.getByRole("radio", { name: /Same height/ });
    const fitEach = screen.getByRole("radio", { name: /Fit each thread/ });
    expect(fitEach).toHaveAttribute("aria-checked", "true");
    await user.click(sameHeight);
    expect(sameHeight).toHaveAttribute("aria-checked", "true");
    expect(
      screen
        .getByRole("region", { name: "Row preview" })
        .querySelector('[data-row-height="uniform"]'),
    ).not.toBeNull();

    const middleBefore = screen.queryAllByRole("button", {
      name: "Remove spacer from middle line",
    }).length;
    await user.click(screen.getByRole("button", { name: "Spacer" }));
    expect(
      screen.queryAllByRole("button", { name: "Remove spacer from middle line" }),
    ).toHaveLength(middleBefore + 1);

    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(fitEach).toHaveAttribute("aria-checked", "true");
    expect(
      screen.queryAllByRole("button", { name: "Remove spacer from middle line" }),
    ).toHaveLength(middleBefore);
  });

  it("applies presets, edits hidden display before showing, shifts in-line, copies views, and previews live threads", async () => {
    const user = userEvent.setup();
    render(
      <ControlledDialog
        initialView="activity"
        previewThreads={[
          {
            id: "real-1",
            title: "My actual sidebar thread",
            projectName: "real-repo",
            environment: { label: "This computer", kind: "local" },
          },
        ]}
      />,
    );

    const preview = screen.getByRole("region", { name: "Row preview" });
    expect(preview).not.toHaveTextContent("My actual sidebar thread");
    await user.click(screen.getByRole("button", { name: "Your threads" }));
    expect(preview).toHaveTextContent("My actual sidebar thread");
    await user.click(screen.getByRole("button", { name: "Sample" }));

    // Edit Environment display while it is hidden, then reveal it and verify Icon only persists.
    await user.click(screen.getByRole("button", { name: "Hide Environment" }));
    await user.click(screen.getByRole("combobox", { name: "Environment display" }));
    await user.click(await screen.findByRole("option", { name: "Icon only" }));
    await user.click(screen.getByRole("button", { name: "Show Environment" }));
    expect(within(preview).queryByText("Studio")).toBeNull();
    expect(within(preview).getAllByRole("img", { name: "Studio" }).length).toBeGreaterThan(0);

    // Apply Detailed preset: Time and status renders labels ("Working 4m") and PR shows checks.
    await user.click(screen.getByRole("button", { name: "Detailed" }));
    expect(preview.querySelector(".sidebar-navigation__thread-state")).toHaveTextContent(
      /^Working 4m$/,
    );
    expect(preview.querySelector('[data-checks="passing"]')).not.toBeNull();

    // Shift Project name left past Project icon within the middle line.
    await user.click(screen.getByRole("button", { name: "Move Project name left" }));
    const middleZone = screen.getByLabelText("Middle line");
    const middleFields = Array.from(middleZone.querySelectorAll("[data-field]")).map((el) =>
      el.getAttribute("data-field"),
    );
    expect(middleFields.slice(0, 2)).toEqual(["project-name", "project-icon"]);

    // Switch to Projects and copy from Activity & Status: Project fields are stripped cleanly.
    await user.click(screen.getByRole("button", { name: "Projects" }));
    await user.click(screen.getByRole("button", { name: "Copy from Activity & Status" }));
    expect(preview.querySelector(".sidebar-navigation__thread-state")).toHaveTextContent(
      /^Working 4m$/,
    );
    expect(screen.queryByRole("button", { name: "Hide Project name" })).toBeNull();
  });
});
