import type { CanvasId } from "@octant/contracts/canvas";
import type {
  CanvasPublicShareList,
  CanvasPublicShareRecord,
} from "@octant/contracts/canvas-public-share";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CanvasPublicLinksSection } from "./CanvasPublicLinksSection";

const canvasId = "11111111-1111-4111-8111-111111111111" as CanvasId;
const shareId = "AAAAAAAAAAAAAAAAAAAAAA";

function record(overrides: Record<string, unknown> = {}): CanvasPublicShareRecord {
  return {
    publicShareId: shareId,
    canvasId,
    url: "https://canvas.octant.sh/s/AAAAAAAAAAAAAAAAAAAAAA",
    serviceUrl: "https://canvas.octant.sh",
    versionId: "22222222-2222-4222-8222-222222222222",
    sequence: 1,
    publishedAt: "2026-10-01T10:00:00.000Z",
    updatedAt: "2026-10-01T10:00:00.000Z",
    expiresAt: null,
    passwordProtected: true,
    status: "active",
    ...overrides,
  } as unknown as CanvasPublicShareRecord;
}

function list(
  shares: ReadonlyArray<CanvasPublicShareRecord>,
  enabled = true,
): CanvasPublicShareList {
  return {
    schemaVersion: 1,
    kind: "canvas-public-share-list",
    canvasId,
    enabled,
    serviceUrl: "https://canvas.octant.sh",
    shares,
  } as unknown as CanvasPublicShareList;
}

