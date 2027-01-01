import { ArtifactField, ArtifactLine } from "./ArtifactParts";
import "../styles/canvas-forms.css";
import { CanvasClientFailure, type CanvasClient } from "@octant/client-runtime/canvas-client";
import {
  CanvasPublishingReceipt,
  matchesPublishingReceipt,
  type PublishedLink,
} from "./CanvasPublishingReceipt";
import {
  CanvasExportHistoryView,
  CanvasExportRecovery,
  CopySavedPath,
  FOLDER_TARGET,
  FORMAT_LABEL,
  type LostExport,
} from "./CanvasExportHistoryView";
import {
  CANVAS_EXPORT_LINK_PASSWORD_MAX_CHARS,
  CANVAS_EXPORT_LINK_PASSWORD_MIN_CHARS,
  type CanvasExportApprovalCard,
  type CanvasExportChosenFrames,
  type CanvasExportDecideRequest,
  type CanvasExportDecideResult,
  type CanvasExportFormat,
  type CanvasExportNoticeDismissRequest,
  type CanvasExportNoticeDismissResult,
  type CanvasExportOfferList,
  type CanvasExportPrepareRequest,
  type CanvasExportPrepareResult,
  type CanvasExportTargetOffer,
  type CanvasExportTargetStatus,
} from "@octant/contracts/canvas-export";
import type { FolderCandidateId } from "@octant/contracts/folder-browse";
import { canvasExportLinkExpiryChoices } from "@octant/domain/canvas-export-link-policy";
import { useLayoutEffect, useMemo, useRef, useId, useState } from "react";
import { FolderPicker } from "../projects/FolderPicker";
import { onFirstPress } from "../ui/base/AskAnswer";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { publicLinkEnds } from "./publicLinkEnds";
import { PublicLinksOff } from "./PublicLinksOff";
import type { CanvasExportFolderState } from "./useCanvasExportFolder";
import "../styles/canvas.css";

/** Frames of one design an export is limited to, and the words that name them. */
export type CanvasExportPanelFrames = CanvasExportChosenFrames & { readonly label: string };

export interface CanvasExportPanelProps {
  readonly offers: CanvasExportOfferList;
  /** A refreshed destination list may describe a different version than the one on screen. */
  readonly versionMismatch?: boolean;
  readonly refreshing?: boolean;
  readonly onRetryOffers?: () => void;
  /** Save a copy stays on the folder even when only a publisher is ready. */
  readonly folderOnly?: boolean;
  readonly loadHistory?: CanvasClient["exportHistory"];
  readonly headVersionId?: string;
  /** A thread card can change while the Artifacts listing stays on the same version. */
  readonly threadVersionId?: string | undefined;
  readonly onPrepare: (request: CanvasExportPrepareRequest) => Promise<CanvasExportPrepareResult>;
  readonly onDecide: (request: CanvasExportDecideRequest) => Promise<CanvasExportDecideResult>;
  /** Clears an unconfirmed-export notice without exporting again. Absent hides the action. */
  readonly onDismissNotice?: (
    request: CanvasExportNoticeDismissRequest,
  ) => Promise<CanvasExportNoticeDismissResult>;
  /** The folder this Canvas exports to. Absent on a host without that surface. */
  readonly folder?: CanvasExportFolderState;
  /** Called after a folder was chosen, so the offers are read again. */
  readonly onExportFolderChosen?: () => void;
  /** The destination already chosen when the dialog opens, as from Share. */
  readonly startTarget?: string;
  /** Whether this host can publish links at all, so a missing Public link means it is off. */
  readonly publicLinks?: boolean;
  /** Opens Settings where public links are turned on. */
  readonly onOpenPublicLinkSettings?: (() => void) | undefined;
  /** An Update from Share may replace only this public link. */
  readonly updateLink?: string;
  /** Closes the dialog without exporting; absent, the form offers no Cancel. */
  readonly onClose?: () => void;
  /** Limits the export to these frames, drawn as PNGs or one PDF. */
  readonly frames?: CanvasExportPanelFrames;
}

/** The forms chosen frames are drawn in. */
function picturesOfFrames(format: CanvasExportFormat): boolean {
  return format === "png" || format === "pdf";
}

function sameFrames(
  left: CanvasExportChosenFrames | undefined,
  right: CanvasExportChosenFrames | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  return (
    left.blockId === right.blockId &&
    left.frameIds.length === right.frameIds.length &&
    left.frameIds.every((id, index) => id === right.frameIds[index])
  );
}

const FORMAT_OPTIONS = {
  ...FORMAT_LABEL,
  pptx: "PowerPoint (slide pictures, not editable)",
  "editable-pptx": "PowerPoint (editable)",
};
type FormatOption = keyof typeof FORMAT_OPTIONS;

// A valid block ID can also be the select control's reserved empty value.
function deckOptionId(blockId: string): string {
  return `deck:${blockId}`;
}

function reviewedFormat(card: CanvasExportApprovalCard): string {
  return FORMAT_OPTIONS[card.editableDeck === undefined ? card.format : "editable-pptx"];
}

const NEVER_EXPIRES = "never";

