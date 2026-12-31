import { ArtifactField, ArtifactLine, ArtifactPart } from "./ArtifactParts";
import {
  CANVAS_IMAGE_BLOCK_ASSET_ID,
  decodeCanvasDesignAssetId,
  type CanvasBlock,
  type CanvasDesignAssetResolution,
  type CanvasId,
  type CanvasLayoutGroupBlock,
  type CanvasVersionId,
} from "@octant/contracts/canvas";
import type { CanvasChoiceRuntime } from "./blocks/ChoiceBlock";
import {
  decodeCanvasStaticExportDocument,
  type CanvasStaticExportDocument,
} from "@octant/contracts/canvas-share";
import {
  decodeCanvasShareAccessRequest,
  type CanvasShareAccessOutcome,
  type CanvasShareAccessRequest,
  type CanvasShareAccessResult,
  type CanvasShareOverview,
} from "@octant/contracts/canvas-share-access-log";
import type {
  CanvasShareDenialCode,
  CanvasShareResult,
  CanvasShareSnapshotId,
  CanvasShareSnapshotRequest,
  CanvasShareSnapshotRevokeRequest,
  CanvasShareSnapshotSummary,
} from "@octant/contracts/canvas-share-snapshot";
import { Ban, Check } from "../ui/icons";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { thisComputerName, useHostPlatform } from "../platform";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import {
  canvasReadingOrder,
  type CanvasPlacedReadingItem,
} from "@octant/domain/canvas-dashboard-layout";
import { canvasDocumentDateLabel } from "@octant/domain/canvas-document-policy";
import type { CanvasDeckBlock, CanvasFlowBlock } from "@octant/contracts/canvas";
import { CanvasBlockRenderer } from "./blocks/CanvasBlock";
import { blockTitleRepeats } from "./CanvasDocument";
import { ImageBlock } from "./blocks/ImageBlock";
import type { DesignAssetRuntime } from "./blocks/designDocument";
import { designDrawnInHere, type DesignRunRuntime } from "./blocks/designRunningFrame";
import { CanvasLayoutGroup } from "./blocks/LayoutGroups";
import { DashboardBlock } from "./blocks/DashboardBlock";
import { SharedDashboardFilterNote, SharedDashboardFilters } from "./SharedDashboardFilters";
import { FlowBoard } from "./blocks/FlowBoard";
import { DeckBlock } from "./blocks/DeckBlock";
import { SharedReadingRows } from "./blocks/SheetReadings";
import { canvasDesignSystemStyle, canvasLookScheme } from "./canvasDesignSystemStyle";
import { CanvasLookContext } from "./canvasLookContext";

/**
 * Canvas sharing.
 *
 * A share is a sanitized snapshot of one canvas version, kept on this host and
 * readable only by a principal the host can authenticate. The renderer asserts
 * nothing: the owner identity, host, and Project all come from the host's own
 * overview and are re-checked server-side before a snapshot exists or is served,
 * so holding them here widens nothing. Consent is collected explicitly because
 * the policy requires it, and every state is conveyed with an icon *and* words.
 */

const EXPIRY_CHOICES = [
  { id: "1h", label: "1 hour", ms: 60 * 60 * 1_000 },
  { id: "24h", label: "24 hours", ms: 24 * 60 * 60 * 1_000 },
  { id: "7d", label: "7 days", ms: 7 * 24 * 60 * 60 * 1_000 },
] as const;

const DENIAL_COPY: Record<CanvasShareDenialCode, string> = {
  "malformed-request": "This share request was not valid.",
  "sharing-disabled": "Sharing is turned off on this computer.",
  "consent-required": "Sharing needs every acknowledgement from you.",
  "scope-mismatch": "This artifact belongs to a different workspace.",
  "stale-version": "This artifact changed. Reopen it and share again.",
  "unsafe-payload": "This artifact cannot be shared safely.",
  "unsupported-channel": "This kind of share is not available here.",
  expired: "That share has expired.",
  revoked: "That share was already revoked.",
  "audience-required": "A share needs someone who can open it.",
  unauthorized: "Sharing this artifact is not authorized here.",
  "public-audience-forbidden": "Public shares are not available.",
  unavailable: "Sharing is unavailable for this artifact right now.",
};

