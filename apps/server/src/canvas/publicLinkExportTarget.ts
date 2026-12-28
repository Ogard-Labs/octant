import {
  CANVAS_EXPORT_LINK_DEFAULT_EXPIRY_DAYS,
  decodeCanvasExportContribution,
  decodeCanvasExportDelivery,
  decodeCanvasExportReceipt,
  type CanvasExportDelivery,
  type CanvasExportLinkChoice,
  type CanvasExportLinkTerms,
  type CanvasExportRefusal,
} from "@octant/contracts/canvas-export";
import { decodeCanvasPublicShareDocument } from "@octant/contracts/canvas-public-share";
import type {
  CanvasExportDestination,
  CanvasExportTarget,
} from "@octant/plugin-host/ports/canvas-export";
import type { CanvasExportActivationFacts } from "@octant/plugin-host/canvas-export-contributions";
import type { CanvasPublicShareReview, CanvasPublicShareService } from "./canvasPublicShareService";

/**
 * Publishing a Canvas as a public link.
 *
 * The destination describes what the person approves (the service
 * it goes to, that anyone with the link can open it, that the service can read
 * it, its expiry, and the link an update replaces), and is called only after
 * that approval. It is offered only while Settings › Computers & devices › Public
 * links is on, so a host with the switch off never lists it and never sends anything.
 *
 * The payload is the share document the export service rendered and the card
 * showed; this decodes it again and sends exactly that.
 */

export const PUBLIC_LINK_EXPORT_TARGET_ID = "public-link";
export const PUBLIC_LINK_EXPORT_TARGET_LABEL = "Public link";

function refused(code: CanvasExportRefusal["code"], message: string): CanvasExportDelivery {
  return { kind: "refused", code, message };
}

/** The note the card shows, so who can read the link is said before it exists. */
export function publicLinkNote(serviceHost: string, mostDays?: number): string {
  const lasts =
    mostDays === undefined
      ? ""
      : ` A link from your account lasts ${mostDays === 1 ? "1 day" : `${String(mostDays)} days`} at most.`;
  return `Anyone with the link can open it. ${serviceHost} stores this artifact, can read it, and shows its title and summary in link previews.${lasts}`;
}

/**
 * The destination's activation facts. It is offered only when Public links is
 * on; a host with no credential store to keep the owner secret in is a
 * standing refusal rather than a link it could never revoke.
 */
export function publicLinkActivationFacts(
  links: Pick<CanvasPublicShareService, "holdsSecrets">,
): CanvasExportActivationFacts {
  const facts: CanvasExportActivationFacts = {
    installed: true,
    trusted: true,
    desiredEnabled: true,
    effectiveState: { kind: "effective" },
    connected: true,
  };
  return links.holdsSecrets()
    ? facts
    : {
        ...facts,
        standingRefusal: "This Mac has no credential store to keep a link's owner secret in.",
      };
}

/** Only the public terms reach the card. The host keeps the reviewed revisions. */
export class PublicLinkDestination implements CanvasExportDestination {
  readonly account: string;
  readonly visibility = "secret";
  readonly note: string;
  readonly linkTerms: CanvasExportLinkTerms;
  readonly review: CanvasPublicShareReview;
  readonly link?: CanvasExportLinkChoice;

  constructor(review: CanvasPublicShareReview, link?: CanvasExportLinkChoice) {
    this.review = review;
    this.account = new URL(review.settings.serviceUrl).host;
    this.note = publicLinkNote(this.account, review.mostDays);
    const active = review.update?.record;
    this.linkTerms = {
      defaultExpiryDays: Math.min(
        CANVAS_EXPORT_LINK_DEFAULT_EXPIRY_DAYS,
        review.mostDays ?? Infinity,
      ),
      allowsPassword: true,
      ...(active === undefined
        ? {}
        : { updatesLink: active.url, hasPassword: active.passwordProtected }),
    };
    if (link !== undefined) this.link = link;
  }
}

export function createPublicLinkExportTarget(
  links: Pick<CanvasPublicShareService, "reviewFor" | "publish">,
): CanvasExportTarget {
  return {
    contribution: decodeCanvasExportContribution({
      schemaVersion: 1,
      kind: "canvas-export-contribution",
      targetId: PUBLIC_LINK_EXPORT_TARGET_ID,
      label: PUBLIC_LINK_EXPORT_TARGET_LABEL,
      formats: ["share-document"],
    }),

    describeDestination(output) {
      const review = links.reviewFor(output.metadata.canvasId);
      if (!review.settings.enabled || review.settings.serviceUrl === "") return undefined;
      if (
        review.update !== undefined &&
        review.update.record.serviceUrl !== review.settings.serviceUrl
      ) {
        return undefined;
      }
      return new PublicLinkDestination(review);
    },

    async exportDocument(output, confirmed) {
      if (output.format !== "share-document") {
        return refused(
          "unsupported-format",
          "A public link carries the artifact's share document.",
        );
      }
      if (!(confirmed instanceof PublicLinkDestination) || confirmed.link === undefined) {
        return refused("approval-required", "A public link needs the terms approved on its card.");
      }
      let document;
      try {
        // The approved images leave beside the body; together they are the
        // document the service stores.
        const body: unknown = JSON.parse(output.body);
        document = decodeCanvasPublicShareDocument(
          output.images === undefined || typeof body !== "object" || body === null
            ? body
            : { ...body, images: output.images },
        );
      } catch {
        return refused("malformed", "The approved document is not a public share document.");
      }
      const outcome = await links.publish({
        canvasId: output.metadata.canvasId,
        versionId: output.metadata.versionId,
        sequence: output.metadata.sequence,
        document,
        choice: confirmed.link,
        review: confirmed.review,
      });
      if (outcome.kind === "refused") return refused(outcome.code, outcome.message);
      // The URL always carries the full base64url id. The optional remote id
      // on a generic export receipt requires an alphanumeric first character.
      const { expiresAt, publicShareId, url } = outcome.record;
      return decodeCanvasExportDelivery({
        kind: "receipt",
        receipt: decodeCanvasExportReceipt({
          kind: "link",
          href: url,
          // The service may have cut what was chosen to what the account may have.
          expiresAt,
          ...(/^[A-Za-z0-9]/.test(publicShareId) ? { remoteId: publicShareId } : {}),
        }),
      });
    },
  };
}
