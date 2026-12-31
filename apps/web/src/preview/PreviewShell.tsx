import { useFileDisplay } from "../privacy/displayMask";
import { Component, useRef, type ReactNode, type RefObject } from "react";
import type { PreviewHandoffKind, PreviewTarget } from "@octant/contracts/previews";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { ExternalLink, Eye, FolderOpen, Maximize2, RotateCw } from "../ui/icons";
import type { PreviewControllerModel } from "./usePreviewController";
import { selectPreviewViewer } from "./previewViewers";
import { renderPreviewViewer } from "./PreviewRegistry";
import { OctantAlert } from "../ui/base/OctantAlert";

export interface PreviewShellProps {
  readonly target: PreviewTarget | undefined;
  readonly model: PreviewControllerModel;
  readonly onRetry?: () => void;
  readonly heading?: ReactNode;
  readonly onOpenTab?: () => void;
  readonly onCancel?: () => void;
  readonly onHandoff?: (kind: PreviewHandoffKind) => Promise<void>;
  readonly handoffPending?: boolean;
  readonly onCancelHandoff?: () => void;
  readonly handoffMessage?: string;
}

export function PreviewShell(props: PreviewShellProps): ReactNode {
  const { model } = props;
  const display = useFileDisplay();
  // A prefix can look harmless until the rest of the file arrives.
  const waiting =
    display.enabled &&
    model.status === "streaming" &&
    model.manifestKind !== "pdf" &&
    model.manifestKind !== "image";
  const bodyRef = useRef<HTMLDivElement>(null);
  const refreshing = model.status === "refreshing";
  const showRefresh =
    props.target?.kind === "file" &&
    props.onRetry !== undefined &&
    (refreshing || model.status === "ready" || model.status === "limited-fidelity");
  const canHandoff =
    !refreshing &&
    model.status !== "stale" &&
    model.status !== "unauthorized" &&
    props.onHandoff !== undefined;
  const canRevealInFinder =
    model.canRevealInFinder || model.manifest?.capabilities.canRevealInFinder === true;
  const canQuickLook = model.canQuickLook || model.manifest?.capabilities.canQuickLook === true;
  return (
    <section aria-label="Preview" className="preview-shell">
      <header className="preview-shell__header">
        {props.heading ?? <h2>{display.text(props.target?.displayName ?? "Preview")}</h2>}
        <div className="preview-shell__actions">
          {props.onOpenTab && showRefresh && !refreshing ? (
            <OctantIconButton label="Open in tab" onClick={props.onOpenTab}>
              <Maximize2 aria-hidden="true" size={16} />
            </OctantIconButton>
          ) : null}
          {showRefresh ? (
            <OctantButton
              aria-label={refreshing ? "Refreshing preview" : "Refresh preview"}
              aria-busy={refreshing}
              disabled={refreshing}
              focusableWhenDisabled
              onMouseDown={(event) => {
                // A pointer refresh should leave the reader's cell or text
                // selection in place. Keyboard activation keeps button focus.
                const { ownerDocument } = event.currentTarget;
                const body = bodyRef.current;
                const selection = ownerDocument.getSelection();
                if (
                  body?.contains(ownerDocument.activeElement) ||
                  (selection && !selection.isCollapsed && body?.contains(selection.anchorNode))
                ) {
                  event.preventDefault();
                }
              }}
              onClick={props.onRetry}
              size={refreshing ? "default" : "icon"}
              title={refreshing ? undefined : "Refresh"}
              type="button"
              variant="ghost"
            >
              {refreshing ? "Refreshing…" : <RotateCw aria-hidden="true" size={16} />}
            </OctantButton>
          ) : null}
          {model.canRetry ? (
            <OctantButton
              className="project-button"
              onClick={() => props.onRetry?.()}
              type="button"
              variant="secondary"
            >
              Retry
            </OctantButton>
          ) : null}
          {(refreshing || model.status === "streaming" || model.status === "opening") &&
          props.onCancel ? (
            <OctantButton
              className="project-button project-button--quiet"
              onClick={() => props.onCancel?.()}
              type="button"
              variant="ghost"
            >
              Cancel
            </OctantButton>
          ) : null}
          {canHandoff ? (
            <>
              {props.handoffPending && props.onCancelHandoff ? (
                <OctantButton
                  aria-label="Cancel native preview handoff"
                  className="project-button project-button--quiet"
                  onClick={() => props.onCancelHandoff?.()}
                  type="button"
                  variant="ghost"
                >
                  Cancel handoff
                </OctantButton>
              ) : null}
              {canRevealInFinder ? (
                <OctantIconButton
                  label="Show preview in Finder"
                  onClick={() => void props.onHandoff?.("reveal-in-finder")}
                  title="Show in Finder"
                >
                  <FolderOpen aria-hidden="true" size={16} />
                </OctantIconButton>
              ) : null}
              {canQuickLook ? (
                <OctantIconButton
                  label="Open preview in Quick Look"
                  onClick={() => void props.onHandoff?.("quick-look")}
                  title="Quick Look"
                >
                  <Eye aria-hidden="true" size={16} />
                </OctantIconButton>
              ) : null}
              {model.canOpenExternally ? (
                <OctantIconButton
                  label="Open preview externally"
                  onClick={() => void props.onHandoff?.("open-external")}
                  title="Open externally"
                >
                  <ExternalLink aria-hidden="true" size={16} />
                </OctantIconButton>
              ) : null}
            </>
          ) : null}
        </div>
      </header>
      {props.handoffMessage === undefined ? null : (
        <p role="status" className="preview-shell__handoff-status">
          {display.text(props.handoffMessage)}
        </p>
      )}
      {waiting ? (
        <p role="status">Loading preview…</p>
      ) : (
        <PreviewBody
          key={model.manifestKind}
          bodyRef={bodyRef}
          {...props}
          model={
            model.message === undefined || !display.enabled
              ? model
              : { ...model, message: display.text(model.message) }
          }
        />
      )}
    </section>
  );
}