const ACCESS_COPY: Record<CanvasShareAccessOutcome, string> = {
  allowed: "Snapshot opened.",
  "denied-expired": "That share has expired.",
  "denied-revoked": "That share was revoked.",
  "denied-audience": "This share is not addressed to you.",
  "denied-deleted-source": "The artifact behind this share is gone.",
  "denied-scope-mismatch": "That request did not match this share.",
  "denied-sharing-disabled": "Sharing is turned off on this computer.",
};

/** Safe, metadata-free copy for a share denial; never the server message. */
export function safeCanvasShareDenialReason(code: CanvasShareDenialCode): string {
  return DENIAL_COPY[code];
}

type ShareRun =
  | { readonly kind: "idle" }
  | { readonly kind: "working" }
  | { readonly kind: "done"; readonly text: string }
  | { readonly kind: "failed"; readonly text: string };

export interface CanvasSharePanelProps {
  readonly canvasId: CanvasId;
  readonly versionId: CanvasVersionId;
  readonly expectedSequence: number;
  /** Everything the host published about sharing this canvas. */
  readonly overview: CanvasShareOverview;
  readonly onShare: (request: CanvasShareSnapshotRequest) => Promise<CanvasShareResult>;
  readonly onRevoke: (request: CanvasShareSnapshotRevokeRequest) => Promise<CanvasShareResult>;
  readonly onOpen: (request: CanvasShareAccessRequest) => Promise<CanvasShareAccessResult>;
  /**
   * Whether the version being shared holds a design. A design is markup, which
   * leaves as written, so sharing one asks for a third acknowledgement.
   */
  readonly holdsDesign?: boolean;
  /**
   * The address of a prototype page the host ticketed for a snapshot. Absent
   * where the surface cannot load one; a shared prototype then says it cannot
   * run here.
   */
  readonly resolveDesignPage?: (path: string) => string;
  /** Closes the dialog the panel stands in; absent, the panel offers no Cancel. */
  readonly onClose?: () => void;
  /** Opens Export, to send a copy to somebody; absent where nothing can be exported. */
  readonly onExport?: () => void;
  /** What else reaches other people: this artifact's public links. */
  readonly children?: ReactNode;
  /** Mint snapshot/export ids; defaults to `crypto.randomUUID`. Injectable for tests. */
  readonly newId?: () => string;
  /** Current time for expiry and consent stamps; the server stamps its own. */
  readonly now?: () => Date;
}

