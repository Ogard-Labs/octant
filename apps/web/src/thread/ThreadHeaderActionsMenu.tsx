import type { CanvasThreadReferenceCard } from "@octant/contracts/canvas-cards";
import type { OctantMode } from "@octant/contracts/modes";
import type { ThreadVideoArchiveDownload } from "@octant/contracts/thread-export";
import type { ThreadHandOffOutcome } from "@octant/contracts/thread-hand-off";
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { SHARE_AS_LINK_LEAD } from "../chat/shareAsLink";
import { ShareAsLinkSteps } from "../chat/ShareAsLinkSteps";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantMenu, type OctantMenuItem } from "../ui/base/OctantMenu";
import { Ellipsis, Forward, Share2, Upload } from "../ui/icons";
import { ThreadHandOffDialog } from "./ThreadHandOffDialog";
import {
  exportThreadBundle,
  prepareThreadSnapshot,
  resolveThreadExportClient,
} from "./threadExport";
import { resolveThreadHandOffClient, threadHandOffMessage } from "./threadHandOff";
import { ThreadVideoArchiveConfirmation } from "./ThreadVideoArchiveConfirmation";

/**
 * The **…** Thread actions button a Code thread keeps in its pane's header
 * (or in a row of its own where no header is drawn), as a Chat thread keeps
 * its own: Share as link, Export and Hand off, each through the same dialog
 * and receipt the Chat menu and the row menu use. A Code header once offered
 * none of them, so the three were reached from the row's More in Code and
 * from the header in Chat.
 */
export function ThreadHeaderActionsMenu(props: {
  readonly mode: OctantMode;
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

  const items: ReadonlyArray<OctantMenuItem> = [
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
            icon: <Upload aria-hidden="true" size={16} />,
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
  ];
  if (items.length === 0) return null;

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
        if (typeof result === "string") setStatus(result);
        else setArchive(result);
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
          setStatus("Private copy saved as a Canvas. Nothing was published.");
        } else setRefusal(outcome.message);
      })
      .finally(() => setPreparing(false));
  };

  const menu = (
    <OctantMenu
      items={items}
      onValueChange={(value) => {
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
          title="Share as link"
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
        <p aria-live="polite" className="chat-workspace__export-status" role="status">
          {status}
        </p>
      )}
    </>
  );
}
