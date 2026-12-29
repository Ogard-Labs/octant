import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { BrowserCapturesSetting } from "./BrowserCapturesSetting";

function renderRow() {
  const change = vi.fn();
  render(<BrowserCapturesSetting focused={false} kept={200} onSettingsChange={change} />);
  return { change, field: screen.getByRole("spinbutton", { name: "Captures kept per thread" }) };
}

describe("Captures kept per thread", () => {
  it("asks before a lower number deletes anything, and keeps the old one when refused", async () => {
    const user = userEvent.setup();
    const { change, field } = renderRow();

    await user.clear(field);
    await user.type(field, "3{Enter}");

    expect(
      await screen.findByRole("dialog", {
        name: "Keep only the newest 3 captures in each thread?",
      }),
    ).toBeVisible();
    expect(change).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(change).not.toHaveBeenCalled();
    expect(screen.getByRole("spinbutton", { name: "Captures kept per thread" })).toHaveValue(200);
  });

  it("saves a lower number once confirmed", async () => {
    const user = userEvent.setup();
    const { change, field } = renderRow();

    await user.clear(field);
    await user.type(field, "50{Enter}");
    await user.click(await screen.findByRole("button", { name: "Delete older captures" }));

    expect(change).toHaveBeenCalledWith({ browserCapturesPerThread: 50 });
  });

  it("saves a higher number without asking, and never the digits on the way to it", async () => {
    const user = userEvent.setup();
    const { change, field } = renderRow();

    await user.clear(field);
    await user.type(field, "300");
    expect(change).not.toHaveBeenCalled();
    await user.tab();

    expect(change).toHaveBeenCalledExactlyOnceWith({ browserCapturesPerThread: 300 });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
