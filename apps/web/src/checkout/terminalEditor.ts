import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { OpenInApplicationId } from "@octant/contracts/shell";
import type { CitedFile } from "../markdown/citedFile";
import type { OpenInApplicationDescriptor } from "../shell/hostBridge";
import { TerminalOpenerInputsContext } from "./terminalOpenerInputs";

/** The terminal a printed path came from, which names the folder it is relative to. */
export type TerminalPathPlace =
  | { readonly kind: "thread.checkout"; readonly threadId: string }
  | { readonly kind: "project"; readonly projectId: string; readonly terminalId?: string };

/**
 * Opens a printed path at its line in the person's "Open in" editor.
 * Resolves to one line saying why when it could not.
 */
export type TerminalEditor = (
  place: TerminalPathPlace,
  file: CitedFile,
) => Promise<string | undefined>;

/** Stands in for the window's own editor where a test or a scene names one. */
export const TerminalEditorContext = createContext<TerminalEditor | undefined>(undefined);

/** The "Open in" applications that are editors; Finder and the terminals are not. */
const EDITORS: ReadonlySet<OpenInApplicationId> = new Set(["vscode", "cursor", "zed", "xcode"]);

/**
 * The editor a printed path opens in: the first editor in Settings › Open in
 * applications that is installed. Absent in a browser tab or where none is,
 * so a click falls back to Octant's own file view.
 */
export function useTerminalEditor(): TerminalEditor | undefined {
  const named = useContext(TerminalEditorContext);
  const inputs = useContext(TerminalOpenerInputsContext);
  const applications = inputs?.applications ?? NO_APPLICATIONS;
  const list = named === undefined ? inputs?.hostBridge?.listOpenInApplications : undefined;
  const open = named === undefined ? inputs?.hostBridge?.openTerminalPathInApplication : undefined;
  const [catalogue, setCatalogue] = useState<ReadonlyArray<OpenInApplicationDescriptor>>([]);
  useEffect(() => {
    if (list === undefined || open === undefined) return;
    let current = true;
    void installedApplications(list).then(
      (next) => {
        if (current) setCatalogue(next);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [list, open]);
  const derived = useMemo<TerminalEditor | undefined>(() => {
    if (open === undefined) return undefined;
    const installed = new Set(
      catalogue.filter((entry) => entry.available).map((entry) => entry.id),
    );
    const editor = applications.find((id) => EDITORS.has(id) && installed.has(id));
    if (editor === undefined) return undefined;
    const label = catalogue.find((entry) => entry.id === editor)?.label ?? "the editor";
    return async (place, file) => {
      let outcome;
      try {
        outcome = await open({
          applicationId: editor,
          place,
          path: file.path,
          ...(file.line === undefined ? {} : { line: file.line }),
          ...(file.column === undefined ? {} : { column: file.column }),
        });
      } catch {
        return `${label} could not open ${file.path}.`;
      }
      if (outcome.status === "opened") return undefined;
      // Only Strict keeps a path inside the folders; outside it the host
      // opens any file or folder the path names.
      return outcome.reason === "outside-folder"
        ? `Strict is on, and ${file.path} is outside this Project's folders.`
        : `Octant could not find ${file.path}.`;
    };
  }, [applications, catalogue, open]);
  return named ?? derived;
}

const NO_APPLICATIONS: ReadonlyArray<OpenInApplicationId> = [];

type ListApplications = () => Promise<ReadonlyArray<OpenInApplicationDescriptor>>;

/**
 * The installed-applications list, asked of the host once per window rather
 * than by every terminal that mounts; a failed ask is forgotten so the next
 * terminal asks again.
 */
const applicationLists = new WeakMap<
  ListApplications,
  Promise<ReadonlyArray<OpenInApplicationDescriptor>>
>();

function installedApplications(
  list: ListApplications,
): Promise<ReadonlyArray<OpenInApplicationDescriptor>> {
  const known = applicationLists.get(list);
  if (known !== undefined) return known;
  const asked = list();
  applicationLists.set(list, asked);
  asked.catch(() => applicationLists.delete(list));
  return asked;
}
