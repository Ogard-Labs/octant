import type { CanvasThreadReferenceCard } from "@octant/contracts/canvas-cards";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ThreadVideoArchiveDownload } from "@octant/contracts/thread-export";
import type { ThreadHandOffOutcome } from "@octant/contracts/thread-hand-off";
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { SHARE_AS_LINK_LEAD } from "../folderless/shareAsLink";
import { ShareAsLinkSteps } from "../folderless/ShareAsLinkSteps";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantMenu } from "../ui/base/OctantMenu";
import { Download, Ellipsis, Forward, Radio, Share2 } from "../ui/icons";
import { VOICE_TRANSCRIPTION_TARGET } from "@octant/domain";
import { useReadAloudOrigin } from "../voice/ReadAloudContext";
import { useSpeechCapability } from "../voice/SpeechCapabilityContext";
import { useVoiceCall } from "../voice/VoiceCallContext";
import { ThreadHandOffDialog } from "./ThreadHandOffDialog";
import {
  exportThreadBundle,
  prepareThreadSnapshot,
  resolveThreadExportClient,
} from "./threadExport";
import { resolveThreadHandOffClient, threadHandOffMessage } from "./threadHandOff";
import { ThreadVideoArchiveConfirmation } from "./ThreadVideoArchiveConfirmation";
import { afterRestItems, useThreadRestMenu } from "./useThreadRestMenu";

/**
 * The **…** Thread actions button a checkout thread keeps in its pane's header
 * (or in a row of its own where no header is drawn), as a text thread keeps
 * its own: the row's Pin, Settle, Snooze and Archive, then Share as link,
 * Export and Hand off, each through the same dialog and receipt the Chat menu
 * and the row menu use.
 */
export function ThreadHeaderActionsMenu(props: {
  readonly mode: ThreadRoute;
  readonly threadId: string;
  readonly title: string;
  /**
   * The pane header's place for the button. Absent where no header is drawn
   * around the thread (a Zen card), which keeps the button in the row this
   * menu is drawn in; null while the header's place has not mounted.
   */
  readonly triggerPlace?: HTMLElement | null;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  readonly onOpenCanvas?: (card: CanvasThreadReferenceCard) => void;
  readonly onHandedOff?: (outcome: ThreadHandOffOutcome) => void;
}) {
  const [confirming, setConfirming] = useState<"share" | "hand-off">();
  const [refusal, setRefusal] = useState<string>();
  const [preparing, setPreparing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [archive, setArchive] = useState<ThreadVideoArchiveDownload>();
  const [status, setStatus] = useState<string>();
  const windowAccess = useMemo(
    () => ({
      ...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl }),
      ...(props.windowCapability === undefined ? {} : { windowCapability: props.windowCapability }),
    }),
    [props.serverUrl, props.windowCapability],
  );
  const exportClient = useMemo(() => resolveThreadExportClient(windowAccess), [windowAccess]);
  const handOffClient = useMemo(() => resolveThreadHandOffClient(windowAccess), [windowAccess]);
  const shareSnapshot = exportClient?.shareSnapshot;

  const close = () => {
    setConfirming(undefined);
    setRefusal(undefined);
  };

  const rest = useThreadRestMenu(props.mode, props.threadId);
  const speech = useSpeechCapability();
  const voiceCall = useVoiceCall();
  const readAloudOrigin = useReadAloudOrigin();
  const callBridge = voiceCall?.getTargetBridge(props.mode, props.threadId);
  const callInputReady = speech.status.transcription.status === "ready";
  const callOutputReady =
    speech.status.synthesis.status === "ready" ||
    (speech.status.synthesis.status === "unconfigured" &&
      typeof window !== "undefined" &&
      "speechSynthesis" in window);
  const callReady = callInputReady && callOutputReady && callBridge?.canSubmit === true;
  const callMenuItem =
    voiceCall === undefined
      ? []
      : voiceCall.activeCall?.target.threadId === props.threadId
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
  const items = afterRestItems(rest.items, [
    ...callMenuItem,
    ...(shareSnapshot === undefined || props.onOpenCanvas === undefined
      ? []
      : [
          {
            icon: <Share2 aria-hidden="true" size={16} />,
            label: "Share as link…",
            value: "share-thread",
          },
        ]),
    ...(exportClient === undefined
      ? []
      : [
          {
            icon: <Download aria-hidden="true" size={16} />,
            label: exporting ? "Exporting…" : "Export…",
            value: "export-thread",
          },
        ]),
    ...(handOffClient === undefined
      ? []
      : [
          {
            icon: <Forward aria-hidden="true" size={16} />,
            label: "Hand off…",
            value: "hand-off",
          },
        ]),
  ]);
  if (items.length === 0 && rest.archive.length === 0) return null;

  const exportThread = () => {
    if (exportClient === undefined || exporting) return;
    setExporting(true);
    setStatus(undefined);
    void exportThreadBundle(exportClient, {
      mode: props.mode,
      threadId: props.threadId,
      title: props.title,
    })
      .then((result) => {
        if (result.kind === "archive-ready") setArchive(result);
        else setStatus(result.message);
      })
      .finally(() => setExporting(false));
  };

  const share = () => {
    const open = props.onOpenCanvas;
    if (shareSnapshot === undefined || open === undefined || preparing) return;
    setPreparing(true);
    setRefusal(undefined);
    void prepareThreadSnapshot(shareSnapshot, props.mode, props.threadId, open)
      .then((outcome) => {
        if (outcome.kind === "prepared") {
          close();
          setStatus("Private copy saved as an artifact. Nothing was published.");
        } else setRefusal(outcome.message);
      })
      .finally(() => setPreparing(false));
  };

  const menu = (
    <OctantMenu
      actions={rest.archive}
      items={items}
      onValueChange={(value) => {
        if (rest.run(value)) return;
        if (value === "voice-call" && voiceCall !== undefined) {
          if (voiceCall.activeCall?.target.threadId === props.threadId) {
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
              isCoordinator: callBridge.isCoordinator,
              consent: {
                audioDestination: `Input: ${sttRoute} · Output: ${ttsRoute}`,
                transcriptRecipient: callBridge.target.title,
                agentLabel: callBridge.target.agentLabel,
                submissionBehavior:
                  "Each finalized turn submits once to this thread; approvals stay on screen.",
                billingDisclosure: "Uses your configured speech routes plus ordinary agent turns.",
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
        if (value === "share-thread") setConfirming("share");
        else if (value === "export-thread") exportThread();
        else if (value === "hand-off") setConfirming("hand-off");
      }}
      trigger={<Ellipsis aria-hidden="true" className="icon" size={16} />}
      triggerClassName="shell-icon-button"
      triggerLabel="Thread actions"
      triggerTooltip="Thread actions"
      selectionMode="action"
      value=""
    />
  );

  return (
    <>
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
              <ShareAsLinkSteps what="thread" />
              {refusal === undefined ? null : <OctantAlert tone="danger">{refusal}</OctantAlert>}
            </>
          }
          onCancel={close}
          onConfirm={share}
        >
          {SHARE_AS_LINK_LEAD}
        </OctantConfirmDialog>
      ) : null}
      {confirming === "hand-off" && handOffClient !== undefined ? (
        <ThreadHandOffDialog
          client={handOffClient}
          mode={props.mode}
          threadId={props.threadId}
          onCancel={close}
          onHandedOff={(outcome) => {
            close();
            setStatus(threadHandOffMessage(outcome));
            props.onHandedOff?.(outcome);
          }}
        />
      ) : null}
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
    </>
  );
}