export function CanvasSharePanel(props: CanvasSharePanelProps) {
  const computer = thisComputerName(useHostPlatform());
  const [run, setRun] = useState<ShareRun>({ kind: "idle" });
  const [openedSnapshot, setOpenedSnapshot] = useState<CanvasStaticExportDocument | undefined>(
    undefined,
  );
  const [openedAccess, setOpenedAccess] = useState<CanvasShareAccessRequest | undefined>(undefined);
  const [label, setLabel] = useState("This device");
  const [expiry, setExpiry] = useState<string>("24h");
  const [acknowledgedSnapshot, setAcknowledgedSnapshot] = useState(false);
  const [acknowledgedAudience, setAcknowledgedAudience] = useState(false);
  const [acknowledgedMarkup, setAcknowledgedMarkup] = useState(false);
  const mountedRef = useRef(true);
  const requestTokenRef = useRef(0);
  const targetKey = `${String(props.canvasId)}:${String(props.versionId)}:${String(props.expectedSequence)}`;
  const prevTargetKeyRef = useRef(targetKey);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestTokenRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (prevTargetKeyRef.current === targetKey) return;
    prevTargetKeyRef.current = targetKey;
    requestTokenRef.current += 1;
    setRun({ kind: "idle" });
    setOpenedSnapshot(undefined);
    setOpenedAccess(undefined);
    setAcknowledgedSnapshot(false);
    setAcknowledgedAudience(false);
    setAcknowledgedMarkup(false);
  }, [targetKey]);

  const holdsDesign = props.holdsDesign === true;
  const sharedImages = props.overview.images ?? [];
  const newId = props.newId ?? (() => crypto.randomUUID());
  const now = props.now ?? (() => new Date());
  const consented =
    acknowledgedSnapshot && acknowledgedAudience && (!holdsDesign || acknowledgedMarkup);
  // A shared prototype runs from a page the host tickets for this snapshot,
  // on the same read, and the same access-log entry, as opening it.
  const { onOpen, resolveDesignPage } = props;
  const snapshotRun = useMemo<DesignRunRuntime | undefined>(() => {
    if (openedAccess === undefined || resolveDesignPage === undefined) return undefined;
    const drawnIn = designDrawnInHere();
    return {
      start: async (blockId, frameId) => {
        const refused = {
          kind: "refused" as const,
          reason: "This prototype could not be started from the snapshot.",
        };
        // Decoded rather than asserted: the ids come from the drawn block.
        let request: CanvasShareAccessRequest;
        try {
          request = decodeCanvasShareAccessRequest({
            ...openedAccess,
            runDesign: { blockId, ...(frameId === undefined ? {} : { frameId }) },
          });
        } catch {
          return refused;
        }
        const result = await onOpen(request);
        return result.kind === "allowed" && result.designPage !== undefined
          ? { kind: "ready", url: resolveDesignPage(result.designPage) }
          : refused;
      },
      contained: drawnIn === "desktop-surface",
      drawnIn,
      // Like the thread, a snapshot waits for the person to press Run.
      runsOnOpen: false,
    };
  }, [onOpen, openedAccess, resolveDesignPage]);
  const working = run.kind === "working";

  async function share() {
    const choice = EXPIRY_CHOICES.find((entry) => entry.id === expiry) ?? EXPIRY_CHOICES[1];
    const at = now();
    const token = (requestTokenRef.current += 1);
    const isCurrent = () => mountedRef.current && requestTokenRef.current === token;
    setRun({ kind: "working" });
    try {
      const result = await props.onShare({
        schemaVersion: 1,
        kind: "canvas-share-snapshot",
        snapshotId: newId() as CanvasShareSnapshotId,
        exportId: newId() as CanvasShareSnapshotRequest["exportId"],
        canvasId: props.canvasId,
        versionId: props.versionId,
        expectedSequence: props.expectedSequence,
        hostId: props.overview.hostId,
        projectId: props.overview.projectId,
        audience: {
          ownerActorId: props.overview.owner.actorId,
          principals: [
            {
              label: label.trim().length === 0 ? "This device" : label.trim(),
              principalKind: "local-user",
              principalId: props.overview.owner.actorId,
            },
          ],
        },
        expiresAt: new Date(at.getTime() + choice.ms).toISOString(),
        refreshPolicy: "manual-only",
        consent: {
          acknowledgedAuthenticatedSnapshot: true,
          acknowledgedOwnerVisibleAudience: true,
          ...(holdsDesign ? { acknowledgedMarkupSharedAsWritten: true } : {}),
          // The images shown above, and only those, may be copied.
          ...(sharedImages.length === 0
            ? {}
            : { acknowledgedImages: sharedImages.map((image) => image.sha256) }),
          acknowledgedAt: at.toISOString(),
          acknowledgedBy: props.overview.owner,
        },
      } as unknown as CanvasShareSnapshotRequest);
      if (!isCurrent()) return;
      setRun(
        result.kind === "accepted"
          ? { kind: "done", text: "Snapshot kept." }
          : { kind: "failed", text: safeCanvasShareDenialReason(result.denialCode) },
      );
      if (result.kind === "accepted") {
        setAcknowledgedSnapshot(false);
        setAcknowledgedAudience(false);
        setAcknowledgedMarkup(false);
      }
    } catch {
      if (!isCurrent()) return;
      setRun({ kind: "failed", text: "The share could not be created." });
    }
  }

  async function revoke(snapshot: CanvasShareSnapshotSummary) {
    const token = (requestTokenRef.current += 1);
    const isCurrent = () => mountedRef.current && requestTokenRef.current === token;
    setRun({ kind: "working" });
    try {
      const result = await props.onRevoke({
        schemaVersion: 1,
        kind: "canvas-share-snapshot-revoke",
        snapshotId: snapshot.snapshotId,
        canvasId: snapshot.canvasId,
        hostId: snapshot.hostId,
        projectId: snapshot.projectId,
        actor: props.overview.owner,
        revokedAt: now().toISOString(),
      } as unknown as CanvasShareSnapshotRevokeRequest);
      if (!isCurrent()) return;
      setRun(
        result.kind === "accepted"
          ? { kind: "done", text: "Share revoked. It can no longer be opened." }
          : { kind: "failed", text: safeCanvasShareDenialReason(result.denialCode) },
      );
    } catch {
      if (!isCurrent()) return;
      setRun({ kind: "failed", text: "The share could not be revoked." });
    }
  }

  async function open(snapshot: CanvasShareSnapshotSummary) {
    const token = (requestTokenRef.current += 1);
    const isCurrent = () => mountedRef.current && requestTokenRef.current === token;
    setRun({ kind: "working" });
    setOpenedSnapshot(undefined);
    setOpenedAccess(undefined);
    try {
      const access = {
        schemaVersion: 1,
        kind: "canvas-share-access",
        snapshotId: snapshot.snapshotId,
        canvasId: snapshot.canvasId,
        hostId: snapshot.hostId,
        projectId: snapshot.projectId,
      } as unknown as CanvasShareAccessRequest;
      const result = await props.onOpen(access);
      if (!isCurrent()) return;
      if (result.kind === "allowed") {
        // Fail-closed render gate, mirroring the live canvas: the served
        // document is re-decoded against the sanitized export contract before
        // any block mounts, so a malformed payload is never shown.
        setOpenedSnapshot(decodeCanvasStaticExportDocument(result.document));
        setOpenedAccess(access);
        setRun({ kind: "done", text: ACCESS_COPY.allowed });
        return;
      }
      setRun({
        kind: "failed",
        text:
          result.kind === "denied"
            ? ACCESS_COPY[result.outcome]
            : safeCanvasShareDenialReason(result.denialCode),
      });
    } catch {
      if (!isCurrent()) return;
      setRun({ kind: "failed", text: "The snapshot could not be opened." });
    }
  }

  return (
    <section aria-label="Artifact sharing" className="artifact-panel" data-dialog-body="true">
      <OctantDialogHeader
        description={`Give somebody a copy, or keep a snapshot on ${computer} for yourself.`}
        descriptionId="canvas-share-description"
        title="Share"
        titleId="canvas-share-title"
      />
      {props.onExport === undefined && props.children == null ? null : (
        <ArtifactPart headingId="canvas-share-others" title="For other people">
          {props.children}
          {props.onExport === undefined ? null : (
            <ArtifactLine detail="A file or a page they can open." title="A copy">
              <OctantButton onClick={props.onExport} type="button" variant="secondary">
                Export a copy…
              </OctantButton>
            </ArtifactLine>
          )}
        </ArtifactPart>
      )}
      <ArtifactPart
        headingId="canvas-share-own"
        title={`For you, on ${computer}`}
        {...(props.overview.sharingEnabled
          ? {
              note: "A read-only snapshot of this version, without passwords, file paths or live sources. Nothing is uploaded, and only you can open it.",
            }
          : {})}
      >
        {props.overview.sharingEnabled ? (
          <>
            <div className="artifact-fields">
              <ArtifactField htmlFor="canvas-share-name" label="Name">
                <OctantInput
                  data-testid="canvas-share-label"
                  disabled={working}
                  id="canvas-share-name"
                  maxLength={128}
                  onChange={(event) => setLabel(event.target.value)}
                  type="text"
                  value={label}
                />
              </ArtifactField>
              <ArtifactField htmlFor="canvas-share-expiry" label="Expires after">
                <OctantSelectField
                  data-testid="canvas-share-expiry"
                  disabled={working}
                  id="canvas-share-expiry"
                  onValueChange={(value) => setExpiry(value)}
                  options={EXPIRY_CHOICES.map((choice) => ({
                    id: choice.id,
                    label: choice.label,
                  }))}
                  value={expiry}
                />
              </ArtifactField>
            </div>
            <label className="artifact-tick">
              <OctantCheckbox
                checked={acknowledgedSnapshot}
                data-testid="canvas-share-consent-snapshot"
                onChange={(event) => setAcknowledgedSnapshot(event.target.checked)}
              />
              <span>Keep the snapshot even if the artifact is deleted.</span>
            </label>
            <label className="artifact-tick">
              <OctantCheckbox
                checked={acknowledgedAudience}
                data-testid="canvas-share-consent-audience"
                onChange={(event) => setAcknowledgedAudience(event.target.checked)}
              />
              <span>Let it be opened until it expires or I revoke it.</span>
            </label>
            {holdsDesign ? (
              <label className="artifact-tick">
                <OctantCheckbox
                  checked={acknowledgedMarkup}
                  data-testid="canvas-share-consent-markup"
                  onChange={(event) => setAcknowledgedMarkup(event.target.checked)}
                />
                <span>
                  This artifact holds a design. Its code is copied exactly as written, and Octant
                  does not check it for secrets.
                </span>
              </label>
            ) : null}
            {sharedImages.length === 0 ? null : (
              <figure className="canvas-export__images" data-testid="canvas-share-images">
                <figcaption className="artifact-panel__note">
                  {sharedImages.length === 1
                    ? "The snapshot copies this image:"
                    : `The snapshot copies these ${String(sharedImages.length)} images:`}
                </figcaption>
                <ul className="canvas-export__image-list">
                  {sharedImages.map((image) => (
                    <li key={image.imageRef} className="canvas-export__image">
                      <img
                        src={`data:${image.mediaType};base64,${image.data}`}
                        alt={`${image.imageRef}, copied into the snapshot`}
                      />
                      <span>{`${image.imageRef} — ${shareImageSize(image.byteLength)}`}</span>
                    </li>
                  ))}
                </ul>
              </figure>
            )}
          </>
        ) : (
          <p className="artifact-panel__note" data-testid="canvas-share-disabled">
            Sharing is turned off on this computer. This artifact still works normally here.
          </p>
        )}
        <ShareList
          snapshots={props.overview.snapshots}
          onOpen={(snapshot) => void open(snapshot)}
          onRevoke={(snapshot) => void revoke(snapshot)}
          working={working}
        />
      </ArtifactPart>
      <ShareStatus run={run} />
      {openedSnapshot === undefined ? null : (
        <SharedSnapshotView
          document={openedSnapshot}
          onClose={() => {
            setOpenedSnapshot(undefined);
            setOpenedAccess(undefined);
          }}
          {...(snapshotRun === undefined ? {} : { designRun: snapshotRun })}
        />
      )}
      <AccessLog overview={props.overview} />
      <OctantDialogFooter
        reason={
          props.overview.sharingEnabled && !consented
            ? "Tick the boxes to keep a snapshot."
            : undefined
        }
        reasonId="canvas-share-reason"
      >
        {props.onClose === undefined ? null : (
          <OctantButton onClick={props.onClose} type="button" variant="secondary">
            {props.overview.sharingEnabled ? "Cancel" : "Close"}
          </OctantButton>
        )}
        {props.overview.sharingEnabled ? (
          <OctantButton
            type="button"
            aria-describedby={
              consented
                ? "canvas-share-description"
                : "canvas-share-description canvas-share-reason"
            }
            aria-disabled={!consented || working ? true : undefined}
            data-testid="canvas-share-submit"
            onClick={() => {
              if (!consented || working) return;
              void share();
            }}
          >
            Keep snapshot
          </OctantButton>
        ) : null}
      </OctantDialogFooter>
    </section>
  );
}

