import { join } from "node:path";
import {
  CANVAS_EXPORT_FOLDER_TARGET_ID,
  decodeCanvasExportContribution,
  decodeCanvasExportDelivery,
  decodeCanvasExportReceipt,
  type CanvasExportDelivery,
  type CanvasExportRefusal,
  type CanvasExportRenderedOutput,
} from "@octant/contracts/canvas-export";
import { canvasExportPlannedName, freeCanvasExportFileName } from "@octant/domain";
import type {
  CanvasExportTarget,
  CanvasExportDestination,
} from "@octant/plugin-host/ports/canvas-export";
import type { CanvasExportFilePort } from "./canvasExportFilePort";

// The id is stored with every export, so it keeps the name it was first given.
export const FOLDER_EXPORT_TARGET_ID = CANVAS_EXPORT_FOLDER_TARGET_ID;
// A signed-in paired device lists destinations, and the host's platform is
// disclosed only to its own window, so the label is neutral on every host.
export const FOLDER_EXPORT_TARGET_LABEL = "A folder on this computer";

/** What the folder destination can do for one Canvas, read from the host. */
export type FolderExportAvailability =
  | { readonly kind: "ready"; readonly folder: string }
  | { readonly kind: "not-chosen" }
  | { readonly kind: "refused"; readonly reason: string };

export interface FolderExportTargetDependencies {
  readonly availability: () => FolderExportAvailability;
  readonly files: CanvasExportFilePort;
  readonly newTempId: () => string;
}

function refused(code: CanvasExportRefusal["code"], message: string): CanvasExportDelivery {
  return { kind: "refused", code, message };
}

/**
 * The approval keeps the directory identity and the complete set of names
 * in memory. Only the path and the reviewed file list reach the client.
 */
export class FolderCopyDestination implements CanvasExportDestination {
  readonly replacesExisting = false;
  readonly path: string;
  readonly names: readonly [string, ...string[]];
  readonly identity: string;

  constructor(folder: string, identity: string, names: readonly [string, ...string[]]) {
    this.path = join(folder, names[0]);
    this.names = names;
    this.identity = identity;
  }
}

export function createFolderExportTarget(dependencies: FolderExportTargetDependencies): Omit<
  CanvasExportTarget,
  "describeDestination"
> & {
  readonly describeDestination: (
    output: CanvasExportRenderedOutput,
  ) => CanvasExportDestination | undefined;
} {
  function plan(folder: string, output: CanvasExportRenderedOutput) {
    const identity = dependencies.files.writableFolderIdentity(folder);
    if (identity === undefined) return undefined;
    const names = new Set<string>();
    for (const file of plannedFiles(output)) {
      const name = freeCanvasExportFileName(
        file.name,
        (candidate) => names.has(candidate) || dependencies.files.existsIn(folder, candidate),
        false,
      );
      if (name === undefined) return undefined;
      names.add(name);
    }
    const [first, ...rest] = names;
    return first === undefined
      ? undefined
      : new FolderCopyDestination(folder, identity, [first, ...rest]);
  }

  return {
    contribution: decodeCanvasExportContribution({
      schemaVersion: 1,
      kind: "canvas-export-contribution",
      targetId: FOLDER_EXPORT_TARGET_ID,
      label: FOLDER_EXPORT_TARGET_LABEL,
      formats: ["markdown", "html", "png", "pdf", "pptx"],
    }),

    describeDestination(output) {
      const availability = dependencies.availability();
      if (availability.kind !== "ready") return undefined;
      return plan(availability.folder, output);
    },

    async exportDocument(output, confirmed) {
      const availability = dependencies.availability();
      if (availability.kind === "not-chosen") {
        return refused("not-connected", "No export folder has been chosen yet.");
      }
      if (availability.kind === "refused") return refused("refused", availability.reason);
      const folder = availability.folder;
      const destination = confirmed ?? plan(folder, output);
      if (destination === undefined) {
        return refused("refused", "The export could not be written to that folder.");
      }
      if (
        !(destination instanceof FolderCopyDestination) ||
        join(folder, destination.names[0]) !== destination.path
      ) {
        return refused("refused", "The export folder changed after this export was approved.");
      }
      const stillApproved = () => {
        const current = dependencies.availability();
        return (
          current.kind === "ready" &&
          current.folder === folder &&
          dependencies.files.writableFolderIdentity(folder) === destination.identity
        );
      };
      const files = plannedFiles(output);
      if (
        !stillApproved() ||
        files.length !== destination.names.length ||
        destination.names.some((name) => dependencies.files.existsIn(folder, name))
      ) {
        return refused("refused", "The folder or a file name changed. Review the copy again.");
      }
      // Each file is published whole and exclusively. A failed set may
      // already have saved earlier files, so give the person a usable next step.
      for (const [index, file] of files.entries()) {
        const name = destination.names[index];
        if (name === undefined) return refused("refused", "Review the copy again.");
        try {
          await dependencies.files.writeAtomically(
            folder,
            name,
            file.contents,
            dependencies.newTempId(),
            stillApproved,
          );
        } catch {
          return refused(
            "refused",
            index === 0
              ? "The export could not be written to that folder."
              : "Only some files were saved. Check the folder before trying again.",
          );
        }
      }
      return decodeCanvasExportDelivery({
        kind: "receipt",
        receipt: decodeCanvasExportReceipt({ kind: "path", path: destination.path }),
      });
    },
  };
}

/** The files one rendered output wants to be, named by policy, in writing order. */
function plannedFiles(
  output: CanvasExportRenderedOutput,
): readonly [
  { readonly name: string; readonly contents: string | Uint8Array },
  ...Array<{ readonly name: string; readonly contents: string | Uint8Array }>,
] {
  if ("body" in output) {
    return [{ name: canvasExportPlannedName(output.title, output.format), contents: output.body }];
  }
  const [first, ...rest] = output.files;
  return [
    { name: first.name, contents: first.bytes },
    ...rest.map((file) => ({ name: file.name, contents: file.bytes })),
  ];
}
