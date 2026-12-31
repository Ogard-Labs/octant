import { CanvasClientFailure } from "@octant/client-runtime/canvas-client";
import {
  decodeCanvasExportDecideResult,
  decodeCanvasExportHistory,
  decodeCanvasExportOfferList,
  decodeCanvasExportPrepareResult,
  decodeCanvasExportReceipt,
  type CanvasExportOfferList,
} from "@octant/contracts/canvas-export";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CanvasExportPanel, type CanvasExportPanelProps } from "./CanvasExportPanel";
import { matchesPublishingReceipt } from "./CanvasPublishingReceipt";
import { publishedUrl, publishingFixture } from "./publishingFixture";
import { absoluteTimeFormatter } from "../lib/relativeTime";

const { offers, card, record } = publishingFixture();
const otherId = "66666666-6666-4666-8666-666666666666";
const otherUrl = "https://shared-reports.example.test/s/BBBBBBBBBBBBBBBBBBBBBB";
const history = (entries: readonly unknown[]) =>
  decodeCanvasExportHistory({
    schemaVersion: 1,
    kind: "canvas-export-history",
    canvasId: card.canvasId,
    currentSequence: 2,
    scope: "all",
    entries,
  });
const entry = {
  approvalId: card.approvalId,
  exportId: record.exportId,
  versionId: card.versionId,
  sequence: card.sequence,
  format: card.format,
  targetId: card.targetId,
  destinationLabel: card.destinationLabel,
  recordedAt: "2026-08-01T21:00:00.000Z",
  outcome: { kind: "exported" },
};
const confirmed = { kind: "exported", record };
const link = (href: string) => ({ kind: "receipt", receipt: { kind: "link", href } });

async function review(
  onDecide = vi.fn().mockResolvedValue(confirmed),
  props: Partial<CanvasExportPanelProps> = {},
) {
  const user = userEvent.setup();
  const onPrepare = vi.fn().mockResolvedValue({ kind: "approval", card });
  const loadHistory = vi
    .fn()
    .mockResolvedValueOnce(history([]))
    .mockResolvedValue(history([entry]));
  const panel = (list: CanvasExportOfferList) => (
    <CanvasExportPanel
      offers={list}
      onPrepare={onPrepare}
      onDecide={onDecide}
      loadHistory={loadHistory}
      {...props}
    />
  );
  const { rerender } = render(panel(offers));
  await user.click(screen.getByRole("combobox", { name: "Destination" }));
  const [destination] = await screen.findAllByRole("option");
  if (destination === undefined) throw new Error("Expected a destination.");
  await user.click(destination);
  await user.click(screen.getByRole("button", { name: "Review export" }));
  const approve = () => user.click(screen.getByRole("button", { name: "Approve export" }));
  return {
    user,
    onDecide,
    onPrepare,
    loadHistory,
    approve,
    refresh: (list: CanvasExportOfferList) => rerender(panel(list)),
  };
}

