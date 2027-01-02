import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { OctantAlert } from "../ui/base/OctantAlert";
import {
  ScopeIndicator,
  scopeLabel,
  SettingAnchor,
  SettingField,
  SettingGroup,
  SettingRow,
  SettingsAddRow,
  SettingsCompactRow,
  SettingsDisclosure,
  SettingsEmptyPage,
  SettingsEmptyRow,
  SettingsFactList,
  SettingsFold,
  SettingsFormFoot,
  SettingsLinkedSetting,
  SettingsLinkedWhole,
  SettingsOutlineRegistration,
  SettingsOutputWell,
  SettingsPageScope,
  SettingsSkeletonRows,
  SettingsPanel,
  SettingsSection,
  SettingsState,
  SettingsStateWord,
} from "./primitives";

describe("scopeLabel", () => {
  it("maps each scope to a human label", () => {
    expect(scopeLabel("app")).toBe("This app");
    expect(scopeLabel("host")).toBe("This computer");
    expect(scopeLabel("mode")).toBe("Threads");
    expect(scopeLabel("project")).toBe("Project");
    expect(scopeLabel("thread")).toBe("Thread");
  });
});

describe("ScopeIndicator", () => {
  it("renders the scope label with an accessible name", () => {
    render(<ScopeIndicator scope="app" />);
    const badge = screen.getByText("This app");
    expect(badge).toHaveAttribute("aria-label", "Scope: This app");
  });

  it("renders the host scope without exposing unsafe host details", () => {
    render(<ScopeIndicator scope="host" />);
    expect(screen.getByText("This computer")).toBeInTheDocument();
    // No host id, name, or address is rendered.
    expect(screen.queryByText(/host-|localhost|127\./i)).not.toBeInTheDocument();
  });
});

describe("SettingAnchor", () => {
  it("lands a link on a section's first control, or on the section when that control undoes something", () => {
    const { unmount } = render(
      <SettingsLinkedSetting.Provider value="data-map">
        <SettingAnchor settingId="data-map">
          <button type="button">Octant's own files</button>
        </SettingAnchor>
      </SettingsLinkedSetting.Provider>,
    );
    expect(screen.getByRole("button", { name: "Octant's own files" })).toHaveFocus();
    unmount();

    const { container } = render(
      <SettingsLinkedSetting.Provider value="access-activity">
        <SettingAnchor landsOn="section" settingId="access-activity">
          <button type="button">Undo</button>
        </SettingAnchor>
      </SettingsLinkedSetting.Provider>,
    );
    expect(container.querySelector('[data-setting-id="access-activity"]')).toHaveFocus();
  });
});

