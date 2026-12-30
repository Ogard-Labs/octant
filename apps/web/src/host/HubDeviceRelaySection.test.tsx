import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { HubAdministrationOperation } from "../shell/hostBridge";
import HubDeviceRelaySection from "./HubDeviceRelaySection";

type Answer = { readonly status: number; readonly body: unknown };

function renderRelay(options: {
  readonly enabled?: boolean;
  readonly devices?: ReadonlyArray<{ deviceId: string; allowed: boolean }>;
  readonly answers?: Partial<Record<HubAdministrationOperation, Answer>>;
}) {
  const calls: Array<{ operation: HubAdministrationOperation; body: unknown }> = [];
  const request = vi.fn(async (operation: HubAdministrationOperation, sent?: unknown) => {
    calls.push({ operation, body: sent });
    return options.answers?.[operation] ?? { status: 200, body: { status: "changed" } };
  });
  const onChanged = vi.fn(async () => undefined);
  render(
    <HubDeviceRelaySection
      body={{
        hub: { enabled: options.enabled ?? false, hosts: 2, tunnels: 1 },
        devices: options.devices ?? [],
      }}
      deviceNames={new Map([["phone-1", "Henrik's phone"]])}
      onChanged={onChanged}
      request={request}
    />,
  );
  return { calls, onChanged };
}

describe("HubDeviceRelaySection", () => {
  it("turns the device relay on", async () => {
    const user = userEvent.setup();
    const { calls, onChanged } = renderRelay({});
    await user.click(screen.getByRole("switch", { name: "Device relay" }));
    expect(calls).toEqual([{ operation: "relay", body: { enabled: true } }]);
    expect(
      await screen.findByText("Device relay is on. Only devices you allow can connect."),
    ).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalled();
  });

  it("allows one paired device through the relay, by name", async () => {
    const user = userEvent.setup();
    const { calls } = renderRelay({
      enabled: true,
      devices: [{ deviceId: "phone-1", allowed: false }],
    });
    expect(screen.getByText("Private network only")).toBeInTheDocument();
    await user.click(screen.getByRole("switch", { name: "Let Henrik's phone through the relay" }));
    expect(calls).toEqual([
      { operation: "relay-device", body: { deviceId: "phone-1", allowed: true } },
    ]);
    expect(
      await screen.findByText("Henrik's phone may reach this computer through the relay."),
    ).toBeInTheDocument();
  });

  it("withdraws an allowed device, and says why the host refused one it no longer knows", async () => {
    const user = userEvent.setup();
    renderRelay({
      enabled: true,
      devices: [{ deviceId: "phone-1", allowed: true }],
      answers: {
        "relay-device": { status: 409, body: { status: "refused", kind: "unknown-device" } },
      },
    });
    await user.click(screen.getByRole("switch", { name: "Let Henrik's phone through the relay" }));
    expect(
      await screen.findByText("That device is no longer paired with this computer."),
    ).toBeInTheDocument();
  });

  it("asks for the relay before a device can be allowed, but still lets one be withdrawn", () => {
    renderRelay({
      devices: [
        { deviceId: "phone-1", allowed: false },
        { deviceId: "laptop-1", allowed: true },
      ],
    });
    expect(screen.getByText("Turn on Device relay to allow a paired device.")).toBeInTheDocument();
    expect(
      screen.getByRole("switch", { name: "Let Henrik's phone through the relay" }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(
      screen.getByRole("switch", { name: "Let A paired device through the relay" }),
    ).not.toHaveAttribute("aria-disabled", "true");
  });
});
