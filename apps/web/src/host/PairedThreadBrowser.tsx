import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  boundsInsideViewport,
  coveredByMaximizedSidePanel,
} from "../browser/useNativeBrowserSurface";
import {
  hasRendererOverlayOver,
  RENDERER_OVERLAY_SELECTOR,
} from "../browser/rendererOverlaySelector";
import type { RemoteOpenOutcome } from "../home/runningServices";
import type { OctantHostBridge } from "../shell/hostBridge";
import { OctantIconButton } from "../ui/base/OctantButton";
import { OctantTabs, OctantTabsList, OctantTabsTab } from "../ui/base/OctantTabs";
import { ArrowLeft, ArrowRight, RotateCw } from "../ui/icons";

export interface ThreadServerPreview {
  readonly port: number;
  readonly open: (previewId: string) => Promise<RemoteOpenOutcome>;
  readonly update: NonNullable<OctantHostBridge["updateRemoteServerPreview"]>;
}

/** The preview stays mounted across tab switches. The remote Browser stops
 * watching when hidden and releases any hold through its normal cleanup. */
export function PairedThreadBrowser({
  preview,
  hostName,
  children,
}: {
  readonly preview: ThreadServerPreview;
  readonly hostName: string;
  readonly children?: ReactNode;
}) {
  const [local, setLocal] = useState(true);
  const [id, setId] = useState<string>();
  const [message, setMessage] = useState<string>();
  const mount = useRef<HTMLDivElement>(null);
  const { update } = preview;
  useEffect(() => {
    mount.current?.closest(".remote-thread-tool")?.scrollIntoView?.({ block: "nearest" });
    const previewId = crypto.randomUUID();
    let disposed = false;
    void preview
      .open(previewId)
      .then((result) => {
        if (disposed) {
          if (result.kind === "opened") void update(previewId, "close");
          return;
        }
        if (result.kind === "refused") setMessage(result.message);
        else {
          setId(previewId);
          setMessage(result.notice);
        }
      })
      .catch(() => {
        if (!disposed) setMessage("Couldn’t open the page. Try Preview again.");
      });
    return () => {
      disposed = true;
      void update(previewId, "close");
    };
  }, [preview, update]);

  const visible = local || children === undefined;
  useLayoutEffect(() => {
    const element = mount.current;
    if (id === undefined || !visible || element === null) return;
    let last = "";
    let frame = 0;
    let disposed = false;
    const place = () => {
      frame = 0;
      if (disposed) return;
      const box = element.getBoundingClientRect();
      // A narrow thread scrolls inside the workspace. A native child is
      // outside that scrollport, so CSS overflow cannot clip it for us.
      const clip = element.closest(".remote-workspace__thread-view")?.getBoundingClientRect();
      const rect =
        clip === undefined
          ? box
          : {
              left: Math.max(box.left, clip.left),
              top: Math.max(box.top, clip.top),
              right: Math.min(box.right, clip.right),
              bottom: Math.min(box.bottom, clip.bottom),
            };
      const hidden =
        document.hidden ||
        rect.right - rect.left < 1 ||
        rect.bottom - rect.top < 1 ||
        rect.right <= 0 ||
        rect.bottom <= 36 ||
        rect.top >= window.innerHeight ||
        rect.left >= window.innerWidth ||
        coveredByMaximizedSidePanel(element) ||
        hasRendererOverlayOver(RENDERER_OVERLAY_SELECTOR, element);
      const bounds = hidden
        ? "hide"
        : boundsInsideViewport(rect, window.innerWidth, window.innerHeight);
      const key = JSON.stringify(bounds);
      if (key === last) return;
      last = key;
      void update(id, bounds).then((ok) => {
        if (!ok && !disposed) setMessage("Preview closed. Choose Preview again to reconnect.");
      });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(place);
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(element);
    const changes = new MutationObserver(schedule);
    changes.observe(document.body, {
      attributes: true,
      attributeFilter: ["hidden", "class", "style", "open"],
      childList: true,
      subtree: true,
    });
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    document.addEventListener("visibilitychange", place);
    place();
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      changes.disconnect();
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      document.removeEventListener("visibilitychange", place);
      void update(id, "hide");
    };
  }, [id, visible, update]);

  return (
    <>
      <div className="paired-browser-bar">
        <OctantTabs
          value={visible ? "local" : "agent"}
          onValueChange={(value) => setLocal(value === "local")}
        >
          <OctantTabsList aria-label="Browser pages">
            <OctantTabsTab value="local">This computer · {preview.port}</OctantTabsTab>
            {children === undefined ? null : (
              <OctantTabsTab value="agent">Agent · {hostName}</OctantTabsTab>
            )}
          </OctantTabsList>
        </OctantTabs>
        {visible && id !== undefined ? (
          <div className="paired-browser-actions">
            <OctantIconButton label="Back" type="button" onClick={() => void update(id, "back")}>
              <ArrowLeft size={16} />
            </OctantIconButton>
            <OctantIconButton
              label="Forward"
              type="button"
              onClick={() => void update(id, "forward")}
            >
              <ArrowRight size={16} />
            </OctantIconButton>
            <OctantIconButton
              label="Reload preview"
              type="button"
              onClick={() => void update(id, "reload")}
            >
              <RotateCw size={16} />
            </OctantIconButton>
          </div>
        ) : null}
      </div>
      {visible ? (
        <>
          {message === undefined ? null : (
            <div role="status" className="paired-browser-notice">
              {message}
            </div>
          )}
          <div ref={mount} aria-label="Preview on this computer" role="region">
            {id === undefined && message === undefined ? "Opening preview…" : null}
          </div>
        </>
      ) : (
        children
      )}
    </>
  );
}
