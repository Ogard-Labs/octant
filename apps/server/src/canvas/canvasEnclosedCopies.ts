// Decides which bytes a version shows by a name: those that Octant has on this
// computer, or the copy that came along with the artifact from another one.
// docs/design/connect-artifact-library.md, "What an artifact shows", owns the
// rules.

import { createHash } from "node:crypto";
import type { CanvasDefinition, CanvasDesignAssetUnavailableReason } from "@octant/contracts";
import { libraryNameMayChange } from "@octant/domain/connect-library-enclosures";
import type { CanvasEnclosureFound } from "./canvasEnclosureStore";

/** What this computer keeps with an artifact of what one version of it shows. */
export interface CanvasEnclosedCopies {
  /**
   * The version was made on another computer, or in another thread than it is open in, so the files
   * of its Project were not these.
   */
  readonly isFromElsewhere: boolean;
  /** Every name that this version, or another of its artifact, shows something by. */
  readonly names: () => ReadonlySet<string>;
  readonly find: (name: string) => CanvasEnclosureFound | undefined;
  /** All of it, or nothing where it is not here after all. */
  readonly read: (sha256: string) => Promise<Uint8Array | undefined>;
}

export type CanvasShown =
  | {
      readonly status: "read";
      readonly bytes: Uint8Array;
      /** Nothing says that the version showed just these. */
      readonly isUnsure?: true;
    }
  | {
      readonly status: "unavailable";
      readonly reason: CanvasDesignAssetUnavailableReason;
      /** It is known to come from another computer, or may. */
      readonly onItsWay?: true;
    };

/**
 * Whether a version is open in the thread that it was made in. One that was restored, or came back,
 * may be in a thread of another Project, where a file by the same path is another one.
 */
export const isInItsOwnThread = (
  made: Pick<CanvasDefinition, "provenance">,
  open: Pick<CanvasDefinition, "provenance">,
): boolean => made.provenance.threadId === open.provenance.threadId;

const digestOf = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

export async function canvasShown(given: {
  readonly name: string;
  readonly copies: CanvasEnclosedCopies | undefined;
  /** As Octant has it on this computer now. */
  readonly live: () => Promise<CanvasShown>;
  /** Why something cannot be shown at all, whoever has it. */
  readonly refuses: (bytes: Uint8Array) => CanvasDesignAssetUnavailableReason | undefined;
  /**
   * Where a file has to be the one that the version was made with: its digest
   * then, or null where none was written down.
   */
  readonly recorded?: string | null | undefined;
}): Promise<CanvasShown> {
  const { copies, live, name, recorded, refuses } = given;
  const copy = copies?.find(name);
  if (copies === undefined || copy === undefined) return await live();

  const fromCopy = async (): Promise<CanvasShown | undefined> => {
    if (copy.status !== "here") return undefined;
    const { isOfVersion, sha256 } = copy;
    // What another version showed is as good only where it is known to be the same.
    if (!isOfVersion && typeof recorded === "string" && recorded !== sha256) return undefined;
    const bytes = await copies.read(sha256);
    if (bytes === undefined) return undefined;
    const reason = refuses(bytes);
    if (reason !== undefined) return { status: "unavailable", reason };
    const isUnsure = recorded === null && !isOfVersion;
    return { status: "read", bytes, ...(isUnsure ? { isUnsure } : {}) };
  };
  const without = (reason: CanvasDesignAssetUnavailableReason): CanvasShown => ({
    status: "unavailable",
    reason,
    ...(copy.status === "comes" ? { onItsWay: true } : {}),
  });

  // A file of the other computer's Project. One by the same path here may be something
  // else, so it stands in only where it is known to be the same.
  if (copies.isFromElsewhere && libraryNameMayChange(name)) {
    const kept = await fromCopy();
    if (kept !== undefined) return kept;
    const now = await live();
    if (now.status === "unavailable") return without(now.reason);
    const { sha256 } = copy.status === "here" ? copy : (copy.said ?? {});
    return digestOf(now.bytes) === sha256
      ? { status: "read", bytes: now.bytes }
      : without("missing");
  }

  const now = await live();
  if (now.status === "read" && now.isUnsure !== true) return now;
  const isBetter = copy.status === "here" && (now.status === "unavailable" || copy.isOfVersion);
  const kept = isBetter ? await fromCopy() : undefined;
  return kept ?? (now.status === "read" ? now : without(now.reason));
}
