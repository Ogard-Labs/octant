import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useWindowReturnFocus } from "./useWindowReturnFocus";

afterEach(() => {
  cleanup();
});

function FocusHarness(props: {
  readonly onReturnToZen?: () => void;
  readonly onReturnToUsage?: () => void;
  readonly zenEnabled?: boolean;
}) {
  const [pageOpen, setPageOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showControl, setShowControl] = useState(true);
  const returnFocus = useWindowReturnFocus(pageOpen);

  return (
    <div>
      <button
        onClick={() => {
          if (settingsOpen) {
            returnFocus.returnFromSettings({
              closeSettings: () => setSettingsOpen(false),
              zenEnabled: props.zenEnabled ?? true,
              onReturnToZen: props.onReturnToZen ?? (() => {}),
              onReturnToUsage: props.onReturnToUsage ?? (() => {}),
            });
          } else {
            returnFocus.returnToWorkspace(() => setPageOpen(false));
          }
        }}
        type="button"
      >
        Back
      </button>
      <button
        onClick={() => {
          returnFocus.rememberWorkspaceReturn(pageOpen);
          setPageOpen(true);
        }}
        type="button"
      >
        Open Home
      </button>
      <button
        onClick={() => {
          returnFocus.rememberSettingsReturn(settingsOpen, undefined);
          setSettingsOpen(true);
        }}
        type="button"
      >
        Open Settings
      </button>
      <button onClick={() => setSettingsOpen(false)} type="button">
        Leave by a shortcut
      </button>
      <button onClick={() => setShowControl(false)} type="button">
        Remove control
      </button>
      <div className="primary-workspace-layer" hidden={settingsOpen}>
        {pageOpen ? (
          <section aria-label="Home">
            <button type="button">Home control</button>
          </section>
        ) : null}
        <main className="workspace" hidden={pageOpen || settingsOpen}>
          <div className="workspace-pane" data-active="true" tabIndex={-1}>
            {showControl ? <textarea aria-label="Composer" /> : null}
          </div>
        </main>
      </div>
      <div className="sidebar__settings" hidden={!settingsOpen}>
        <div className="sidebar__settings-list">
          <button type="button">A page of Settings</button>
        </div>
      </div>
      {settingsOpen ? (
        <div className="settings-layer">
          <button
            onClick={() =>
              returnFocus.returnFromSettings({
                closeSettings: () => setSettingsOpen(false),
                zenEnabled: props.zenEnabled ?? true,
                onReturnToZen: props.onReturnToZen ?? (() => {}),
                onReturnToUsage: props.onReturnToUsage ?? (() => {}),
              })
            }
            type="button"
          >
            Close Settings
          </button>
        </div>
      ) : null}
    </div>
  );
}

describe("useWindowReturnFocus", () => {
  it("restores focus to the previous workspace control on pointer Back, and falls back to the active pane if it vanished", () => {
    render(<FocusHarness />);
    const composer = screen.getByRole("textbox", { name: "Composer" });
    act(() => composer.focus());
    expect(composer).toHaveFocus();

    fireEvent.pointerDown(screen.getByRole("button", { name: "Open Home" }));
    fireEvent.click(screen.getByRole("button", { name: "Open Home" }));
    // Opening Home a second time keeps the first workspace focus target.
    fireEvent.click(screen.getByRole("button", { name: "Open Home" }));

    fireEvent.pointerDown(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(composer).toHaveFocus();

    // Remove the control while covered: Back falls back to the active pane.
    fireEvent.pointerDown(screen.getByRole("button", { name: "Open Home" }));
    fireEvent.click(screen.getByRole("button", { name: "Open Home" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove control" }));
    fireEvent.pointerDown(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(
      document.querySelector('main.workspace .workspace-pane[data-active="true"]'),
    ).toHaveFocus();
  });

  it("keeps keyboard focus on Back when activated from the keyboard so a second Enter does not reach the composer", () => {
    render(<FocusHarness />);
    const composer = screen.getByRole("textbox", { name: "Composer" });
    act(() => composer.focus());

    fireEvent.click(screen.getByRole("button", { name: "Open Home" }));
    const back = screen.getByRole("button", { name: "Back" });
    fireEvent.keyDown(document, { key: "Tab" });
    act(() => back.focus());
    fireEvent.keyDown(back, { key: "Enter" });
    fireEvent.click(back);

    expect(back).toHaveFocus();
    expect(composer).not.toHaveFocus();
  });

  it("returns focus from nested Settings to the covered page control without losing workspace return focus", () => {
    render(<FocusHarness />);
    const composer = screen.getByRole("textbox", { name: "Composer" });
    act(() => composer.focus());

    fireEvent.pointerDown(screen.getByRole("button", { name: "Open Home" }));
    fireEvent.click(screen.getByRole("button", { name: "Open Home" }));
    const homeControl = screen.getByRole("button", { name: "Home control" });
    act(() => homeControl.focus());

    fireEvent.pointerDown(screen.getByRole("button", { name: "Open Settings" }));
    fireEvent.click(screen.getByRole("button", { name: "Open Settings" }));

    fireEvent.pointerDown(screen.getByRole("button", { name: "Close Settings" }));
    fireEvent.click(screen.getByRole("button", { name: "Close Settings" }));
    expect(homeControl).toHaveFocus();

    fireEvent.pointerDown(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(composer).toHaveFocus();
  });

  it("takes a control in Settings' list as one focus only passes through, wherever the list stands", () => {
    render(<FocusHarness />);
    const opener = screen.getByRole("button", { name: "Open Settings" });
    act(() => opener.focus());
    fireEvent.click(opener);
    act(() => screen.getByRole("button", { name: "A page of Settings" }).focus());
    // A shortcut goes somewhere else and gives focus back to nothing.
    fireEvent.click(screen.getByRole("button", { name: "Leave by a shortcut" }));

    fireEvent.click(opener);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Close Settings" }));
    fireEvent.click(screen.getByRole("button", { name: "Close Settings" }));
    expect(opener).toHaveFocus();
  });

  it("returns to Zen or Usage overlays when Settings was opened over them", () => {
    const onReturnToZen = vi.fn();
    const onReturnToUsage = vi.fn();
    let triggerSettings: ((over: "zen" | "usage") => void) | undefined;
    let triggerLeave: (() => void) | undefined;

    function OverlayHarness() {
      const returnFocus = useWindowReturnFocus(false);
      triggerSettings = (over) => returnFocus.rememberSettingsReturn(false, over);
      triggerLeave = () =>
        returnFocus.returnFromSettings({
          closeSettings: () => {},
          zenEnabled: true,
          onReturnToZen,
          onReturnToUsage,
        });
      return null;
    }

    render(<OverlayHarness />);
    act(() => triggerSettings?.("zen"));
    act(() => triggerLeave?.());
    expect(onReturnToZen).toHaveBeenCalledOnce();

    act(() => triggerSettings?.("usage"));
    act(() => triggerLeave?.());
    expect(onReturnToUsage).toHaveBeenCalledOnce();
  });
});
