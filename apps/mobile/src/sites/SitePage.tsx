import { useEffect, useRef, type CSSProperties } from "react";
import type { SiteLoad } from "./siteLoads";

/** What the bar above a page may ask of it. */
export interface SitePageHandle {
  readonly back: () => void;
  readonly reload: () => void;
}

export interface SitePageProps {
  /** Opens the page once; a new address is a new view. */
  readonly entry: string;
  readonly origin: string;
  readonly serverPort: number;
  /** The stand-in page of the sample workspace. */
  readonly sample?: string | undefined;
  readonly accessibilityLabel: string;
  readonly onReady: (handle: SitePageHandle | undefined) => void;
  readonly onLoading: (loading: boolean) => void;
  /** Where the page is now, and whether it has a page to go back to. */
  readonly onPlace: (place: { readonly path: string; readonly canGoBack: boolean }) => void;
  /** The page asked for something its view does not show. */
  readonly onElsewhere: (load: Exclude<SiteLoad, { readonly kind: "load" | "move" }>) => void;
  /**
   * The view shows the page no longer: it could not load it, its process
   * ended, or it began to load another site before it was stopped.
   */
  readonly onStopped: (reason: "failed" | "gone" | "elsewhere") => void;
}

const FRAME: CSSProperties = { border: 0, width: "100%", height: "100%", background: "white" };

/**
 * The web build opens no real site (`sitePorts.ts`): it shows the sample
 * workspace's stand-in page, in a frame that shares nothing with the app.
 */
export function SitePage(props: SitePageProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const { onReady, sample } = props;
  useEffect(() => {
    onReady({
      back: () => undefined,
      reload: () => {
        if (frame.current !== null) frame.current.srcdoc = sample ?? "";
      },
    });
    return () => onReady(undefined);
  }, [onReady, sample]);
  return (
    <iframe
      onLoad={() => props.onLoading(false)}
      ref={frame}
      sandbox="allow-scripts"
      srcDoc={sample ?? ""}
      style={FRAME}
      title={props.accessibilityLabel}
    />
  );
}