/**
 * Read-only view of an opened shared snapshot, labeled as the shared copy so
 * it is never mistaken for the live canvas. The snapshot cannot go through
 * `CanvasView`: its gate validates a full `CanvasDefinition`, and a sanitized
 * export document deliberately carries redacted provenance and no live
 * `sourceId` authority, so it would (correctly) fail that check. Its block
 * union is the same first-party catalog minus those authority fields — none of
 * which the block components read — so the blocks render through the existing
 * `CanvasBlockRenderer` rather than a second renderer. Exported for the
 * visual check, which draws a shared dashboard's filter pickers through it.
 */
export function SharedSnapshotView(props: {
  readonly document: CanvasStaticExportDocument;
  readonly onClose: () => void;
  readonly designRun?: DesignRunRuntime;
}) {
  const { designRun } = props;
  const designAssets = useMemo(() => sharedImageRuntime(props.document), [props.document]);
  // A snapshot that carries a look is drawn in it, as the audience sees it.
  const look = useMemo(
    () =>
      props.document.look === undefined ? undefined : { name: "Look", brand: props.document.look },
    [props.document.look],
  );
  const lookStyle = canvasDesignSystemStyle(look);
  // A dashboard or deck named as the snapshot is says the name once, as in the
  // live document.
  const titleRepeats = (block: SharedBlock) =>
    blockTitleRepeats(block as CanvasBlock, props.document) ? "true" : undefined;
  const setup = props.document.document;
  const figures = useMemo(
    () => new Map((setup?.figures ?? []).map((figure) => [String(figure.blockId), figure])),
    [setup],
  );
  // A shared tab or column draws its children in place through the same
  // reading order as the live document, so a dashboard in a pane is the same
  // grid, and a placed block is never drawn a second time.
  const placed = (item: CanvasPlacedReadingItem<SharedBlock>): ReactNode =>
    item.kind === "block" ? (
      <SnapshotBlock
        block={item.block}
        blocks={props.document.blocks}
        designRun={designRun}
        designAssets={designAssets}
        figure={figures.get(String(item.block.blockId))}
        titleRepeats={titleRepeats(item.block)}
        key={item.block.blockId}
      />
    ) : item.kind === "flow" ? (
      <section key={item.flow.blockId} className="canvas-block" data-block-kind="flow">
        <FlowBoard
          block={item.flow as CanvasFlowBlock}
          blocks={props.document.blocks as CanvasBlock[]}
          designAssetRuntime={designAssets}
        />
      </section>
    ) : item.kind === "deck" ? (
      <section
        key={item.deck.blockId}
        className="canvas-block"
        data-block-kind="deck"
        data-title-repeats={titleRepeats(item.deck)}
      >
        <DeckBlock
          block={item.deck as CanvasDeckBlock}
          blocks={props.document.blocks as CanvasBlock[]}
          designAssetRuntime={designAssets}
          {...(designRun === undefined ? {} : { designRunRuntime: designRun })}
        />
      </section>
    ) : (
      <section
        key={item.dashboard.blockId}
        className="canvas-block"
        data-block-kind="dashboard"
        data-title-repeats={titleRepeats(item.dashboard)}
      >
        <SharedDashboardFilters dashboard={item.dashboard}>
          {(filters, filtered) => (
            <DashboardBlock
              headingLevel={6}
              title={item.dashboard.title}
              columns={item.columns}
              cells={item.cells}
              cellKey={(block) => block.blockId}
              cellKind={(block) => block.kind}
              renderCell={(block) => {
                const cell = filtered(block);
                return (
                  <>
                    <SnapshotBlock
                      block={cell.block}
                      blocks={props.document.blocks}
                      designRun={designRun}
                      designAssets={designAssets}
                      figure={figures.get(String(block.blockId))}
                    />
                    <SharedDashboardFilterNote cell={cell} />
                  </>
                );
              }}
              toolbar={filters}
            />
          )}
        </SharedDashboardFilters>
      </section>
    );
  return (
    <section
      className="canvas-share__snapshot"
      aria-label="Shared snapshot"
      data-testid="canvas-share-snapshot-view"
    >
      <div className="canvas-share__snapshot-head">
        <h4 className="canvas-share__snapshot-title">Shared snapshot</h4>
        <OctantButton
          type="button"
          size="sm"
          variant="ghost"
          data-testid="canvas-share-snapshot-close"
          onClick={props.onClose}
        >
          Close
        </OctantButton>
      </div>
      <p className="artifact-panel__note">
        This is the read-only snapshot the audience sees, not the live artifact.
      </p>
      <CanvasLookContext.Provider value={look}>
        <article
          className="canvas-share__snapshot-document"
          aria-label={props.document.title}
          data-look={canvasLookScheme(look)}
          style={lookStyle}
        >
          <h5 className="canvas-share__snapshot-document-title">{props.document.title}</h5>
          {setup?.subtitle === undefined ? null : (
            <p className="canvas-view__subtitle">{setup.subtitle}</p>
          )}
          {setup?.byline === undefined && setup?.date === undefined ? null : (
            <p className="canvas-view__byline">
              {[
                setup.byline,
                setup.date === undefined ? undefined : canvasDocumentDateLabel(setup.date),
              ]
                .filter((part): part is string => part !== undefined)
                .join(" · ")}
            </p>
          )}
          {canvasReadingOrder(props.document.blocks).map((item) =>
            item.kind === "group" ? (
              <CanvasLayoutGroup
                block={item.group as CanvasLayoutGroupBlock}
                key={item.group.blockId}
                renderSection={(index) => (item.sections[index] ?? []).map(placed)}
              />
            ) : (
              placed(item)
            ),
          )}
          {(setup?.notes ?? []).length === 0 ? null : (
            <section aria-label="Notes" className="canvas-view__notes">
              <h6 className="canvas-view__notes-title">Notes</h6>
              <ol>
                {(setup?.notes ?? []).map((note) => (
                  <li key={note.number} value={note.number}>
                    {note.text}
                  </li>
                ))}
              </ol>
            </section>
          )}
        </article>
      </CanvasLookContext.Provider>
    </section>
  );
}

