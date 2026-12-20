import "../styles/add-folders.css";
import "../styles/project-folder-fields.css";
import type { FolderBrowseClient } from "@octant/client-runtime/folder-browse-client";
import type { ProjectRootsPickerResult } from "@octant/contracts/desktop-bridge";
import { useEffect, useRef, useState } from "react";
import { FolderOpen, X } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import {
  MAX_FOLDERS_AT_ONCE,
  describeFolderAdds,
  type ChosenFolder,
  type FolderAddOutcome,
  type ReceiptedFolder,
} from "./addSeveralFolders";
import { FolderPicker } from "./FolderPicker";

export interface AddFoldersDialogProps {
  /** Names the computer the folders are on when it is not this one. */
  readonly computerName?: string;
  /** The native sheet with several folders allowed, where a desktop offers one. */
  readonly chooseNative?: () => Promise<ProjectRootsPickerResult>;
  /** The host's folder browser, for a browser or another computer. */
  readonly folderBrowse?: {
    readonly client: Pick<FolderBrowseClient, "browse" | "select">;
    readonly hostId: string;
  };
  readonly addFolders: (
    folders: ReadonlyArray<ReceiptedFolder>,
    initializeGit: boolean,
  ) => Promise<ReadonlyArray<FolderAddOutcome>>;
  readonly onClose: () => void;
}

type Phase =
  | { readonly kind: "ready" }
  | { readonly kind: "choosing" }
  | { readonly kind: "adding"; readonly names: ReadonlyArray<string> }
  | { readonly kind: "done"; readonly outcomes: ReadonlyArray<FolderAddOutcome> };

/**
 * Adds several folders at once, each as its own Code Project named after it.
 * The host binds each folder by receipt, as it does one; a folder that is
 * already a Code Project is named and left alone.
 */
