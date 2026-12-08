import { createContext, useEffect, useMemo, useState } from "react";
import type { OpenInApplicationId } from "@octant/contracts/shell";
import type { CitedFile } from "../markdown/citedFile";
import type { OctantHostBridge, OpenInApplicationDescriptor } from "../shell/hostBridge";

/** The terminal a printed path came from, which names the folder it is relative to. */
export type TerminalPathPlace =
  | { readonly kind: "code-thread"; readonly threadId: string }
  | { readonly kind: "project"; readonly projectId: string };

/**
 * Opens a printed path at its line in the person's "Open in" editor.
 * Resolves to one line saying why when it could not.
 */
export type TerminalEditor = (
  place: TerminalPathPlace,
  file: CitedFile,
) => Promise<string | undefined>;

/** Present only where the window can launch an editor: the desktop app with one installed. */
export const TerminalEditorContext = createContext<TerminalEditor | undefined>(undefined);

/** The "Open in" applications that are editors; Finder and the terminals are not. */
const EDITORS: ReadonlySet<OpenInApplicationId> = new Set(["vscode", "cursor", "zed", "xcode"]);

/**
 * The editor a printed path opens in: the first editor in Settings › Open in
 * applications that is installed. Absent in a browser tab or where none is,
 * so a click falls back to Octant's own file view.
 */
export function useTerminalEditor(
  hostBridge:
    | Pick<OctantHostBridge, "listOpenInApplications" | "openTerminalPathInApplication">
    | undefined,
  applications: ReadonlyArray<OpenInApplicationId>,
): TerminalEditor | undefined {
  const list = hostBridge?.listOpenInApplications;
  const open = hostBridge?.openTerminalPathInApplication;
  const [catalogue, setCatalogue] = useState<ReadonlyArray<OpenInApplicationDescriptor>>([]);
  useEffect(() => {
    if (list === undefined || open === undefined) return;
    let current = true;
    void list().then(
      (next) => {
        if (current) setCatalogue(next);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [list, open]);
  return useMemo(() => {
    if (open === undefined) return undefined;
    const installed = new Set(
      catalogue.filter((entry) => entry.available).map((entry) => entry.id),
    );
    const editor = applications.find((id) => EDITORS.has(id) && installed.has(id));
    if (editor === undefined) return undefined;
    const label = catalogue.find((entry) => entry.id === editor)?.label ?? "the editor";
    return async (place, file) => {
      try {
        await open({
          applicationId: editor,
          place,
          path: file.path,
          ...(file.line === undefined ? {} : { line: file.line }),
          ...(file.column === undefined ? {} : { column: file.column }),
        });
        return undefined;
      } catch {
        return `${label} could not open ${file.path}.`;
      }
    };
  }, [applications, catalogue, open]);
}
