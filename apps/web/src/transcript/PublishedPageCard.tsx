import type { ThreadPublishedPage } from "@octant/contracts";
import { ExternalLink, Globe } from "../ui/icons";
import { useContext } from "react";
import { MarkdownLinkActionsContext } from "../markdown/markdownLinkActions";

/**
 * A page a tool call published outside this host, such as a Claude artifact on
 * the person's claude.ai account. Octant never fetches or frames the page: the
 * card names it and opens it in the person's own browser, where their account
 * is signed in. The title came from the service, so it is shown as text only.
 */
export function PublishedPageCard(props: { readonly page: ThreadPublishedPage }) {
  const actions = useContext(MarkdownLinkActionsContext);
  const host = hostOf(props.page.url);
  const title = props.page.title ?? "Published page";
  return (
    <a
      className="made-row"
      href={props.page.url}
      onClick={(event) => {
        event.preventDefault();
        if (actions?.openExternal !== undefined) {
          actions.openExternal(props.page.url);
          return;
        }
        globalThis.open?.(props.page.url, "_blank", "noopener,noreferrer");
      }}
      rel="noreferrer"
      target="_blank"
    >
      <Globe aria-hidden="true" size={16} />
      <span className="made-row__text">
        <span className="made-row__name">{title}</span>
        <span className="made-row__about">Published to {host} · opens in your browser</span>
      </span>
      <ExternalLink aria-hidden="true" size={16} />
    </a>
  );
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "the web";
  }
}
