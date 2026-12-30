import type { NewDeviceAlertsClient } from "@octant/client-runtime/new-device-alerts-client";
import { decodeNewDeviceAlertList, type NewDeviceAlertList } from "@octant/contracts";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { NewDeviceAlerts } from "./NewDeviceAlerts";

const tablet = {
  kind: "paired-device",
  alertId: "00000000-0000-4000-8000-000000000a01",
  deviceId: "00000000-0000-4000-8000-000000000a02",
  name: "Tablet",
  deviceKeyFingerprint: "c".repeat(64),
  raisedAt: "2026-11-19T22:00:00.000Z",
  privateAddress: "100.101.102.106",
} as const;

const phone = {
  kind: "paired-device",
  alertId: "00000000-0000-4000-8000-000000000b01",
  deviceId: "00000000-0000-4000-8000-000000000b02",
  name: "Ada's phone",
  deviceKeyFingerprint: "d".repeat(64),
  raisedAt: "2026-11-19T22:05:00.000Z",
  privateAddress: "192.168.1.20",
} as const;

function client(raw: {
  readonly alerts: ReadonlyArray<typeof tablet | typeof phone>;
  readonly removesHere: boolean;
}): NewDeviceAlertsClient & {
  readonly dismissed: string[];
} {
  const list: NewDeviceAlertList = decodeNewDeviceAlertList(raw);
  const dismissed: string[] = [];
  return {
    dismissed,
    read: vi.fn(async () => list),
    dismiss: vi.fn(async (alertId: string) => {
      dismissed.push(alertId);
      return true;
    }),
  };
}

describe("new-device alerts", () => {
  it("masks both device keys and addresses and acts on the original IDs after reorder", async () => {
    const initial = client({ alerts: [tablet, phone], removesHere: true });
    const reordered = client({ alerts: [phone, tablet], removesHere: true });
    const remove = vi.fn(async () => undefined);
    const view = (enabled: boolean, alerts: NewDeviceAlertsClient) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <NewDeviceAlerts client={alerts} onRemoveDevice={remove} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(view(false, initial));
    // The key waits behind its fold until it is asked for.
    await screen.findByText("Tablet paired with this computer");
    expect(screen.getByText(phone.deviceKeyFingerprint)).not.toBeVisible();
    for (const fold of screen.getAllByText("Device key fingerprint")) {
      await userEvent.click(fold);
    }
    expect(screen.getByText(phone.deviceKeyFingerprint)).toBeVisible();
    mounted.rerender(view(true, initial));
    expect(screen.getByText("New device 1 paired with this computer")).toBeVisible();
    expect(screen.getByText("New device 2 paired with this computer")).toBeVisible();
    mounted.rerender(view(true, reordered));
    await waitFor(() =>
      expect(screen.getAllByRole("listitem")[0]).toHaveTextContent("New device 2 paired"),
    );
    expect(mounted.container.innerHTML).not.toMatch(
      /Ada|Tablet|192\.168|100\.101|c{64}|d{64}|00000000/,
    );
    await userEvent.click(screen.getByRole("button", { name: "Dismiss New device 2" }));
    await userEvent.click(
      screen.getByRole("button", { name: "Remove New device 2 from this computer" }),
    );
    expect(reordered.dismissed).toEqual([phone.alertId]);
    expect(remove).toHaveBeenCalledWith(phone.deviceId);
    mounted.rerender(view(false, reordered));
    expect(screen.getByText(tablet.deviceKeyFingerprint)).toBeVisible();
    expect(screen.getByRole("button", { name: "Dismiss Ada's phone" })).toBeVisible();
  });

  it("names each new device and its private address, and says where to remove it from on a device that cannot", async () => {
    render(<NewDeviceAlerts client={client({ alerts: [tablet, phone], removesHere: false })} />);
    expect(await screen.findByText("Tablet paired with this computer")).toBeTruthy();
    expect(screen.getByText("Ada's phone paired with this computer")).toBeTruthy();
    expect(screen.getByText(/100\.101\.102\.106/)).toBeTruthy();
    expect(screen.getByText(/192\.168\.1\.20/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
    expect(screen.getAllByText(/remove it from a window on this computer/i)).toHaveLength(2);
  });

  it("lets a window dismiss a paired device's alert or remove the device", async () => {
    const alerts = client({ alerts: [phone], removesHere: true });
    const removed: string[] = [];
    render(
      <NewDeviceAlerts
        client={alerts}
        onRemoveDevice={async (deviceId) => void removed.push(deviceId)}
      />,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Dismiss Ada's phone" }));
    await waitFor(() => expect(alerts.dismissed).toEqual([phone.alertId]));
    await act(async () => {
      await userEvent.click(
        screen.getByRole("button", { name: "Remove Ada's phone from this computer" }),
      );
    });
    expect(removed).toEqual([phone.deviceId]);
  });
});
