// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { CustomSnoozeTime } from "./CustomSnoozeTime";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock("../ui/Icon", () => ({ Icon: () => null }));
vi.mock("../ui/BottomSheet", () => ({ BottomSheet: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

describe("snoozing until a chosen time", () => {
  let root: Root;
  let container: HTMLElement;
  const onSnooze = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2026, 11, 26, 14, 30) });
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() =>
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(CustomSnoozeTime, {
            subject: "Plan the launch",
            busy: false,
            onLeave: { label: "Cancel", onPress: () => undefined },
            onSnooze,
          }),
        }),
      ),
    );
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    onSnooze.mockReset();
    vi.useRealTimers();
  });

  const field = (label: string) => {
    const input = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
    if (input === null) throw new Error(`No ${label} field`);
    return input;
  };
  const type = (label: string, value: string) =>
    act(() => {
      const input = field(label);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const press = () =>
    act(() =>
      container.querySelector<HTMLElement>('[data-testid="mobile-snooze-custom-save"]')?.click(),
    );

  it("starts at nine tomorrow and offers no day that has passed", () => {
    expect(field("Date").value).toBe("2026-12-27");
    expect(field("Date").min).toBe("2026-12-26");
    expect(field("Time").value).toBe("09:00");
    press();
    expect(onSnooze).toHaveBeenCalledWith(new Date(2026, 11, 27, 9, 0).toISOString());
  });

  it("changes the day without the time and the time without the day", () => {
    type("Date", "2027-02-01");
    type("Time", "16:45");
    press();
    expect(onSnooze).toHaveBeenCalledWith(new Date(2027, 1, 1, 16, 45).toISOString());
  });

  it("asks for a time in the future and sends nothing", () => {
    type("Date", "2026-12-26");
    expect(container.textContent).toContain("Choose a time in the future.");
    press();
    expect(onSnooze).not.toHaveBeenCalled();
    type("Time", "14:31");
    expect(container.textContent).not.toContain("Choose a time in the future.");
    // The minute turns while the sheet stands open.
    act(() => vi.advanceTimersByTime(60_000));
    expect(container.textContent).toContain("Choose a time in the future.");
  });
});
