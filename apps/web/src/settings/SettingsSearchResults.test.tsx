import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { SettingsDeepLink } from "@octant/contracts";
import type { SettingsSearchResult } from "./registry";
import { SettingsSearchResults } from "./SettingsSearchResults";

const SECTION_LABELS = {
  general: "General",
  appearance: "Appearance",
  providers: "Providers & Models",
} as const;

const RESULTS: ReadonlyArray<SettingsSearchResult> = [
  {
    kind: "setting",
    sectionId: "appearance",
    settingId: "sidebar-width",
    label: "Sidebar width",
    scope: "app",
  },
  {
    kind: "setting",
    sectionId: "appearance",
    settingId: "sidebar-material",
    label: "Translucent sidebar",
    scope: "app",
  },
  {
    kind: "section",
    sectionId: "providers",
    label: "Providers & Models",
    scope: "app",
  },
];

describe("SettingsSearchResults", () => {
  it("renders nothing for an empty query", () => {
    const { container } = render(
      <SettingsSearchResults
        query=""
        results={[]}
        sectionLabels={SECTION_LABELS}
        onSelect={vi.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("says why a row was found when what is read of it does not", () => {
    const row = RESULTS.find((result) => result.kind === "setting")!;
    render(
      <SettingsSearchResults
        query="dark"
        results={[{ ...row, through: "matches “darker”" } as (typeof RESULTS)[number]]}
        sectionLabels={SECTION_LABELS}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByRole("option")).toHaveTextContent("matches “darker”");
  });

  it("lists results as a listbox with one option per result under its scope heading", () => {
    render(
      <SettingsSearchResults
        query="sidebar"
        results={RESULTS}
        sectionLabels={SECTION_LABELS}
        onSelect={vi.fn()}
      />,
    );
    const listbox = screen.getByRole("listbox", { name: "Settings search results" });
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(3);
    expect(listbox).toContainElement(options[0]!);
    expect(options[0]).toHaveTextContent("Sidebar width");
    expect(options[0]).toHaveTextContent("Appearance");
    expect(options[0]).not.toHaveTextContent("This app");
    expect(options[2]).toHaveTextContent("Providers & Models");
    const scope = screen.getByRole("group", { name: "This app" });
    expect(scope.querySelectorAll('[role="option"]')).toHaveLength(3);
  });

  it("names each scope once above its results, the best result's scope first", () => {
    render(
      <SettingsSearchResults
        query="sidebar"
        results={[RESULTS[0]!, { ...RESULTS[1]!, scope: "host" }, RESULTS[2]!]}
        sectionLabels={SECTION_LABELS}
        onSelect={vi.fn()}
      />,
    );
    const groups = screen.getAllByRole("group");
    expect(groups).toHaveLength(2);
    expect(screen.getAllByText("This app")).toHaveLength(1);
    expect(screen.getAllByText("This computer")).toHaveLength(1);
    expect(screen.getAllByRole("option").map((option) => option.id)).toEqual([
      "settings-search-result-0",
      "settings-search-result-1",
      "settings-search-result-2",
    ]);
    expect(screen.getAllByRole("option")[1]).toHaveTextContent("Providers & Models");
    expect(screen.getByRole("group", { name: "This computer" })).toHaveTextContent(
      "Translucent sidebar",
    );
  });

  it("selects a setting result on click with a section plus setting deep link", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <SettingsSearchResults
        query="sidebar"
        results={RESULTS}
        sectionLabels={SECTION_LABELS}
        onSelect={onSelect}
      />,
    );
    await user.click(screen.getByRole("option", { name: /Sidebar width/i }));
    const expected: SettingsDeepLink = { section: "appearance", setting: "sidebar-width" };
    expect(onSelect).toHaveBeenCalledWith(expected);
  });

  it("selects a section result on click with a section-only deep link", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <SettingsSearchResults
        query="providers"
        results={RESULTS}
        sectionLabels={SECTION_LABELS}
        onSelect={onSelect}
      />,
    );
    await user.click(screen.getByRole("option", { name: /Providers & Models/i }));
    expect(onSelect).toHaveBeenCalledWith({ section: "providers" });
  });

  it("moves the active option with ArrowDown/ArrowUp and selects with Enter", () => {
    const onSelect = vi.fn();
    render(
      <SettingsSearchResults
        query="sidebar"
        results={RESULTS}
        sectionLabels={SECTION_LABELS}
        onSelect={onSelect}
      />,
    );
    const listbox = screen.getByRole("listbox", { name: "Settings search results" });
    const options = screen.getAllByRole("option");

    listbox.focus();
    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    expect(options[1]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(listbox, { key: "ArrowUp" });
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(listbox, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith({ section: "appearance", setting: "sidebar-width" });
  });

  it("wraps keyboard navigation from the last option back to the first", () => {
    render(
      <SettingsSearchResults
        query="sidebar"
        results={RESULTS}
        sectionLabels={SECTION_LABELS}
        onSelect={vi.fn()}
      />,
    );
    const listbox = screen.getByRole("listbox", { name: "Settings search results" });
    const options = screen.getAllByRole("option");

    listbox.focus();
    // Move to the last option first.
    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    expect(options[2]).toHaveAttribute("aria-selected", "true");
    // One more Down wraps to the first.
    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    expect(options[0]).toHaveAttribute("aria-selected", "true");
  });

  it("says no setting matches as one line with the way back when the query matches nothing", async () => {
    const onEscape = vi.fn();
    render(
      <SettingsSearchResults
        query="zzz"
        results={[]}
        sectionLabels={SECTION_LABELS}
        onSelect={vi.fn()}
        onEscape={onEscape}
      />,
    );
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("No settings match. Clear search");
    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(onEscape).toHaveBeenCalledOnce();
  });

  it("marks each word the query matched whole, in the name and in the page it is on", () => {
    const { container } = render(
      <SettingsSearchResults
        query="sid appear"
        results={RESULTS.slice(0, 1)}
        sectionLabels={SECTION_LABELS}
        onSelect={vi.fn()}
      />,
    );
    const marks = [...container.querySelectorAll("mark")].map((mark) => mark.textContent);
    expect(marks).toEqual(["Sidebar", "Appearance"]);
  });

  it("names the page a row is on, and adds no note to a page's own result", () => {
    render(
      <SettingsSearchResults
        query="sidebar"
        results={RESULTS}
        sectionLabels={SECTION_LABELS}
        onSelect={vi.fn()}
      />,
    );
    const options = screen.getAllByRole("option");
    expect(options[0]?.querySelector(".settings-search-results__section")).toHaveTextContent(
      "in Appearance",
    );
    expect(options[2]?.querySelector(".settings-search-results__section")).toBeNull();
    expect(options[2]).toHaveAccessibleName(/Providers & Models, page/);
  });

  it("resets the active option when the result set changes", () => {
    const { rerender } = render(
      <SettingsSearchResults
        query="sidebar"
        results={RESULTS}
        sectionLabels={SECTION_LABELS}
        onSelect={vi.fn()}
      />,
    );
    const listbox = screen.getByRole("listbox", { name: "Settings search results" });
    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    fireEvent.keyDown(listbox, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");

    rerender(
      <SettingsSearchResults
        query="providers"
        results={[RESULTS[2]!]}
        sectionLabels={SECTION_LABELS}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
  });
});
