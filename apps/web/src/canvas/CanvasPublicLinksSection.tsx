import type { CanvasId } from "@octant/contracts/canvas";
import type {
  CanvasPublicShareList,
  CanvasPublicShareRecord,
  CanvasPublicShareRevokeRequest,
  CanvasPublicShareRevokeResult,
} from "@octant/contracts/canvas-public-share";
import { useLayoutEffect, useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { ArtifactLine } from "./ArtifactParts";
import { publicLinkEnds } from "./publicLinkEnds";
import { PublicLinksOff } from "./PublicLinksOff";

export interface CanvasPublicLinksSectionProps {
  readonly canvasId: CanvasId;
  /** Latest known Canvas version, even when the reader selected an older one. */
  readonly headSequence: number;
  readonly onList: (canvasId: CanvasId) => Promise<CanvasPublicShareList>;
  readonly onRevoke?: (
    request: CanvasPublicShareRevokeRequest,
  ) => Promise<CanvasPublicShareRevokeResult>;
  /** Opens the export dialog on the Public link destination to replace a link's content. */
  readonly onUpdate?: (url: string) => void;
  /** Opens the export dialog on the Public link destination to make a link. */
  readonly onCreate?: () => void;
  /** Opens Settings where public links are turned on. */
  readonly onOpenSettings?: (() => void) | undefined;
  /** Changes when the list should be read again, such as after an export. */
  readonly revision?: number;
  /** Writes text to the clipboard; defaults to the browser's. */
  readonly copyText?: (text: string) => Promise<void>;
}

const STATUS_LABEL: Record<CanvasPublicShareRecord["status"], string> = {
  active: "Active",
  expired: "Expired",
  revoking: "Revoking",
  revoked: "Revoked",
};

/**
 * The links published from one Canvas. The host keeps each link's owner
 * secret and never sends it here; a window sees the address, the terms, and
 * the status, and can ask the host to revoke.
 */
export function CanvasPublicLinksSection(props: CanvasPublicLinksSectionProps) {
  const { canvasId, onList, onUpdate } = props;
  const [list, setList] = useState<CanvasPublicShareList | "failed">();
  const scope = useRef(0);
  const [refresh, setRefresh] = useState(0);
  const [revoking, setRevoking] = useState<CanvasPublicShareRecord | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | undefined>(undefined);

  // A pending revoke still owns the next refresh if history advances.
  // It must never refresh or leave a notice on a different Canvas or client.
  useLayoutEffect(() => {
    setBusy(false);
    setNotice(undefined);
    return () => {
      scope.current++;
    };
  }, [canvasId, onList]);

  useLayoutEffect(() => {
    let current = true;
    setList(undefined);
    setRevoking(undefined);
    async function load() {
      try {
        const next = await onList(canvasId);
        if (!current) return;
        setList(
          next.canvasId === canvasId && next.shares.every((share) => share.canvasId === canvasId)
            ? next
            : "failed",
        );
      } catch {
        if (current) setList("failed");
      }
    }
    void load();
    return () => {
      current = false;
    };
  }, [canvasId, onList, props.revision, refresh]);

  async function copy(url: string) {
    const current = scope.current;
    try {
      await (props.copyText ?? ((text) => navigator.clipboard.writeText(text)))(url);
      if (current === scope.current) setNotice("Link copied.");
    } catch {
      if (current === scope.current) setNotice("The link could not be copied.");
    }
  }

  async function revoke(share: CanvasPublicShareRecord) {
    if (props.onRevoke === undefined) return;
    const current = scope.current;
    setBusy(true);
    try {
      const result = await props.onRevoke({
        schemaVersion: 1,
        kind: "canvas-public-share-revoke",
        canvasId,
        publicShareId: share.publicShareId,
      });
      if (current !== scope.current) return;
      setNotice(
        result.kind === "revoked"
          ? "Link revoked. It no longer opens."
          : // Both carry the host's own words: a revoking link is still
            // reachable until the service answers.
            result.message,
      );
    } catch {
      if (current === scope.current) setNotice("The link could not be revoked.");
    } finally {
      if (current === scope.current) {
        setBusy(false);
        setRefresh((value) => value + 1);
      }
    }
  }

  if (list === "failed" || list === undefined) {
    return (
      <p className="artifact-panel__note" role="status">
        {notice === undefined ? null : `${notice} `}
        {list === "failed"
          ? "Public links could not be read from this computer."
          : "Reading public links…"}
      </p>
    );
  }
  const off = (
    <PublicLinksOff
      mayTurnOn={props.onRevoke !== undefined || props.onUpdate !== undefined}
      onOpenSettings={props.onOpenSettings}
    />
  );
  if (!list.enabled && list.shares.length === 0) {
    return (
      <p className="artifact-panel__note" data-testid="canvas-public-links-off">
        {off}
      </p>
    );
  }
  return (
    <section
      aria-label="Public links"
      className="canvas-public-links"
      data-testid="canvas-public-links"
    >
      <ArtifactLine
        detail={list.enabled ? "Anybody with a public link can open it in a browser." : off}
        title="Public links"
      >
        {!list.enabled || props.onCreate === undefined ? null : (
          <OctantButton onClick={props.onCreate} type="button" variant="secondary">
            Make a public link…
          </OctantButton>
        )}
      </ArtifactLine>
      {list.shares.length === 0 ? null : (
        <ul className="artifact-lines">
          {list.shares.map((share) => (
            <li
              data-status={share.status}
              data-testid={`canvas-public-link-${share.publicShareId}`}
              key={share.publicShareId}
            >
              <ArtifactLine
                detail={
                  <>
                    <span>
                      Published version {share.sequence}
                      {props.headSequence > share.sequence
                        ? ` · Version ${props.headSequence} is newer.`
                        : null}
                    </span>{" "}
                    <span className="canvas-public-links__state">
                      <span>{STATUS_LABEL[share.status]}</span> <span>·</span>{" "}
                      <span>{publicLinkEnds(share.expiresAt)}</span>
                      {share.passwordProtected ? (
                        <>
                          {" "}
                          <span>·</span> <span>Password</span>
                        </>
                      ) : null}
                    </span>
                  </>
                }
                quiet
                title={<span title={share.url}>{share.url}</span>}
              >
                {share.status === "revoked" ? null : (
                  <>
                    <OctantButton
                      onClick={() => void copy(share.url)}
                      type="button"
                      variant="ghost"
                    >
                      Copy link
                    </OctantButton>
                    {list.enabled &&
                    list.serviceUrl === share.serviceUrl &&
                    share.status === "active" &&
                    onUpdate !== undefined ? (
                      <OctantButton
                        disabled={busy}
                        onClick={() => onUpdate(share.url)}
                        type="button"
                        variant="ghost"
                      >
                        Update
                      </OctantButton>
                    ) : null}
                    {share.status === "revoking" || props.onRevoke === undefined ? null : (
                      <OctantButton
                        disabled={busy}
                        onClick={() => setRevoking(share)}
                        type="button"
                        variant="ghost"
                      >
                        Revoke
                      </OctantButton>
                    )}
                  </>
                )}
              </ArtifactLine>
              {list.enabled &&
              share.status === "active" &&
              onUpdate !== undefined &&
              list.serviceUrl !== share.serviceUrl ? (
                <p className="artifact-panel__note">
                  To update this link, select its original service in Public links settings.
                </p>
              ) : null}
              {share.status === "revoking" ? (
                <p className="artifact-panel__note">
                  The service has not confirmed yet. This computer keeps trying, and the link may
                  still open until it does.
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {notice === undefined ? null : (
        <p className="artifact-panel__note" role="status">
          {notice}
        </p>
      )}
      <OctantDialogPresence>
        {revoking === undefined ? null : (
          <OctantConfirmDialog
            confirmLabel="Revoke link"
            destructive
            onCancel={() => setRevoking(undefined)}
            onConfirm={() => void revoke(revoking)}
            pending={busy}
            title="Revoke this public link?"
          >
            Anyone who has {revoking.url} will no longer be able to open it.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
    </section>
  );
}
