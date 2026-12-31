import {
  decodePeerThreadReadResponse,
  decodePeerThreadsListResponse,
  decodeRemoteSiblingThreadReference,
  type ComputerEndpoint,
  type ComputerLinkCommand,
  type PeerThreadReadResponse,
  type PeerThreadsListResponse,
  type SiblingThreadState,
} from "@octant/contracts";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useVisibleRefresh } from "../polling/useVisibleRefresh";
import type { HubAdministrationBridge } from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { absoluteTimeFormatter } from "../lib/relativeTime";

interface PreviewProps {
  readonly hub: HubAdministrationBridge;
  readonly peer: ComputerEndpoint;
  readonly version: number;
}

const states: Record<SiblingThreadState, string> = {
  working: "Working",
  "waiting-for-person": "Needs you",
  idle: "Idle",
};

export function ComputerThreadPreview(props: PreviewProps) {
  const [open, setOpen] = useState(false);
  const label = open ? "Close preview" : "Preview threads";
  return (
    <>
      <div className="connections-map__actions">
        <OctantButton
          size="sm"
          variant="secondary"
          type="button"
          aria-expanded={open}
          aria-label={label + " on " + props.peer.name}
          onClick={() => setOpen(!open)}
        >
          {label}
        </OctantButton>
      </div>
      {open && <Preview {...props} />}
    </>
  );
}

function Preview({ hub: { hubAdministrationRequest }, peer, version }: PreviewProps) {
  const region = useRef<HTMLElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const [reference, setReference] = useState<string>();
  const [preview, setPreview] = useState<
    PeerThreadsListResponse | PeerThreadReadResponse | "unavailable"
  >();
  const failed = preview === "unavailable";
  const refresh = useCallback(
    async (signal: AbortSignal) => {
      if (failed) return;
      try {
        const target = { id: peer.id, expectedVersion: version };
        const command: ComputerLinkCommand = reference
          ? {
              ...target,
              kind: "read-thread",
              reference: decodeRemoteSiblingThreadReference(reference),
            }
          : { ...target, kind: "list-threads" };
        const reply = await hubAdministrationRequest("computer-links", command);
        if (signal.aborted) return;
        if (reply.status === 200) {
          if (!reference) return setPreview(decodePeerThreadsListResponse(reply.body));
          const thread = decodePeerThreadReadResponse(reply.body);
          if (thread.reference === reference) return setPreview(thread);
        }
      } catch {
        // Never keep a transcript on screen after losing access.
      }
      if (!signal.aborted) setPreview("unavailable");
    },
    [failed, hubAdministrationRequest, peer.id, version, reference],
  );
  useVisibleRefresh(refresh, undefined, reference ? 5_000 : 15_000);
  useLayoutEffect(() => {
    const view = log.current;
    if (view && followLatest.current) view.scrollTop = view.scrollHeight - view.clientHeight;
  }, [preview]);

  function select(next?: string) {
    region.current?.focus({ preventScroll: true });
    followLatest.current = true;
    setPreview(undefined);
    setReference(next);
  }

  return (
    <section
      ref={region}
      tabIndex={-1}
      className="connections-map__list-copy"
      aria-label={"Read-only preview on " + peer.name}
    >
      <div className="connections-map__actions">
        {reference && (
          <OctantButton size="sm" type="button" variant="secondary" onClick={() => select()}>
            Back to threads
          </OctantButton>
        )}
        <span className="connections-map__node-meta">
          Read only. Pair directly with {peer.name} to interact.
        </span>
      </div>
      {preview === undefined ? (
        <span role="status">Loading preview…</span>
      ) : preview === "unavailable" ? (
        <div className="connections-map__actions">
          <span role="status">Preview unavailable. Check the connection and link access.</span>
          <OctantButton
            size="sm"
            variant="secondary"
            type="button"
            onClick={() => select(reference)}
          >
            Retry
          </OctantButton>
        </div>
      ) : "threads" in preview ? (
        <div className="connections-map__thread-preview">
          {preview.threads.length === 0 && (
            <span role="status">No open threads shared with this computer.</span>
          )}
          {preview.threads.map((row) => (
            <div className="connections-map__plan-row" key={row.reference}>
              <div className="connections-map__list-copy">
                <span className="connections-map__plan-pair">{row.title}</span>
                <span className="connections-map__node-meta">
                  {[row.projectTitle, row.kind === "worker" && "Worker", states[row.state]]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              <OctantButton
                type="button"
                variant="secondary"
                size="sm"
                aria-label={"Follow " + row.title}
                onClick={() => select(row.reference)}
              >
                Follow
              </OctantButton>
            </div>
          ))}
          {preview.truncated && (
            <span className="connections-map__node-meta">Recently updated threads only.</span>
          )}
        </div>
      ) : (
        <>
          <span className="connections-map__plan-pair" role="status">
            {preview.title} · {states[preview.state]}
          </span>
          {preview.truncated && (
            <span className="connections-map__node-meta">Recent messages only.</span>
          )}
          <div
            ref={log}
            className="connections-map__thread-preview"
            role="log"
            aria-label="Recent messages"
            tabIndex={0}
            onScroll={({ currentTarget: view }) => {
              followLatest.current = view.scrollHeight - view.scrollTop - view.clientHeight <= 4;
            }}
          >
            {!preview.transcript.length && <span>No messages yet.</span>}
            {preview.transcript.map((entry) => (
              <div key={entry.occurredAt + entry.role}>
                <span className="connections-map__node-meta">
                  {entry.role === "user" ? "Prompt" : "Assistant"} ·{" "}
                  {absoluteTimeFormatter.format(entry.occurredAt)}
                </span>
                <p dir="auto">{entry.text}</p>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