type SharedBlock = CanvasStaticExportDocument["blocks"][number];

function shareImageSize(byteLength: number): string {
  return byteLength < 1024 * 1024
    ? `${String(Math.max(1, Math.round(byteLength / 1024)))} KB`
    : `${(byteLength / (1024 * 1024)).toFixed(1)} MB`;
}

// A shared design is drawn by the same block the live Canvas uses, so its
// frames get the same sandbox and page policy; there is no second frame
// renderer for a snapshot to drift from.
// A shared copy has no thread, so a choice in it is shown and never sent.
const SHARED_CHOICE: CanvasChoiceRuntime = {
  kind: "read-only",
  reason: "This is a shared copy. Answers are sent from the artifact itself, not from a share.",
};

/**
 * The images a snapshot carries, drawn the way the live Canvas draws a
 * design's or an image block's images: the snapshot holds the bytes, so it
 * answers from them and asks the host nothing.
 */
function sharedImageRuntime(document: CanvasStaticExportDocument): DesignAssetRuntime {
  const images = new Map((document.images ?? []).map((image) => [String(image.imageRef), image]));
  const resolved = (assetId: string, imageRef: string): CanvasDesignAssetResolution => {
    const image = images.get(imageRef);
    return image?.data === undefined
      ? { assetId: decodeCanvasDesignAssetId(assetId), status: "unavailable", reason: "missing" }
      : {
          assetId: decodeCanvasDesignAssetId(assetId),
          status: "resolved",
          mediaType: image.mediaType,
          data: image.data,
        };
  };
  return {
    resolve: async (blockId) => {
      const block = document.blocks.find((candidate) => String(candidate.blockId) === blockId);
      if (block?.kind === "image" && block.imageRef !== undefined) {
        return [resolved(String(CANVAS_IMAGE_BLOCK_ASSET_ID), block.imageRef)];
      }
      if (block?.kind === "design") {
        return (block.assets ?? []).map((asset) =>
          resolved(String(asset.assetId), String(asset.imageRef)),
        );
      }
      return undefined;
    },
    // A slide that runs script carries the still the sharing host drew of it.
    slideStill: async (deckBlockId, slideId) => {
      const deck = document.blocks.find(
        (candidate) => candidate.kind === "deck" && String(candidate.blockId) === deckBlockId,
      );
      const still =
        deck?.kind === "deck"
          ? deck.slides.find((slide) => String(slide.slideId) === slideId)?.still
          : undefined;
      const image = still === undefined ? undefined : images.get(String(still));
      return image?.data === undefined ? undefined : `data:${image.mediaType};base64,${image.data}`;
    },
  };
}

