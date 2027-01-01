import type { ShipClient } from "@octant/client-runtime/ship-client";
import { GIT_HOST_CREDENTIAL_REFERENCE, type ShipTarget } from "@octant/contracts";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { deliveryToolIsPresent, ShipPanel } from "./ShipPanel";

const threadId = "00000000-0000-4000-8000-000000000701";
const targetId = "00000000-0000-4000-8000-000000000702";
const revision = "1".repeat(40);
const digest = `sha256:${"a".repeat(64)}`;

const target = {
  id: targetId,
  extensionId: "ship-to-a-branch",
  displayName: "Public site",
  destination: {
    kind: "git-branch",
    remoteName: "origin",
    branch: "published",
    artifactDirectory: "dist",
  },
  enabled: true,
  credentialReference: "credential/site",
  version: 2,
  updatedAt: "2026-08-19T09:00:00.000Z",
} as unknown as ShipTarget;

function client(overrides: Partial<ShipClient> = {}): ShipClient {
  return {
    targets: vi.fn(async () => [target]),
    receipts: vi.fn(async () => []),
    observeBuild: vi.fn(async () => ({
      kind: "ship-build-observed" as const,
      observation: {
        targetId,
        revision,
        artifactDirectory: "dist",
        artifactDigest: digest,
        producedByRunId: "run-build-1",
        observedAt: "2026-08-19T09:00:00.000Z",
      },
    })),
    approve: vi.fn(async () => ({
      kind: "ship-approved" as const,
      approval: {
        approvalId: "host-approval-1",
        targetId,
        revision,
        artifactDigest: digest,
        expiresAt: "2026-08-19T09:02:00.000Z",
      },
    })),
    execute: vi.fn(async () => ({
      kind: "ship-plan",
      plan: {
        targetId,
        targetName: "Public site",
        destination: target.destination,
        revision,
        artifactDigest: digest,
        producedByRunId: "run-1",
      },
    })),
    ...overrides,
  } as unknown as ShipClient;
}