export function AddFoldersDialog(props: AddFoldersDialogProps) {
  const alive = useRef(true);
  const [phase, setPhase] = useState<Phase>({ kind: "ready" });
  const [browsing, setBrowsing] = useState(false);
  const [initializeGit, setInitializeGit] = useState(true);
  const [message, setMessage] = useState("");

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const busy = phase.kind === "choosing" || phase.kind === "adding";

  async function add(chosen: ReadonlyArray<ChosenFolder>) {
    const receipted = chosen.filter(
      (folder): folder is ChosenFolder & { readonly status: "chosen" } =>
        folder.status === "chosen",
    );
    const refused: ReadonlyArray<FolderAddOutcome> = chosen.flatMap((folder) =>
      folder.status === "refused"
        ? [{ status: "failed", displayName: folder.displayName, message: folder.message } as const]
        : [],
    );
    setPhase({ kind: "adding", names: receipted.map((folder) => folder.displayName) });
    const added =
      receipted.length === 0
        ? []
        : await props.addFolders(
            receipted.map(({ receiptId, displayName }) => ({ receiptId, displayName })),
            initializeGit,
          );
    if (!alive.current) return;
    setPhase({ kind: "done", outcomes: [...added, ...refused] });
  }

  async function choose() {
    if (busy) return;
    setMessage("");
    if (props.chooseNative === undefined) {
      setBrowsing(true);
      return;
    }
    setPhase({ kind: "choosing" });
    try {
      const selection = await props.chooseNative();
      if (!alive.current) return;
      if (selection.kind === "cancelled") {
        setPhase({ kind: "ready" });
        return;
      }
      await add([
        ...selection.folders.map((folder) => ({ status: "chosen" as const, ...folder })),
        ...selection.unavailable.map((displayName) => ({
          status: "refused" as const,
          displayName,
          message: "This folder cannot become a Project.",
        })),
      ]);
    } catch (error) {
      if (!alive.current) return;
      setPhase({ kind: "ready" });
      setMessage(
        error instanceof Error && /^Choose at most \d+ folders at a time\.$/.test(error.message)
          ? error.message
          : "The folder chooser could not be opened.",
      );
    }
  }

  const where = props.computerName === undefined ? "" : ` on ${props.computerName}`;
  const canChoose = props.chooseNative !== undefined || props.folderBrowse !== undefined;

  return (
    <>
      <OctantDialog
        className="project-dialog add-folders"
        label="Add folders as Projects"
        labelledBy="add-folders-title"
        onClose={() => {
          if (!busy) props.onClose();
        }}
        open
        popupId="add-folders-dialog"
      >
        <div className="project-dialog__header">
          <div>
            <h1 id="add-folders-title">Add folders as Projects</h1>
          </div>
          <OctantButton
            aria-label="Close add folders"
            disabled={busy}
            onClick={props.onClose}
            size="icon"
            type="button"
            variant="ghost"
          >
            <X aria-hidden="true" size={16} />
          </OctantButton>
        </div>
        {phase.kind === "done" ? (
          <>
            <p aria-live="polite">{describeFolderAdds(phase.outcomes)}</p>
            <ul aria-label="Folders added" className="add-folders__list">
              {phase.outcomes.map((outcome, index) => (
                <li className="add-folders__row" key={`${outcome.displayName}-${String(index)}`}>
                  <span className="add-folders__name">{outcome.displayName}</span>
                  <FolderOutcome outcome={outcome} />
                </li>
              ))}
            </ul>
            <div className="project-dialog__actions">
              <OctantButton
                onClick={() => setPhase({ kind: "ready" })}
                type="button"
                variant="outline"
              >
                Add more folders
              </OctantButton>
              <OctantButton onClick={props.onClose} type="button">
                Done
              </OctantButton>
            </div>
          </>
        ) : (
          <>
            <p>
              {`Choose up to ${String(MAX_FOLDERS_AT_ONCE)} folders${where}. Each becomes its own Code Project, named after the folder. A folder that is already a Code Project is left as it is.`}
            </p>
            <label className="project-dialog__git-init" htmlFor="add-folders-initialize-git">
              <OctantCheckbox
                checked={initializeGit}
                disabled={busy}
                id="add-folders-initialize-git"
                onChange={(event) => setInitializeGit(event.target.checked)}
              />
              <span>Set up Git in folders that do not have it</span>
            </label>
            {phase.kind === "adding" ? (
              <p className="project-dialog__status" role="status">
                {phase.names.length === 1
                  ? `Adding ${phase.names[0] ?? "1 folder"}…`
                  : `Adding ${String(phase.names.length)} folders…`}
              </p>
            ) : null}
            <div className="project-dialog__actions">
              <OctantButton disabled={busy} onClick={props.onClose} type="button" variant="outline">
                Cancel
              </OctantButton>
              <OctantButton
                disabled={busy || !canChoose}
                onClick={() => void choose()}
                type="button"
              >
                <FolderOpen aria-hidden="true" size={16} />
                {phase.kind === "choosing" ? "Waiting for the folder chooser…" : "Choose folders…"}
              </OctantButton>
            </div>
          </>
        )}
        <p aria-live="polite" className="project-dialog__status">
          {message}
        </p>
      </OctantDialog>
      {browsing && props.folderBrowse !== undefined ? (
        <FolderPicker
          client={props.folderBrowse.client}
          hostId={props.folderBrowse.hostId}
          mode="code"
          onCancel={() => setBrowsing(false)}
          several={{
            max: MAX_FOLDERS_AT_ONCE,
            onChoose: (chosen) => {
              setBrowsing(false);
              void add(chosen);
            },
          }}
          title={
            props.computerName === undefined
              ? "Choose folders"
              : `Choose folders on ${props.computerName}`
          }
        />
      ) : null}
    </>
  );
}

function FolderOutcome(props: { readonly outcome: FolderAddOutcome }) {
  const { outcome } = props;
  switch (outcome.status) {
    case "added":
      return <OctantStatusChip tone="positive">Added</OctantStatusChip>;
    case "already-added":
      return (
        <OctantStatusChip tone="neutral">
          {outcome.projectName === outcome.displayName
            ? "Already a Project"
            : `Already the Project ${outcome.projectName}`}
        </OctantStatusChip>
      );
    case "failed":
      return (
        <span className="add-folders__failure">
          <OctantStatusChip tone="negative">Not added</OctantStatusChip>
          <span>{outcome.message}</span>
        </span>
      );
  }
}
