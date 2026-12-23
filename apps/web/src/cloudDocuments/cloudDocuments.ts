import type { CloudDocumentClient } from "@octant/client-runtime/cloud-documents";
import type { CloudDocumentRoots } from "@octant/contracts/cloud-documents";

export type CloudRoot = CloudDocumentRoots["roots"][number];
export type CloudDestination = CloudDocumentRoots["destinations"][number];

/** A pane's live grants. Change scopeKey when the binding or grants change. */
export interface CloudDocuments extends CloudDocumentRoots {
  readonly client: CloudDocumentClient;
  readonly scopeKey: string;
}
