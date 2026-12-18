import type { ThreadExportClient } from "@octant/client-runtime/thread-export-client";
import type { ThreadHandOffClient } from "@octant/client-runtime/thread-hand-off-client";
import type { ChatThreadView } from "@octant/contracts/chat";
import type { ThreadHandOffOutcome } from "@octant/contracts/thread-hand-off";
import {
  Copy,
  Download,
  Ellipsis,
  FileDown,
  FolderInput,
  Handshake,
  PanelsTopLeft,
  Share2,
  UserRoundCog,
} from "../ui/icons";
import { useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  prepareThreadSnapshot,
  exportThreadBundle,
  resolveThreadExportClient,
} from "../thread/threadExport";
import { ThreadVideoArchiveConfirmation } from "../thread/ThreadVideoArchiveConfirmation";
import type { ThreadVideoArchiveDownload } from "@octant/contracts/thread-export";
import {
  handOffThread,
  resolveThreadHandOffClient,
  threadHandOffMessage,
} from "../thread/threadHandOff";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantMenu, type OctantMenuItem } from "../ui/base/OctantMenu";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { buildChatMarkdownExport } from "./chatMarkdownExport";
import { MoveToAccountDialog, type MoveToAccountDialogProps } from "./MoveToAccountDialog";
import { MoveToProjectDialog, type MoveToProjectDialogProps } from "./MoveToProjectDialog";

export interface ChatThreadActionsMenuProps {
  readonly view: ChatThreadView;
  /**
   * The place in the pane's header where the menu's button stands. Absent
   * where no header offers one, which keeps the button on the thread's own
   * row; null while the header's place has not mounted, when no button is
   * drawn. The dialogs and the receipt line stay with the thread either way.
   */
  readonly triggerPlace?: HTMLElement | null;
  /**
   * Reads the whole thread from the host. Present when `view` may hold only
   * the newest messages, so Copy and Save always carry the whole conversation
   * rather than the pages that happen to be loaded.
   */
  readonly readWholeView?: () => Promise<ChatThreadView>;
  readonly connectionStatus?: "connected" | "disconnected";
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  readonly onOpenCanvas?: (
    card: import("@octant/contracts/canvas-cards").CanvasThreadReferenceCard,
  ) => void;
  readonly exportClient?: ThreadExportClient;
  readonly handOffClient?: ThreadHandOffClient;
  /** Told what the host wrote so the shell can open it beside the transcript. */
  readonly onHandedOff?: (outcome: ThreadHandOffOutcome) => void;
  /**
   * Present when this window can file a No-project thread into a Chat Project.
   * The menu offers the move only for a thread that has no Project yet.
   */
  readonly moveToProject?: Pick<MoveToProjectDialogProps, "projects" | "onCreateProject"> & {
    readonly onMove: MoveToProjectDialogProps["onMove"];
  };
  /**
   * Present when the thread's provider has other accounts set up. The host
   * decides whether the move is allowed; the menu only offers it.
   */
  readonly moveToAccount?: Pick<
    MoveToAccountDialogProps,
    "accounts" | "continuesOn" | "copiesSession" | "onMove"
  > & {
    /** Why the move is not available now; the item shows it, disabled. */
    readonly unavailableReason?: string;
  };
  /** Present only when this window has a canvas surface to disclose. */
  readonly canvas?: {
    /** Whether the thread already has a Canvas, which the item then shows. */
    readonly existing: boolean;
    readonly onSelect: () => void;
  };
}

/**
 * The thread header's single overflow menu: copy or save the conversation,
 * export the host's portable cut, and toggle the canvas panel. One trigger
 * replaces a row of always-visible buttons; every action stays exactly what
 * its standalone control did.
 *
 * The Markdown export is built from the authoritative thread view this client
 * holds and always says what it could not include — a response still
 * arriving, unreadable content, attachments, superseded revisions, a
 * disconnected stream. When anything is missing the receipt says so too, so a
 * partial export is never handed over as if it were the whole conversation.
 */
