import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import { CANVAS_EXPORT_FOLDER_TARGET_ID } from "@octant/contracts/canvas-export";
import type {
  CanvasExportApprovalCard,
  CanvasExportFormat,
  CanvasExportHistory,
  CanvasExportHistoryEntry,
} from "@octant/contracts/canvas-export";
import { useEffect, useId, useRef, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { absoluteTimeFormatter } from "../lib/relativeTime";

export const FOLDER_TARGET = CANVAS_EXPORT_FOLDER_TARGET_ID;
export const FORMAT_LABEL: Record<CanvasExportFormat, string> = {
  markdown: "Markdown",
  html: "HTML",
  "share-document": "Artifact page",
  png: "PNG images",
  pdf: "PDF",
  // The existing journal records the file format, without a rendering choice.
  pptx: "PowerPoint (.pptx)",
};

type ReadHistory = NonNullable<CanvasClient["exportHistory"]>;

interface HistoryProps {
  readonly canvasId: CanvasExportHistory["canvasId"];
  readonly scope: CanvasExportHistory["scope"];
  readonly loadHistory: ReadHistory | undefined;
  readonly revisionKey?: string;
}

function useHistory({ canvasId, scope, loadHistory, revisionKey }: HistoryProps) {
  const [history, setHistory] = useState<CanvasExportHistory | "unavailable">();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (loadHistory === undefined) return;
    let active = true;
    void loadHistory(canvasId, scope).then(
      (result) => {
        if (!active) return;
        setHistory(result.canvasId === canvasId && result.scope === scope ? result : "unavailable");
      },
      () => {
        if (active) setHistory("unavailable");
      },
    );
    return () => {
      active = false;
    };
  }, [canvasId, scope, loadHistory, revision, revisionKey]);
  function refresh() {
    setHistory(undefined);
    setRevision((value) => value + 1);
  }
  return { history, refresh };
}

function version(entry: Pick<CanvasExportHistoryEntry, "sequence" | "format" | "frameCount">) {
  const count = entry.frameCount;
  const frames =
    count === undefined ? "" : count === 1 ? " · 1 selected frame" : ` · ${count} selected frames`;
  return `Version ${entry.sequence} · ${FORMAT_LABEL[entry.format]}${frames}`;
}

function status(entry: CanvasExportHistoryEntry) {
  switch (entry.outcome.kind) {
    case "saved":
      return "Saved locally";
    case "exported":
      return "Exported";
    case "unconfirmed":
      return "Not confirmed. Check the destination before exporting again.";
    case "refused":
      return entry.outcome.message;
  }
}

export function CanvasExportHistoryView(props: HistoryProps) {
  const { history, refresh } = useHistory(props);
  const pathId = useId();
  if (history === "unavailable") {
    return (
      <div className="artifact-panel__note">
        Export history is unavailable.{" "}
        <OctantButton type="button" size="sm" variant="ghost" onClick={refresh}>
          Check history
        </OctantButton>
      </div>
    );
  }
  const latest = history?.entries[0];
  if (history === undefined || latest === undefined) return null;
  const confirmed = history.entries.find(
    ({ outcome }) => outcome.kind === "saved" || outcome.kind === "exported",
  );
  const destination = (entry: CanvasExportHistoryEntry) =>
    props.scope === "folder" ? "" : ` · ${entry.destinationLabel}`;
  return (
    <section className="canvas-export__history" aria-label="Recent exports">
      {latest === confirmed ||
      (latest.outcome.kind === "unconfirmed" && latest.outcome.interrupted) ? null : (
        <p className="artifact-panel__note">
          {version(latest)}
          {destination(latest)} · {status(latest)}
        </p>
      )}
      {confirmed === undefined ? null : (
        <p>
          {confirmed.outcome.kind === "saved" ? "Last saved locally" : "Last exported"} ·{" "}
          {version(confirmed)}
          {destination(confirmed)}
          {history.currentSequence > confirmed.sequence ? (
            <span className="artifact-panel__note">
              {" "}
              · Version {history.currentSequence} is newer.
            </span>
          ) : null}
        </p>
      )}
      <OctantCollapsible summary="Export history">
        <ol className="canvas-export__statuses">
          {history.entries.map((entry) => (
            <li key={entry.exportId}>
              <span>
                {version(entry)}
                {destination(entry)} · {status(entry)}
              </span>
              <time dateTime={entry.recordedAt}>
                {absoluteTimeFormatter.format(entry.recordedAt)}
              </time>
              {entry.outcome.kind === "saved" ? (
                <div className="canvas-export__folder">
                  <span id={`${pathId}-${entry.exportId}`} className="canvas-export__folder-path">
                    {entry.format === "png" ? "First image · " : ""}
                    {entry.outcome.path}
                  </span>
                  <CopySavedPath
                    path={entry.outcome.path}
                    describedBy={`${pathId}-${entry.exportId}`}
                  />
                </div>
              ) : null}
            </li>
          ))}
        </ol>
      </OctantCollapsible>
    </section>
  );
}

