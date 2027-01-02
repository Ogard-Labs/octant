import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadExportClient } from "@octant/client-runtime/thread-export-client";
import type { ThreadHandOffClient } from "@octant/client-runtime/thread-hand-off-client";
import type { FolderlessThreadView } from "@octant/contracts/folderless-threads";
import type { ThreadHandOffOutcome } from "@octant/contracts/thread-hand-off";
import {
  Copy,
  Download,
  Ellipsis,
  FolderInput,
  Forward,
  PanelsTopLeft,
  Radio,
  Share2,
  UserRoundCog,
} from "../ui/icons";
import { VOICE_TRANSCRIPTION_TARGET } from "@octant/domain";
import { useReadAloudOrigin } from "../voice/ReadAloudContext";
import { useSpeechCapability } from "../voice/SpeechCapabilityContext";
import { useVoiceCall } from "../voice/VoiceCallContext";
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { SHARE_AS_LINK_LEAD } from "./shareAsLink";
import { ShareAsLinkSteps } from "./ShareAsLinkSteps";
import {
  prepareThreadSnapshot,
  exportThreadBundle,
  resolveThreadExportClient,
} from "../thread/threadExport";
import { ThreadVideoArchiveConfirmation } from "../thread/ThreadVideoArchiveConfirmation";
import type { ThreadVideoArchiveDownload } from "@octant/contracts/thread-export";
import { resolveThreadHandOffClient, threadHandOffMessage } from "../thread/threadHandOff";
import { ThreadHandOffDialog } from "../thread/ThreadHandOffDialog";
import { afterRestItems, useThreadRestMenu } from "../thread/useThreadRestMenu";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantIconButton } from "../ui/base/OctantButton";
import { OctantMenu, type OctantMenuItem } from "../ui/base/OctantMenu";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { buildFolderlessMarkdownExport } from "./folderlessMarkdownExport";
import { useFolderlessTurnSender } from "./folderlessTurnSender";
import { MoveToAccountDialog, type MoveToAccountDialogProps } from "./MoveToAccountDialog";
import { MoveToProjectDialog, type MoveToProjectDialogProps } from "./MoveToProjectDialog";
import "./folderless-thread-actions.css";