describe("Canvas publishing receipts", () => {
  it.each([
    ["public-link", "share-document", "https://other.example.test/s/BBBBBBBBBBBBBBBBBBBBBB"],
    ["github-gist", "markdown", "https://gist.github.com/other/123"],
  ] as const)(
    "requires the reviewed account for %s before approval or copying",
    async (targetId, format, href) => {
      const prepared = decodeCanvasExportPrepareResult({
        kind: "approval",
        card: {
          ...card,
          targetId,
          format,
          destinationAccount: undefined,
          destinationLinkTerms:
            targetId === "public-link"
              ? { defaultExpiryDays: 30, allowsPassword: true }
              : undefined,
        },
      });
      if (prepared.kind !== "approval") throw new Error("Expected a review card.");
      const receipt = decodeCanvasExportReceipt({ kind: "link", href });
      expect(matchesPublishingReceipt(prepared.card, receipt)).toBe(false);
      const { onDecide } = await review(vi.fn(), {
        offers: decodeCanvasExportOfferList({
          ...offers,
          targets: [{ targetId, label: card.destinationLabel, formats: [format], status: "ready" }],
        }),
        onPrepare: vi.fn().mockResolvedValue(prepared),
      });
      expect(screen.queryByRole("button", { name: "Approve export" })).toBeNull();
      expect(screen.getByText(/destination changed/)).toBeVisible();
      expect(onDecide).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      "sharehtml",
      "sharehtml.org",
      "html",
      "HTML",
      undefined,
      "https://page.sharehtml.org/",
      "page-id",
    ],
    [
      "github-gist",
      "GitHub Gist",
      "markdown",
      "Markdown",
      "octocat",
      "https://gist.github.com/octocat/ab123",
      "ab123",
    ],
    [
      "public-link",
      "Public link",
      "share-document",
      "Artifact page",
      card.destinationAccount,
      otherUrl,
      "BBBBBBBBBBBBBBBBBBBBBB",
    ],
  ] as const)(
    "copies only the new %s page URL, without its remote ID or payload",
    async (targetId, destinationLabel, format, label, destinationAccount, href, remoteId) => {
      const fields = { targetId, destinationLabel, format };
      const onPrepare = vi.fn().mockResolvedValue(
        decodeCanvasExportPrepareResult({
          kind: "approval",
          card: {
            ...card,
            ...fields,
            destinationAccount,
            destinationLinkTerms:
              targetId === "public-link"
                ? { defaultExpiryDays: 30, allowsPassword: true }
                : undefined,
          },
        }),
      );
      const result = decodeCanvasExportDecideResult({
        kind: "exported",
        record: {
          ...record,
          ...fields,
          outcome: { kind: "receipt", receipt: { kind: "link", href, remoteId } },
        },
      });
      const { approve, user, onDecide } = await review(vi.fn().mockResolvedValue(result), {
        offers: decodeCanvasExportOfferList({
          ...offers,
          targets: [{ targetId, label: destinationLabel, formats: [format], status: "ready" }],
        }),
        onPrepare,
      });
      await approve();
      expect(document.body).toHaveTextContent(
        `Exported. Version 1 · ${label} · ${destinationLabel}`,
      );
      expect(screen.queryByText(remoteId)).toBeNull();
      expect(screen.queryByTestId("canvas-export-payload")).toBeNull();
      await user.click(screen.getByRole("button", { name: "Copy link" }));
      expect(await navigator.clipboard.readText()).toBe(href);
      expect(onDecide).toHaveBeenCalledOnce();
    },
  );

  it.each([
    ["sharehtml", "html", undefined, "https://sharehtml.org/m/manage-key"],
    ["github-gist", "markdown", "octocat", "https://gist.github.com/other/123"],
    [
      "public-link",
      "share-document",
      card.destinationAccount,
      "https://other.example.test/s/BBBBBBBBBBBBBBBBBBBBBB",
    ],
  ])(
    "withholds a link for the wrong page or account on %s",
    async (targetId, format, destinationAccount, href) => {
      const fields = { targetId, format };
      const { approve, loadHistory } = await review(
        vi.fn().mockResolvedValue({
          kind: "exported",
          record: { ...record, ...fields, outcome: link(href) },
        }),
        {
          offers: decodeCanvasExportOfferList({
            ...offers,
            targets: [
              { targetId, label: card.destinationLabel, formats: [format], status: "ready" },
            ],
          }),
          onPrepare: vi.fn().mockResolvedValue({
            kind: "approval",
            card: { ...card, ...fields, destinationAccount, destinationLinkTerms: undefined },
          }),
        },
      );
      await approve();
      expect(screen.getByRole("status")).toHaveTextContent("couldn’t confirm");
      expect(document.body.textContent).not.toContain(href);
      expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
      expect(loadHistory).toHaveBeenCalledOnce();
    },
  );

  it("never displays a receipt after a denial", async () => {
    const { user, loadHistory, onDecide } = await review();
    await user.click(screen.getByRole("button", { name: "Don't export" }));
    expect(onDecide).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ decision: "denied" }),
    );
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
    expect(screen.queryByText(publishedUrl)).toBeNull();
    expect(loadHistory).toHaveBeenCalledOnce();
  });

  it("focuses the reviewed version and copies only its address after approval, even if the head advances", async () => {
    const pending = Promise.withResolvers<unknown>();
    const onClose = vi.fn();
    const { user, approve, onDecide, refresh } = await review(
      vi.fn().mockReturnValue(pending.promise),
      {
        updateLink: publishedUrl,
        onClose,
      },
    );
    await user.type(
      screen.getByLabelText("Password (optional)", { exact: false }),
      "example password",
    );
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
    await approve();
    refresh(decodeCanvasExportOfferList({ ...offers, versionId: otherId, sequence: 2 }));
    await act(async () => pending.resolve(confirmed));
    expect(screen.getByText("Exported. Version 1 · Artifact page · Public link")).toHaveFocus();
    expect(document.body.textContent).not.toContain("example password");
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button", { name: "Review export" })).toBeNull();
    const copy = screen.getByRole("button", { name: "Copy link" });
    expect(copy).toHaveAccessibleDescription(
      `Exported. Version 1 · Artifact page · Public link ${publishedUrl}`,
    );
    await user.tab();
    expect(copy).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(await navigator.clipboard.readText()).toBe(publishedUrl);
    expect(screen.getByText("Link copied.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onDecide).toHaveBeenCalledOnce();
  });

  it.each([
    ["payload", { payloadDigest: `sha256:${"b".repeat(64)}` }],
    ["approval", { approvalId: otherId }],
    ["Artifact", { canvasId: otherId }],
    ["version", { versionId: otherId }],
    ["sequence", { sequence: 2 }],
    ["destination", { targetId: "sharehtml" }],
    ["label", { destinationLabel: "Another service" }],
    ["format", { format: "html" }],
    ["updated URL", { outcome: link(otherUrl) }],
    ["path", { outcome: { kind: "receipt", receipt: { kind: "path", path: "/tmp/unexpected" } } }],
    [
      "id",
      { outcome: { kind: "receipt", receipt: { kind: "remote-id", remoteId: "unexpected" } } },
    ],
    ["unconfirmed", { outcome: { kind: "unconfirmed", message: "Interrupted." } }],
  ] as const)(
    "never replaces a conflicting %s with a digest-free history match",
    async (_, changes) => {
      const response = decodeCanvasExportDecideResult({
        kind: "exported",
        record: { ...record, ...changes },
      });
      const { approve, loadHistory, onPrepare, onDecide } = await review(
        vi.fn().mockResolvedValue(response),
      );
      await approve();
      expect(screen.getByRole("status")).toHaveTextContent(
        "Check Public link before exporting again.",
      );
      expect(document.body.textContent).not.toMatch(/Exported|unexpected|\/s\//);
      expect(
        screen.queryByRole("button", {
          name: /Copy link|Check history|Review export|Approve export/,
        }),
      ).toBeNull();
      expect(loadHistory).toHaveBeenCalledOnce();
      expect(onPrepare).toHaveBeenCalledOnce();
      expect(onDecide).toHaveBeenCalledOnce();
    },
  );

  it("rejects a publisher's reordered frame IDs even if the count and digest match", async () => {
    const fields = { targetId: "picture-publisher", destinationLabel: "Pictures", format: "pdf" };
    const frames = { blockId: "site", frameIds: ["home", "pricing"] };
    const approval = decodeCanvasExportPrepareResult({
      kind: "approval",
      card: {
        ...card,
        ...fields,
        frames,
        drawsDesignFrames: true,
        destinationLinkTerms: undefined,
        destinationAccount: undefined,
        payload: undefined,
        files: [{ name: "Pages.pdf", byteLength: card.byteLength }],
      },
    });
    if (approval.kind !== "approval" || !approval.card.frames) throw Error("Expected frames.");
    const reply = decodeCanvasExportDecideResult({
      kind: "exported",
      record: { ...record, ...fields, frames: { ...frames, frameIds: ["pricing", "home"] } },
    });
    const { approve, loadHistory } = await review(vi.fn().mockResolvedValue(reply), {
      offers: decodeCanvasExportOfferList({
        ...offers,
        targets: [
          {
            targetId: fields.targetId,
            label: fields.destinationLabel,
            formats: ["pdf"],
            status: "ready",
          },
        ],
      }),
      frames: { ...approval.card.frames, label: "Home and Pricing" },
      onPrepare: vi.fn().mockResolvedValue(approval),
    });
    loadHistory.mockResolvedValue(history([{ ...entry, ...fields, frameCount: 2 }]));
    await approve();
    expect(screen.getByRole("status")).toHaveTextContent("Check Pictures before exporting again.");
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
    expect(loadHistory).toHaveBeenCalledOnce();
  });

  it("keeps a malformed host response out of history recovery", async () => {
    const { approve, loadHistory } = await review(
      vi.fn().mockRejectedValue(new CanvasClientFailure("Invalid reply", 200)),
    );
    await approve();
    expect(screen.getByRole("status")).toHaveTextContent("couldn’t confirm");
    expect(loadHistory).toHaveBeenCalledOnce();
  });

  it("checks a lost reply without ever inferring a link from the update or resending", async () => {
    const { approve, loadHistory, user, onDecide, onPrepare } = await review(
      vi.fn().mockRejectedValue(new Error("Offline")),
    );
    loadHistory.mockResolvedValueOnce(
      history([{ ...entry, destinationLabel: "Different destination" }]),
    );
    await approve();
    const check = await screen.findByRole("button", { name: "Check history" });
    expect(screen.getByRole("status")).toHaveTextContent("couldn’t confirm");
    await user.click(check);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Exported · Version 1 · Artifact page · Public link",
    );
    expect(
      screen.queryByRole("button", { name: /Copy link|Review export|Approve export/ }),
    ).toBeNull();
    expect(document.body.textContent).not.toContain(publishedUrl);
    expect(loadHistory).toHaveBeenCalledTimes(3);
    expect(onPrepare).toHaveBeenCalledOnce();
    expect(onDecide).toHaveBeenCalledOnce();
  });

  it.each([
    [null, "Never expires"],
    ["2027-01-27T10:00:00.000Z", `Expires ${absoluteTimeFormatter.format("2027-01-27T10:00Z")}`],
  ])("says when the link ends, as the service has it (%s)", async (expiresAt, ends) => {
    const { receipt } = link(publishedUrl);
    const outcome = { kind: "receipt", receipt: { ...receipt, expiresAt } };
    const { approve } = await review(
      vi.fn().mockResolvedValue({ ...confirmed, record: { ...confirmed.record, outcome } }),
    );
    await approve();
    const said = `Exported. Version 1 · Artifact page · Public link · ${ends}`;
    expect(screen.getByText(said)).toHaveFocus();
  });

  it.each([
    [link(publishedUrl), "Link reported. Version 1 · Artifact page · Public link"],
    [link(otherUrl), "couldn’t confirm"],
    [{ kind: "refused", code: "refused", message: "Upload declined." }, "Upload declined."],
  ] as const)(
    "distinguishes an unrecorded outcome without offering a verified link (%s)",
    async (outcome, explanation) => {
      const { approve, onDecide, loadHistory } = await review(
        vi.fn().mockResolvedValue({
          kind: "unrecorded",
          outcome,
          message: "The export was delivered.",
        }),
      );
      await approve();
      expect(document.body).toHaveTextContent(explanation);
      expect(document.body).toHaveTextContent("Octant could not record the export result.");
      expect(document.body.textContent).not.toContain(otherUrl);
      expect(document.body.textContent).not.toMatch(/Exported|was delivered/);
      expect(
        screen.queryByRole("button", { name: /Copy link|Check history|Approve export/ }),
      ).toBeNull();
      expect(loadHistory).toHaveBeenCalledOnce();
      expect(onDecide).toHaveBeenCalledOnce();
    },
  );

  it("keeps clipboard failures retryable, guards repeated clicks and drops feedback on a different Canvas", async () => {
    const { user, approve, refresh, onDecide } = await review();
    const pending = Promise.withResolvers<void>();
    const write = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockRejectedValueOnce(new Error("Private clipboard detail"))
      .mockReturnValueOnce(pending.promise);
    await approve();
    const copy = screen.getByRole("button", { name: "Copy link" });
    await user.click(copy);
    expect(screen.getByRole("status")).toHaveTextContent("The link could not be copied.");
    expect(screen.getByText(publishedUrl)).toBeVisible();
    expect(document.body.textContent).not.toContain("Private clipboard detail");
    await user.click(copy);
    await user.click(copy);
    expect(write).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenLastCalledWith(publishedUrl);
    refresh(decodeCanvasExportOfferList({ ...offers, canvasId: otherId }));
    await act(async () => pending.resolve());
    expect(screen.queryByText("Link copied.")).toBeNull();
    expect(screen.queryByText(publishedUrl)).toBeNull();
    expect(onDecide).toHaveBeenCalledOnce();
    write.mockRestore();
  });

  it("discards an approval when the publisher disappears", async () => {
    const { refresh, onDecide } = await review();
    refresh({ ...offers, targets: [] });
    expect(screen.queryByRole("group", { name: "Approve export" })).toBeNull();
    expect(onDecide).not.toHaveBeenCalled();
  });

  it("drops a late decision when the person changes Canvas", async () => {
    const pending = Promise.withResolvers<unknown>();
    const { approve, refresh, onDecide } = await review(vi.fn().mockReturnValue(pending.promise));
    await approve();
    refresh(decodeCanvasExportOfferList({ ...offers, canvasId: otherId }));
    await act(async () => pending.resolve(confirmed));
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
    expect(screen.queryByText(publishedUrl)).toBeNull();
    expect(onDecide).toHaveBeenCalledOnce();
  });
});