describe("delivering to somewhere you own", () => {
  it("states on an info tooltip that Octant runs no destination of its own and routes nothing through itself", async () => {
    render(<ShipPanel client={client()} threadId={threadId} />);

    // The statement lives on the pane bar's info tooltip, not in a paragraph.
    const info = await screen.findByRole("button", { name: /runs none of its own/i });
    expect(info).toHaveAccessibleName(/Nothing is routed through Octant/i);
  });

  it("draws the dialog's title block in place of its pane bar when it stands in a dialog", async () => {
    const onClose = vi.fn();
    const { container } = render(
      <ShipPanel
        allowConfiguration
        client={client()}
        onCloseDialog={onClose}
        threadId={threadId}
      />,
    );
    await screen.findByText("Public site");
    // A title in the dialog's title role with what delivery is under it, read
    // without opening a tip, and the close mark on the title's line.
    const title = screen.getByRole("heading", { level: 2, name: "Delivery destinations" });
    expect(title).toHaveClass("octant-dialog__title");
    expect(container.querySelector(".octant-dialog__description")).toHaveTextContent(
      "Octant delivers to a destination you already own and runs none of its own.",
    );
    expect(container.querySelector(".pane-bar")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("names the short and full revision, destination, digest, and build run before anyone approves anything", async () => {
    render(<ShipPanel client={client()} threadId={threadId} />);
    await screen.findByText("Public site");

    await userEvent.click(screen.getByRole("button", { name: "Review delivery" }));

    await waitFor(() =>
      expect(screen.getByText(/Deliver 111111111111 to origin\/published/)).toBeVisible(),
    );
    expect(screen.getByText(/no checkpoint here/i)).toBeVisible();
    expect(screen.getByRole("button", { name: "Approve delivery" })).toBeVisible();
    // What is approved is in view by itself, never folded away.
    expect(screen.getByText(revision)).toBeVisible();
    expect(screen.getByText(digest)).toBeVisible();
    expect(screen.getByText("run-1")).toBeVisible();
  });

  it("requests a host per-act approval for the exact reviewed plan before delivering", async () => {
    const approve = vi.fn(async () => ({
      kind: "ship-approved" as const,
      approval: {
        approvalId: "host-approval-42",
        targetId,
        revision,
        artifactDigest: digest,
        expiresAt: "2026-08-19T09:02:00.000Z",
      },
    }));
    const execute = vi.fn(async (command: Parameters<ShipClient["execute"]>[0]) => {
      if (command.kind === "plan-ship") {
        return {
          kind: "ship-plan" as const,
          plan: {
            targetId,
            targetName: "Public site",
            destination: target.destination,
            revision,
            artifactDigest: digest,
            producedByRunId: "run-1",
          },
        };
      }
      return {
        kind: "ship-receipt" as const,
        receipt: {
          receiptId: "00000000-0000-4000-8000-000000000703",
          targetId,
          destination: target.destination,
          revision,
          artifactDigest: digest,
          outcome: "published" as const,
          approvalId: "host-approval-42",
          observedAt: "2026-08-19T09:00:00.000Z",
        },
      };
    });
    render(
      <ShipPanel
        client={client({ approve: approve as never, execute: execute as never })}
        threadId={threadId}
      />,
    );
    await screen.findByText("Public site");
    await userEvent.click(screen.getByRole("button", { name: "Review delivery" }));
    await screen.findByRole("button", { name: "Approve delivery" });
    await userEvent.click(screen.getByRole("button", { name: "Approve delivery" }));

    await waitFor(() => expect(screen.getByText("Delivered.")).toBeVisible());
    expect(approve).toHaveBeenCalledWith({
      targetId,
      threadId,
      revision,
      artifactDigest: digest,
    });
    expect(execute).toHaveBeenLastCalledWith({
      kind: "ship",
      targetId,
      threadId,
      approvalId: "host-approval-42",
      revision,
      artifactDigest: digest,
    });
  });

  it("runs a watched build and shows the observed run and digest", async () => {
    const observeBuild = vi.fn(async () => ({
      kind: "ship-build-observed" as const,
      observation: {
        targetId,
        revision,
        artifactDirectory: "dist",
        artifactDigest: digest,
        producedByRunId: "run-build-9",
        observedAt: "2026-08-19T09:00:00.000Z",
      },
    }));
    render(
      <ShipPanel client={client({ observeBuild: observeBuild as never })} threadId={threadId} />,
    );
    await screen.findByText("Public site");

    await userEvent.click(screen.getByRole("button", { name: "Run build" }));

    await waitFor(() =>
      expect(screen.getByText("Watched the build of 111111111111")).toBeVisible(),
    );
    await userEvent.click(screen.getByText("Details"));
    expect(screen.getByText("run-build-9")).toBeVisible();
    expect(screen.getByText(digest)).toBeVisible();
    expect(observeBuild).toHaveBeenCalledWith({ targetId, threadId });
  });

  it("allows configuring a new git-branch destination, binding credentials, and enabling it", async () => {
    const disabledTarget = {
      ...target,
      enabled: false,
      credentialReference: undefined,
      version: 1,
    } as unknown as ShipTarget;
    const execute = vi.fn(async () => ({
      kind: "ship-targets" as const,
      targets: [disabledTarget],
    }));
    const targets = vi.fn(async () => [disabledTarget]);
    render(
      <ShipPanel
        allowConfiguration
        client={client({ targets: targets as never, execute: execute as never })}
        threadId={threadId}
      />,
    );

    await screen.findByText("Public site");
    await userEvent.click(screen.getByRole("button", { name: "Bind Git credentials" }));
    expect(execute).toHaveBeenCalledWith({
      kind: "bind-ship-credential",
      targetId,
      expectedVersion: 1,
      credentialReference: GIT_HOST_CREDENTIAL_REFERENCE,
    });

    await userEvent.type(screen.getByLabelText("Destination name"), "Docs");
    await userEvent.type(screen.getByLabelText("Destination branch"), "gh-pages");
    await userEvent.click(screen.getByRole("button", { name: "Add destination" }));
    expect(execute).toHaveBeenCalledWith({
      kind: "register-ship-target",
      threadId,
      displayName: "Docs",
      destination: {
        kind: "git-branch",
        remoteName: "origin",
        branch: "gh-pages",
        artifactDirectory: "dist",
      },
    });
  });

  it("shows the host's refusal rather than pretending the delivery happened", async () => {
    const shipClient = client({
      execute: vi.fn(async () => ({
        kind: "ship-refused",
        reason: "revision-not-reviewed",
        message: "This is not the revision that was reviewed.",
      })) as unknown as ShipClient["execute"],
    });
    render(<ShipPanel client={shipClient} threadId={threadId} />);
    await screen.findByText("Public site");

    await userEvent.click(screen.getByRole("button", { name: "Review delivery" }));

    await waitFor(() =>
      expect(screen.getByText("This is not the revision that was reviewed.")).toBeVisible(),
    );
  });

  it("is absent when no target is enabled and there is no delivery plan", async () => {
    const { container } = render(
      <ShipPanel
        client={client({ targets: vi.fn(async () => []) as unknown as ShipClient["targets"] })}
        threadId={threadId}
      />,
    );

    await waitFor(() => expect(container.firstChild).toBeNull());
    expect(deliveryToolIsPresent([])).toBe(false);
    expect(deliveryToolIsPresent([{ ...target, enabled: false }])).toBe(false);
    expect(deliveryToolIsPresent([target])).toBe(true);
  });

  it("renders nothing at all on a host with no ship surface", () => {
    const { container } = render(<ShipPanel threadId={threadId} />);

    expect(container.firstChild).toBeNull();
  });
});