export type LostExport = Pick<
  CanvasExportApprovalCard,
  | "canvasId"
  | "approvalId"
  | "versionId"
  | "sequence"
  | "format"
  | "targetId"
  | "destinationLabel"
  | "destinationPath"
> & {
  readonly reason: "lost" | "conflict" | "unrecorded";
  readonly frameCount: number | undefined;
};

/** This view has no prepare or decide callback. Only the exact approval can settle the question. */
export function CanvasExportRecovery(
  props: Omit<HistoryProps, "canvasId"> & {
    readonly lost: LostExport;
    readonly onClose: (() => void) | undefined;
  },
) {
  const { lost } = props;
  // History has no digest, frame IDs or URL to resolve a contradictory receipt.
  const loadHistory = lost.reason === "lost" ? props.loadHistory : undefined;
  const { history, refresh } = useHistory({
    canvasId: lost.canvasId,
    scope: props.scope,
    loadHistory,
  });
  const result = useRef<HTMLParagraphElement>(null);
  const match =
    history === "unavailable"
      ? undefined
      : history?.entries.find(
          (entry) =>
            entry.approvalId === lost.approvalId &&
            entry.versionId === lost.versionId &&
            entry.sequence === lost.sequence &&
            entry.targetId === lost.targetId &&
            (lost.targetId === FOLDER_TARGET || entry.destinationLabel === lost.destinationLabel) &&
            entry.format === lost.format &&
            entry.frameCount === lost.frameCount &&
            (entry.outcome.kind !== "exported" || lost.targetId !== FOLDER_TARGET) &&
            (entry.outcome.kind !== "saved" ||
              (lost.targetId === FOLDER_TARGET && entry.outcome.path === lost.destinationPath)),
        );
  const uncertain = match === undefined || match.outcome.kind === "unconfirmed";
  const check =
    lost.targetId === FOLDER_TARGET
      ? `Check the folder before trying again.${lost.destinationPath === undefined ? "" : ` Expected path · ${lost.destinationPath}`}`
      : `Check ${lost.destinationLabel} before exporting again.`;
  return (
    <div className="artifact-panel" data-dialog-body="true" data-testid="canvas-export-panel">
      <OctantDialogHeader
        title={props.scope === "folder" ? "Save a copy" : "Export"}
        titleId="canvas-export-title"
      />
      <p
        className="artifact-panel__note"
        id="canvas-export-description"
        role="status"
        tabIndex={-1}
        ref={result}
      >
        {lost.reason === "unrecorded" ? "Octant could not record the export result. " : null}
        {match === undefined || match.outcome.kind === "unconfirmed"
          ? `Octant couldn’t confirm this export. ${version(lost)}. ${check}`
          : `${status(match)} · ${version(match)} · ${match.outcome.kind === "saved" ? match.outcome.path : match.destinationLabel}`}
      </p>
      {history === "unavailable" ? (
        <p className="artifact-panel__note">Export history is unavailable.</p>
      ) : null}
      <OctantDialogFooter>
        {match?.outcome.kind === "saved" ? <CopySavedPath path={match.outcome.path} /> : null}
        {!uncertain || loadHistory === undefined ? null : (
          <OctantButton
            type="button"
            variant="secondary"
            disabled={history === undefined}
            onClick={() => {
              // The button can disappear when this read finds a receipt.
              result.current?.focus();
              refresh();
            }}
          >
            {history === undefined ? "Checking history…" : "Check history"}
          </OctantButton>
        )}
        {props.onClose === undefined ? null : (
          <OctantButton type="button" onClick={props.onClose}>
            Done
          </OctantButton>
        )}
      </OctantDialogFooter>
    </div>
  );
}

export function CopySavedPath({
  path,
  describedBy,
}: {
  readonly path: string;
  readonly describedBy?: string;
}) {
  const [label, setLabel] = useState("Copy path");
  async function copy() {
    try {
      await navigator.clipboard.writeText(path);
      setLabel("Path copied");
    } catch {
      setLabel("Could not copy path. Try again");
    }
  }
  return (
    <div>
      <OctantButton
        type="button"
        aria-describedby={describedBy}
        size="sm"
        variant="secondary"
        onClick={() => void copy()}
      >
        {label}
      </OctantButton>
    </div>
  );
}
