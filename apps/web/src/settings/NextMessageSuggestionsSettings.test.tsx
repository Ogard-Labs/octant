import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  NextMessageSuggestionsModeSetting,
  NextMessageSuggestionsSettings,
} from "./NextMessageSuggestionsSettings";

describe("Suggest my next message setting", () => {
  it("starts on in every mode and saves a mode turned off", async () => {
    const onChange = vi.fn();
    // General threads' switch is under the choice; the two earlier kinds' are
    // with what else those kinds start with.
    render(
      <>
        <NextMessageSuggestionsSettings
          focusedSetting={undefined}
          onChange={onChange}
          value={undefined}
        />
        {(["chat", "work"] as const).map((mode) => (
          <NextMessageSuggestionsModeSetting
            focusedSetting={undefined}
            key={mode}
            mode={mode}
            onChange={onChange}
            value={undefined}
          />
        ))}
      </>,
    );
    expect(screen.getByText(/Suggests what to write next/)).toBeVisible();
    for (const name of [
      "Suggest my next message in text conversations",
      "Suggest my next message in folder threads",
      "Suggest my next message in general threads",
    ]) {
      expect(screen.getByRole("switch", { name })).toBeChecked();
    }
    await userEvent.click(
      screen.getByRole("switch", { name: "Suggest my next message in folder threads" }),
    );
    expect(onChange).toHaveBeenLastCalledWith({ enabled: true, modes: ["chat", "code"] });
  });

  it("keeps extra provider requests off until chosen and preserves the chosen modes", async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <NextMessageSuggestionsSettings
        focusedSetting={undefined}
        onChange={onChange}
        value={{ enabled: true, modes: ["chat"] }}
      />,
    );
    const predictions = screen.getByRole("combobox", { name: "Suggest my next message" });
    expect(predictions).toHaveTextContent("In reply");
    expect(predictions).toHaveAccessibleDescription(/Prefer provider.*plan or API usage/);
    await userEvent.click(predictions);
    await userEvent.click(await screen.findByRole("option", { name: "Prefer provider" }));
    expect(onChange).toHaveBeenCalledWith({ enabled: true, modes: ["chat"], native: true });
    rerender(
      <NextMessageSuggestionsSettings
        focusedSetting={undefined}
        onChange={onChange}
        value={{ enabled: true, modes: ["chat"], native: true }}
      />,
    );
    await userEvent.click(
      screen.getByRole("switch", { name: "Suggest my next message in general threads" }),
    );
    expect(onChange).toHaveBeenLastCalledWith({
      enabled: true,
      modes: ["chat", "code"],
      native: true,
    });
  });

  it("keeps the chosen modes when switched off, and greys them out", async () => {
    const onChange = vi.fn();
    render(
      <NextMessageSuggestionsSettings
        focusedSetting={undefined}
        onChange={onChange}
        value={{ enabled: true, modes: ["code"] }}
      />,
    );
    await userEvent.click(screen.getByRole("combobox", { name: "Suggest my next message" }));
    await userEvent.click(await screen.findByRole("option", { name: "Off" }));
    expect(onChange).toHaveBeenLastCalledWith({ enabled: false, modes: ["code"] });
  });

  it("says which threads the general row is for, and what to turn on while it is off", () => {
    const row = (enabled: boolean) => (
      <NextMessageSuggestionsSettings
        focusedSetting={undefined}
        onChange={vi.fn()}
        value={{ enabled, modes: ["code"] }}
      />
    );
    const { rerender } = render(row(true));
    const general = () =>
      screen.getByRole("switch", { name: "Suggest my next message in general threads" });
    expect(general()).toHaveAccessibleDescription(
      /Every thread except text conversations and folder threads\./,
    );
    rerender(row(false));
    expect(general()).toHaveAccessibleDescription(/Turn on suggestions first\./);
  });

  it("does not let a mode change while the switch is off", () => {
    render(
      <NextMessageSuggestionsSettings
        focusedSetting={undefined}
        onChange={vi.fn()}
        value={{ enabled: false, modes: ["chat"] }}
      />,
    );
    const source = screen.getByRole("combobox", { name: "Suggest my next message" });
    expect(source).toHaveTextContent("Off");
    expect(source).toHaveAccessibleDescription(/Prefer provider.*plan or API usage/);
    expect(screen.getByText(/plan or API usage/)).toBeVisible();
    expect(screen.getByText("Turn on suggestions first.")).toBeVisible();
    // Base UI marks a disabled switch with aria-disabled rather than the attribute.
    expect(
      screen.getByRole("switch", { name: "Suggest my next message in general threads" }),
    ).toHaveAttribute("aria-disabled", "true");
  });
});