describe("CanvasPublicLinksSection", () => {
  it("shows the published version, status, expiry and password badge for a current link", async () => {
    render(
      <CanvasPublicLinksSection
        canvasId={canvasId}
        headSequence={1}
        onList={vi.fn(async () => list([record()]))}
        onRevoke={vi.fn()}
        onUpdate={vi.fn()}
      />,
    );

    const row = await screen.findByTestId(`canvas-public-link-${shareId}`);
    expect(row).toHaveTextContent("https://canvas.octant.sh/s/AAAAAAAAAAAAAAAAAAAAAA");
    expect(row).toHaveTextContent("Published version 1");
    expect(row).not.toHaveTextContent("is newer");
    expect(row).toHaveTextContent("Active");
    expect(row).toHaveTextContent("Never expires");
    expect(row).toHaveTextContent("Password");
  });

  it("compares each published version with the latest Canvas, including past links", async () => {
    const previous = record({
      publicShareId: "BBBBBBBBBBBBBBBBBBBBBB",
      url: "https://canvas.octant.sh/s/BBBBBBBBBBBBBBBBBBBBBB",
      status: "revoked",
    });
    const active = record({ sequence: 3 });
    const onList = vi.fn(async () => list([active, previous]));
    const { rerender } = render(
      <CanvasPublicLinksSection canvasId={canvasId} headSequence={3} onList={onList} />,
    );

    const latest = await screen.findByTestId(`canvas-public-link-${shareId}`);
    expect(latest).toHaveTextContent("Published version 3");
    expect(latest).not.toHaveTextContent("is newer");
    const past = screen.getByTestId(`canvas-public-link-${previous.publicShareId}`);
    expect(past).toHaveTextContent("Published version 1 · Version 3 is newer.");
    rerender(<CanvasPublicLinksSection canvasId={canvasId} headSequence={4} onList={onList} />);
    expect(latest).toHaveTextContent("Published version 3 · Version 4 is newer.");
    expect(past).toHaveTextContent("Published version 1 · Version 4 is newer.");
  });

  it("copies the link address to the clipboard", async () => {
    const user = userEvent.setup();
    const copyText = vi.fn(async () => undefined);
    render(
      <CanvasPublicLinksSection
        canvasId={canvasId}
        headSequence={1}
        copyText={copyText}
        onList={vi.fn(async () => list([record()]))}
        onRevoke={vi.fn()}
        onUpdate={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Copy link" }));

    expect(copyText).toHaveBeenCalledWith("https://canvas.octant.sh/s/AAAAAAAAAAAAAAAAAAAAAA");
    expect(await screen.findByText("Link copied.")).toBeVisible();
  });

  it("lets a paired reader copy links without offering owner actions", async () => {
    const user = userEvent.setup();
    const copyText = vi.fn(async () => undefined);
    const reading = Promise.withResolvers<CanvasPublicShareList>();
    render(
      <CanvasPublicLinksSection
        canvasId={canvasId}
        headSequence={1}
        copyText={copyText}
        onList={() => reading.promise}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Reading public links…");
    await act(async () => reading.resolve(list([record()])));
    await user.click(await screen.findByRole("button", { name: "Copy link" }));
    expect(copyText).toHaveBeenCalledWith(record().url);
    expect(screen.queryByRole("button", { name: "Update" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revoke" })).not.toBeInTheDocument();
  });

  it("opens the export dialog when the person chooses Update", async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn();
    render(
      <CanvasPublicLinksSection
        canvasId={canvasId}
        headSequence={1}
        onList={vi.fn(async () => list([record()]))}
        onRevoke={vi.fn()}
        onUpdate={onUpdate}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Update" }));

    expect(onUpdate).toHaveBeenCalledExactlyOnceWith(record().url);
  });

  it("keeps Copy and Revoke but withholds Update for a link at another service", async () => {
    const previous = record({
      serviceUrl: "https://previous.example.test",
      url: `https://previous.example.test/s/${shareId}`,
    });
    render(
      <CanvasPublicLinksSection
        canvasId={canvasId}
        headSequence={2}
        onList={async () => list([previous])}
        onRevoke={vi.fn()}
        onUpdate={vi.fn()}
      />,
    );
    expect(await screen.findByRole("button", { name: "Copy link" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Revoke" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Update" })).toBeNull();
    expect(screen.getByText(/original service/)).toBeVisible();
  });

  it("keeps Copy and Revoke while off and ignores an earlier enabled list", async () => {
    const user = userEvent.setup();
    const earlier = Promise.withResolvers<CanvasPublicShareList>();
    const onList = vi
      .fn()
      .mockReturnValueOnce(earlier.promise)
      .mockResolvedValueOnce(list([record()], false))
      .mockResolvedValueOnce(list([record({ status: "revoked" })], false));
    const onRevoke = vi.fn(async () => ({
      kind: "revoked" as const,
      share: record({ status: "revoked" }),
    }));
    const props = { canvasId, headSequence: 2, onList, onUpdate: vi.fn(), onRevoke };
    const { rerender } = render(<CanvasPublicLinksSection {...props} revision={1} />);
    rerender(<CanvasPublicLinksSection {...props} revision={2} />);
    expect(await screen.findByRole("button", { name: "Copy link" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Update" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Revoke" }));
    await user.click(await screen.findByRole("button", { name: "Revoke link" }));
    expect(await screen.findByText("Revoked")).toBeVisible();
    await act(async () => earlier.resolve(list([record()])));
    expect(screen.getByText("Revoked")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Update" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Revoke" })).toBeNull();
  });

  it("retires a list read that started during a revocation", async () => {
    const user = userEvent.setup();
    const stale = Promise.withResolvers<CanvasPublicShareList>();
    const revoked = record({ status: "revoked" });
    const pending = Promise.withResolvers<{ kind: "revoked"; share: CanvasPublicShareRecord }>();
    const onList = vi
      .fn()
      .mockResolvedValueOnce(list([record()]))
      .mockReturnValueOnce(stale.promise)
      .mockResolvedValueOnce(list([revoked]));
    const props = {
      canvasId,
      headSequence: 2,
      onList,
      onUpdate: vi.fn(),
      onRevoke: () => pending.promise,
    };
    const { rerender } = render(<CanvasPublicLinksSection {...props} revision={1} />);
    await user.click(await screen.findByRole("button", { name: "Revoke" }));
    await user.click(await screen.findByRole("button", { name: "Revoke link" }));
    rerender(<CanvasPublicLinksSection {...props} revision={2} />);
    await act(async () => pending.resolve({ kind: "revoked", share: revoked }));
    await act(async () => stale.resolve(list([record()])));
    expect(screen.getByText("Revoked")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Update" })).toBeNull();
  });

  it("retires the previous actions and confirmation even if the next read fails", async () => {
    const user = userEvent.setup();
    const reading = Promise.withResolvers<CanvasPublicShareList>();
    const onList = vi
      .fn()
      .mockResolvedValueOnce(list([record()]))
      .mockReturnValueOnce(reading.promise);
    const props = { canvasId, headSequence: 2, onList, onUpdate: vi.fn(), onRevoke: vi.fn() };
    const { rerender } = render(<CanvasPublicLinksSection {...props} revision={1} />);
    await user.click(await screen.findByRole("button", { name: "Revoke" }));
    expect(await screen.findByRole("button", { name: "Revoke link" })).toBeVisible();
    rerender(<CanvasPublicLinksSection {...props} revision={2} />);
    expect(screen.getByRole("status")).toHaveTextContent("Reading public links");
    expect(screen.queryByRole("button", { name: "Revoke link" })).toBeNull();
    await act(async () => reading.reject(new Error("Unavailable")));
    expect(screen.getByRole("status")).toHaveTextContent("Public links could not be read");
    expect(screen.queryByRole("button", { name: "Update" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Revoke" })).toBeNull();
  });

  it("asks before revoking and then asks the host to revoke that link", async () => {
    const user = userEvent.setup();
    const onRevoke = vi.fn(async () => ({
      kind: "revoked" as const,
      share: record({ status: "revoked" }),
    }));
    const onList = vi
      .fn<() => Promise<CanvasPublicShareList>>()
      .mockResolvedValueOnce(list([record()]))
      .mockResolvedValue(list([record({ status: "revoked" })]));
    render(
      <CanvasPublicLinksSection
        canvasId={canvasId}
        headSequence={1}
        onList={onList}
        onRevoke={onRevoke as never}
        onUpdate={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Revoke" }));
    expect(onRevoke).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: "Revoke link" }));

    await waitFor(() =>
      expect(onRevoke).toHaveBeenCalledWith({
        schemaVersion: 1,
        kind: "canvas-public-share-revoke",
        canvasId,
        publicShareId: shareId,
      }),
    );
    expect(await screen.findByText("Link revoked. It no longer opens.")).toBeVisible();
    expect(screen.getByTestId(`canvas-public-link-${shareId}`)).toHaveTextContent("Revoked");
  });

  it("says plainly when the service could not confirm a revocation yet", async () => {
    const user = userEvent.setup();
    const onRevoke = vi.fn(async () => ({
      kind: "revoking" as const,
      share: record({ status: "revoking" }),
      message: "The service could not be reached. This host will keep trying.",
    }));
    const onList = vi
      .fn<() => Promise<CanvasPublicShareList>>()
      .mockResolvedValueOnce(list([record()]))
      .mockResolvedValue(list([record({ status: "revoking" })]));
    render(
      <CanvasPublicLinksSection
        canvasId={canvasId}
        headSequence={1}
        onList={onList}
        onRevoke={onRevoke as never}
        onUpdate={vi.fn()}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Revoke" }));
    await user.click(await screen.findByRole("button", { name: "Revoke link" }));

    expect(
      await screen.findByText("The service could not be reached. This host will keep trying."),
    ).toBeVisible();
    expect(screen.getByTestId(`canvas-public-link-${shareId}`)).toHaveTextContent("Revoking");
    expect(screen.getByTestId(`canvas-public-link-${shareId}`)).toHaveTextContent("may still open");
  });

  it("leads to the setting that turns public links on, also while old links stand", async () => {
    const onOpenSettings = vi.fn();
    render(
      <CanvasPublicLinksSection
        canvasId={canvasId}
        headSequence={1}
        onList={vi.fn(async () => list([record()], false))}
        onOpenSettings={onOpenSettings}
        onRevoke={vi.fn()}
      />,
    );
    await userEvent.click(
      await screen.findByRole("button", {
        name: "Settings › Computers & devices › Public links",
      }),
    );
    expect(onOpenSettings).toHaveBeenCalledOnce();
  });

  it("points to Settings when public links are off and none exist", async () => {
    render(
      <CanvasPublicLinksSection
        canvasId={canvasId}
        headSequence={1}
        onList={vi.fn(async () => list([], false))}
        onRevoke={vi.fn()}
        onUpdate={vi.fn()}
      />,
    );

    expect(await screen.findByTestId("canvas-public-links-off")).toHaveTextContent(
      "Settings › Computers & devices › Public links",
    );
  });
});
