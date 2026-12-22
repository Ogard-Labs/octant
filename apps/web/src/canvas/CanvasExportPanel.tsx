import "../styles/canvas-forms.css";
import {
  CANVAS_EXPORT_LINK_PASSWORD_MAX_CHARS,
  CANVAS_EXPORT_LINK_PASSWORD_MIN_CHARS,
  type CanvasExportApprovalCard,
  type CanvasExportChosenFrames,
  type CanvasExportDecideRequest,
  type CanvasExportDecideResult,
  type CanvasExportRecorded,
  type CanvasExportFormat,
  type CanvasExportNoticeDismissRequest,
  type CanvasExportNoticeDismissResult,
  type CanvasExportOfferList,
  type CanvasExportPrepareRequest,
  type CanvasExportPrepareResult,
  type CanvasExportTargetOffer,
  type CanvasExportTargetStatus,
} from "@octant/contracts/canvas-export";
import type {
  FolderCandidateId,
  FolderBrowseRequest,
  FolderBrowseResult,
} from "@octant/contracts/folder-browse";
import { useState } from "react";
import { FolderPicker } from "../projects/FolderPicker";
import { AskAnswer, AskCardHead, AskCardQuestion } from "../ui/base/OctantApprovalCard";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogFooter } from "../ui/base/OctantDialogParts";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import type { CanvasExportFolderState } from "./useCanvasExportFolder";
import "../styles/canvas.css";

/** Frames of one design an export is limited to, and the words that name them. */
export type CanvasExportPanelFrames = CanvasExportChosenFrames & { readonly label: string };

export interface CanvasExportPanelProps {
  readonly offers: CanvasExportOfferList;
  /** Save a copy stays on the folder even when only a publisher is ready. */
  readonly folderOnly?: boolean;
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
  /** Preselects a destination, such as the public link an Update starts from. */
  readonly initialTargetId?: string;
  /** Closes the dialog without exporting; absent, the form offers no Cancel. */
  readonly onClose?: () => void;
  /** Limits the export to these frames, drawn as PNGs or one PDF. */
  readonly frames?: CanvasExportPanelFrames;
}

/** The forms chosen frames are drawn in. */
function picturesOfFrames(format: CanvasExportFormat): boolean {
  return format === "png" || format === "pdf";
}

const FOLDER_TARGET = "folder-on-this-mac";
const LINK_EXPIRY_DAYS: ReadonlyArray<number> = [1, 7, 30, 90, 365];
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

/** The fixed choices, plus the destination's own default when it is not one of them. */
function expiryDays(defaultDays: number): ReadonlyArray<number> {
  return LINK_EXPIRY_DAYS.includes(defaultDays)
    ? LINK_EXPIRY_DAYS
    : [...LINK_EXPIRY_DAYS, defaultDays].sort((a, b) => a - b);
}

const STATUS_LABEL: Record<CanvasExportTargetStatus, string> = {
  "not-connected": "Not connected",
  ready: "Ready",
  refused: "Refused",
};

