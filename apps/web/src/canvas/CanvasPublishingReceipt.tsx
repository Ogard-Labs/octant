import {
  decodeCanvasExportReceipt,
  type CanvasExportApprovalCard,
  type CanvasExportReceipt,
} from "@octant/contracts/canvas-export";
import { decodeCanvasPublicShareServiceUrl } from "@octant/contracts/canvas-public-share";
import { useLayoutEffect, useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";

/** A publisher cannot confirm a local path or substitute an id for an expected link. */
export function matchesPublishingReceipt(
  card: CanvasExportApprovalCard,
  receipt: CanvasExportReceipt,
): boolean {
  const { targetId, destinationAccount, destinationLinkTerms } = card;
  if (receipt.kind === "path") return false;
  if (receipt.kind === "remote-id") {
    return (
      destinationLinkTerms === undefined &&
      targetId !== "public-link" &&
      targetId !== "github-gist" &&
      targetId !== "sharehtml"
    );
  }
  const { href, remoteId } = receipt;
  if (destinationLinkTerms?.updatesLink !== undefined && href !== destinationLinkTerms.updatesLink)
    return false;
  try {
    decodeCanvasExportReceipt(receipt);
    if (targetId === "sharehtml") return /^https:\/\/[a-z0-9-]+\.sharehtml\.org\/?$/i.test(href);
    const url = new URL(href);
    if (url.search || url.hash || href !== url.href || url.hostname === "sharehtml.org")
      return false;
    if (targetId === "public-link") {
      decodeCanvasPublicShareServiceUrl(href);
      const id = /^\/s\/([A-Za-z0-9_-]{22})$/.exec(url.pathname)?.[1];
      return (
        id !== undefined &&
        (destinationAccount === undefined || url.host === destinationAccount) &&
        (remoteId === undefined || remoteId === id)
      );
    }
    if (targetId === "github-gist") {
      const gist = /^https:\/\/gist\.github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9]+)$/.exec(href);
      return (
        gist !== null &&
        (destinationAccount === undefined ||
          gist[1]?.toLowerCase() === destinationAccount.toLowerCase()) &&
        (remoteId === undefined || gist[2] === remoteId)
      );
    }
    return true;
  } catch {
    return false;
  }
}

export interface PublishedLink {
  readonly description: string;
  readonly href: string;
  readonly recorded: boolean;
}

/** Only the immediate receipt carries the link. Never keep the payload or password here. */
export function CanvasPublishingReceipt({
  link,
  onClose,
}: {
  readonly link: PublishedLink;
  readonly onClose: (() => void) | undefined;
}) {
  const result = useRef<HTMLParagraphElement>(null);
  const [copyState, setCopyState] = useState<"idle" | "copying" | "copied" | "failed">("idle");
  useLayoutEffect(() => {
    result.current?.focus();
  }, []);
  async function copy() {
    if (copyState === "copying") return;
    setCopyState("copying");
    try {
      await navigator.clipboard.writeText(link.href);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }
  return (
    <div className="canvas-export" data-testid="canvas-export-panel">
      <OctantDialogHeader title="Export" titleId="canvas-export-title" />
      <div role="status" aria-atomic="false" className="canvas-export__form">
        <p
          ref={result}
          tabIndex={-1}
          id="canvas-export-description"
          className="canvas-export__description wrap-anywhere"
        >
          {link.description}
        </p>
        <p className="canvas-export__note">
          <span id="canvas-export-address" className="select-text">
            {link.href}
          </span>
          <span className="block">
            {copyState === "copied" ? "Link copied." : null}
            {copyState === "failed"
              ? "The link could not be copied. Try again or select the address above."
              : null}
          </span>
        </p>
      </div>
      <OctantDialogFooter>
        {link.recorded ? (
          <OctantButton
            aria-describedby="canvas-export-description canvas-export-address"
            aria-disabled={copyState === "copying"}
            variant="outline"
            type="button"
            onClick={() => void copy()}
          >
            Copy link
          </OctantButton>
        ) : null}
        {onClose === undefined ? null : (
          <OctantButton type="button" onClick={onClose}>
            Done
          </OctantButton>
        )}
      </OctantDialogFooter>
    </div>
  );
}
