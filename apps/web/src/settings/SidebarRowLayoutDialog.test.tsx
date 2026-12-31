import { DEFAULT_SIDEBAR_ROW_LAYOUTS, type SidebarRowLayouts } from "@octant/contracts/shell";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ProjectIconContext } from "../projects/ProjectIcon";
import {
  SidebarRowLayoutDialog,
  SidebarRowLayoutEditor,
  type SidebarRowPreviewThread,
} from "./SidebarRowLayoutDialog";
import { SidebarRowDetailsSettings } from "./SidebarRowDetailsSettings";
import { SidebarRowPreviewSourceContext } from "./sidebarRowPreviewSource";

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
  projectId: "20000000-0000-4000-8000-000000000001",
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

  it("previews no snoozed or settled thread, whose one line no choice here changes", async () => {
    const user = userEvent.setup();
    render(
      <SidebarRowPreviewSourceContext.Provider
        value={{
          projectNames: new Map(),
          threads: [
            { threadId: "parked", title: "Parked until Monday", shelf: "snoozed" },
            { threadId: "open", title: "Plan the release" },
            { threadId: "done", title: "Shipped the fix", shelf: "completed" },
          ],
        }}
      >
        <SidebarRowDetailsSettings onChange={vi.fn()} value={DEFAULT_SIDEBAR_ROW_LAYOUTS} />
      </SidebarRowPreviewSourceContext.Provider>,
    );
    await user.click(screen.getByRole("button", { name: "Your threads" }));
    expect(previewRowTexts()).toEqual([expect.stringContaining("Plan the release")]);
    expect(
      screen.getByText(/Snoozed, settled and archived threads take one line each\./),
    ).toBeVisible();
  });

  it("names every row's Project and computer in the list, whatever the row height", async () => {
    const user = userEvent.setup();
    render(<ControlledDialog initialView="activity" />);
    const rows = () => previewRowTexts();
    const expectNames = () => {
      expect(rows()).toHaveLength(5);
      for (const row of rows()) expect(row).toMatch(/Octant|Website|Docs/);
      expect(rows().filter((row) => /Studio|build-linux/.test(row))).toHaveLength(2);
      expect(rows().filter((row) => row.includes("Laptop"))).toHaveLength(3);
    };
    expectNames();
    await user.click(screen.getByRole("radio", { name: /Same height/ }));
    expectNames();

    // Under Projects this computer goes without saying, as in the sidebar.
    await user.click(screen.getByRole("button", { name: "Projects" }));
    await user.click(screen.getByRole("button", { name: "Copy from Activity" }));
    expect(rows().filter((row) => /Studio|build-linux/.test(row))).toHaveLength(2);
    expect(rows().some((row) => row.includes("Laptop"))).toBe(false);
  });

  it("draws each sample Project's mark in its own colour, and asks for an icon only for real threads", async () => {
    const user = userEvent.setup();
    const load = vi.fn(async () => null);
    render(
      <ProjectIconContext.Provider
        value={{ peek: () => undefined, load, dispose: () => undefined }}
      >
        <ControlledDialog initialView="activity" previewThreads={[LIVE_THREAD]} />
      </ProjectIconContext.Provider>,
    );
    const marks = () =>
      Array.from(
        screen
          .getByRole("region", { name: "Row preview" })
          .querySelectorAll<HTMLElement>(".project-mark"),
      );
    const looks = marks().map(
      (mark) => `${mark.style.getPropertyValue("--project-mark-hue")} ${mark.dataset["scene"]}`,
    );
    // The first and third threads are in one Project, the second and fourth in another.
    expect(looks[2]).toBe(looks[0]);
    expect(looks[3]).toBe(looks[1]);
    expect(new Set(looks.map((look) => look.split(" ")[0])).size).toBe(3);
    expect(looks).toHaveLength(5);
    expect(load).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Your threads" }));
    expect(load).toHaveBeenCalledWith(LIVE_THREAD.projectId);
  });

  it("updates the live preview when items move out of Hidden and change display style", async () => {
    const user = userEvent.setup();
    render(<ControlledDialog initialView="activity" />);

    // The default row names a remote computer on its third line; hidden, the
    // preview drops it.
    const preview = screen.getByRole("region", { name: "Row preview" });
    expect(preview.querySelector("[data-activity-feed] .sidebar-navigation__thread")).toBeVisible();
    expect(within(preview).getAllByText("Studio").length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Hide Computer" }));
    expect(within(preview).queryByText("Studio")).toBeNull();

    // Reveal Computer on the row and confirm it appears in the live preview.
    await user.click(screen.getByRole("button", { name: "Show Computer" }));
    expect(within(preview).getAllByText("Studio").length).toBeGreaterThan(0);

    // Switch Computer to Icon only and verify the text name disappears from the preview.
    await user.click(screen.getByRole("combobox", { name: "Computer display" }));
    await user.click(await screen.findByRole("option", { name: "Icon only" }));
    expect(within(preview).queryByText("Studio")).toBeNull();
    expect(within(preview).getAllByRole("img", { name: "Studio" }).length).toBeGreaterThan(0);
  });

  it("keeps the display chosen for a hidden fact after the editor is closed and through a preset", async () => {
    const user = userEvent.setup();
    let saved: SidebarRowLayouts = DEFAULT_SIDEBAR_ROW_LAYOUTS;
    function Editor() {
      const [layouts, setLayouts] = useState(saved);
      return (
        <SidebarRowLayoutEditor
          layouts={layouts}
          onChange={(next) => {
            saved = next;
            setLayouts(next);
          }}
          placement="page"
        />
      );
    }
    const first = render(<Editor />);
    await user.click(screen.getByRole("button", { name: "Hide Computer" }));
    await user.click(screen.getByRole("combobox", { name: "Computer display" }));
    await user.click(await screen.findByRole("option", { name: "Icon only" }));
    expect(screen.getByRole("combobox", { name: "Computer display" })).toHaveTextContent(
      "Icon only",
    );
    first.unmount();

    render(<Editor />);
    const display = () => screen.getByRole("combobox", { name: "Computer display" });
    expect(display()).toHaveTextContent("Icon only");
    // Compact leaves the computer off the row, and says nothing about how to draw it.
    await user.click(screen.getByRole("button", { name: "Compact" }));
    expect(display()).toHaveTextContent("Icon only");
    await user.click(screen.getByRole("button", { name: "Show Computer" }));
    expect(display()).toHaveTextContent("Icon only");
    expect(saved.activity.hiddenDisplays?.environment).toBeUndefined();

    await user.click(screen.getByRole("button", { name: "Hide Computer" }));
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(display()).toHaveTextContent("Icon and name");
    expect(saved.activity).toEqual(DEFAULT_SIDEBAR_ROW_LAYOUTS.activity);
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

    // Edit Computer display while it is hidden, then reveal it and verify Icon only persists.
    await user.click(screen.getByRole("button", { name: "Hide Computer" }));
    await user.click(screen.getByRole("combobox", { name: "Computer display" }));
    await user.click(await screen.findByRole("option", { name: "Icon only" }));
    await user.click(screen.getByRole("button", { name: "Show Computer" }));
    expect(within(preview).queryByText("Studio")).toBeNull();
    expect(within(preview).getAllByRole("img", { name: "Studio" }).length).toBeGreaterThan(0);

    // Apply Detailed preset: Time and status renders the state and PR shows checks.
    await user.click(screen.getByRole("button", { name: "Detailed" }));
    expect(preview.querySelector(".sidebar-navigation__thread-state")).toHaveTextContent(
      /^Working 4m$/,
    );
    expect(preview.querySelector('[data-checks="passing"]')).not.toBeNull();

    // Shift Project name left past Project icon within the top line.
    await user.click(screen.getByRole("button", { name: "Move Project name left" }));
    const topZone = screen.getByLabelText("Top line");
    const topFields = Array.from(topZone.querySelectorAll("[data-field]")).map((el) =>
      el.getAttribute("data-field"),
    );
    expect(topFields).toEqual(["project-name", "project-icon", "time-and-status"]);

    // Switch to Projects and copy from Activity: Project fields are stripped cleanly.
    await user.click(screen.getByRole("button", { name: "Projects" }));
    await user.click(screen.getByRole("button", { name: "Copy from Activity" }));
    expect(preview.querySelector(".sidebar-navigation__thread-state")).toHaveTextContent(
      /^Working 4m$/,
    );
    expect(screen.queryByRole("button", { name: "Hide Project name" })).toBeNull();
  });
});