function SnapshotBlock(props: {
  readonly block: SharedBlock;
  /** The snapshot's blocks, which a whiteboard's pictures name. */
  readonly blocks: ReadonlyArray<SharedBlock>;
  readonly designRun: DesignRunRuntime | undefined;
  readonly designAssets: DesignAssetRuntime;
  /** The caption the share carries for a numbered figure or table. */
  readonly figure?: { readonly label: string; readonly caption: string } | undefined;
  /** Set when the block's own title only says the snapshot's name again. */
  readonly titleRepeats?: "true" | undefined;
}) {
  const { block, figure } = props;
  // A metric or table drawn from a sheet carries the rows behind it, which
  // the reader opens under it.
  const readingRows =
    block.kind === "metric" || block.kind === "table" ? block.sheetRows : undefined;
  return (
    <section
      className="canvas-block"
      data-block-kind={block.kind}
      data-title-repeats={props.titleRepeats}
    >
      {block.kind === "image" && block.imageRef !== undefined ? (
        <ImageBlock block={block} runtime={props.designAssets} />
      ) : (
        <CanvasBlockRenderer
          allBlocks={props.blocks as ReadonlyArray<CanvasBlock>}
          block={block as CanvasBlock}
          choiceRuntime={SHARED_CHOICE}
          designAssetRuntime={props.designAssets}
          {...(props.designRun === undefined ? {} : { designRunRuntime: props.designRun })}
        />
      )}
      {readingRows === undefined ? null : (
        <SharedReadingRows
          label={block.kind === "metric" ? block.label : readingRows.sheetName}
          rows={readingRows}
        />
      )}
      {figure === undefined ? null : (
        <p className="canvas-figure-caption">
          <span className="canvas-figure-caption__label">{figure.label}.</span> {figure.caption}
        </p>
      )}
    </section>
  );
}