export function ChatThreadActionsMenu(props: ChatThreadActionsMenuProps) {
  const [status, setStatus] = useState<string | undefined>(undefined);
  const [preparing, setPreparing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [archive, setArchive] = useState<ThreadVideoArchiveDownload>();
  const [handingOff, setHandingOff] = useState(false);
  // Share and Hand off each make something: the dialog says what before it
  // is made, and keeps a refusal beside the answer that caused it.
  const [confirming, setConfirming] = useState<"share" | "hand-off">();
  const [refusal, setRefusal] = useState<string>();
  const [moveOpen, setMoveOpen] = useState(false);
  const [accountMoveOpen, setAccountMoveOpen] = useState(false);
  const handOffClient = useMemo(
    () =>
      resolveThreadHandOffClient({
        ...(props.handOffClient === undefined ? {} : { client: props.handOffClient }),
        ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
        ...(props.windowCapability === undefined
          ? {}
          : { windowCapability: props.windowCapability }),
      }),
    [props.handOffClient, props.serverUrl, props.windowCapability],
  );
  const exportClient = useMemo(
    () =>
      resolveThreadExportClient({
        ...(props.exportClient === undefined ? {} : { client: props.exportClient }),
        ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
        ...(props.windowCapability === undefined
          ? {}
          : { windowCapability: props.windowCapability }),
      }),
    [props.exportClient, props.serverUrl, props.windowCapability],
  );

  /** The export of the whole conversation, or undefined when it could not be read. */
  async function build() {
    let view = props.view;
    if (props.readWholeView !== undefined) {
      try {
        view = await props.readWholeView();
      } catch {
        return undefined;
      }
    }
    return buildChatMarkdownExport({
      view,
      ...(props.connectionStatus === undefined ? {} : { connectionStatus: props.connectionStatus }),
    });
  }

  const unreadable = "Could not read the conversation from this computer, so nothing was exported.";

  function completenessSuffix(complete: boolean): string {
    return complete ? "" : " Some of the conversation could not be included; see the export notes.";
  }

  function copyConversation() {
    void (async () => {
      const exported = await build();
      if (exported === undefined) {
        setStatus(unreadable);
        return;
      }
      try {
        // A window without the Clipboard API must not be told the copy
        // succeeded: optional chaining would resolve to `undefined` and
        // report success while nothing was written.
        const writeText = globalThis.navigator?.clipboard?.writeText;
        if (typeof writeText !== "function") {
          setStatus("The conversation could not be copied to the clipboard.");
          return;
        }
        await writeText.call(navigator.clipboard, exported.markdown);
        setStatus(`Conversation copied as Markdown.${completenessSuffix(exported.complete)}`);
      } catch {
        setStatus("The conversation could not be copied to the clipboard.");
      }
    })();
  }

  function saveConversation() {
    void (async () => {
      const exported = await build();
      if (exported === undefined) {
        setStatus(unreadable);
        return;
      }
      const saved = saveMarkdown(exported.markdown, exported.fileName);
      setStatus(
        saved
          ? `Saved ${exported.fileName}.${completenessSuffix(exported.complete)}`
          : "The conversation could not be saved from this window.",
      );
    })();
  }

  function exportThread() {
    if (exportClient === undefined || exporting) return;
    setExporting(true);
    setStatus(undefined);
    void (async () => {
      try {
        const result = await exportThreadBundle(exportClient, {
          mode: "chat",
          threadId: String(props.view.thread.id),
          title: props.view.thread.title,
        });
        if (typeof result === "string") setStatus(result);
        else setArchive(result);
      } finally {
        setExporting(false);
      }
    })();
  }

  function closeConfirmation() {
    setConfirming(undefined);
    setRefusal(undefined);
  }

  function handOff() {
    if (handOffClient === undefined || handingOff) return;
    setHandingOff(true);
    setRefusal(undefined);
    void (async () => {
      try {
        const outcome = await handOffThread(handOffClient, {
          mode: "chat",
          threadId: String(props.view.thread.id),
        });
        if (outcome.kind === "handed-off") {
          closeConfirmation();
          setStatus(threadHandOffMessage(outcome));
          props.onHandedOff?.(outcome);
        } else setRefusal(threadHandOffMessage(outcome));
      } finally {
        setHandingOff(false);
      }
    })();
  }

  function shareSnapshot() {
    const prepare = exportClient?.shareSnapshot;
    const open = props.onOpenCanvas;
    if (prepare === undefined || open === undefined || preparing) return;
    setPreparing(true);
    setRefusal(undefined);
    void prepareThreadSnapshot(prepare, "chat", String(props.view.thread.id), open)
      .then((outcome) => {
        if (outcome.kind === "prepared") {
          closeConfirmation();
          setStatus("Private copy saved as a Canvas. Nothing was published.");
        } else setRefusal(outcome.message);
      })
      .finally(() => setPreparing(false));
  }

  const inProject = props.view.thread.projectId !== undefined;

  const items: ReadonlyArray<OctantMenuItem> = [
    {
      icon: <Copy aria-hidden="true" size={16} />,
      label: "Copy conversation",
      value: "copy-conversation",
    },
    {
      icon: <Download aria-hidden="true" size={16} />,
      label: "Save as Markdown",
      value: "save-markdown",
    },
    ...(exportClient === undefined
      ? []
      : [
          {
            icon: <FileDown aria-hidden="true" size={16} />,
            label: exporting ? "Exporting…" : "Export…",
            value: "export-thread",
          },
        ]),
    ...(!exportClient?.shareSnapshot || !props.onOpenCanvas
      ? []
      : [
          {
            icon: <Share2 aria-hidden="true" size={16} />,
            label: "Share as link…",
            value: "share-thread",
          },
        ]),
    ...(handOffClient === undefined
      ? []
      : [
          {
            icon: <Handshake aria-hidden="true" size={16} />,
            label: "Hand off…",
            value: "hand-off",
          },
        ]),
    ...(props.moveToProject === undefined || props.view.thread.projectId !== undefined
      ? []
      : [
          {
            icon: <FolderInput aria-hidden="true" size={16} />,
            label: "Move to Project…",
            value: "move-to-project",
          },
        ]),
    ...(props.moveToAccount === undefined
      ? []
      : [
          {
            icon: <UserRoundCog aria-hidden="true" size={16} />,
            label: "Move to account…",
            value: "move-to-account",
            ...(props.moveToAccount.unavailableReason === undefined
              ? {}
              : { disabled: true, description: props.moveToAccount.unavailableReason }),
          },
        ]),
    ...(props.canvas === undefined
      ? []
      : [
          {
            icon: <PanelsTopLeft aria-hidden="true" size={16} />,
            // The item names what it does: a thread with a Canvas shows it,
            // and only a thread without one starts a new one. "Show canvas"
            // once opened the New Canvas dialog on a thread that had one.
            label: props.canvas.existing ? "Show canvas" : "New canvas…",
            value: "canvas",
          },
        ]),
  ];

  const menu = (
    <OctantMenu
      items={items}
      onValueChange={(value) => {
        if (value === "copy-conversation") copyConversation();
        else if (value === "save-markdown") saveConversation();
        else if (value === "export-thread") exportThread();
        else if (value === "share-thread") setConfirming("share");
        else if (value === "hand-off") setConfirming("hand-off");
        else if (value === "move-to-project") setMoveOpen(true);
        else if (value === "move-to-account") setAccountMoveOpen(true);
        else if (value === "canvas") props.canvas?.onSelect();
      }}
      trigger={<Ellipsis aria-hidden="true" className="icon" size={16} />}
      triggerClassName="shell-icon-button"
      triggerLabel="Thread actions"
      // A lone "…" says nothing until pressed, in Side Chat's header above all.
      triggerTooltip="Thread actions"
      // Every item acts; none is a persistent choice, so each is announced
      // as a menu item, not a radio button.
      selectionMode="action"
      value=""
    />
  );

  return (
    <div className="chat-workspace__thread-actions">
      {props.triggerPlace === undefined
        ? menu
        : props.triggerPlace === null
          ? null
          : createPortal(menu, props.triggerPlace)}
      {confirming === "share" ? (
        <OctantConfirmDialog
          title="Share as link"
          confirmLabel="Make a private copy"
          pending={preparing}
          {...(refusal === undefined
            ? {}
            : { details: <OctantAlert tone="danger">{refusal}</OctantAlert> })}
          onCancel={closeConfirmation}
          onConfirm={shareSnapshot}
        >
          Octant copies the newest messages of this conversation, without files or tool records,
          into a private Canvas and opens it. Nothing leaves this computer: review the copy, then
          choose Export, then Public link, in the Canvas to share it.
        </OctantConfirmDialog>
      ) : null}
      {confirming === "hand-off" && !inProject && props.moveToProject !== undefined ? (
        <HandOffNeedsProject
          onCancel={closeConfirmation}
          onMove={() => {
            closeConfirmation();
            setMoveOpen(true);
          }}
        />
      ) : confirming === "hand-off" ? (
        <OctantConfirmDialog
          title="Hand off this conversation"
          confirmLabel={handingOff ? "Writing…" : "Write hand-off"}
          pending={handingOff}
          confirmDisabled={!inProject}
          {...(refusal === undefined
            ? {}
            : { details: <OctantAlert tone="danger">{refusal}</OctantAlert> })}
          onCancel={closeConfirmation}
          onConfirm={handOff}
        >
          {inProject
            ? "This conversation's model writes a hand-off document: what it is about, what was done and what is left. It is kept as a Canvas of the conversation and opens beside it, for whoever picks the work up."
            : "A hand-off document is kept in the conversation's Project. Move the conversation into a Project first."}
        </OctantConfirmDialog>
      ) : null}
      <OctantDialogPresence>
        {moveOpen && props.moveToProject !== undefined ? (
          <MoveToProjectDialog
            onClose={() => setMoveOpen(false)}
            onMove={props.moveToProject.onMove}
            projects={props.moveToProject.projects}
            {...(props.moveToProject.onCreateProject === undefined
              ? {}
              : { onCreateProject: props.moveToProject.onCreateProject })}
          />
        ) : null}
        {accountMoveOpen && props.moveToAccount !== undefined ? (
          <MoveToAccountDialog
            accounts={props.moveToAccount.accounts}
            continuesOn={props.moveToAccount.continuesOn}
            copiesSession={props.moveToAccount.copiesSession}
            onClose={() => setAccountMoveOpen(false)}
            onMove={props.moveToAccount.onMove}
          />
        ) : null}
      </OctantDialogPresence>
      <ThreadVideoArchiveConfirmation
        archive={archive}
        onClose={() => setArchive(undefined)}
        onDownload={() => {
          setArchive(undefined);
          setStatus("Started the thread archive download.");
        }}
      />
      {status === undefined ? null : (
        <p aria-live="polite" className="chat-workspace__export-status" role="status">
          {status}
        </p>
      )}
    </div>
  );
}

/**
 * Hand off for a conversation outside a Project: the one step that leads on is
 * moving it into one, so focus starts there rather than on Cancel, and Write
 * hand-off stays visible but held back until the move is made.
 */
function HandOffNeedsProject(props: {
  readonly onCancel: () => void;
  readonly onMove: () => void;
}) {
  const titleId = useId();
  const descriptionId = useId();
  const move = useRef<HTMLButtonElement>(null);
  return (
    <OctantDialog
      open
      className="octant-confirmation"
      label="Hand off this conversation"
      labelledBy={titleId}
      describedBy={descriptionId}
      initialFocus={move}
      onClose={props.onCancel}
    >
      <h2 className="octant-confirmation__title" id={titleId}>
        Hand off this conversation
      </h2>
      <p className="octant-confirmation__description" id={descriptionId}>
        A hand-off document is kept in the conversation&apos;s Project. Move the conversation into a
        Project first.
      </p>
      <div className="octant-dialog__actions">
        {/* One family: Cancel and the held Write hand-off outlined, and the
            one step that leads on solid at the end. Moved outlined and
            focused, it read as a grey third look beside a faded solid. */}
        <OctantButton onClick={props.onCancel} type="button" variant="outline">
          Cancel
        </OctantButton>
        <OctantButton disabled type="button" variant="outline">
          Write hand-off
        </OctantButton>
        <OctantButton ref={move} onClick={props.onMove} type="button">
          Move to Project…
        </OctantButton>
      </div>
    </OctantDialog>
  );
}

/** Hands the Markdown to the host as a local download; no network is involved. */
function saveMarkdown(markdown: string, fileName: string): boolean {
  if (typeof URL.createObjectURL !== "function") return false;
  const url = URL.createObjectURL(new Blob([markdown], { type: "text/markdown;charset=utf-8" }));
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    anchor.rel = "noreferrer";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    return true;
  } finally {
    URL.revokeObjectURL(url);
  }
}