describe("SettingRow", () => {
  it("renders the label, description, scope indicator, and control", () => {
    render(
      <SettingRow
        settingId="sidebar-width"
        label="Sidebar width"
        description="Width of the left sidebar in pixels."
        scope="app"
      >
        <input aria-label="Sidebar width" type="range" />
      </SettingRow>,
    );

    expect(screen.getByText("Sidebar width")).toBeInTheDocument();
    expect(screen.getByText("Width of the left sidebar in pixels.")).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "Sidebar width" })).toBeInTheDocument();
    expect(screen.getByText("This app")).toBeInTheDocument();
  });

  it("uses the spoken label when the visible label is not plain text", () => {
    render(
      <SettingRow
        accessibleLabel="hidden account"
        settingId="linear-account-1"
        label={<button type="button">Reveal account</button>}
        scope="host"
      >
        <button type="button">Disconnect</button>
      </SettingRow>,
    );
    expect(screen.getByRole("group", { name: "hidden account setting" })).toBeVisible();
  });

  it("associates an explicit label with its control", () => {
    render(
      <SettingRow
        htmlFor="sidebar-width-control"
        settingId="sidebar-width"
        label="Sidebar width"
        scope="app"
      >
        <input id="sidebar-width-control" type="range" />
      </SettingRow>,
    );

    expect(screen.getByLabelText("Sidebar width")).toHaveAttribute("id", "sidebar-width-control");
  });

  it("puts whom a row is about before its words, and none on an ordinary row", () => {
    render(
      <>
        <SettingRow lead={<img alt="Ada" />} settingId="who" label="Ada" scope="app">
          <button type="button">Edit</button>
        </SettingRow>
        <SettingRow settingId="plain" label="Plain" scope="app">
          <button type="button">Open</button>
        </SettingRow>
      </>,
    );
    const led = screen.getByRole("group", { name: "Ada setting" });
    expect(led).toHaveAttribute("data-lead", "true");
    expect(led.firstElementChild).toHaveClass("setrow-lead");
    expect(within(led).getByRole("img", { name: "Ada" })).toBeVisible();
    const plain = screen.getByRole("group", { name: "Plain setting" });
    expect(plain).not.toHaveAttribute("data-lead");
    expect(plain.querySelector(".setrow-lead")).toBeNull();
  });

  it("marks a second line that holds nothing but the row's own scope", () => {
    render(
      <SettingsPageScope.Provider value="host">
        <SettingRow settingId="same" label="Same scope" scope="host">
          <button type="button">A</button>
        </SettingRow>
        <SettingRow settingId="other" label="Other scope" scope="app">
          <button type="button">B</button>
        </SettingRow>
        <SettingRow description="Said." settingId="said" label="Said" scope="app">
          <button type="button">C</button>
        </SettingRow>
      </SettingsPageScope.Provider>,
    );
    const hint = (name: string) =>
      screen.getByRole("group", { name: `${name} setting` }).querySelector(".setrow-hint");
    expect(hint("Same scope")).toHaveAttribute("data-holds", "nothing");
    expect(hint("Other scope")).toHaveAttribute("data-holds", "scope");
    expect(hint("Other scope")).toHaveTextContent("This app");
    expect(hint("Said")).toHaveAttribute("data-holds", "something");
  });

  it("anchors the row by setting id so deep links can target it", () => {
    render(
      <SettingRow settingId="sidebar-width" label="Sidebar width" scope="app">
        <input aria-label="Sidebar width" type="range" />
      </SettingRow>,
    );
    const row = screen.getByText("Sidebar width").closest("[data-setting-id]");
    expect(row).toHaveAttribute("data-setting-id", "sidebar-width");
  });

  it("lands on the row itself while its control is hidden and takes no focus", () => {
    const page = (linked: string | undefined) => (
      <SettingsLinkedSetting.Provider value={linked}>
        <SettingRow settingId="resource-limits" label="Automatic limits" scope="host">
          <button type="button">Automatic limits</button>
        </SettingRow>
      </SettingsLinkedSetting.Provider>
    );
    const { rerender } = render(page(undefined));
    // jsdom focuses what a stylesheet hides; a browser does not.
    vi.spyOn(screen.getByRole("button"), "focus").mockImplementation(() => undefined);
    rerender(page("resource-limits"));
    expect(screen.getByRole("group", { name: "Automatic limits setting" })).toHaveFocus();
  });

  it("keeps a linked row in view while the page fills in above it, until the person moves", () => {
    let grow = (): void => undefined;
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          grow = callback;
        }
        observe = vi.fn();
        unobserve = vi.fn();
        disconnect = disconnect;
      },
    );
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const page = (linked: string | undefined) => (
      <div className="settings-view__content-inner">
        <SettingsLinkedSetting.Provider value={linked}>
          <SettingRow settingId="reset-layout" label="Pane layout" scope="app">
            <button type="button">Reset</button>
          </SettingRow>
        </SettingsLinkedSetting.Provider>
      </div>
    );
    const { rerender } = render(page(undefined));
    const reset = screen.getByRole("button", { name: "Reset" });
    const scrolled = vi.fn();
    reset.scrollIntoView = scrolled;
    rerender(page("reset-layout"));
    expect(scrolled).toHaveBeenCalledTimes(1);
    grow();
    expect(scrolled).toHaveBeenCalledTimes(2);
    expect(disconnect).not.toHaveBeenCalled();

    fireEvent.wheel(window);
    expect(disconnect).toHaveBeenCalled();
  });

  it("marks the focused row and focuses the first focusable control", () => {
    render(
      <SettingRow settingId="sidebar-width" label="Sidebar width" scope="app" focused>
        <input aria-label="Sidebar width" type="range" />
      </SettingRow>,
    );
    const row = screen.getByText("Sidebar width").closest("[data-setting-id]");
    expect(row).toHaveAttribute("data-focused", "true");
    expect(screen.getByRole("slider", { name: "Sidebar width" })).toHaveFocus();
  });

  it("stands in for a part of it that is not drawn, and leaves a drawn part the focus", () => {
    const page = (partDrawn: boolean) => (
      <SettingsLinkedSetting.Provider value="sync-bucket">
        <SettingsLinkedWhole.Provider value="sync-store">
          <SettingRow label="Store" scope="host" settingId="sync-store">
            <button type="button">Choose a store</button>
          </SettingRow>
          {partDrawn ? (
            <SettingRow label="Bucket" scope="host" settingId="sync-bucket">
              <button type="button">Edit the bucket</button>
            </SettingRow>
          ) : null}
        </SettingsLinkedWhole.Provider>
      </SettingsLinkedSetting.Provider>
    );
    const { rerender, unmount } = render(page(false));
    expect(screen.getByRole("button", { name: "Choose a store" })).toHaveFocus();
    // The part arrives once the page has read what is chosen.
    rerender(page(true));
    expect(screen.getByRole("button", { name: "Edit the bucket" })).toHaveFocus();
    unmount();
    render(page(true));
    expect(screen.getByRole("button", { name: "Edit the bucket" })).toHaveFocus();
  });

  it("does not steal focus when not focused", () => {
    render(
      <SettingRow settingId="sidebar-width" label="Sidebar width" scope="app">
        <input aria-label="Sidebar width" type="range" />
      </SettingRow>,
    );
    const row = screen.getByText("Sidebar width").closest("[data-setting-id]");
    expect(row).toHaveAttribute("data-focused", "false");
    expect(screen.getByRole("slider", { name: "Sidebar width" })).not.toHaveFocus();
  });

  it("focuses the explanation when a deep-linked setting is disabled", () => {
    render(
      <SettingRow
        settingId="code-default-folder-threads"
        label="Threads without a Project"
        description="Turn off the Git requirement first."
        scope="mode"
        focused
      >
        <button disabled role="switch" aria-checked={false}>
          Threads without a Project
        </button>
      </SettingRow>,
    );
    const row = screen.getByTestId("setting-row");
    expect(row).toHaveFocus();
    expect(row).toHaveAccessibleName("Threads without a Project setting");
    expect(row).toHaveAccessibleDescription(/Turn off the Git requirement first/);
  });

  it("forwards onChange of an embedded switch through the control slot", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <SettingRow settingId="enable-chat" label="Enable Chat" scope="app">
        <button aria-checked={false} role="switch" type="button" onClick={onChange}>
          Enable Chat
        </button>
      </SettingRow>,
    );
    await user.click(screen.getByRole("switch", { name: "Enable Chat" }));
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe("a SettingRow that keeps the rest behind its details mark", () => {
  function row() {
    return render(
      <SettingRow
        description="Keeps agents out of these files."
        label="Protected files"
        more={<p>A file here is refused at every access level, Full access included.</p>}
        scope="host"
        settingId="protected-files"
      >
        <button type="button">Add file</button>
      </SettingRow>,
    );
  }

  it("shows one sentence at rest and the rest once the mark is pressed, and closes again", async () => {
    const user = userEvent.setup();
    row();
    const rest = screen.getByText(/refused at every access level/);
    expect(screen.getByText("Keeps agents out of these files.")).toBeVisible();
    expect(rest).not.toBeVisible();

    const more = screen.getByLabelText("More about Protected files");
    await user.click(more);
    expect(rest).toBeVisible();
    await user.click(more);
    expect(rest).not.toBeVisible();
  });

  it("ties the mark to the sentence's last word even when the scope label follows it", () => {
    row();
    const hint = document.getElementById("protected-files-description")!;
    // The scope label is out of the flow, so only the space before it could
    // break; a no-break space keeps the mark from starting a line alone.
    expect(hint.textContent).toBe("Keeps agents out of these files.\u00a0This computer");
  });

  it("comes before the control in the document, so Tab reaches it before a stacked control", () => {
    row();
    const more = screen.getByLabelText("More about Protected files");
    const control = screen.getByRole("button", { name: "Add file" });
    // Tab follows the document; the test window cannot tab to a summary, so
    // the order is read from the document itself.
    expect(more.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("is a native disclosure, which the keyboard and find-in-page open without script", () => {
    row();
    const more = screen.getByLabelText("More about Protected files");
    expect(more.parentElement?.tagName).toBe("DETAILS");
    more.focus();
    expect(more).toHaveFocus();
  });

  it("names the setting the mark is about, and keeps it out of the control's cell", () => {
    row();
    const more = screen.getByLabelText("More about Protected files");
    expect(more).toHaveAccessibleName("More about Protected files");
    // The control's cell holds the control alone: opening the mark adds a line
    // under the sentence and leaves the control where it was.
    const control = screen.getByRole("button", { name: "Add file" }).parentElement!;
    expect(control).toHaveClass("setrow-control");
    expect(control).not.toContainElement(more);
    // It closes the sentence's own cell instead of taking a line of its own.
    const note = more.closest("details")?.parentElement;
    expect(note).toHaveClass("setrow-note");
    expect(note?.parentElement).toBe(screen.getByTestId("setting-row"));
    expect(note).toContainElement(screen.getByText("Keeps agents out of these files."));
  });

  it("places the details mark beside the label when a row needs no description", async () => {
    const user = userEvent.setup();
    render(
      <SettingsPageScope.Provider value="app">
        <SettingRow
          label="Stream replies"
          more="Off, the answer appears once it is complete."
          scope="app"
          settingId="stream-replies"
        >
          <button type="button">Toggle</button>
        </SettingRow>
      </SettingsPageScope.Provider>,
    );
    const more = screen.getByLabelText("More about Stream replies");
    const control = screen.getByRole("button", { name: "Toggle" });
    const head = more.closest("details")?.parentElement;
    expect(head).toHaveClass("setrow-head");
    expect(head).toContainElement(screen.getByText("Stream replies"));
    expect(document.getElementById("stream-replies-description")).toHaveAttribute(
      "data-holds",
      "nothing",
    );
    expect(more.compareDocumentPosition(control) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const detail = screen.getByText("Off, the answer appears once it is complete.");
    expect(detail).not.toBeVisible();
    await user.click(more);
    expect(detail).toBeVisible();
  });

  it("draws no mark on a row that has nothing further to say", () => {
    render(
      <SettingRow description="One sentence." label="Plain" scope="app" settingId="plain">
        <button type="button">Go</button>
      </SettingRow>,
    );
    expect(screen.queryByLabelText(/^More about/)).not.toBeInTheDocument();
  });
});

describe("a SettingRow that names its default", () => {
  function row(value: number) {
    return render(
      <SettingRow
        atDefault={value === 8}
        defaultValue="8"
        description="How many wake-ups may wait in one thread."
        label="Wake-ups waiting"
        scope="host"
        settingId="thread-wakeups-waiting"
      >
        <input aria-label="Wake-ups waiting" readOnly type="number" value={value} />
      </SettingRow>,
    );
  }

  it("names the default beside the control once the value differs from it", () => {
    row(12);
    const note = screen.getByText("Default 8");
    expect(note).toBeVisible();
    expect(note.parentElement).toHaveClass("setrow-control");
    expect(
      screen.getByRole("group", { name: "Wake-ups waiting setting" }),
    ).toHaveAccessibleDescription(/^How many wake-ups may wait in one thread\..*Default 8$/);
  });

  it("keeps the note's place while the value is the default, so a change moves nothing", () => {
    row(8);
    // Hidden, it is not read either: a screen reader hears the default once
    // the value differs from it.
    expect(
      screen.getByRole("group", { name: "Wake-ups waiting setting" }),
    ).not.toHaveAccessibleDescription(/Default 8/);
    // Present and marked, not removed: the stylesheet hides it and keeps its
    // width, so the sentence does not rewrap when the value changes.
    expect(screen.getByText("Default 8")).toHaveAttribute("data-at-default", "true");
  });

  it("draws no note for a row that names no default", () => {
    render(
      <SettingRow description="One sentence." label="Plain" scope="app" settingId="plain">
        <button type="button">Go</button>
      </SettingRow>,
    );
    expect(document.querySelector(".setrow-default")).toBeNull();
  });
});

describe("shared Settings surfaces", () => {
  it("keeps a section title and note outside its open row content", () => {
    render(
      <SettingsSection description="Defaults for new threads." title="Thread defaults">
        <div className="setgroup">
          <SettingRow settingId="thread-default" label="Access" scope="mode">
            <button type="button">Ask</button>
          </SettingRow>
        </div>
      </SettingsSection>,
    );

    const section = screen.getByRole("region", { name: "Thread defaults" });
    expect(section).toHaveClass("settings-card-section", "settings-card-section--open");
    expect(within(section).getByText("Defaults for new threads.")).toHaveClass(
      "settings-section-note",
    );
    expect(within(section).getByTestId("setting-row")).toBeInTheDocument();
  });

  it("anchors a section, marks a destructive one, and reports itself to the page outline", () => {
    const register = vi.fn(() => vi.fn());
    const { unmount } = render(
      <SettingsOutlineRegistration.Provider value={register}>
        <SettingsSection id="danger-zone" title="Revoke access" tone="danger">
          <p>Body</p>
        </SettingsSection>
      </SettingsOutlineRegistration.Provider>,
    );

    const section = screen.getByRole("region", { name: "Revoke access" });
    expect(section).toHaveAttribute("id", "danger-zone");
    expect(section).toHaveAttribute("data-tone", "danger");
    expect(register).toHaveBeenCalledWith(
      expect.objectContaining({ id: "danger-zone", title: "Revoke access", element: section }),
    );
    const unregister = register.mock.results[0]?.value as ReturnType<typeof vi.fn>;
    unmount();
    expect(unregister).toHaveBeenCalledOnce();
  });

  it("gives a section without an id a stable anchor of its own", () => {
    render(
      <SettingsSection title="Files">
        <p>Body</p>
      </SettingsSection>,
    );
    expect(screen.getByRole("region", { name: "Files" }).id).not.toBe("");
  });

  it("puts a section's actions on its label line", () => {
    render(<SettingsSection actions={<button type="button">Refresh</button>} title="Identity" />);
    const head = screen.getByRole("heading", { name: "Identity" }).parentElement;
    expect(head).toHaveClass("settings-section-head");
    expect(within(head as HTMLElement).getByRole("button", { name: "Refresh" })).toBeVisible();
  });

  it("stands on the page unless it asks for a box, destructive sections included", () => {
    render(
      <>
        <SettingsSection title="Rows" />
        <SettingsSection boxed title="Set up a provider" />
        <SettingsSection title="Remove this computer" tone="danger" />
      </>,
    );
    expect(screen.getByRole("region", { name: "Rows" })).not.toHaveAttribute("data-boxed");
    expect(screen.getByRole("region", { name: "Set up a provider" })).toHaveAttribute(
      "data-boxed",
      "true",
    );
    // The danger is in the confirm control, whose ink the section's tone holds.
    const danger = screen.getByRole("region", { name: "Remove this computer" });
    expect(danger).not.toHaveAttribute("data-boxed");
    expect(danger).toHaveAttribute("data-tone", "danger");
  });

  it("names a section by its title alone when a mark leads it", () => {
    render(<SettingsSection mark={<svg data-testid="mark" />} title="GitHub" />);
    const heading = screen.getByRole("heading", { name: "GitHub" });
    expect(within(heading).getByTestId("mark").closest("[aria-hidden]")).not.toBeNull();
  });

  it("says an empty list in one line, with what fills it at the line's end", () => {
    const { rerender } = render(<SettingsEmptyRow>None added.</SettingsEmptyRow>);
    expect(screen.getByRole("status")).toHaveTextContent("None added.");
    rerender(
      <SettingsEmptyRow action={<button type="button">Add folder</button>}>
        None added.
      </SettingsEmptyRow>,
    );
    // The button stands in the row and is not read as part of the line.
    expect(screen.getByRole("status")).toHaveTextContent(/^None added\.$/);
    expect(screen.getByRole("status").parentElement).toContainElement(
      screen.getByRole("button", { name: "Add folder" }),
    );
  });

  it("puts the way to add at the end of a list that holds something", () => {
    render(
      <div className="setgroup">
        <SettingRow label="notes" scope="host" settingId="folder">
          <span />
        </SettingRow>
        <SettingsAddRow>
          <button type="button">Add folder</button>
        </SettingsAddRow>
      </div>,
    );
    expect(screen.getByRole("button", { name: "Add folder" }).parentElement).toBe(
      document.querySelector(".setgroup")?.lastElementChild,
    );
  });

  it("gives a whole empty page one group with its mark, or the brands it can hold, and one button", () => {
    const { container, rerender } = render(
      <SettingsEmptyPage
        action={<button type="button">Add provider</button>}
        icon={<svg />}
        title="Connect a provider"
      >
        Octant needs one to start.
      </SettingsEmptyPage>,
    );
    const page = screen.getByRole("region", { name: "Connect a provider" });
    expect(within(page).getAllByRole("button")).toHaveLength(1);
    expect(container.querySelector(".setpage-empty__mark")).toHaveAttribute("aria-hidden", "true");
    rerender(
      <SettingsEmptyPage icon={<svg />} iconKind="brands" title="Connect a provider">
        Octant needs one to start.
      </SettingsEmptyPage>,
    );
    // Brand marks keep their own inks, on no tile.
    expect(container.querySelector(".setpage-empty__brands")).toBeInTheDocument();
    expect(container.querySelector(".setpage-empty__mark")).not.toBeInTheDocument();
  });

  it("tones a state word for what works, what needs the person and what failed, and leaves off plain", () => {
    for (const [tone, painted] of [
      ["ok", "positive"],
      ["attention", "held"],
      ["failed", "negative"],
      ["off", null],
    ] as const) {
      const { unmount } = render(<SettingsStateWord tone={tone}>A word</SettingsStateWord>);
      const word = screen.getByText("A word").closest(".state-word") as HTMLElement;
      expect(word.getAttribute("data-tone")).toBe(painted);
      expect(word.querySelector("svg") !== null).toBe(painted !== null);
      unmount();
    }
  });

  it("renders one quiet panel hierarchy", () => {
    render(
      <SettingsPanel title="Identity" description="Facts reported by this host.">
        <p>Panel content</p>
      </SettingsPanel>,
    );

    const panel = screen.getByRole("region", { name: "Identity" });
    expect(panel).toHaveClass("settings-panel");
    expect(screen.getByText("Facts reported by this host.")).toBeVisible();
  });

  it("renders aligned facts without inventing controls", () => {
    render(
      <SettingsFactList
        facts={[
          { label: "Owner mode", value: "Web session" },
          { label: "Wire version", value: "1" },
        ]}
      />,
    );

    expect(screen.getByText("Owner mode").tagName).toBe("DT");
    expect(screen.getByText("Web session").tagName).toBe("DD");
  });

  it("uses one state treatment for loading and errors", () => {
    const { rerender } = render(<SettingsState kind="loading">Loading host status…</SettingsState>);
    expect(screen.getByRole("status")).toHaveClass("settings-state", "settings-state--loading");

    rerender(<SettingsState kind="error">Host is unavailable.</SettingsState>);
    expect(screen.getByRole("alert")).toHaveClass("settings-state", "settings-state--error");
    expect(screen.getByRole("alert")).toHaveAttribute("data-tone", "danger");
  });
});

describe("SettingField", () => {
  it("names its field with a label and says its hint aloud only when there is one", () => {
    const { rerender } = render(
      <SettingField htmlFor="folder" label="Folder">
        <input id="folder" />
      </SettingField>,
    );
    expect(screen.getByLabelText("Folder")).toHaveAttribute("id", "folder");
    expect(screen.queryByRole("alert")).toBeNull();

    rerender(
      <SettingField hint="Choose a folder." hintRole="alert" htmlFor="folder" label="Folder">
        <input id="folder" />
      </SettingField>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a folder.");
    expect(screen.getByRole("alert")).toHaveAttribute("data-holds", "something");
  });

  it("names a choice of several buttons by the label's own id", () => {
    render(
      <SettingField label="Access" labelId="access-label">
        <div aria-labelledby="access-label" role="group">
          <button type="button">Read</button>
        </div>
      </SettingField>,
    );
    expect(screen.getByRole("group", { name: "Access" })).toBeVisible();
  });

  it("ends a form with what is wrong and the button that goes on", () => {
    const { rerender } = render(
      <SettingsFormFoot>
        <button type="submit">Add</button>
      </SettingsFormFoot>,
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();

    rerender(
      <SettingsFormFoot problem="That name is taken.">
        <button type="submit">Add</button>
      </SettingsFormFoot>,
    );
    const foot = screen.getByRole("button", { name: "Add" }).parentElement;
    expect(foot).toHaveClass("setform-foot");
    expect(within(foot as HTMLElement).getByText("That name is taken.")).toBeVisible();
  });
});

describe("SettingGroup", () => {
  it("renders a labelled group of rows", () => {
    render(
      <SettingGroup label="Appearance" description="Visual workspace preferences.">
        <SettingRow settingId="sidebar-width" label="Sidebar width" scope="app">
          <input aria-label="Sidebar width" type="range" />
        </SettingRow>
      </SettingGroup>,
    );
    const group = screen.getByRole("group", { name: "Appearance" });
    expect(group).toBeInTheDocument();
    expect(screen.getByText("Visual workspace preferences.")).toBeInTheDocument();
    expect(within(group).getByRole("slider", { name: "Sidebar width" })).toBeInTheDocument();
  });
});

describe("SettingsFold", () => {
  it("opens and takes the keyboard when a link names it, without being told by its page", () => {
    render(
      <SettingsLinkedSetting.Provider value="agent-eligible-models">
        <SettingsFold settingId="agent-eligible-models" title="Agent-eligible models">
          <p>The models the composer offers.</p>
        </SettingsFold>
      </SettingsLinkedSetting.Provider>,
    );
    const summary = screen.getByText("Agent-eligible models").closest("summary");
    expect(summary).toHaveFocus();
    expect(summary?.closest("details")).toHaveAttribute("open");
  });

  it("is one row that opens what it holds in place and keeps a draft through closing", async () => {
    const user = userEvent.setup();
    render(
      <SettingsFold state="2 rules" title="Advanced cleanup">
        <input aria-label="Draft" defaultValue="unfinished" />
      </SettingsFold>,
    );
    const input = screen.getByLabelText("Draft");
    expect(input).not.toBeVisible();
    expect(screen.getByText("2 rules")).toBeVisible();
    await user.click(screen.getByText("Advanced cleanup"));
    expect(input).toBeVisible();
    await user.type(input, " text");
    await user.click(screen.getByText("Advanced cleanup"));
    await user.click(screen.getByText("Advanced cleanup"));
    expect(screen.getByLabelText("Draft")).toHaveValue("unfinished text");
  });

  it("opens for a deep link that lands on a row inside", () => {
    render(
      <SettingsFold title="Advanced cleanup">
        <SettingRow settingId="example" label="Example" scope="app" focused>
          <input aria-label="Example" />
        </SettingRow>
      </SettingsFold>,
    );
    expect(screen.getByLabelText("Example")).toBeVisible();
    expect(screen.getByLabelText("Example")).toHaveFocus();
  });

  it("starts a compact row, its opened detail and a notice where its other rows start", async () => {
    const user = userEvent.setup();
    const sheet = document.createElement("style");
    sheet.textContent = readFileSync(resolve(process.cwd(), "src/styles/settings.css"), "utf8");
    document.head.append(sheet);
    onTestFinished(() => sheet.remove());
    render(
      <main className="settings-view">
        <SettingsSection title="What you have allowed">
          <div className="setgroup">
            <SettingsFold open title="Remembered tool approvals">
              <SettingGroup label="Atlas">
                <SettingRow label="A setting" scope="app" settingId="example">
                  <input aria-label="A setting" />
                </SettingRow>
                <SettingsCompactRow detail="Octant runs it without asking." label="read_file" />
                <OctantAlert layout="row">Two approvals are out of date.</OctantAlert>
              </SettingGroup>
            </SettingsFold>
          </div>
        </SettingsSection>
      </main>,
    );
    await user.click(screen.getByRole("button", { name: "read_file" }));
    const start = (element: Element | null) => {
      if (element === null) throw new Error("expected a row");
      return getComputedStyle(element).getPropertyValue("padding-inline-start");
    };
    const edge = start(screen.getByTestId("setting-row"));
    expect(edge).toBe("var(--oct-settings-row-start)");
    const row = screen.getByRole("group", { name: "read_file setting" });
    expect(start(row.querySelector(".crow__line"))).toBe(edge);
    expect(start(screen.getByText("Octant runs it without asking."))).toBe(edge);
    expect(start(screen.getByText("Two approvals are out of date.").closest(".callout"))).toBe(
      edge,
    );
  });
});

describe("SettingsDisclosure", () => {
  it("keeps an unfinished field mounted when its details are closed and reopened", async () => {
    const user = userEvent.setup();
    render(
      <SettingsDisclosure title="Stored data" description="Inspect local records.">
        <input aria-label="Draft" defaultValue="unfinished" />
      </SettingsDisclosure>,
    );
    const input = screen.getByLabelText("Draft");
    expect(input).not.toBeVisible();
    await user.click(screen.getByText("Stored data"));
    expect(input).toBeVisible();
    await user.type(input, " text");
    await user.click(screen.getByText("Stored data"));
    await user.click(screen.getByText("Stored data"));
    expect(screen.getByLabelText("Draft")).toBe(input);
    expect(input).toHaveValue("unfinished text");
  });

  it("reveals a deep-linked field inside closed settings details", () => {
    render(
      <SettingsDisclosure title="Advanced preferences">
        <SettingRow settingId="example" label="Example" scope="app" focused>
          <input aria-label="Example" />
        </SettingRow>
      </SettingsDisclosure>,
    );
    expect(screen.getByLabelText("Example")).toBeVisible();
    expect(screen.getByLabelText("Example")).toHaveFocus();
  });

  it("renders the compact inline disclosure recipe", () => {
    render(
      <SettingsDisclosure title="Inline details" variant="inline">
        <p>Disclosure body</p>
      </SettingsDisclosure>,
    );
    const title = screen.getByText("Inline details");
    const details = title.closest("details");
    expect(details).not.toBeNull();
    if (details === null) throw new Error("expected an inline disclosure");
    const summary = details.querySelector("summary");
    const chevron = summary?.querySelector("svg");
    expect(summary?.textContent).toContain("Inline details");
    expect(chevron).toHaveAttribute("width", "12");
    expect(chevron).toHaveAttribute("height", "12");
    expect(details).not.toHaveClass("settings-disclosure--section");
    expect(details).toHaveClass("settings-disclosure--inline");
    expect(details.querySelector(".settings-disclosure__body")).toContainElement(
      screen.getByText("Disclosure body"),
    );
  });

  it("keeps a compact row's state on its line and opens its detail from the name", async () => {
    const user = userEvent.setup();
    const onRemove = vi.fn();
    render(
      <SettingsCompactRow
        detail={<p>~/.kube/config</p>}
        label="Cluster configuration"
        meta="Protected"
      >
        <button onClick={onRemove} type="button">
          Remove
        </button>
      </SettingsCompactRow>,
    );
    expect(screen.getByText("Protected")).toBeVisible();
    const toggle = screen.getByRole("button", { name: "Cluster configuration" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("~/.kube/config")).toBeNull();
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveFocus();
    expect(screen.getByText("~/.kube/config")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(onRemove).toHaveBeenCalledOnce();
  });

  it("opens a collapsed section from its label and says what it holds while closed", async () => {
    const user = userEvent.setup();
    render(
      <SettingsSection collapse={{ summary: "None remembered" }} title="Remembered websites">
        <p>Body</p>
      </SettingsSection>,
    );
    const toggle = screen.getByRole("button", { name: "Remembered websites" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("None remembered")).toBeVisible();
    expect(toggle.closest("section")).toHaveClass("settings-card-section--collapsed");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle.closest("section")).not.toHaveClass("settings-card-section--collapsed");
  });

  it("opens a collapsed section when a deep link lands on a row inside it", async () => {
    render(
      <SettingsSection collapse={{ summary: "None remembered" }} title="Remembered websites">
        <SettingRow focused label="Forget" scope="host" settingId="x">
          <button type="button">Forget</button>
        </SettingRow>
      </SettingsSection>,
    );
    const toggle = screen.getByRole("button", { name: "Remembered websites" });
    await waitFor(() => expect(toggle).toHaveAttribute("aria-expanded", "true"));
    await waitFor(() =>
      expect(
        within(screen.getByRole("group", { name: "Forget setting" })).getByRole("button"),
      ).toHaveFocus(),
    );
  });
});

describe("SettingsOutputWell", () => {
  it("keeps a command's raw output collapsed until it is asked for", () => {
    const { container } = render(
      <SettingsOutputWell summary="Show the output">line one{"\n"}line two</SettingsOutputWell>,
    );
    expect(container.querySelector("details")).not.toHaveAttribute("open");
    expect(screen.getByText("Show the output")).toBeInTheDocument();
  });
});

describe("SettingsSkeletonRows", () => {
  it("names the wait for a screen reader and draws the requested rows", () => {
    const { container } = render(<SettingsSkeletonRows label="Reading things…" rows={4} />);
    expect(screen.getByRole("status")).toHaveTextContent("Reading things…");
    expect(container.querySelectorAll(".settings-skeleton__row")).toHaveLength(4);
  });
});

describe("SettingsFold head", () => {
  it("names its corners, since a summary inherits through its fold's empty slot", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles/settings.css"), "utf8");
    const headRules = [...styles.matchAll(/([^{}]*\.setfold__head[^{}]*)\{([^}]*)\}/g)];

    expect(headRules.length).toBeGreaterThan(0);
    for (const [, selector, body] of headRules) {
      expect(body, selector?.trim()).not.toMatch(/radius:\s*inherit/);
    }
    expect(styles).toMatch(
      /\.setfold:not\(\.provider-details__fold\) > \.setfold__head\s*\{[^}]*border-radius:\s*var\(--oct-radius-sm\);/,
    );
  });
});