function ShareStatus(props: { readonly run: ShareRun }) {
  const { run } = props;
  if (run.kind === "idle") return null;
  const failed = run.kind === "failed";
  return (
    /* ui-boundary-exception: compact-status */
    <p
      aria-live="polite"
      className="artifact-panel__status"
      data-run={run.kind}
      data-testid="canvas-share-status"
      role={failed ? "alert" : "status"}
    >
      {run.kind === "done" ? (
        <Check aria-hidden="true" size={16} />
      ) : failed ? (
        <Ban aria-hidden="true" size={16} />
      ) : null}
      <span>{run.kind === "working" ? "Working…" : run.text}</span>
    </p>
  );
}

function ShareList(props: {
  readonly snapshots: ReadonlyArray<CanvasShareSnapshotSummary>;
  readonly onOpen: (snapshot: CanvasShareSnapshotSummary) => void;
  readonly onRevoke: (snapshot: CanvasShareSnapshotSummary) => void;
  readonly working: boolean;
}) {
  if (props.snapshots.length === 0) return null;
  return (
    <ul className="artifact-lines" data-testid="canvas-share-list">
      {props.snapshots.map((snapshot) => (
        <li data-status={snapshot.status} key={snapshot.snapshotId}>
          <ArtifactLine
            detail={
              snapshot.status === "active"
                ? `Kept until ${formatMoment(snapshot.expiresAt)}`
                : snapshot.status === "revoked"
                  ? "Revoked"
                  : "Expired"
            }
            quiet
            title={snapshot.audience.principals.map((principal) => principal.label).join(", ")}
          >
            <OctantButton
              type="button"
              variant="ghost"
              data-testid={`canvas-share-open-${snapshot.snapshotId}`}
              onClick={() => props.onOpen(snapshot)}
            >
              Open
            </OctantButton>
            {snapshot.status === "revoked" ? null : (
              <OctantButton
                type="button"
                variant="ghost"
                aria-disabled={props.working ? true : undefined}
                data-testid={`canvas-share-revoke-${snapshot.snapshotId}`}
                onClick={() => {
                  if (props.working) return;
                  props.onRevoke(snapshot);
                }}
              >
                Revoke
              </OctantButton>
            )}
          </ArtifactLine>
        </li>
      ))}
    </ul>
  );
}

function AccessLog(props: { readonly overview: CanvasShareOverview }) {
  const events = [...props.overview.accessLog].reverse();
  if (events.length === 0) return null;
  return (
    <ArtifactPart title="Who opened it">
      <ul className="artifact-lines" data-testid="canvas-share-access-log">
        {events.map((event) => (
          <li key={event.eventId}>
            <ArtifactLine
              detail={`${formatMoment(event.occurredAt)} · ${event.browserFamily}${
                event.audienceLabel === undefined ? "" : ` · ${event.audienceLabel}`
              }`}
              title={ACCESS_COPY[event.outcome]}
            />
          </li>
        ))}
      </ul>
    </ArtifactPart>
  );
}

function formatMoment(value: string): string {
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toLocaleString() : value;
}