export interface FolderlessThreadActionsMenuProps {
  readonly view: FolderlessThreadView;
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
  readonly readWholeView?: () => Promise<FolderlessThreadView>;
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
   * Present when this window can file a No-project thread into a memory Project.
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
export function FolderlessThreadActionsMenu(props: FolderlessThreadActionsMenuProps) {
  const [status, setStatus] = useState<string | undefined>(undefined);
  const [preparing, setPreparing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [archive, setArchive] = useState<ThreadVideoArchiveDownload>();
  // Share and Hand off each make something: the dialog says what before it
  // is made, and keeps a refusal beside the answer that caused it.
  const [confirming, setConfirming] = useState<"share" | "hand-off">();
  const [refusal, setRefusal] = useState<string>();
  const [moveOpen, setMoveOpen] = useState(false);
  const [accountMoveOpen, setAccountMoveOpen] = useState(false);
  const senderOf = useFolderlessTurnSender();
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
    return buildFolderlessMarkdownExport({
      view,
      senderOf,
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
          mode: THREAD_ROUTE.text,
          threadId: String(props.view.thread.id),
          title: props.view.thread.title,
        });
        if (result.kind === "archive-ready") setArchive(result);
        else setStatus(result.message);
      } finally {
        setExporting(false);
      }
    })();
  }

  function closeConfirmation() {
    setConfirming(undefined);
    setRefusal(undefined);
  }

  function shareSnapshot() {
    const prepare = exportClient?.shareSnapshot;
    const open = props.onOpenCanvas;
    if (prepare === undefined || open === undefined || preparing) return;
    setPreparing(true);
    setRefusal(undefined);
    void prepareThreadSnapshot(prepare, THREAD_ROUTE.text, String(props.view.thread.id), open)
      .then((outcome) => {
        if (outcome.kind === "prepared") {
          closeConfirmation();
          setStatus("Private copy saved as an artifact. Nothing was published.");
        } else setRefusal(outcome.message);
      })
      .finally(() => setPreparing(false));
  }

  const inProject = props.view.thread.projectId !== undefined;

  const rest = useThreadRestMenu(THREAD_ROUTE.text, String(props.view.thread.id));
  const speech = useSpeechCapability();
  const voiceCall = useVoiceCall();
  const readAloudOrigin = useReadAloudOrigin();
  const callBridge = voiceCall?.getTargetBridge(THREAD_ROUTE.text, String(props.view.thread.id));
  const callInputReady = speech.status.transcription.status === "ready";
  const callOutputReady =
    speech.status.synthesis.status === "ready" ||
    (speech.status.synthesis.status === "unconfigured" &&
      typeof window !== "undefined" &&
      "speechSynthesis" in window);
  const callReady = callInputReady && callOutputReady && callBridge?.canSubmit === true;
  const callMenuItem: ReadonlyArray<OctantMenuItem> =
    voiceCall === undefined
      ? []
      : voiceCall.activeCall?.target.threadId === String(props.view.thread.id)
        ? [
            {
              icon: <Radio aria-hidden="true" size={16} />,
              label: "End voice call",
              value: "voice-call",
            },
          ]
        : callReady
          ? [
              {
                icon: <Radio aria-hidden="true" size={16} />,
                label: "Call agent…",
                value: "voice-call",
              },
            ]
          : callBridge?.canSubmit === true && speech.openSettings !== undefined
            ? [
                {
                  icon: <Radio aria-hidden="true" size={16} />,
                  label: "Set up voice for calls…",
                  value: "voice-call-setup",
                },
              ]
            : [];
  const own: ReadonlyArray<OctantMenuItem> = [
    ...callMenuItem,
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
            icon: <Download aria-hidden="true" size={16} />,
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
            // The row menu's arrow: the handshake was the one heavy glyph
            // among the menu's thin outlines.
            icon: <Forward aria-hidden="true" size={16} />,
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
            label: props.canvas.existing ? "Show artifact" : "New artifact…",
            value: "canvas",
          },
        ]),
  ];

  // Copy and Save alone are two buttons, not a menu: a "…" that opened a
  // two-row menu (Side Chat's) hid both behind one more press.
  const menu =
    own.length <= 2 && rest.items.length === 0 ? (
      <span className="conversation-workspace__thread-buttons">
        <OctantTooltip label="Copy conversation" side="bottom">
          <OctantIconButton label="Copy conversation" onClick={copyConversation} title="">
            <Copy aria-hidden="true" size={16} />
          </OctantIconButton>
        </OctantTooltip>
        <OctantTooltip label="Save as Markdown" side="bottom">
          <OctantIconButton label="Save as Markdown" onClick={saveConversation} title="">
            <Download aria-hidden="true" size={16} />
          </OctantIconButton>
        </OctantTooltip>
      </span>
    ) : (
      <OctantMenu
        actions={rest.archive}
        items={afterRestItems(rest.items, own)}
        onValueChange={(value) => {
          if (rest.run(value)) return;
          if (value === "voice-call" && voiceCall !== undefined) {
            if (voiceCall.activeCall?.target.threadId === String(props.view.thread.id)) {
              voiceCall.endCall();
            } else if (callBridge !== undefined && callBridge.canSubmit) {
              const sttRoute =
                speech.status.transcription.status === "ready"
                  ? "engine" in speech.status.transcription
                    ? "This Mac (Apple Speech)"
                    : String(speech.status.transcription.modelId)
                  : "Not ready";
              const ttsRoute =
                speech.status.synthesis.status === "ready"
                  ? "engine" in speech.status.synthesis
                    ? "This computer's voices"
                    : String(speech.status.synthesis.modelId)
                  : "This computer's voices";
              voiceCall.requestStartCall({
                target: callBridge.target,
                consent: {
                  audioDestination: `Input: ${sttRoute} · Output: ${ttsRoute}`,
                  transcriptRecipient: callBridge.target.title,
                  agentLabel: callBridge.target.agentLabel,
                  submissionBehavior:
                    "Each finalized turn submits once to this thread; approvals stay on screen.",
                  billingDisclosure:
                    "Uses your configured speech routes plus ordinary agent turns.",
                },
                onSubmitUtterance: callBridge.submitUtterance,
                onReturn: callBridge.onReturn ?? readAloudOrigin?.onReturn,
              });
            }
            return;
          }
          if (value === "voice-call-setup") {
            speech.openSettings?.(VOICE_TRANSCRIPTION_TARGET);
            return;
          }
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
    <div className="conversation-workspace__thread-actions">
      {props.triggerPlace === undefined
        ? menu
        : props.triggerPlace === null
          ? null
          : createPortal(menu, props.triggerPlace)}
      {confirming === "share" ? (
        <OctantConfirmDialog
          title="Make a private copy to share?"
          confirmLabel="Make a private copy"
          pending={preparing}
          details={
            <>
              <ShareAsLinkSteps what="conversation" />
              {refusal === undefined ? null : <OctantAlert tone="danger">{refusal}</OctantAlert>}
            </>
          }
          onCancel={closeConfirmation}
          onConfirm={shareSnapshot}
        >
          {SHARE_AS_LINK_LEAD}
        </OctantConfirmDialog>
      ) : null}
      {confirming === "hand-off" && handOffClient !== undefined ? (
        <ThreadHandOffDialog
          client={handOffClient}
          inProject={inProject}
          mode={THREAD_ROUTE.text}
          threadId={String(props.view.thread.id)}
          {...(props.moveToProject === undefined
            ? {}
            : {
                onMoveToProject: () => {
                  closeConfirmation();
                  setMoveOpen(true);
                },
              })}
          onCancel={closeConfirmation}
          onHandedOff={(outcome) => {
            closeConfirmation();
            setStatus(threadHandOffMessage(outcome));
            props.onHandedOff?.(outcome);
          }}
        />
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
        <p aria-live="polite" className="conversation-workspace__export-status" role="status">
          {status}
        </p>
      )}
    </div>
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
