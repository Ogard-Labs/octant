import type { ZenReferenceElementPayload } from "@octant/contracts/zen";
import { octantButtonClassName } from "../../ui/base/OctantButton";
import { ExternalLink } from "../../ui/icons";

export interface ZenReferenceProps {
  readonly element: ZenReferenceElementPayload;
}

/**
 * References never execute caller-supplied content. A small allowlist derives a
 * YouTube no-cookie embed without following redirects; every other reference is
 * an explicit external link only.
 */
function parseReferenceUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

export function ZenReference({ element }: ZenReferenceProps) {
  const url = parseReferenceUrl(element.url);
  if (url === null) {
    const fallbackLabel = element.label ?? "Link";
    return (
      <section aria-label={`Reference ${fallbackLabel}`} className="zen-reference">
        <p className="zen-reference__blocked">This address can't be opened.</p>
      </section>
    );
  }
  const label = element.label ?? url.hostname;
  const embedUrl = toYouTubeEmbedUrl(url);

  return (
    <section aria-label={`Reference ${label}`} className="zen-reference">
      {/* Where it goes is said beside the name, which may say anything. */}
      <p className="zen-reference__url" title={element.url}>
        {`${url.hostname}${url.pathname === "/" ? "" : url.pathname}`}
      </p>
      {embedUrl === null ? null : (
        <iframe
          allow="fullscreen"
          className="zen-reference__embed"
          referrerPolicy="no-referrer"
          sandbox="allow-presentation allow-scripts"
          src={embedUrl}
          title={`Embedded ${label}`}
        />
      )}
      <a
        aria-label={`Open ${url.hostname} in the browser`}
        className={octantButtonClassName({ size: "default", variant: "secondary" })}
        href={element.url}
        rel="noreferrer"
        target="_blank"
      >
        Open link
        <ExternalLink aria-hidden="true" size={12} />
      </a>
    </section>
  );
}

function toYouTubeEmbedUrl(url: URL): string | null {
  const hostname = url.hostname.toLowerCase();
  let videoId: string | null = null;
  if (hostname === "youtu.be") {
    videoId = url.pathname.split("/").filter(Boolean)[0] ?? null;
  } else if (
    hostname === "youtube.com" ||
    hostname === "www.youtube.com" ||
    hostname === "m.youtube.com"
  ) {
    if (url.pathname === "/watch") videoId = url.searchParams.get("v");
    else if (url.pathname.startsWith("/shorts/") || url.pathname.startsWith("/embed/")) {
      videoId = url.pathname.split("/").filter(Boolean)[1] ?? null;
    }
  } else if (hostname === "www.youtube-nocookie.com" && url.pathname.startsWith("/embed/")) {
    videoId = url.pathname.split("/").filter(Boolean)[1] ?? null;
  }
  if (videoId === null || !/^[A-Za-z0-9_-]{6,64}$/.test(videoId)) return null;
  return `https://www.youtube-nocookie.com/embed/${videoId}`;
}
