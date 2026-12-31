import type { ArtifactLibraryEntry } from "@octant/contracts/artifact-library";
import { useEffect, useRef, useState } from "react";
import { OctantMenu, type OctantMenuItem } from "../ui/base/OctantMenu";
import { Download, Ellipsis, Hash, History } from "../ui/icons";

/** What a person can do with an artifact without opening it. Absent actions are not offered. */
export interface ArtifactActions {
  readonly onExport?: (entry: ArtifactLibraryEntry) => void;
  /**
   * Shows which computer wrote each version, and resolves what sync left:
   * two versions to choose between, or a deletion to restore. Absent on a
   * host without artifact sync.
   */
  readonly onSync?: (canvasId: ArtifactLibraryEntry["canvasId"]) => void;
  readonly onRestore?: (canvasId: ArtifactLibraryEntry["canvasId"]) => void;
  readonly onTagAdd?: (canvasId: ArtifactLibraryEntry["canvasId"], tag: string) => void;
  readonly onTagRemove?: (canvasId: ArtifactLibraryEntry["canvasId"], tag: string) => void;
}

/**
 * The tag field an artifact's menu opens. Focus goes back to the menu once the
 * field closes, and only after the key that closed it is done: moved inside
 * Enter's own keydown, the menu took that Enter too and opened again.
 */
export function useAddingTag() {
  const [adding, setAdding] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const was = useRef(false);
  useEffect(() => {
    const closed = was.current && !adding;
    was.current = adding;
    if (!closed) return;
    const frame = requestAnimationFrame(() => trigger.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [adding]);
  return { adding, setAdding, trigger };
}

/** The ⋯ of a tile and of a row: the same actions in both. */
export function ArtifactMenu(
  props: ArtifactActions & {
    readonly entry: ArtifactLibraryEntry;
    readonly className: string;
    readonly tagging: ReturnType<typeof useAddingTag>;
  },
) {
  const { entry, tagging } = props;
  const items: ReadonlyArray<OctantMenuItem> = [
    ...(props.onTagAdd === undefined
      ? []
      : [{ icon: <Hash aria-hidden="true" size={16} />, label: "Add tag…", value: "tag" }]),
    ...(props.onExport === undefined
      ? []
      : [{ icon: <Download aria-hidden="true" size={16} />, label: "Export…", value: "export" }]),
    ...(props.onSync === undefined || entry.writtenOn === undefined
      ? []
      : [
          { icon: <History aria-hidden="true" size={16} />, label: "Versions…", value: "versions" },
        ]),
  ];
  if (items.length === 0) return null;
  return (
    <OctantMenu
      align="end"
      items={items}
      onValueChange={(value) => {
        if (value === "tag") tagging.setAdding(true);
        else if (value === "export") props.onExport?.(entry);
        else if (value === "versions") props.onSync?.(entry.canvasId);
      }}
      selectionMode="action"
      trigger={<Ellipsis aria-hidden="true" size={16} />}
      triggerClassName={props.className}
      triggerLabel={`More actions for ${entry.title}`}
      triggerRef={tagging.trigger}
      value=""
    />
  );
}
