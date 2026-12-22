import { Schema } from "effect";

interface OneDriveSource {
  readonly account: string;
  readonly tenant: string;
  readonly drive: string;
  readonly id: string;
  readonly generation: number;
}

interface OneDriveEdit {
  readonly source: OneDriveSource;
  readonly revision: string;
  readonly bytes: Uint8Array;
}

export interface OneDriveAccess {
  readonly source: OneDriveSource;
  readonly grant: string;
  readonly conditionAt: "final" | "session-start" | "none";
}

export interface OneDriveReplacement {
  readonly source: OneDriveSource;
  readonly headers: { readonly "If-Match": string };
  readonly bytes: Uint8Array;
}

interface OneDriveObservations {
  readonly active: () => OneDriveAccess | undefined;
  readonly item: () => unknown;
  readonly replace: (request: OneDriveReplacement) => Response;
  readonly readBack: (source: OneDriveSource) => {
    readonly item: unknown;
    readonly bytes: Uint8Array;
  };
}

type SaveResult =
  | { readonly outcome: "saved"; readonly revision: string }
  | {
      readonly outcome: "refused" | "copy-only" | "conflict" | "unconfirmed";
      readonly edit: OneDriveEdit;
    };

const isDriveItem = Schema.is(
  Schema.Struct({
    id: Schema.NonEmptyString,
    parentReference: Schema.Struct({ driveId: Schema.NonEmptyString }),
    eTag: Schema.NonEmptyString,
  }),
);

function revisionOf(source: OneDriveSource, item: unknown): string | undefined {
  if (
    !isDriveItem(item) ||
    item.id !== source.id ||
    item.parentReference.driveId !== source.drive
  ) {
    return undefined;
  }
  // A wildcard would allow replacement of any version. Only a strong ETag binds this edit.
  return /^"[^"\s]+"$/.test(item.eTag) ? item.eTag : undefined;
}

function canReplace(
  source: OneDriveSource,
  access: OneDriveAccess | undefined,
): access is OneDriveAccess {
  return (
    access?.grant === "Files.ReadWrite" &&
    access.source.account === source.account &&
    access.source.tenant === source.tenant &&
    access.source.generation === source.generation &&
    access.source.drive === source.drive &&
    access.source.id === source.id
  );
}

/** Offline proposal. Final conditional replacement is an injected assumption, never inferred from a read. */
export async function saveOneDriveEdit(
  edit: OneDriveEdit,
  graph: OneDriveObservations,
): Promise<SaveResult> {
  const { source, revision, bytes } = edit;
  const access = graph.active();
  if (!canReplace(source, access)) return { outcome: "refused", edit };
  if (access.conditionAt !== "final") return { outcome: "copy-only", edit };
  const current = revisionOf(source, graph.item());
  if (current === undefined) return { outcome: "refused", edit };
  if (current !== revision) return { outcome: "conflict", edit };

  const uncertain = { outcome: "unconfirmed", edit } as const;
  try {
    const response = graph.replace({ source, headers: { "If-Match": revision }, bytes });
    if (response.status === 412) return { outcome: "conflict", edit };
    if (response.status !== 200) return uncertain;
    const receipt = revisionOf(source, await response.json());
    if (receipt === undefined || receipt === revision || !canReplace(source, graph.active()))
      return uncertain;
    const observed = graph.readBack(source);
    if (revisionOf(source, observed.item) !== receipt || !Buffer.from(bytes).equals(observed.bytes))
      return uncertain;
    return { outcome: "saved", revision: receipt };
  } catch {
    // A lost reply can follow a successful replacement. Keep the draft and never resend.
    return uncertain;
  }
}
