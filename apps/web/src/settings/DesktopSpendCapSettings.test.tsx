import type { DesktopPaneClient } from "@octant/client-runtime/desktop-pane-client";
import type { DesktopPaneAnswer, DesktopPaneRequest } from "@octant/contracts/desktop-lease";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { DesktopSpendCapSettings } from "./DesktopSpendCapSettings";

function hostWith(cap: number | undefined, spent = 0) {
  let current = cap;
  const request = vi.fn(async (sent: DesktopPaneRequest): Promise<DesktopPaneAnswer> => {
    if (sent.kind === "set-spend-cap") current = sent.monthlyCapUsdCents;
    return {
      status: "spend",
      summary: {
        month: "2026-10",
        spentUsdCents: spent,
        ...(current === undefined ? {} : { monthlyCapUsdCents: current }),
      },
    };
  });
  const client: Pick<DesktopPaneClient, "request"> = { request };
  return { client, request };
}

describe("DesktopSpendCapSettings", () => {
  it("keeps the cap draft without rendering or submitting it while spending is hidden", async () => {
    const { client, request } = hostWith(73_400, 5_671);
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <DesktopSpendCapSettings client={client} />
      </SettingsDisplayMaskContext>
    );
    const { rerender } = render(pane(false));
    const label = "Monthly cap in US dollars";
    const input = await screen.findByRole("spinbutton", { name: label });
    expect(input).toHaveValue(734);
    expect(screen.getByRole("status")).toHaveTextContent("$56.71 of $734.00");
    fireEvent.change(input, { target: { value: "926" } });
    const set = screen.getByRole("button", { name: "Set cap" });
    const clear = screen.getByRole("button", { name: "Turn off" });
    expect(set).toBeEnabled();

    rerender(pane(true));
    expect(screen.queryByRole("spinbutton", { name: label })).toBeNull();
    const hidden = screen.getByRole("textbox", { name: label });
    expect(hidden).toHaveValue("••••");
    expect(hidden).toHaveAttribute("readonly");
    expect(screen.getByRole("status")).toHaveTextContent(/hidden/);
    expect(document.body.innerHTML).not.toMatch(/56\.71|734|926/);
    expect(set).toBeDisabled();
    expect(clear).toBeDisabled();
    fireEvent.click(set);
    fireEvent.click(clear);
    expect(request).toHaveBeenCalledOnce();

    rerender(pane(false));
    const restored = screen.getByRole("spinbutton", { name: label });
    expect(restored).toHaveValue(926);
    // The stepper also holds unfinished edits that haven't reached the setting yet.
    restored.focus();
    fireEvent.change(restored, { target: { value: "1234567" } });
    expect(restored).toHaveAccessibleDescription("Up to 999999 USD");
    rerender(pane(true));
    expect(document.body.innerHTML).not.toMatch(/1234567|999999|926/);
    rerender(pane(false));
    const unfinished = screen.getByRole("spinbutton", { name: label });
    expect(unfinished).toHaveValue(1234567);
    expect(set).toBeDisabled();
    fireEvent.click(set);
    expect(request).toHaveBeenCalledOnce();
    fireEvent.change(unfinished, { target: { value: "" } });
    rerender(pane(true));
    rerender(pane(false));
    expect(set).toBeDisabled();
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "381" } });
    expect(set).toBeEnabled();
    await userEvent.setup().click(set);
    expect(request).toHaveBeenLastCalledWith({ kind: "set-spend-cap", monthlyCapUsdCents: 38_100 });
  });

  it("keeps an unfinished edit made while Turn off is pending", async () => {
    const off = Promise.withResolvers<DesktopPaneAnswer>();
    const { client, request } = hostWith(73_400);
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <DesktopSpendCapSettings client={client} />
      </SettingsDisplayMaskContext>
    );
    const { rerender } = render(pane(false));
    const input = await screen.findByRole("spinbutton");
    request.mockReturnValueOnce(off.promise);
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    fireEvent.change(input, { target: { value: "1234567" } });
    rerender(pane(true));
    await act(async () => {
      off.resolve({ status: "spend", summary: { month: "2026-10", spentUsdCents: 0 } });
    });
    rerender(pane(false));
    expect(screen.getByRole("status")).toHaveTextContent("Off.");
    expect(screen.getByRole("spinbutton")).toHaveValue(1234567);
    expect(screen.getByRole("button", { name: "Set cap" })).toBeDisabled();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("projects late reads and writes with the current display setting and keeps the raw cents", async () => {
    const read = Promise.withResolvers<DesktopPaneAnswer>();
    const write = Promise.withResolvers<DesktopPaneAnswer>();
    const request = vi.fn<DesktopPaneClient["request"]>((sent) =>
      sent.kind === "spend" ? read.promise : write.promise,
    );
    const client = { request };
    const pane = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <DesktopSpendCapSettings client={client} />
      </SettingsDisplayMaskContext>
    );
    const { rerender } = render(pane(false));
    rerender(pane(true));
    await act(async () => {
      read.resolve({ status: "spend", summary: { month: "2026-10", spentUsdCents: 8_713 } });
    });
    expect(screen.getByRole("status")).toHaveTextContent(/Off.*hidden/);
    expect(document.body.innerHTML).not.toContain("87.13");
    expect(screen.getByRole("button", { name: "Set cap" })).toBeDisabled();
    rerender(pane(false));
    expect(screen.getByRole("status")).toHaveTextContent("Off. $87.13 counted this month.");
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "946" } });
    fireEvent.click(screen.getByRole("button", { name: "Set cap" }));
    expect(request).toHaveBeenLastCalledWith({ kind: "set-spend-cap", monthlyCapUsdCents: 94_600 });
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "817" } });
    rerender(pane(true));
    await act(async () => {
      write.resolve({
        status: "spend",
        summary: { month: "2026-10", spentUsdCents: 9_821, monthlyCapUsdCents: 94_600 },
      });
    });
    expect(document.body.innerHTML).not.toMatch(/87\.13|98\.21|946|817/);
    expect(screen.getByRole("button", { name: "Turn off" })).toBeDisabled();
    rerender(pane(false));
    expect(screen.getByRole("status")).toHaveTextContent("$98.21 of $946.00");
    expect(screen.getByRole("spinbutton")).toHaveValue(817);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("says desktops that bill are off until a cap is set, and sets the one the person typed", async () => {
    const user = userEvent.setup();
    const { client, request } = hostWith(undefined, 125);
    render(<DesktopSpendCapSettings client={client} />);

    expect(await screen.findByText("Off. $1.25 counted this month.")).toBeTruthy();
    const field = screen.getByLabelText("Monthly cap in US dollars");
    expect(field).toHaveValue(50);
    expect(screen.getByText("USD")).toBeTruthy();
    await user.clear(field);
    await user.type(field, "80");
    await user.click(screen.getByRole("button", { name: "Set cap" }));

    expect(request).toHaveBeenLastCalledWith({ kind: "set-spend-cap", monthlyCapUsdCents: 8_000 });
    expect(await screen.findByText("$1.25 of $80.00 counted this month (UTC).")).toBeTruthy();
  });

  it("turns billed desktops off again by clearing the cap", async () => {
    const user = userEvent.setup();
    const { client, request } = hostWith(5_000);
    render(<DesktopSpendCapSettings client={client} />);
    await user.click(await screen.findByRole("button", { name: "Turn off" }));
    expect(request).toHaveBeenLastCalledWith({ kind: "set-spend-cap" });
    expect(await screen.findByText("Off. $0.00 counted this month.")).toBeTruthy();
  });

  it("offers nothing to change in a window the host does not answer, such as a paired device", async () => {
    const request = vi.fn(
      async (): Promise<DesktopPaneAnswer> => ({
        status: "refused",
        reason: "spend-cap-local-only",
      }),
    );
    render(<DesktopSpendCapSettings client={{ request }} />);
    expect(await screen.findByText("Set on the computer Octant runs on.")).toBeTruthy();
    expect(screen.queryByLabelText("Monthly cap in US dollars")).toBeNull();
    expect(screen.queryByRole("button", { name: "Set cap" })).toBeNull();
  });
});
