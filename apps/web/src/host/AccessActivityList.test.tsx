import type { AccessActivityClient } from "@octant/client-runtime/access-activity-client";
import type { AccessActivityEntry } from "@octant/contracts/access-activity";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { AccessActivityList } from "./AccessActivityList";

const at = "2026-11-22T20:00:00.000Z";
const phone = {
  kind: "device",
  deviceId: "00000000-0000-4000-8000-000000000b02",
  label: "Ada's phone",
} as const;

function client(pages: ReadonlyArray<ReadonlyArray<AccessActivityEntry>>): AccessActivityClient {
  let read = 0;
  return {
    readActivity: vi.fn(async () => ({ entries: pages[Math.min(read++, pages.length - 1)] ?? [] })),
    readNotices: vi.fn(async () => ({ notices: [] })),
    act: vi.fn(async () => ({ status: "done" as const })),
  };
}

describe("access activity", () => {
  it("keeps recorded devices distinct across refresh and uses the same alias when one acts", async () => {
    const entries: ReadonlyArray<AccessActivityEntry> = [
      {
        kind: "removed",
        entryId: "entry-removed",
        at,
        deviceId: "tablet-id",
        deviceLabel: phone.label,
        reason: "revoked",
        actor: phone,
      },
      {
        kind: "added",
        entryId: "entry-added",
        at,
        deviceId: phone.deviceId,
        deviceLabel: "Old label",
        accessLevel: "full",
        actor: { kind: "agent", grantId: "private-grant", name: "Build bot" },
      },
    ];
    const before = JSON.stringify(entries);
    const value = client([entries, entries.toReversed()]);
    const view = (enabled: boolean, revision: number) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <AccessActivityList changeRevision={revision} client={value} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(view(false, 0));
    expect(await screen.findByText("Ada's phone removed")).toBeVisible();
    mounted.rerender(view(true, 0));
    const rows = () => screen.getAllByRole("listitem");
    expect(rows()[0]).toHaveTextContent("Recorded device 1 removed");
    expect(rows()[0]).toHaveTextContent("By Recorded device 2");
    expect(rows()[1]).toHaveTextContent("Recorded device 2 added at Full");
    expect(rows()[1]).toHaveTextContent("By Recorded agent 1");
    mounted.rerender(view(true, 1));
    await waitFor(() => expect(rows()[0]).toHaveTextContent("Recorded device 2 added at Full"));
    expect(mounted.container.innerHTML).not.toMatch(
      /Ada|Old label|Build bot|tablet-id|private-grant|00000000/,
    );
    mounted.rerender(view(false, 1));
    expect(rows()[0]).toHaveTextContent("Old label added at Full");
    expect(rows()[0]).toHaveTextContent("By the agent Build bot");
    expect(JSON.stringify(entries)).toBe(before);
    expect(value.readActivity).toHaveBeenCalledTimes(2);
  });

  it("lists devices added, re-leveled and removed with who did each, and re-reads when the feed moves", async () => {
    const value = client([
      [],
      [
        {
          kind: "removed",
          entryId: "00000000-0000-4000-8000-000000000a03",
          at,
          deviceId: "00000000-0000-4000-8000-000000000b03",
          deviceLabel: "Tablet",
          reason: "revoked",
          actor: phone,
        },
        {
          kind: "relevelled",
          entryId: "00000000-0000-4000-8000-000000000a02",
          at,
          deviceId: "00000000-0000-4000-8000-000000000b03",
          deviceLabel: "Tablet",
          previousLevel: "full",
          accessLevel: "read-only",
          actor: { kind: "local-person" },
        },
        {
          kind: "added",
          entryId: "00000000-0000-4000-8000-000000000a01",
          at,
          deviceId: "00000000-0000-4000-8000-000000000b03",
          deviceLabel: "Tablet",
          accessLevel: "full",
          actor: {
            kind: "agent",
            grantId: "00000000-0000-4000-8000-000000000e01",
            name: "Build bot",
          },
        },
      ],
    ]);
    const { rerender } = render(<AccessActivityList changeRevision={0} client={value} />);
    expect(
      await screen.findByText(
        "No device has been added, removed or given another access level yet.",
      ),
    ).toBeTruthy();

    rerender(<AccessActivityList changeRevision={1} client={value} />);
    expect(await screen.findByText("Tablet removed")).toBeTruthy();
    expect(screen.getByText("Tablet changed from Full to Read only")).toBeTruthy();
    expect(screen.getByText("Tablet added at Full")).toBeTruthy();
    expect(screen.getByText(/By Ada's phone/)).toBeTruthy();
    expect(screen.getByText(/By you on this computer/)).toBeTruthy();
    expect(screen.getByText(/By the agent Build bot/)).toBeTruthy();
    await waitFor(() => expect(value.readActivity).toHaveBeenCalledTimes(2));
  });
});