const FORMAT_LABEL: Record<CanvasExportFormat, string> = {
  markdown: "Markdown",
  html: "HTML",
  "share-document": "Canvas page",
  png: "PNG images",
  pdf: "PDF",
  pptx: "PowerPoint (slide pictures, not editable)",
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
  const frames = props.frames;
  // Chosen frames leave as pictures, so a destination that takes none is
  // shown but cannot be picked.
  const takes = (target: CanvasExportTargetOffer) =>
    target.status === "ready" &&
    (frames === undefined || target.formats.some((item) => picturesOfFrames(item)));
  const targets = props.folderOnly
    ? props.offers.targets.filter((target) => target.targetId === FOLDER_TARGET)
    : props.offers.targets;
  const ready = targets.filter(takes);
  const initialTarget = ready.find(
    (target) => String(target.targetId) === props.initialTargetId,
  )?.targetId;
  const [targetId, setTargetId] = useState(
    props.folderOnly ? FOLDER_TARGET : (initialTarget ?? ready[0]?.targetId ?? ""),
  );
  const selected = targets.find((target) => String(target.targetId) === targetId);
  const formats = (selected?.formats ?? []).filter(
    (item) => frames === undefined || picturesOfFrames(item),
  );
  const [format, setFormat] = useState(formats[0] ?? "markdown");
  const [card, setCard] = useState<CanvasExportApprovalCard | undefined>(undefined);
  const [message, setMessage] = useState<string | undefined>(undefined);
  const [savedPath, setSavedPath] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [pickingFolder, setPickingFolder] = useState(false);
  // The audience the person chose for a remote export. Reset to the
  // destination's own default each time a card is prepared, so a previous
  // choice never silently carries over to a different export.
  const [visibility, setVisibility] = useState<"secret" | "public">("secret");
  // What the person chose for a link. Reset from the destination's terms each
  // time a card is prepared; "never" is only ever picked, never a default.
  const [linkExpiry, setLinkExpiry] = useState("");
  const [linkPassword, setLinkPassword] = useState("");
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

  const chosenFormat = formats.includes(format) ? format : formats[0];
  const fallbackFormats: ReadonlyArray<CanvasExportFormat> =
    frames === undefined ? ["markdown", "html"] : ["png", "pdf"];
  const folder = props.folder;
  // Narrowed once here: an optional property of an optional object loses its
  // narrowing inside a callback, which is where the picker is built.
  const folderView = folder?.view;
  const folderBrowse = folder?.browse;

  async function prepare() {
    if (selected === undefined || !takes(selected) || chosenFormat === undefined || folder?.busy)
      return;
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
        ...(frames === undefined
          ? {}
          : { frames: { blockId: frames.blockId, frameIds: frames.frameIds } }),
      });
      if (result.kind === "approval") {
        if (
          props.folderOnly &&
          (result.card.targetId !== FOLDER_TARGET ||
            result.card.canvasId !== props.offers.canvasId ||
            result.card.versionId !== props.offers.versionId ||
            result.card.sequence !== props.offers.sequence ||
            result.card.format !== chosenFormat ||
            result.card.destinationPath === undefined ||
            result.card.replacesExisting ||
            result.card.alsoReplaces?.length)
        ) {
          setMessage("The version or destination changed. Review the copy again.");
          return;
        }
        setCard(result.card);
        setVisibility(result.card.destinationVisibility ?? "secret");
        setLinkExpiry(String(result.card.destinationLinkTerms?.defaultExpiryDays ?? ""));
        setLinkPassword("");
        return;
      }
      setMessage(result.message);
    } catch {
      setMessage("Export could not be prepared.");
    } finally {
      setBusy(false);
    }
  }

  async function chooseFolder(candidateId: FolderCandidateId) {
    if (folder === undefined) return;
    setPickingFolder(false);
    if (await folder.choose(candidateId)) {
      setSavedPath(undefined);
      setMessage(undefined);
      setTargetId(FOLDER_TARGET);
      props.onExportFolderChosen?.();
    }
  }

  async function decide(decision: CanvasExportDecideRequest["decision"]) {
    if (card === undefined) return;
    const terms = card.destinationLinkTerms;
    const password = terms?.allowsPassword === true ? linkPassword : "";
    if (decision === "approved" && password !== "" && !passwordFits(password)) {
      setMessage(
        `A password needs at least ${String(CANVAS_EXPORT_LINK_PASSWORD_MIN_CHARS)} characters.`,
      );
      return;
    }
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await props.onDecide({
        schemaVersion: 1,
        kind: "canvas-export-decision",
        canvasId: props.offers.canvasId,
        approvalId: card.approvalId,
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
      if (result.kind === "exported" || result.kind === "unrecorded") {
        const outcome = result.kind === "exported" ? result.record.outcome : result.outcome;
        // Older hosts described every unrecorded attempt as delivered.
        const warning =
          result.kind !== "unrecorded"
            ? ""
            : outcome.kind === "receipt"
              ? ` ${result.message}`
              : " This host could not record the export outcome.";
        if (
          card.targetId === FOLDER_TARGET &&
          outcome.kind === "receipt" &&
          outcome.receipt.kind === "path"
        ) {
          setSavedPath(outcome.receipt.path);
          setMessage(`Saved locally. Version ${card.sequence} · ${outcome.receipt.path}${warning}`);
        } else {
          setMessage(receiptText(outcome) + warning);
        }
        if (result.kind === "unrecorded") return;
        // The host retires this destination's notices once an export to it
        // is recorded; drop them here too, or Dismiss would be refused.
        const target = String(result.record.targetId);
        const retired = notices
          .filter((notice) => String(notice.targetId) === target)
          .map((notice) => String(notice.exportId));
        setDismissed((current) => [...current, ...retired]);
        return;
      }
      setMessage(result.message);
    } catch {
      if (decision === "approved" && card.targetId === FOLDER_TARGET) {
        setCard(undefined);
        setMessage("Octant couldn’t confirm the save. Check the folder before trying again.");
      } else {
        setMessage("Export could not be completed.");
      }
    } finally {
      setBusy(false);
    }
  }

  if (props.folderOnly && savedPath !== undefined) {
    return (
      <div className="canvas-export" data-testid="canvas-export-panel">
        <h2 className="canvas-export__title" id="canvas-export-title">
          Save a copy
        </h2>
        <p className="canvas-export__note" id="canvas-export-description" role="status">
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

  return (
    <div className="canvas-export" data-testid="canvas-export-panel">
      <h2 className="canvas-export__title" id="canvas-export-title">
        {props.folderOnly ? "Save a copy" : "Export"}
      </h2>
      <p className="canvas-export__description" id="canvas-export-description">
        {props.folderOnly
          ? `Save version ${props.offers.sequence} to a local or synced folder. Changes to the copy stay separate from this artifact.`
          : "Send a rendered copy to a destination. Nothing leaves until you approve the payload and the destination."}
      </p>
      {frames === undefined ? null : (
        <p className="canvas-export__note" data-testid="canvas-export-frames">
          {`Exports only ${frames.label}, as PNGs or one PDF.`}
        </p>
      )}
      {card !== undefined || folder === undefined || folderView === undefined ? null : (
        <div className="canvas-export__folder">
          <span className="canvas-export__folder-label">Folder</span>
          <span className="canvas-export__folder-path" data-testid="canvas-export-folder">
            {folderView.folder ?? "No folder chosen yet"}
          </span>
          <OctantButton
            disabled={busy || folder.busy || folderBrowse === undefined}
            onClick={() => setPickingFolder(true)}
            size="sm"
            type="button"
            variant="ghost"
          >
            Choose folder…
          </OctantButton>
        </div>
      )}
      {notices.length > 0 ? (
        <ul className="canvas-export__statuses" data-testid="canvas-export-unconfirmed">
          {notices.map((notice) => (
            <li key={String(notice.exportId)}>
              Export to {notice.destinationLabel} not confirmed. Octant stopped before it finished;
              check {notice.destinationLabel} before exporting again.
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
        <p className="canvas-export__note" data-testid="canvas-export-empty">
          No export destination is installed yet.
        </p>
      ) : card === undefined ? (
        <form
          className="canvas-export__form"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void prepare();
          }}
        >
          {props.folderOnly ? (
            selected?.status === "refused" ? (
              <p className="canvas-export__note">
                {selected.message ?? "Choose the folder again."}
              </p>
            ) : null
          ) : (
            <>
              <label className="canvas-export__field">
                <span>Destination</span>
                <OctantSelectField
                  aria-label="Destination"
                  id="canvas-export-destination"
                  onValueChange={setTargetId}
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
              </label>
              <ul className="canvas-export__statuses canvas-export__destinations">
                {targets.map((target) => (
                  <li key={String(target.targetId)}>
                    <span className="canvas-export__destination-name">{target.label}</span>
                    <span className="canvas-export__destination-state">
                      {STATUS_LABEL[target.status]}
                    </span>
                    {target.message === undefined ? null : (
                      <span className="canvas-export__destination-reason">{target.message}</span>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
          <label className="canvas-export__field">
            <span>Format</span>
            <OctantSelectField
              aria-label="Format"
              id="canvas-export-format"
              onValueChange={(value) => {
                const next = formats.find((item) => item === value);
                if (next !== undefined) setFormat(next);
              }}
              options={(formats.length === 0 ? fallbackFormats : formats).map((item) => ({
                id: item,
                label: FORMAT_LABEL[item],
              }))}
              value={chosenFormat ?? fallbackFormats[0] ?? "markdown"}
            />
          </label>
          <OctantDialogFooter>
            {props.onClose === undefined ? null : (
              <OctantButton onClick={props.onClose} type="button" variant="outline">
                Cancel
              </OctantButton>
            )}
            <OctantButton
              disabled={
                busy ||
                folder?.busy ||
                selected === undefined ||
                !takes(selected) ||
                chosenFormat === undefined
              }
              type="submit"
            >
              {busy ? "Preparing…" : props.folderOnly ? "Review copy" : "Review export"}
            </OctantButton>
          </OctantDialogFooter>
        </form>
      ) : (
        // The export's ask has the family's head, question and answers, but
        // stands on the dialog's own surface: a floating card inside a
        // dialog would be a float on a float. A dialog is never in the stack,
        // so it has no place to say.
        <section aria-label="Approve export" className="canvas-export__ask" role="group">
          <AskCardHead kind="permission" place={undefined} />
          <div className="ask-card__body">
            <AskCardQuestion
              question={
                card.targetId === FOLDER_TARGET
                  ? `Save a copy of ${card.title}?`
                  : `Export to ${card.destinationLabel}`
              }
              reason={
                card.targetId === FOLDER_TARGET
                  ? `Version ${card.sequence} · ${FORMAT_LABEL[card.format]} · ${card.byteLength < 1024 ? `${card.byteLength} bytes` : fileSize(card.byteLength)}`
                  : FORMAT_LABEL[card.format]
              }
            />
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
              <p className="canvas-export__note">
                People who already have access to this folder may see the copy. Octant does not
                change access or verify sync.
              </p>
            ) : null}
            {card.writesDesignMarkup === true ? (
              <p className="canvas-export__note" data-testid="canvas-export-design-markup">
                This Canvas's design markup leaves as written. Octant does not check markup for
                secrets.
              </p>
            ) : null}
            {card.destinationAccount === undefined ? null : (
              <p className="canvas-export__account" data-testid="canvas-export-account">
                {`Posts as ${card.destinationAccount}`}
              </p>
            )}
            {card.destinationVisibility === undefined ? null : (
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
            )}
            {card.destinationLinkTerms === undefined ? null : (
              <div className="canvas-export__link" data-testid="canvas-export-link-terms">
                <p className="canvas-export__note">The link opens for anyone who has it.</p>
                {card.destinationLinkTerms.updatesLink === undefined ? null : (
                  <p className="canvas-export__note" data-testid="canvas-export-updates-link">
                    {`Updates ${card.destinationLinkTerms.updatesLink}`}
                  </p>
                )}
                <label className="canvas-export__field">
                  <span>Link expires</span>
                  <OctantSelectField
                    aria-label="Link expires"
                    id="canvas-export-link-expiry"
                    onValueChange={setLinkExpiry}
                    options={[
                      ...expiryDays(card.destinationLinkTerms.defaultExpiryDays).map((days) => ({
                        id: String(days),
                        label: expiryLabel(days),
                      })),
                      { id: NEVER_EXPIRES, label: "Never expires" },
                    ]}
                    value={linkExpiry}
                  />
                </label>
                {card.destinationLinkTerms.allowsPassword ? (
                  <label className="canvas-export__field">
                    <span>Password (optional)</span>
                    <OctantInput
                      autoComplete="new-password"
                      data-testid="canvas-export-link-password"
                      maxLength={CANVAS_EXPORT_LINK_PASSWORD_MAX_CHARS}
                      minLength={CANVAS_EXPORT_LINK_PASSWORD_MIN_CHARS}
                      onChange={(event) => setLinkPassword(event.target.value)}
                      type="password"
                      value={linkPassword}
                    />
                    <span className="canvas-export__note">
                      {card.destinationLinkTerms.hasPassword === true
                        ? "This link has a password. An update keeps it unless you enter a new one."
                        : `At least ${String(CANVAS_EXPORT_LINK_PASSWORD_MIN_CHARS)} characters.`}
                    </span>
                  </label>
                ) : null}
              </div>
            )}
            {card.destinationNote === undefined ? null : (
              <p className="canvas-export__note" data-testid="canvas-export-note">
                {card.destinationNote}
              </p>
            )}
            {card.format === "pptx" ? (
              <p className="canvas-export__note" data-testid="canvas-export-pptx-pictures">
                Each slide is a picture of the deck. Its text cannot be edited in PowerPoint.
              </p>
            ) : null}
            {card.drawsDesignFrames === true ? (
              <p className="canvas-export__note" data-testid="canvas-export-design-frames">
                Draws this canvas's design frames as written. Octant does not check them for
                secrets.
              </p>
            ) : null}
            {card.imagesLeftOut === undefined ? null : (
              <p className="canvas-export__note" data-testid="canvas-export-images-left-out">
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
                <figcaption className="canvas-export__note">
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
          </div>
          <div className="ask-card__foot">
            <div className="ask-card__answers">
              <AskAnswer disabled={busy} onClick={() => void decide("denied")} tone="way-out">
                {props.folderOnly ? "Cancel" : "Don't export"}
              </AskAnswer>
              <AskAnswer disabled={busy} onClick={() => void decide("approved")} tone="proceed">
                {card.targetId === FOLDER_TARGET &&
                card.destinationPath !== undefined &&
                !card.replacesExisting
                  ? busy
                    ? "Saving…"
                    : "Save a copy"
                  : busy
                    ? "Exporting…"
                    : "Approve export"}
              </AskAnswer>
            </div>
          </div>
        </section>
      )}
      {message === undefined ? null : (
        <p className="canvas-export__note" role="status">
          {message}
        </p>
      )}
      {savedPath === undefined ? null : <CopySavedPath path={savedPath} />}
      {folder?.message === undefined ? null : (
        <p className="canvas-export__note" role="status">
          {folder.message}
        </p>
      )}
      <OctantDialogPresence>
        {pickingFolder && folderView !== undefined && folderBrowse !== undefined ? (
          <FolderPicker
            client={{ browse: (request) => browseRequest(folderBrowse, request) }}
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
    </div>
  );
}

/**
 * The picker names the host and mode it browses with; this client already
 * knows both from the host, so it takes only the part of the request that
 * describes where in the tree the person is.
 */
function browseRequest(
  browse: NonNullable<CanvasExportFolderState["browse"]>,
  request: FolderBrowseRequest,
): Promise<FolderBrowseResult> {
  return browse({
    ...(request.parentCandidateId === undefined
      ? {}
      : { parentCandidateId: request.parentCandidateId }),
    ...(request.search === undefined ? {} : { search: request.search }),
  });
}

function destinationLabel(target: CanvasExportTargetOffer): string {
  return `${target.label} — ${STATUS_LABEL[target.status]}`;
}

function receiptText(outcome: CanvasExportRecorded["outcome"]): string {
  if (outcome.kind === "refused" || outcome.kind === "unconfirmed") return outcome.message;
  const receipt = outcome.receipt;
  if (receipt.kind === "link") return `Exported. ${receipt.href}`;
  if (receipt.kind === "path") return `Exported. ${receipt.path}`;
  return `Exported. ${receipt.remoteId}`;
}

function CopySavedPath({ path }: { readonly path: string }) {
  const [label, setLabel] = useState("Copy path");
  async function copy() {
    try {
      await navigator.clipboard.writeText(path);
      setLabel("Path copied");
    } catch {
      setLabel("Could not copy path. Try again");
    }
  }
  return (
    <div>
      <OctantButton type="button" size="sm" variant="outline" onClick={() => void copy()}>
        {label}
      </OctantButton>
    </div>
  );
}