function expiryLabel(days: number): string {
  return days === 1 ? "1 day" : `${String(days)} days`;
}

function passwordFits(password: string): boolean {
  return (
    password.length >= CANVAS_EXPORT_LINK_PASSWORD_MIN_CHARS &&
    password.length <= CANVAS_EXPORT_LINK_PASSWORD_MAX_CHARS
  );
}

function expiryOptions(defaultDays: number, mostDays: number | undefined) {
  const { days, never } = canvasExportLinkExpiryChoices({ defaultDays, mostDays });
  return [
    ...days.map((each) => ({ id: String(each), label: expiryLabel(each) })),
    ...(never ? [{ id: NEVER_EXPIRES, label: "Never expires" }] : []),
  ];
}

const STATUS_LABEL: Record<CanvasExportTargetStatus, string> = {
  "not-connected": "Not connected",
  ready: "Ready",
  refused: "Refused",
};

function fileSize(byteLength: number): string {
  return byteLength < 1024 * 1024
    ? `${String(Math.max(1, Math.round(byteLength / 1024)))} KB`
    : `${(byteLength / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Asks the host to render a Canvas, then shows the payload and destination
 * before anything is sent. The host re-checks approval; this panel does not
 * call a destination itself.
 */
export function CanvasExportPanel(props: CanvasExportPanelProps) {
  // A decision already sent still belongs to its approved version. Never let
  // its reply or clipboard feedback follow the person to another export.
  const scope = JSON.stringify([
    props.offers.canvasId,
    props.folderOnly,
    props.updateLink,
    props.frames?.blockId,
    props.frames?.frameIds,
  ]);
  return <ExportForm key={scope} {...props} />;
}

function ExportForm(props: CanvasExportPanelProps) {
  const frames = props.frames;
  // Chosen frames leave as pictures, so a destination that takes none is
  // shown but cannot be picked.
  const takes = (target: CanvasExportTargetOffer) =>
    target.status === "ready" &&
    (frames === undefined || target.formats.some((item) => picturesOfFrames(item)));
  const fixedTarget = props.folderOnly
    ? FOLDER_TARGET
    : props.updateLink !== undefined
      ? "public-link"
      : undefined;
  const targets =
    fixedTarget === undefined
      ? props.offers.targets
      : props.offers.targets.filter((target) => target.targetId === fixedTarget);
  // A folder of the person's own may stand ready; a place on the web is only
  // ever chosen by the person. A version change invalidates approvals, but
  // must never turn a folder choice into a publisher when the refreshed folder
  // is unavailable.
  const [targetId, setTargetId] = useState<string>(
    () =>
      fixedTarget ??
      props.startTarget ??
      targets.find((target) => target.targetId === FOLDER_TARGET && takes(target))?.targetId ??
      "",
  );
  const historyProps = {
    canvasId: props.offers.canvasId,
    scope: props.folderOnly ? ("folder" as const) : ("all" as const),
    loadHistory: props.loadHistory,
  };
  const [lost, setLost] = useState<LostExport>();
  const selected = targets.find((target) => String(target.targetId) === targetId);
  const held = targets.filter(
    (target) => target.status !== "ready" || target.message !== undefined,
  );
  const formats: FormatOption[] = (
    selected !== undefined && takes(selected) ? selected.formats : []
  ).filter((item) =>
    props.updateLink === undefined
      ? frames === undefined || picturesOfFrames(item)
      : item === "share-document",
  );
  const decks =
    frames === undefined && selected?.targetId === FOLDER_TARGET && takes(selected)
      ? selected.editableDecks
      : undefined;
  if (decks !== undefined) formats.push("editable-pptx");
  const [format, setFormat] = useState<FormatOption>();
  const [deckId, setDeckId] = useState<string>();
  const [card, setCard] = useState<CanvasExportApprovalCard | undefined>(undefined);
  /** The most days the card's link may last, where there is a limit. */
  const [mostLinkDays, setMostLinkDays] = useState<number>();
  const [message, setMessage] = useState<string | undefined>(undefined);
  const [savedPath, setSavedPath] = useState<string>();
  const [publishedLink, setPublishedLink] = useState<PublishedLink>();
  const [busy, setBusy] = useState(false);
  const formId = useId();
  const [pickingFolder, setPickingFolder] = useState(false);
  // The audience the person chose for a remote export. Reset to the
  // destination's own default each time a card is prepared, so a previous
  // choice never silently carries over to a different export.
  const [visibility, setVisibility] = useState<"secret" | "public">("secret");
  // What the person chose for a link. Reset from the destination's terms each
  // time a card is prepared; "never" is only ever picked, never a default.
  const [linkExpiry, setLinkExpiry] = useState("");
  const [linkPassword, setLinkPassword] = useState("");
  // Invalidate an unapproved payload and any pending preparation. Keep the
  // picker mounted and let decisions already sent finish on their original
  // version, including receipt lookup if the reply was lost.
  const reviewRevision = useRef(0);
  const publisher =
    selected === undefined || selected.targetId === FOLDER_TARGET
      ? undefined
      : JSON.stringify([selected.targetId, selected.label, selected.status, selected.formats]);
  const unavailable =
    props.onRetryOffers !== undefined || (props.updateLink !== undefined && formats.length === 0);
  useLayoutEffect(() => {
    reviewRevision.current++;
    setCard(undefined);
    setLinkPassword("");
    setFormat(undefined);
    setDeckId(undefined);
  }, [
    props.offers.versionId,
    props.offers.sequence,
    props.versionMismatch,
    publisher,
    unavailable,
  ]);
  // Notices the host confirmed dismissed in this panel; the next offers read
  // no longer lists them.
  const [dismissed, setDismissed] = useState<ReadonlyArray<string>>([]);
  const notices = (props.offers.unconfirmed ?? []).filter(
    (notice) =>
      (!props.folderOnly || notice.targetId === FOLDER_TARGET) &&
      !dismissed.includes(String(notice.exportId)),
  );

  async function dismissNotice(exportId: CanvasExportNoticeDismissRequest["exportId"]) {
    if (props.onDismissNotice === undefined) return;
    try {
      const result = await props.onDismissNotice({
        schemaVersion: 1,
        kind: "canvas-export-notice-dismiss",
        canvasId: props.offers.canvasId,
        exportId,
      });
      if (result.kind === "dismissed") {
        setDismissed((current) => [...current, String(result.exportId)]);
        return;
      }
      setMessage(result.message);
    } catch {
      setMessage("The notice could not be dismissed.");
    }
  }

  // Default only before a choice. A refresh must never replace an explicit
  // selection with the first format or deck in the new list.
  const option = format === undefined ? formats[0] : formats.find((item) => item === format);
  const chosenFormat = option === "editable-pptx" ? "pptx" : option;
  const editableDeck =
    option === "editable-pptx" ? decks?.find((item) => item.blockId === deckId) : undefined;
  const deckReason =
    option === "editable-pptx" && editableDeck === undefined
      ? "Choose a deck from this version."
      : editableDeck?.unavailable;
  const folder = props.updateLink === undefined ? props.folder : undefined;
  const folderView = folder?.view;
  const browse = folder?.browse;
  // The picker starts at home when its client changes. An unrelated Canvas
  // refresh must keep the person in the folder they navigated into.
  const pickerClient = useMemo(() => (browse === undefined ? undefined : { browse }), [browse]);

  const loading =
    props.refreshing === true || folder?.busy === true || props.versionMismatch === true;
  const approvalBlocked = props.versionMismatch === true || (targetId !== FOLDER_TARGET && loading);
  async function prepare() {
    if (
      busy ||
      loading ||
      selected === undefined ||
      !takes(selected) ||
      chosenFormat === undefined ||
      deckReason !== undefined
    )
      return;
    const revision = reviewRevision.current;
    setSavedPath(undefined);
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await props.onPrepare({
        schemaVersion: 1,
        kind: "canvas-export-prepare",
        canvasId: props.offers.canvasId,
        versionId: props.offers.versionId,
        expectedSequence: props.offers.sequence,
        targetId: selected.targetId,
        format: chosenFormat,
        ...(editableDeck === undefined ? {} : { editableDeck: { blockId: editableDeck.blockId } }),
        ...(frames === undefined
          ? {}
          : { frames: { blockId: frames.blockId, frameIds: frames.frameIds } }),
      });
      if (revision !== reviewRevision.current) return;
      if (result.kind === "approval") {
        if (
          props.updateLink !== undefined &&
          result.card.destinationLinkTerms?.updatesLink !== props.updateLink
        ) {
          setMessage("This public link changed. Reopen Share to check it before updating.");
          return;
        }
        if (
          result.card.targetId !== selected.targetId ||
          ((selected.targetId === "github-gist" || selected.targetId === "public-link") &&
            !result.card.destinationAccount?.trim()) ||
          result.card.canvasId !== props.offers.canvasId ||
          result.card.versionId !== props.offers.versionId ||
          result.card.sequence !== props.offers.sequence ||
          result.card.format !== chosenFormat ||
          result.card.editableDeck?.blockId !== editableDeck?.blockId ||
          result.card.editableDeck?.title !== editableDeck?.title ||
          !sameFrames(result.card.frames, frames) ||
          (props.folderOnly &&
            (result.card.destinationPath === undefined ||
              result.card.replacesExisting ||
              result.card.alsoReplaces?.length))
        ) {
          setMessage("The version or destination changed. Review the copy again.");
          return;
        }
        const path = result.card.destinationPath;
        if (
          selected.targetId === FOLDER_TARGET &&
          folderView !== undefined &&
          (path === undefined || path.slice(0, path.lastIndexOf("/")) !== folderView.folder)
        ) {
          setTargetId("");
          setMessage("The export folder changed. Choose the folder again.");
          await folder?.refresh?.();
          return;
        }
        setCard(result.card);
        setMostLinkDays(result.mostLinkDays);
        setVisibility(result.card.destinationVisibility ?? "secret");
        setLinkExpiry(String(result.card.destinationLinkTerms?.defaultExpiryDays ?? ""));
        setLinkPassword("");
        return;
      }
      setMessage(result.message);
    } catch {
      if (revision === reviewRevision.current) setMessage("Export could not be prepared.");
    } finally {
      setBusy(false);
    }
  }

  async function chooseFolder(candidateId: FolderCandidateId) {
    if (folder === undefined) return;
    setPickingFolder(false);
    // A refused pick must not leave a previous folder or publisher selected.
    setTargetId("");
    setSavedPath(undefined);
    setMessage(undefined);
    if (await folder.choose(candidateId)) {
      setTargetId(FOLDER_TARGET);
      props.onExportFolderChosen?.();
    }
  }

  async function decide(decision: CanvasExportDecideRequest["decision"]) {
    if (busy || card === undefined || (decision === "approved" && approvalBlocked)) return;
    const terms = card.destinationLinkTerms;
    const password = terms?.allowsPassword === true ? linkPassword : "";
    if (decision === "approved" && password !== "" && !passwordFits(password)) {
      setMessage(
        `A password needs at least ${String(CANVAS_EXPORT_LINK_PASSWORD_MIN_CHARS)} characters.`,
      );
      return;
    }
    const { canvasId, approvalId, versionId, sequence, targetId, format } = card;
    const recover = (reason: LostExport["reason"] = "lost") =>
      setLost({
        reason,
        canvasId,
        approvalId,
        versionId,
        sequence,
        format,
        frameCount: card.frames?.frameIds.length,
        targetId,
        destinationLabel: card.destinationLabel,
        destinationPath: card.destinationPath,
      });
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await props.onDecide({
        schemaVersion: 1,
        kind: "canvas-export-decision",
        canvasId,
        approvalId,
        decision,
        // The choice is only sent when the card actually offered one; a
        // destination with no audience never sees an audience field.
        ...(card.destinationVisibility === undefined ? {} : { visibility }),
        ...(terms === undefined || decision !== "approved"
          ? {}
          : {
              link: {
                expiry:
                  linkExpiry === NEVER_EXPIRES
                    ? { kind: "never" as const }
                    : { kind: "days" as const, days: Number(linkExpiry) },
                ...(password === "" ? {} : { password }),
              },
            }),
      });
      setCard(undefined);
      setLinkPassword("");
      if (decision === "denied") {
        if (result.kind === "denied" || result.kind === "refused") setMessage(result.message);
        else recover("conflict");
        return;
      }
      if (result.kind === "denied" && targetId !== FOLDER_TARGET) {
        recover("conflict");
        return;
      }
      if (result.kind === "refused" && result.code === "approval-required") {
        recover();
        return;
      }
      if (result.kind === "exported") {
        const { record } = result;
        const publishing = targetId !== FOLDER_TARGET;
        const wrongFrames = !sameFrames(record.frames, card.frames);
        if (
          record.approvalId !== approvalId ||
          record.versionId !== versionId ||
          record.canvasId !== canvasId ||
          record.targetId !== targetId ||
          record.sequence !== sequence ||
          record.format !== format ||
          wrongFrames ||
          (publishing &&
            (record.payloadDigest !== card.payloadDigest ||
              record.destinationLabel !== card.destinationLabel))
        ) {
          recover(
            publishing || (wrongFrames && record.approvalId === approvalId) ? "conflict" : "lost",
          );
          return;
        }
      }
      if (result.kind === "exported" || result.kind === "unrecorded") {
        const outcome = result.kind === "exported" ? result.record.outcome : result.outcome;
        // Older hosts described every unrecorded attempt as delivered.
        const warning =
          result.kind === "unrecorded" ? " Octant could not record the export result." : "";
        if (outcome.kind === "refused") {
          setMessage(outcome.message + warning);
          return;
        }
        if (targetId === FOLDER_TARGET) {
          if (
            outcome.kind !== "receipt" ||
            outcome.receipt.kind !== "path" ||
            outcome.receipt.path !== card.destinationPath
          ) {
            recover();
            return;
          }
          setSavedPath(outcome.receipt.path);
          setMessage(
            `Saved locally. Version ${card.sequence} · ${reviewedFormat(card)} · ${outcome.receipt.path}${warning}`,
          );
        } else if (outcome.kind !== "receipt" || !matchesPublishingReceipt(card, outcome.receipt)) {
          recover(result.kind === "unrecorded" ? "unrecorded" : "conflict");
          return;
        } else if (outcome.receipt.kind === "link") {
          const { expiresAt } = outcome.receipt;
          const ends = expiresAt === undefined ? "" : ` · ${publicLinkEnds(expiresAt)}`;
          const details = `Version ${sequence} · ${reviewedFormat(card)} · ${card.destinationLabel}${ends}`;
          setPublishedLink({
            description:
              result.kind === "exported"
                ? `Exported. ${details}`
                : `Link reported. ${details}.${warning} Check the destination before exporting again.`,
            href: outcome.receipt.href,
            recorded: result.kind === "exported",
          });
        } else if (outcome.receipt.kind === "remote-id") {
          setMessage(
            `Exported. ${outcome.receipt.remoteId}${warning} Version ${sequence} · ${reviewedFormat(card)} · ${card.destinationLabel}`,
          );
        }
        if (result.kind === "unrecorded") return;
        // Only a recorded receipt retires a notice for this destination.
        const target = String(result.record.targetId);
        const retired = notices
          .filter((notice) => String(notice.targetId) === target)
          .map((notice) => String(notice.exportId));
        setDismissed((current) => [...current, ...retired]);
        return;
      }
      setMessage(result.message);
    } catch (error) {
      setCard(undefined);
      setLinkPassword("");
      if (decision === "approved") {
        // A successful HTTP reply rejected by the contract is not a lost response.
        recover(
          targetId !== FOLDER_TARGET &&
            error instanceof CanvasClientFailure &&
            error.status >= 200 &&
            error.status < 300
            ? "conflict"
            : "lost",
        );
      } else setMessage("Octant couldn’t confirm the cancellation.");
    } finally {
      setBusy(false);
    }
  }

  if (lost !== undefined) {
    return (
      <CanvasExportRecovery
        scope={historyProps.scope}
        loadHistory={props.loadHistory}
        lost={lost}
        onClose={props.onClose}
      />
    );
  }

  if (publishedLink !== undefined) {
    return <CanvasPublishingReceipt link={publishedLink} onClose={props.onClose} />;
  }

  if (props.folderOnly && savedPath !== undefined) {
    return (
      <div className="artifact-panel" data-dialog-body="true" data-testid="canvas-export-panel">
        <OctantDialogHeader title="Save a copy" titleId="canvas-export-title" />
        <p className="artifact-panel__status" id="canvas-export-description" role="status">
          {message}
        </p>
        <OctantDialogFooter>
          <CopySavedPath path={savedPath} />
          {props.onClose === undefined ? null : (
            <OctantButton onClick={props.onClose} type="button">
              Done
            </OctantButton>
          )}
        </OctantDialogFooter>
      </div>
    );
  }

  const chooseFolderButton = (
    <OctantButton
      disabled={busy || loading || pickerClient === undefined}
      onClick={() => setPickingFolder(true)}
      type="button"
      variant="secondary"
    >
      Choose folder…
    </OctantButton>
  );
  // The folder stands under the destination it belongs to. While it cannot be
  // used its own line among the held destinations offers the chooser instead.
  const folderHeld =
    !props.folderOnly &&
    folderView !== undefined &&
    targetId !== FOLDER_TARGET &&
    held.some((target) => target.targetId === FOLDER_TARGET);
  const folderRow =
    folderView === undefined ||
    folderHeld ||
    (targetId !== FOLDER_TARGET && targetId !== "") ? null : (
      <ArtifactField label="Folder">
        <div className="canvas-export__folder">
          <span className="canvas-export__folder-path" data-testid="canvas-export-folder">
            {folderView.folder ?? "No folder chosen yet"}
          </span>
          {chooseFolderButton}
        </div>
      </ArtifactField>
    );

  return (
    <div className="artifact-panel" data-dialog-body="true" data-testid="canvas-export-panel">
      <OctantDialogHeader
        description={
          card === undefined
            ? props.folderOnly
              ? `Save version ${props.offers.sequence} to a local or synced folder. Changes to the copy stay separate from this artifact.`
              : props.updateLink !== undefined
                ? `Review version ${props.offers.sequence} before updating this public link.`
                : "Send a copy to a destination. You see the file and where it goes before it is sent."
            : card.targetId === FOLDER_TARGET
              ? `Version ${card.sequence} · ${reviewedFormat(card)} · ${card.byteLength < 1024 ? `${card.byteLength} bytes` : fileSize(card.byteLength)}`
              : `Version ${card.sequence} · ${reviewedFormat(card)}`
        }
        descriptionId="canvas-export-description"
        title={
          card === undefined
            ? props.folderOnly
              ? "Save a copy"
              : "Export"
            : card.targetId === FOLDER_TARGET
              ? `Save a copy of ${card.title}?`
              : `Export to ${card.destinationLabel}`
        }
        titleId="canvas-export-title"
      />
      {props.versionMismatch && !props.refreshing && props.onRetryOffers === undefined ? (
        <p className="artifact-panel__note" role="status">
          Export is available for a different version. Choose Save a copy to save the version on
          screen.
        </p>
      ) : null}
      {props.folderOnly && props.refreshing ? (
        <p className="artifact-panel__note" role="status">
          Checking the folder…
        </p>
      ) : null}
      {props.onRetryOffers === undefined ? null : (
        <p className="artifact-panel__note" role="status">
          Couldn’t refresh export destinations.{" "}
          <OctantButton size="sm" type="button" variant="ghost" onClick={props.onRetryOffers}>
            Try again
          </OctantButton>
        </p>
      )}
      {frames === undefined ? null : (
        <p className="artifact-panel__note" data-testid="canvas-export-frames">
          {formats.length === 0
            ? `Selected frames · ${frames.label}`
            : `Exports only ${frames.label}, as ${formats.length === 2 ? "PNGs or one PDF" : formats[0] === "png" ? "PNGs" : "one PDF"}.`}
        </p>
      )}
      {props.folderOnly && card === undefined && folderRow !== null ? (
        <div className="artifact-fields">{folderRow}</div>
      ) : null}
      {!busy && card === undefined && message === undefined && props.loadHistory !== undefined ? (
        <CanvasExportHistoryView
          key={`${historyProps.canvasId}:${historyProps.scope}`}
          revisionKey={`${props.headVersionId ?? props.offers.versionId}:${props.threadVersionId ?? ""}`}
          {...historyProps}
        />
      ) : null}
      {notices.length > 0 ? (
        <ul className="canvas-export__statuses" data-testid="canvas-export-unconfirmed">
          {notices.map((notice) => (
            <li key={String(notice.exportId)}>
              Export to {notice.destinationLabel} not confirmed. Version {notice.sequence} ·{" "}
              {FORMAT_LABEL[notice.format]}. Check {notice.destinationLabel} before exporting again.
              {props.onDismissNotice === undefined ? null : (
                <OctantButton
                  onClick={() => void dismissNotice(notice.exportId)}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Dismiss
                </OctantButton>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {targets.length === 0 ? (
        props.onRetryOffers !== undefined || props.refreshing ? null : (
          <p className="artifact-panel__note" data-testid="canvas-export-empty">
            {props.updateLink === undefined
              ? "No export destination is installed yet."
              : "Public link updates are unavailable. Reopen Share to check the link."}
          </p>
        )
      ) : card === undefined ? (
        <form
          className="artifact-fields"
          id={formId}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void prepare();
          }}
        >
          {props.folderOnly ? (
            selected?.status === "refused" ? (
              <p className="artifact-panel__note">
                {selected.message ?? "Choose the folder again."}
              </p>
            ) : null
          ) : (
            <>
              <ArtifactField htmlFor="canvas-export-destination" label="Destination">
                <OctantSelectField
                  aria-label="Destination"
                  disabled={busy || loading}
                  id="canvas-export-destination"
                  placeholder="Choose a destination"
                  onValueChange={(value) => {
                    setTargetId(value);
                    setFormat(undefined);
                    setDeckId(undefined);
                  }}
                  options={targets.map((target) => ({
                    id: String(target.targetId),
                    label: destinationLabel(target),
                    disabled: !takes(target),
                    ...(target.message !== undefined
                      ? { disabledReason: target.message }
                      : target.status === "ready" && !takes(target)
                        ? { disabledReason: "Takes no pictures of frames." }
                        : {}),
                  }))}
                  value={targetId}
                />
              </ArtifactField>
              {folderRow}
              {props.publicLinks === true &&
              frames === undefined &&
              !targets.some((target) => String(target.targetId) === "public-link") ? (
                <p className="artifact-panel__note" data-testid="canvas-export-no-public-link">
                  <PublicLinksOff mayTurnOn onOpenSettings={props.onOpenPublicLinkSettings} />
                </p>
              ) : null}
              {/* The menu names every destination; under it stand only the ones
                  that cannot be used yet, each with why, said once. */}
              {held.length === 0 ? null : (
                <ul className="artifact-lines">
                  {held.map((target) => (
                    <li key={String(target.targetId)}>
                      <ArtifactLine
                        detail={
                          folderHeld &&
                          target.targetId === FOLDER_TARGET &&
                          folderView?.folder === undefined
                            ? "No folder chosen yet"
                            : (target.message ?? STATUS_LABEL[target.status])
                        }
                        title={target.label}
                      >
                        {folderHeld && target.targetId === FOLDER_TARGET
                          ? chooseFolderButton
                          : undefined}
                      </ArtifactLine>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          {targetId === "" && !props.folderOnly && frames === undefined ? null : formats.length ===
            0 ? (
            <p className="artifact-panel__note">
              {props.folderOnly && (selected === undefined || selected.status === "not-connected")
                ? "Choose a folder to see available formats."
                : frames !== undefined
                  ? "No destination can export these frames."
                  : "No format is available for this destination."}
            </p>
          ) : (
            <ArtifactField htmlFor="canvas-export-format" label="Format">
              <OctantSelectField
                aria-label="Format"
                disabled={busy || loading}
                id="canvas-export-format"
                onValueChange={(value) => {
                  const next = formats.find((item) => item === value);
                  if (next === undefined) return;
                  setFormat(next);
                  setDeckId(next === "editable-pptx" ? decks?.[0]?.blockId : undefined);
                }}
                options={[
                  ...(option === undefined
                    ? [{ id: "", label: "Choose a format", disabled: true }]
                    : []),
                  ...formats.map((item) => ({
                    id: item,
                    label: FORMAT_OPTIONS[item],
                  })),
                ]}
                value={option ?? ""}
              />
            </ArtifactField>
          )}
          {option === "editable-pptx" && decks !== undefined ? (
            <>
              <ArtifactField htmlFor="canvas-export-deck" label="Deck">
                <OctantSelectField
                  id="canvas-export-deck"
                  aria-label="Deck"
                  disabled={busy || loading}
                  value={editableDeck === undefined ? "" : deckOptionId(editableDeck.blockId)}
                  options={[
                    ...(editableDeck === undefined
                      ? [{ id: "", label: "Choose a deck", disabled: true }]
                      : []),
                    ...decks.map((deck, index) => ({
                      id: deckOptionId(deck.blockId),
                      label: decks.length > 1 ? `${index + 1}. ${deck.title}` : deck.title,
                    })),
                  ]}
                  onValueChange={(value) =>
                    setDeckId(decks.find((deck) => deckOptionId(deck.blockId) === value)?.blockId)
                  }
                />
              </ArtifactField>
              <p className="artifact-panel__note">
                Editable decks support simple text, big numbers and small tables.
              </p>
            </>
          ) : null}
        </form>
      ) : (
        <section aria-label="Approve export" className="artifact-panel" role="group">
          {card.destinationPath === undefined ? null : (
            <p className="canvas-export__destination" data-testid="canvas-export-destination">
              {card.replacesExisting === true
                ? `Replaces ${card.destinationPath}`
                : `Writes ${card.destinationPath}`}
              {card.alsoReplaces === undefined || card.alsoReplaces.length === 0
                ? null
                : ` and replaces ${card.alsoReplaces.join(", ")}`}
            </p>
          )}
          {card.targetId === FOLDER_TARGET ? (
            <p className="artifact-panel__note">
              People who already have access to this folder may see the copy. Octant does not change
              access or verify sync.
            </p>
          ) : null}
          {card.writesDesignMarkup === true ? (
            <p className="artifact-panel__note" data-testid="canvas-export-design-markup">
              This artifact's design markup leaves as written. Octant does not check markup for
              secrets.
            </p>
          ) : null}
          {card.destinationAccount === undefined ? null : (
            <p className="canvas-export__account" data-testid="canvas-export-account">
              {`Posts as ${card.destinationAccount}`}
            </p>
          )}
          {card.destinationVisibility === undefined ? null : (
            <div className="artifact-fields">
              <ArtifactField htmlFor="canvas-export-visibility" label="Who can see it">
                <OctantSelectField
                  aria-label="Who can see this export"
                  id="canvas-export-visibility"
                  onValueChange={(value) => {
                    if (value === "secret" || value === "public") setVisibility(value);
                  }}
                  options={[
                    { id: "secret", label: "Secret — anyone with the link" },
                    { id: "public", label: "Public — visible to anyone" },
                  ]}
                  value={visibility}
                />
              </ArtifactField>
            </div>
          )}
          {card.destinationLinkTerms === undefined ? null : (
            <div className="artifact-fields" data-testid="canvas-export-link-terms">
              <p className="artifact-panel__note">The link opens for anyone who has it.</p>
              {card.destinationLinkTerms.updatesLink === undefined ? null : (
                <p className="artifact-panel__note" data-testid="canvas-export-updates-link">
                  {`Updates ${card.destinationLinkTerms.updatesLink}`}
                </p>
              )}
              <ArtifactField htmlFor="canvas-export-link-expiry" label="Link expires">
                <OctantSelectField
                  aria-label="Link expires"
                  id="canvas-export-link-expiry"
                  onValueChange={setLinkExpiry}
                  options={expiryOptions(card.destinationLinkTerms.defaultExpiryDays, mostLinkDays)}
                  value={linkExpiry}
                />
              </ArtifactField>
              {card.destinationLinkTerms.allowsPassword ? (
                <ArtifactField htmlFor="canvas-export-link-password" label="Password (optional)">
                  <OctantInput
                    id="canvas-export-link-password"
                    autoComplete="new-password"
                    data-testid="canvas-export-link-password"
                    maxLength={CANVAS_EXPORT_LINK_PASSWORD_MAX_CHARS}
                    minLength={CANVAS_EXPORT_LINK_PASSWORD_MIN_CHARS}
                    onChange={(event) => setLinkPassword(event.target.value)}
                    type="password"
                    value={linkPassword}
                  />
                  <span className="artifact-panel__note">
                    {card.destinationLinkTerms.hasPassword === true
                      ? "This link has a password. An update keeps it unless you enter a new one."
                      : `At least ${String(CANVAS_EXPORT_LINK_PASSWORD_MIN_CHARS)} characters.`}
                  </span>
                </ArtifactField>
              ) : null}
            </div>
          )}
          {card.destinationNote === undefined ? null : (
            <p className="artifact-panel__note" data-testid="canvas-export-note">
              {card.destinationNote}
            </p>
          )}
          {card.editableDeck !== undefined ? (
            <>
              <p className="artifact-panel__note">
                {card.editableDeck.title} · {card.editableDeck.slideCount} editable slides
              </p>
              <pre
                className="canvas-export__payload"
                aria-label="PowerPoint preview"
                role="region"
                tabIndex={0}
              >
                {card.editableDeck.preview}
              </pre>
            </>
          ) : card.format === "pptx" ? (
            <p className="artifact-panel__note" data-testid="canvas-export-pptx-pictures">
              Each slide is a picture of the deck. Its text cannot be edited in PowerPoint.
            </p>
          ) : null}
          {card.drawsDesignFrames === true ? (
            <p className="artifact-panel__note" data-testid="canvas-export-design-frames">
              Draws this artifact's design frames as written. Octant does not check them for
              secrets.
            </p>
          ) : null}
          {card.imagesLeftOut === undefined ? null : (
            <p className="artifact-panel__note" data-testid="canvas-export-images-left-out">
              {card.imagesLeftOut === 1
                ? "1 image was left out to keep the pictures within their image budget; its place shows a placeholder."
                : `${String(card.imagesLeftOut)} images were left out to keep the pictures within their image budget; their places show a placeholder.`}
            </p>
          )}
          {card.files === undefined ? null : (
            <ul className="canvas-export__files" data-testid="canvas-export-files">
              {card.pages === undefined ? null : (
                <li>{card.pages === 1 ? "1 page" : `${String(card.pages)} pages`}</li>
              )}
              {card.files.map((file) => (
                <li key={file.name}>{`${file.name} — ${fileSize(file.byteLength)}`}</li>
              ))}
            </ul>
          )}
          {card.images === undefined ? null : (
            <figure className="canvas-export__images" data-testid="canvas-export-images">
              <figcaption className="artifact-panel__note">
                {card.images.length === 1
                  ? "Sends this image with the document:"
                  : `Sends these ${String(card.images.length)} images with the document:`}
              </figcaption>
              <ul className="canvas-export__image-list">
                {card.images.map((image) => (
                  <li key={image.imageRef} className="canvas-export__image">
                    <img
                      src={`data:${image.mediaType};base64,${image.data}`}
                      alt={`${image.imageRef}, sent with the document`}
                    />
                    <span>{`${image.imageRef} — ${fileSize(image.byteLength)}`}</span>
                  </li>
                ))}
              </ul>
            </figure>
          )}
          {card.payload === undefined ? null : (
            <pre className="canvas-export__payload" data-testid="canvas-export-payload">
              {card.payload}
            </pre>
          )}
        </section>
      )}
      {message === undefined ? null : (
        <p className="artifact-panel__note" role="status">
          {message}
        </p>
      )}
      {savedPath === undefined ? null : <CopySavedPath path={savedPath} />}
      {folder?.message === undefined ? null : (
        <p className="artifact-panel__note" role="status">
          {folder.message}
        </p>
      )}
      <OctantDialogPresence>
        {pickingFolder && folderView !== undefined && pickerClient !== undefined ? (
          <FolderPicker
            client={pickerClient}
            hint={`Choose a local folder or a folder synced by Google Drive, OneDrive, kDrive, Jottacloud Sync, Dropbox, Nextcloud or iCloud Drive. Custom locations work too. Octant remembers it for ${folderView.scope === "project" ? "this Project" : "threads without a Project"}.`}
            showMode={false}
            hostId={folderView.hostId}
            mode={folderView.mode}
            onCancel={() => setPickingFolder(false)}
            onSelectCandidate={(candidate) => void chooseFolder(candidate.candidateId)}
            showGitInit={false}
            title="Export folder"
          />
        ) : null}
      </OctantDialogPresence>
      {/* Each step has answers of its own: carried over, the focus on Review
          export would stand on Approve export. */}
      {card !== undefined ? (
        <OctantDialogFooter key="approve">
          <OctantButton
            disabled={busy}
            onClick={onFirstPress(() => void decide("denied"))}
            type="button"
            variant="secondary"
          >
            {props.folderOnly ? "Cancel" : "Don't export"}
          </OctantButton>
          <OctantButton
            disabled={busy || approvalBlocked}
            onClick={onFirstPress(() => void decide("approved"))}
            type="button"
          >
            {card.targetId === FOLDER_TARGET &&
            card.destinationPath !== undefined &&
            !card.replacesExisting
              ? busy
                ? "Saving…"
                : "Save a copy"
              : busy
                ? "Exporting…"
                : "Approve export"}
          </OctantButton>
        </OctantDialogFooter>
      ) : targets.length === 0 ? (
        props.onClose === undefined ? null : (
          <OctantDialogFooter key="none">
            <OctantButton onClick={props.onClose} type="button" variant="secondary">
              Close
            </OctantButton>
          </OctantDialogFooter>
        )
      ) : (
        <OctantDialogFooter
          key="choose"
          reason={deckReason}
          reasonId="canvas-export-deck-unavailable"
        >
          {props.onClose === undefined ? null : (
            <OctantButton onClick={props.onClose} type="button" variant="secondary">
              Cancel
            </OctantButton>
          )}
          <OctantButton
            disabled={
              busy ||
              loading ||
              selected === undefined ||
              !takes(selected) ||
              chosenFormat === undefined ||
              deckReason !== undefined
            }
            aria-describedby={
              deckReason === undefined ? undefined : "canvas-export-deck-unavailable"
            }
            form={formId}
            type="submit"
          >
            {busy ? "Preparing…" : props.folderOnly ? "Review copy" : "Review export"}
          </OctantButton>
        </OctantDialogFooter>
      )}
    </div>
  );
}

function destinationLabel(target: CanvasExportTargetOffer): string {
  return `${target.label} — ${STATUS_LABEL[target.status]}`;
}
