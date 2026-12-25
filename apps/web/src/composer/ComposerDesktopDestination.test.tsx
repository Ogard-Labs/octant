import type { DesktopPaneClient } from "@octant/client-runtime/desktop-pane-client";
import { decodeDesktopPaneAnswer } from "@octant/contracts/desktop-lease";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  ComposerDesktopDestination,
  notifyDesktopLeasesChanged,
  useThreadDesktopDestination,
} from "./ComposerDesktopDestination";
import { ThreadComposer } from "./ThreadComposer";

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
    <ThreadComposer
      input={<textarea aria-label="Message" className="composer-input" />}
      presentation="follow-up"
      row={{
        extras: <ComposerDesktopDestination state={destination} />,
        actions: {
          kind: "send",
          send: { ariaLabel: "Send", onSend: () => props.onSend(destination.selectionForSend) },
        },
      }}
    />
  );
}

/** Opens Computer destination in the plus menu and answers what it offers. */
async function openDestinations(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("button", { name: "Thread actions" }));
  await user.click(await screen.findByRole("menuitem", { name: /^Computer destination/ }));
  return screen.findAllByRole("menuitemradio");
}

/** What the strip says about the destination, or nothing at the default. */
function strip() {
  return within(screen.getByRole("group", { name: "Where and how the thread runs" }));
}

describe("ComposerDesktopDestination", () => {
  it("works on This Mac until a person picks a ready lease in the plus menu, then names it in the strip", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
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

    await waitFor(() => expect(client.request).toHaveBeenCalled());
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenLastCalledWith(undefined);
    expect(strip().queryByRole("button")).not.toBeInTheDocument();

    const choices = await openDestinations(user);
    expect(choices.map((choice) => choice.textContent)).toEqual(["This Mac", "Desktop · E2B"]);
    expect(choices[0]).toHaveAttribute("aria-checked", "true");
    fireEvent.click(choices[1] as HTMLElement);
    await screen.findByText("Desktop · E2B");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenLastCalledWith({ kind: "desktop-lease", leaseId: LEASE_A });

    // The strip names what is on, and pressing it goes back to the default.
    await user.click(
      strip().getByRole("button", {
        name: "Computer destination: Desktop · E2B. Go back to the default",
      }),
    );
    expect(strip().queryByRole("button")).not.toBeInTheDocument();
    // The mark left with the keyboard on it, so the keyboard is on the plus.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Thread actions" })).toHaveFocus(),
    );
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenLastCalledWith(undefined);
  });

  it("preserves the single-lease headless default and disambiguates two simultaneous leases", async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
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
    const alone = await openDestinations(user);
    expect(alone.map((choice) => choice.textContent)).toEqual([
      "Auto (Desktop · This host)",
      "Desktop · This host",
    ]);
    await user.keyboard("{Escape}{Escape}");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenLastCalledWith(undefined);

    // Second ready lease starts: both leases appear numbered and can be explicitly picked.
    leases = [
      readyLease(LEASE_A, "host-local", "2026-12-11T14:00:00.000Z"),
      readyLease(LEASE_B, "e2b", "2026-12-11T14:05:00.000Z"),
    ];
    act(() => notifyDesktopLeasesChanged(THREAD_ID));
    await waitFor(() => expect(client.request).toHaveBeenCalledTimes(2));
    await openDestinations(user);
    expect(await screen.findByRole("menuitemradio", { name: "Choose desktop" })).toBeVisible();
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Desktop 2 · E2B" }));
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenLastCalledWith({ kind: "desktop-lease", leaseId: LEASE_B });

    // Lease B is released before send: keeps stale selection visible and sends its leaseId so the server refuses visibly.
    leases = [readyLease(LEASE_A, "host-local", "2026-12-11T14:00:00.000Z")];
    act(() => notifyDesktopLeasesChanged(THREAD_ID));
    expect(await strip().findByText("Desktop 2 · E2B (ended)")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenLastCalledWith({ kind: "desktop-lease", leaseId: LEASE_B });
  });
});
