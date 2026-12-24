import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SETTINGS_SAVED_MS, useSettingsSaved, type SettingsWriteResult } from "./useSettingsSaved";

function Page(props: { readonly save: () => SettingsWriteResult }) {
  const { acknowledge, markedRow, rowEvents, saved } = useSettingsSaved();
  return (
    <main {...rowEvents}>
      <output>{saved ? (markedRow ? "on the row" : "in the rail") : "nothing"}</output>
      <div data-setting-id="density" data-testid="density">
        <button onClick={() => void acknowledge(props.save())} type="button">
          Compact
        </button>
      </div>
      <div data-setting-id="depth" data-testid="depth">
        <button type="button">Raised</button>
      </div>
      <button onClick={() => void acknowledge(props.save())} type="button">
        Reset theme
      </button>
    </main>
  );
}

const marked = () => document.querySelectorAll("[data-saved]");

describe("useSettingsSaved", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("marks the row that changed for two seconds, and no other", () => {
    render(<Page save={() => true} />);
    fireEvent.click(screen.getByRole("button", { name: "Compact" }));
    expect(screen.getByTestId("density")).toHaveAttribute("data-saved", "true");
    expect(marked()).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent("on the row");

    act(() => void vi.advanceTimersByTime(SETTINGS_SAVED_MS));
    expect(marked()).toHaveLength(0);
    expect(screen.getByRole("status")).toHaveTextContent("nothing");
  });

  it("marks the row the change was made in, though the answer comes while the person is in the next", async () => {
    let answer: (accepted: boolean) => void = () => {};
    render(<Page save={() => new Promise<boolean>((resolve) => (answer = resolve))} />);
    fireEvent.click(screen.getByRole("button", { name: "Compact" }));
    expect(marked()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Raised" }));
    await act(async () => answer(true));
    expect(screen.getByTestId("density")).toHaveAttribute("data-saved", "true");
    expect(screen.getByTestId("depth")).not.toHaveAttribute("data-saved");
  });

  it("says nothing for a change the host refused", async () => {
    render(<Page save={() => Promise.resolve(false)} />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Compact" })));
    expect(marked()).toHaveLength(0);
    expect(screen.getByRole("status")).toHaveTextContent("nothing");
  });

  it("leaves a change with no row of its own to the top rail", () => {
    render(<Page save={() => true} />);
    fireEvent.click(screen.getByRole("button", { name: "Raised" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset theme" }));
    expect(marked()).toHaveLength(0);
    expect(screen.getByRole("status")).toHaveTextContent("in the rail");
  });
});
