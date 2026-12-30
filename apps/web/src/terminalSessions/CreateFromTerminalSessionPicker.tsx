import { useEffect, useId, useState } from "react";
import { Check, Terminal } from "../ui/icons";
import type { TerminalSessionClient } from "@octant/client-runtime/terminal-session-client";
import type {
  ProjectId,
  TerminalSessionImportRequest,
  TerminalSessionSummary,
} from "@octant/contracts";
import { relativeTimeLabel } from "../lib/relativeTime";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { PopupSkeletonRows } from "../ui/base/PopupSkeletonRows";
import { peekList } from "../composer/createFromCache";
import {
  loadTerminalSessions,
  TERMINAL_SESSION_TOOL_NAMES,
  terminalSessionsKey,
} from "./terminalSessionsReadAhead";
import { useSessionLabel } from "./useSessionLabel";

export { loadTerminalSessions, TERMINAL_SESSION_TOOL_NAMES } from "./terminalSessionsReadAhead";

const HANDOFF_NOTE =
  "Sessions from Claude Code and Codex in this Project's folders. Choose a text handoff to start a new session with read-only visible conversation. Native adoption is unavailable because this computer cannot verify the source account and exclusive session ownership. Original inputs, tool activity and hidden reasoning are omitted.";

type Listing =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly sessions: ReadonlyArray<TerminalSessionSummary> }
  | { readonly kind: "error"; readonly message: string };

/**
 * The sessions the provider command-line tools kept for the Project's folder
 * on this Mac. Choosing one starts the new thread from its conversation.
 */
export function CreateFromTerminalSessionPicker(props: {
  readonly client: TerminalSessionClient;
  readonly projectId: ProjectId;
  readonly disabled: boolean;
  readonly selected?: TerminalSessionImportRequest;
  readonly onSelect: (session: TerminalSessionSummary) => void;
}) {
  const listboxId = useId();
  const label = useSessionLabel();
  const [listing, setListing] = useState<Listing>(() => {
    const cached = peekList<ReadonlyArray<TerminalSessionSummary>>(
      props.client,
      terminalSessionsKey(props.projectId),
    );
    return cached === undefined ? { kind: "loading" } : { kind: "ready", sessions: cached.value };
  });
  useEffect(() => {
    let alive = true;
    const cached = peekList<ReadonlyArray<TerminalSessionSummary>>(
      props.client,
      terminalSessionsKey(props.projectId),
    );
    setListing(
      cached === undefined ? { kind: "loading" } : { kind: "ready", sessions: cached.value },
    );
    if (cached?.fresh === true) return undefined;
    loadTerminalSessions(props.client, props.projectId).then(
      (sessions) => {
        if (alive) setListing({ kind: "ready", sessions });
      },
      (error: unknown) => {
        if (!alive || cached !== undefined) return;
        setListing({
          kind: "error",
          message: error instanceof Error ? error.message : "Terminal sessions are unavailable.",
        });
      },
    );
    return () => {
      alive = false;
    };
  }, [props.client, props.projectId]);

  return (
    <div className="create-from-issue">
      <p className="oct-menu-detail create-from__note" title={HANDOFF_NOTE}>
        Claude Code and Codex sessions in this Project's folders. The thread starts from what was
        said in one.
      </p>
      {listing.kind === "loading" ? <PopupSkeletonRows label="Looking for sessions…" /> : null}
      {listing.kind === "error" ? (
        <OctantAlert tone="warning">{label(listing.message)}</OctantAlert>
      ) : null}
      {listing.kind === "ready" ? (
        listing.sessions.length === 0 ? (
          <p className="octant-popover-empty" role="status">
            No terminal sessions in this folder.
          </p>
        ) : (
          <ul aria-label="Terminal sessions" className="create-from__list" id={listboxId}>
            {listing.sessions.map((session) => {
              const title = label(session.title);
              const folder =
                session.workingDirectory === undefined
                  ? undefined
                  : label(session.workingDirectory);
              const selected =
                props.selected !== undefined &&
                props.selected.provider === session.provider &&
                String(props.selected.sessionId) === String(session.sessionId);
              return (
                <li key={`${session.provider}:${String(session.sessionId)}`}>
                  <OctantButton
                    aria-pressed={selected}
                    className="octant-popover-option create-from__row"
                    disabled={props.disabled}
                    onClick={() => props.onSelect(session)}
                    title={folder === undefined ? title : `${title}\n${folder}`}
                    type="button"
                    variant="bare"
                  >
                    <Terminal aria-hidden="true" className="create-from__state" size={16} />
                    <span className="create-from__copy">
                      <span className="create-from__title">{title}</span>
                      <span className="oct-menu-detail create-from__meta">
                        {TERMINAL_SESSION_TOOL_NAMES[session.provider]} ·{" "}
                        <time dateTime={session.updatedAt}>
                          {relativeTimeLabel(session.updatedAt)}
                        </time>
                        {/* Every row's path starts the same way, so the row names the
                            folder and the tooltip holds the whole path. */}
                        {folder === undefined ? "" : ` · ${folder.split("/").at(-1) ?? folder}`}
                      </span>
                    </span>
                    {selected ? (
                      <Check
                        aria-hidden="true"
                        className="octant-popover-option__check"
                        size={16}
                      />
                    ) : null}
                  </OctantButton>
                </li>
              );
            })}
          </ul>
        )
      ) : null}
    </div>
  );
}
