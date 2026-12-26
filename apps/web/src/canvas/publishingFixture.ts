import {
  decodeCanvasExportApprovalCard,
  decodeCanvasExportOfferList,
  decodeCanvasExportRecorded,
} from "@octant/contracts/canvas-export";
import { quarterlyCanvasId } from "../projects/canvasInventoryFixtures";
import { earlierVersionId } from "./folderCopyFixture";

export const publishedUrl = "https://shared-reports.example.test/s/-AAAAAAAAAAAAAAAAAAAAA";

/** Synthetic approval and host response for DOM and hosted clipboard checks. */
export function publishingFixture() {
  const identity = {
    schemaVersion: 1,
    canvasId: quarterlyCanvasId,
    versionId: earlierVersionId,
    sequence: 1,
    approvalId: "44444444-4444-4444-8444-444444444444",
    targetId: "public-link",
    destinationLabel: "Public link",
    format: "share-document",
    payloadDigest: `sha256:${"a".repeat(64)}`,
  };
  const offers = decodeCanvasExportOfferList({
    schemaVersion: 1,
    kind: "canvas-export-offers",
    canvasId: identity.canvasId,
    versionId: identity.versionId,
    sequence: identity.sequence,
    targets: [
      {
        targetId: identity.targetId,
        label: identity.destinationLabel,
        formats: [identity.format],
        status: "ready",
      },
    ],
  });
  const card = decodeCanvasExportApprovalCard({
    ...identity,
    kind: "canvas-export-approval",
    title: "Sales",
    payload: '{"title":"Sales"}',
    byteLength: 17,
    expiresAt: "2026-08-01T21:10:00.000Z",
    destinationAccount: "shared-reports.example.test",
    destinationLinkTerms: {
      defaultExpiryDays: 30,
      allowsPassword: true,
      updatesLink: publishedUrl,
    },
  });
  const record = decodeCanvasExportRecorded({
    ...identity,
    kind: "canvas-export",
    exportId: "55555555-5555-4555-8555-555555555555",
    outcome: { kind: "receipt", receipt: { kind: "link", href: publishedUrl } },
  });
  return { offers, card, record };
}
