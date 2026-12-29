import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { OctantSelectField } from "./OctantSelect";
import { OctantButton } from "./OctantButton";

describe("OctantSelectField", () => {
  it("chooses a labeled option and reports its id", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <OctantSelectField
        aria-label="Protocol preference"
        onValueChange={onValueChange}
        options={[
          { id: "auto", label: "Automatic" },
          { id: "messages", label: "Messages" },
        ]}
        value="auto"
      />,
    );

    expect(screen.getByRole("combobox", { name: "Protocol preference" })).toHaveTextContent(
      "Automatic",
    );
    await user.click(screen.getByRole("combobox", { name: "Protocol preference" }));
    await user.click(await screen.findByRole("option", { name: "Messages" }));
    expect(onValueChange).toHaveBeenCalledWith("messages");
  });

  it("shows the placeholder, never an internal value, when there is nothing to choose", () => {
    const { rerender } = render(
      <OctantSelectField
        aria-label="Planner thread"
        options={[]}
        placeholder="No Code threads yet"
        value=""
      />,
    );
    const select = screen.getByRole("combobox", { name: "Planner thread" });
    expect(select).toHaveTextContent("No Code threads yet");

    rerender(<OctantSelectField aria-label="Planner thread" options={[]} value="" />);
    expect(select).not.toHaveTextContent("octant-select");
  });

  it("keeps an empty option id for form filters and FormData", async () => {
    const user = userEvent.setup();
    let submitted = "";
    render(
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          submitted = String(new FormData(event.currentTarget).get("quality") ?? "missing");
        }}
      >
        <OctantSelectField
          aria-label="Quality"
          defaultValue=""
          name="quality"
          options={[
            { id: "", label: "Provider default" },
            { id: "high", label: "high" },
          ]}
        />
        <OctantButton type="submit">Save</OctantButton>
      </form>,
    );

    expect(screen.getByRole("combobox", { name: "Quality" })).toHaveTextContent("Provider default");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(submitted).toBe("");

    await user.click(screen.getByRole("combobox", { name: "Quality" }));
    await user.click(await screen.findByRole("option", { name: "high" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(submitted).toBe("high");
  });

  it("restores the default option when the owning form resets", async () => {
    const user = userEvent.setup();
    render(
      <form noValidate>
        <OctantSelectField
          aria-label="Protocol preference"
          defaultValue="auto"
          name="protocol"
          options={[
            { id: "auto", label: "Automatic" },
            { id: "responses", label: "Responses" },
          ]}
        />
        <OctantButton type="reset">Reset</OctantButton>
      </form>,
    );

    await user.click(screen.getByRole("combobox", { name: "Protocol preference" }));
    await user.click(await screen.findByRole("option", { name: "Responses" }));
    expect(screen.getByRole("combobox", { name: "Protocol preference" })).toHaveTextContent(
      "Responses",
    );
    await user.click(screen.getByRole("button", { name: "Reset" }));
    expect(screen.getByRole("combobox", { name: "Protocol preference" })).toHaveTextContent(
      "Automatic",
    );
  });

  it("renders every occurrence of a group that appears in nonconsecutive segments", async () => {
    const user = userEvent.setup();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <OctantSelectField
        aria-label="Model"
        options={[
          { id: "a", group: "Recent", label: "A" },
          { id: "b", group: "Other", label: "B" },
          { id: "c", group: "Recent", label: "C" },
        ]}
      />,
    );

    await user.click(screen.getByRole("combobox", { name: "Model" }));
    expect(await screen.findByRole("option", { name: "A" })).toBeVisible();
    expect(await screen.findAllByText("Recent")).toHaveLength(2);
    expect(screen.getByRole("option", { name: "B" })).toBeVisible();
    expect(screen.getByRole("option", { name: "C" })).toBeVisible();
    expect(consoleError).not.toHaveBeenCalledWith(
      expect.stringMatching(/same key/i),
      expect.anything(),
    );
    consoleError.mockRestore();
  });

  it("says why an option is disabled on a second line in the option itself", async () => {
    const user = userEvent.setup();
    render(
      <OctantSelectField
        aria-label="Host"
        options={[
          { id: "a", label: "This computer" },
          { disabled: true, disabledReason: "Offline since 9:41", id: "b", label: "Studio" },
        ]}
        value="a"
      />,
    );
    await user.click(screen.getByRole("combobox", { name: "Host" }));
    // Named by its label alone; the reason is its description.
    const option = await screen.findByRole("option", { name: "Studio" });
    expect(option).toHaveAccessibleDescription("Offline since 9:41");
    expect(option).toHaveAttribute("aria-disabled", "true");
    expect(option).toHaveTextContent("Offline since 9:41");
    expect(option.querySelector(".oct-menu-detail")).toHaveTextContent("Offline since 9:41");
    expect(option).not.toHaveAttribute("title");
  });

  it("wraps a long word inside the list instead of cutting it at the edge", async () => {
    const user = userEvent.setup();
    const name = "OCTANT_EXPERIMENTAL_LANGUAGE_SERVER_EGRESS_DECISION_TIMEOUT_MS";
    render(<OctantSelectField aria-label="Part" options={[{ id: "a", label: name }]} value="a" />);
    await user.click(screen.getByRole("combobox", { name: "Part" }));
    const option = await screen.findByRole("option", { name });
    expect(option.firstElementChild).toHaveClass("min-w-0", "break-words");
  });

  it("chooses nothing by itself when the chosen option leaves the list", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    const options = [
      { id: "a", label: "First" },
      { id: "b", label: "Second" },
      { id: "c", label: "Third" },
    ];
    const field = (value: string, ids: ReadonlyArray<string>) => (
      <OctantSelectField
        aria-label="Part"
        onValueChange={onValueChange}
        options={options.filter((option) => ids.includes(option.id))}
        placeholder="Choose a part"
        value={value}
      />
    );
    const { rerender } = render(field("a", ["a", "b", "c"]));
    const trigger = screen.getByRole("combobox", { name: "Part" });
    await user.click(trigger);
    await user.click(await screen.findByRole("option", { name: "Second" }));
    expect(onValueChange).toHaveBeenCalledExactlyOnceWith("b");
    rerender(field("b", ["a", "b", "c"]));
    rerender(field("b", ["a", "c"]));
    expect(trigger).toHaveTextContent("Choose a part");
    expect(onValueChange).toHaveBeenCalledOnce();
  });
});
