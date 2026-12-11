import type { DesktopPaneClient } from "@octant/client-runtime/desktop-pane-client";
import { decodeDesktopPaneAnswer } from "@octant/contracts/desktop-lease";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  ComposerDesktopDestination,
  notifyDesktopLeasesChanged,
  useThreadDesktopDestination,
} from "./ComposerDesktopDestination";

const THREAD_ID = "90000000-0000-4000-8000-000000000001";
const LEASE_A = "90000000-0000-4000-8000-0000000000a1";
const LEASE_B = "90000000-0000-4000-8000-0000000000b2";

const PROVIDERS = [
  { providerId: "e2b", displayName: "E2B", locality: "cloud", billed: true },
  { providerId: "host-local", displayName: "This host", locality: "host-local", billed: false },
] as const;

function readyLease(leaseId: string, providerId: "e2b" | "host-local", requestedAt: string) {
  return {
    leaseId,
    owner: { mode: "code", threadId: THREAD_ID },
    providerId,
    locality: providerId === "e2b" ? "cloud" : "host-local",
    billed: providerId === "e2b",
    state: "ready",
    requestedAt,
    updatedAt: requestedAt,
    expiresAt: "2026-12-11T15:00:00.000Z",
    maximumExpiresAt: "2026-12-11T18:00:00.000Z",
    idleMinutes: 15,
  };
}

function Harness(props: {
  readonly client: Pick<DesktopPaneClient, "request">;
  readonly onSend: (destination: unknown) => void;
}) {
  const destination = useThreadDesktopDestination({
    client: props.client,
    threadId: THREAD_ID,
    enabled: true,
  });
  return (
    <div>
      <ComposerDesktopDestination state={destination} />
      <button type="button" onClick={() => props.onSend(destination.selectionForSend)}>
        Send
      </button>
    </div>
  );
}

describe("ComposerDesktopDestination", () => {
  it("shows This Mac by default on a Mac with a screen and lets a person select a ready lease", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    const client = {
      request: vi.fn<DesktopPaneClient["request"]>(async () =>
        decodeDesktopPaneAnswer({
          status: "overview",
          hostScreen: true,
          leases: [readyLease(LEASE_A, "e2b", "2026-12-11T14:00:00.000Z")],
          providers: [...PROVIDERS],
          start: { status: "refused", reason: "lease-limit" },
        }),
      ),
    };
    render(<Harness client={client} onSend={onSend} />);

    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Computer destination" })).toHaveTextContent(
        "This Mac",
      ),
    );
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenLastCalledWith(undefined);

    await user.click(screen.getByRole("combobox", { name: "Computer destination" }));
    await user.click(await screen.findByRole("option", { name: "Desktop · E2B" }));
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenLastCalledWith({ kind: "desktop-lease", leaseId: LEASE_A });
  });

  it("preserves the single-lease headless default and disambiguates two simultaneous leases", async () => {
    const user = userEvent.setup();
    const onSend = vi.fn();
    let leases = [readyLease(LEASE_A, "host-local", "2026-12-11T14:00:00.000Z")];
    const client = {
      request: vi.fn<DesktopPaneClient["request"]>(async () =>
        decodeDesktopPaneAnswer({
          status: "overview",
          leases,
          providers: [...PROVIDERS],
          start: { status: "refused", reason: "lease-limit" },
        }),
      ),
    };
    render(<Harness client={client} onSend={onSend} />);

    // Single ready lease on headless host: Auto default sends undefined so server binds it automatically.
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Computer destination" })).toHaveTextContent(
        "Auto (Desktop · This host)",
      ),
    );
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenLastCalledWith(undefined);

    // Second ready lease starts: both leases appear numbered and can be explicitly picked.
    leases = [
      readyLease(LEASE_A, "host-local", "2026-12-11T14:00:00.000Z"),
      readyLease(LEASE_B, "e2b", "2026-12-11T14:05:00.000Z"),
    ];
    act(() => notifyDesktopLeasesChanged(THREAD_ID));
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Computer destination" })).toHaveTextContent(
        "Choose desktop",
      ),
    );
    await user.click(screen.getByRole("combobox", { name: "Computer destination" }));
    await user.click(await screen.findByRole("option", { name: "Desktop 2 · E2B" }));
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenLastCalledWith({ kind: "desktop-lease", leaseId: LEASE_B });

    // Lease B is released before send: keeps stale selection visible and sends its leaseId so the server refuses visibly.
    leases = [readyLease(LEASE_A, "host-local", "2026-12-11T14:00:00.000Z")];
    act(() => notifyDesktopLeasesChanged(THREAD_ID));
    await waitFor(() =>
      expect(screen.getByRole("combobox", { name: "Computer destination" })).toHaveTextContent(
        "Desktop 2 · E2B (ended)",
      ),
    );
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenLastCalledWith({ kind: "desktop-lease", leaseId: LEASE_B });
  });
});
