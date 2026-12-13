import type { ThreadVideoArchiveDownload } from "@octant/contracts/thread-export";
import { lazy, Suspense } from "react";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";

const ArchiveDialog = lazy(() =>
  import("./ThreadVideoArchiveDialog").then((module) => ({ default: module.ArchiveDialog })),
);

export function ThreadVideoArchiveConfirmation(props: {
  readonly archive: ThreadVideoArchiveDownload | undefined;
  readonly onClose: () => void;
  readonly onDownload: () => void;
}) {
  const { archive, onClose, onDownload } = props;
  return (
    <OctantDialogPresence>
      {archive === undefined ? null : (
        <Suspense key={archive.url} fallback={null}>
          <ArchiveDialog archive={archive} onClose={onClose} onDownload={onDownload} />
        </Suspense>
      )}
    </OctantDialogPresence>
  );
}