// React updates text nodes in place, which collapses a browser selection.
// Take a snapshot immediately before that mutation, so a selection changed
// while the request was in flight wins. Never search for a quote elsewhere.
class PreviewBody extends Component<
  PreviewShellProps & { readonly bodyRef: RefObject<HTMLDivElement | null> }
> {
  override getSnapshotBeforeUpdate(previous: PreviewShellProps) {
    if (
      previous.model.status !== "refreshing" ||
      this.props.model.status === "refreshing" ||
      !previous.model.manifest?.capabilities.canSelect ||
      !this.props.model.manifest?.capabilities.canSelect
    ) {
      return null;
    }
    const body = this.props.bodyRef.current;
    const selection = body?.ownerDocument.getSelection();
    if (!body || !selection || selection.isCollapsed || selection.rangeCount !== 1) return null;
    const range = selection.getRangeAt(0);
    const { startContainer, startOffset, endContainer, endOffset } = range;
    if (
      !body.contains(range.commonAncestorContainer) ||
      !(startContainer instanceof Text) ||
      !(endContainer instanceof Text)
    ) {
      return null;
    }
    return {
      startContainer,
      startOffset,
      endContainer,
      endOffset,
      backwards: selection.anchorNode === endContainer && selection.anchorOffset === endOffset,
      text: range.toString(),
    };
  }

  override componentDidUpdate(
    _previous: PreviewShellProps,
    _state: unknown,
    saved: ReturnType<PreviewBody["getSnapshotBeforeUpdate"]>,
  ) {
    const body = this.props.bodyRef.current;
    const selection = body?.ownerDocument.getSelection();
    if (!body || !selection || !saved) return;
    const { startContainer, startOffset, endContainer, endOffset } = saved;
    if (
      !body.contains(startContainer) ||
      !body.contains(endContainer) ||
      startOffset > startContainer.length ||
      endOffset > endContainer.length
    ) {
      // Removing one endpoint can leave the browser selecting just a fragment.
      if (body.contains(selection.anchorNode)) selection.removeAllRanges();
      return;
    }
    const range = body.ownerDocument.createRange();
    range.setStart(startContainer, startOffset);
    range.setEnd(endContainer, endOffset);
    if (range.toString() !== saved.text) {
      if (body.contains(selection.anchorNode)) selection.removeAllRanges();
      return;
    }
    if (saved.backwards) {
      selection.setBaseAndExtent(endContainer, endOffset, startContainer, startOffset);
    } else {
      selection.setBaseAndExtent(startContainer, startOffset, endContainer, endOffset);
    }
  }

  override render() {
    return (
      <div className="preview-shell__body" ref={this.props.bodyRef}>
        {renderBody(this.props)}
      </div>
    );
  }
}

function renderBody(props: PreviewShellProps): ReactNode {
  const { model } = props;
  switch (model.status) {
    case "idle":
      return <p role="status">No preview selected.</p>;
    case "opening":
      return <p role="status">{model.message ?? "Opening preview…"}</p>;
    case "streaming":
    case "refreshing":
    case "ready":
    case "limited-fidelity": {
      if (model.manifestKind === undefined) {
        return <p role="status">{model.message ?? "Loading…"}</p>;
      }
      if (model.manifest !== undefined) {
        return renderPreviewViewer({
          manifest: model.manifest,
          chunks: model.chunks,
        });
      }
      const viewer = selectPreviewViewer(model.manifestKind);
      if (viewer === undefined) {
        return <p role="status">{model.message ?? `No viewer for ${model.manifestKind}.`}</p>;
      }
      return viewer.render({
        chunks: model.chunks,
        ...(model.message === undefined ? {} : { message: model.message }),
      });
    }
    case "reconnecting":
      return <p role="status">{model.message ?? "Reconnecting…"}</p>;
    case "unauthorized":
      return (
        <OctantAlert layout="row" tone="warning">
          You do not have access to this preview.
        </OctantAlert>
      );
    case "unavailable":
      return (
        <p role="status">
          {model.message ?? "Preview is unavailable."}
          {model.canRetry ? " Select Retry to try again." : ""}
        </p>
      );
    case "unsupported":
      return (
        <p role="status">
          {model.message ?? "This format is not supported for preview."}
          {model.canOpenExternally ? " You can open it in its native application." : ""}
        </p>
      );
    case "stale":
      return (
        <p role="status">
          {model.message ?? "The source changed since this preview was opened."}
          {model.canRetry ? " Select Retry to refresh." : ""}
        </p>
      );
    case "too-large":
      return (
        <p role="status">
          {model.message ?? "This file is too large to preview."}
          {model.canOpenExternally ? " You can open it in its native application." : ""}
        </p>
      );
    case "interrupted":
      return (
        <p role="status">
          {model.message ?? "Preview was interrupted."}
          {model.canRetry ? " Select Retry to continue." : ""}
        </p>
      );
    case "failure":
      return (
        <OctantAlert layout="row" tone="warning">
          {model.message ?? "Preview could not be loaded."}
          {model.canRetry ? " Select Retry to try again." : ""}
        </OctantAlert>
      );
  }
}
