import { useId } from "react";
import { SettingsState } from "../settings/primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { field, type HubEntranceAction } from "./hubEntranceAction";
import { interfaceLocale } from "../theme/interfaceLocale";
import "../styles/hub-entrance.css";

/**
 * This computer's read-only visitor links, as the thread's Share with visitor
 * dialog and Settings both show them. Stop sharing revokes a link at once
 * (hub-and-spokes.md, Visitor links).
 */

export interface VisitorLink {
  readonly linkId: string;
  readonly mode: string;
  readonly threadId: string;
  readonly scope: "read";
  readonly expiresAt: number;
  readonly opened: boolean;
}

export interface VisitorsView {
  readonly links: ReadonlyArray<VisitorLink>;
  readonly published: boolean;
  /** The hub's own switch and counts, on the hub only. */
  readonly hub?: { readonly enabled: boolean; readonly grants: number; readonly streams: number };
}

export function readVisitors(value: unknown): VisitorsView | undefined {
  const spoke = field(value, "spoke");
  const links = field(spoke, "links");
  if (!Array.isArray(links)) return undefined;
  const hub = field(value, "hub");
  const enabled = field(hub, "enabled");
  const grants = field(hub, "grants");
  const streams = field(hub, "streams");
  return {
    links: links.flatMap((entry: unknown) => {
      const linkId = field(entry, "linkId");
      const mode = field(entry, "mode");
      const threadId = field(entry, "threadId");
      const scope = field(entry, "scope");
      const expiresAt = field(entry, "expiresAt");
      return typeof linkId === "string" &&
        typeof mode === "string" &&
        typeof threadId === "string" &&
        scope === "read" &&
        typeof expiresAt === "number"
        ? [{ linkId, mode, threadId, scope, expiresAt, opened: field(entry, "opened") === true }]
        : [];
    }),
    published: field(spoke, "published") !== false,
    ...(typeof enabled === "boolean"
      ? {
          hub: {
            enabled,
            grants: typeof grants === "number" ? grants : 0,
            streams: typeof streams === "number" ? streams : 0,
          },
        }
      : {}),
  };
}

export const VISITOR_REFUSALS: Readonly<Record<string, string>> = {
  "public-not-granted": "Check Public entrance and Visitor links in Settings on this computer.",
  "not-a-member": "Check Public entrance in Settings.",
  "unknown-thread": "That thread is archived or gone, so it cannot be shared.",
  full: "This computer already shares as many links as it can. Stop one first.",
  "unknown-link": "That link already ended.",
};

function until(at: number): string {
  return new Date(at).toLocaleString(interfaceLocale, { dateStyle: "medium", timeStyle: "short" });
}

export function VisitorLinkList(props: {
  readonly view: VisitorsView;
  readonly action: HubEntranceAction;
  readonly onChanged: () => Promise<void>;
  /** Names the thread a link shares, where the list mixes threads. */
  readonly threadLabel?: (link: VisitorLink) => string;
  /** Told once a link is stopped, so a caller showing it once can forget it. */
  readonly onStopped?: (linkId: string) => void;
  /** The view could not be read again, so nothing may act on its rows. */
  readonly stale?: boolean;
}) {
  const { view, action } = props;
  const staleId = useId();
  const stale = props.stale === true;
  const staleHint = "These may be out of date. Actions return once Octant reads them again.";

  const stop = async (link: VisitorLink) => {
    const body = await action.run(
      "visitor-stop",
      { linkId: link.linkId },
      "stopped",
      "Octant could not stop sharing that link.",
      VISITOR_REFUSALS,
    );
    if (body !== undefined) {
      props.onStopped?.(link.linkId);
      action.say({ kind: "success", text: "Stopped sharing. The link's next request is refused." });
    }
    await props.onChanged();
  };

  return (
    <>
      {!stale || view.links.length === 0 ? null : (
        <p className="setrow-hint" id={staleId}>
          {staleHint}
        </p>
      )}
      {view.links.length === 0 ? (
        <SettingsState kind="empty">Nothing is shared with a visitor.</SettingsState>
      ) : (
        <ul aria-label="Visitor links" className="setgroup">
          {view.links.map((link) => (
            <li className="setrow" key={link.linkId}>
              <span className="setrow-label">
                {props.threadLabel === undefined ? "Read only" : props.threadLabel(link)}
              </span>
              <p className="setrow-hint">
                {[
                  ...(props.threadLabel === undefined ? [] : ["Read only"]),
                  `until ${until(link.expiresAt)}`,
                  link.opened ? "opened" : "not opened yet",
                ].join(" · ")}
              </p>
              <div className="setrow-control">
                <OctantButton
                  aria-label={`Stop sharing ${props.threadLabel?.(link) ?? "this link"}, read only`}
                  aria-describedby={stale ? staleId : undefined}
                  disabled={action.busy || stale}
                  onClick={() => void stop(link)}
                  size="sm"
                  variant="secondary"
                >
                  Stop sharing
                </OctantButton>
              </div>
            </li>
          ))}
        </ul>
      )}
      {view.published ? null : (
        <p className="setrow-hint">
          The hub has not taken the latest links yet; this computer tries again shortly.
        </p>
      )}
    </>
  );
}
