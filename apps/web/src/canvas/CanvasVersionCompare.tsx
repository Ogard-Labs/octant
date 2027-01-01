import { useState } from "react";
import type { CanvasDefinition } from "@octant/contracts/canvas";
import type { CanvasVersionHistoryEntry } from "@octant/contracts/canvas-revision";
import { diffCanvasDefinitions } from "@octant/domain";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import { canvasBlockLabel } from "./canvasBlockLabel";
import { CanvasView } from "./CanvasView";
import "../styles/artifact-parts.css";

export interface CanvasBlockChange {
  readonly kind: "added" | "removed" | "changed";
  readonly blockId: string;
  readonly label: string;
}

/**
 * What changed between two versions, block by block. Backed by the shared
 * pure structural diff so visual comparison and text summaries stay aligned.
 */
export function compareCanvasVersions(
  earlier: CanvasDefinition,
  later: CanvasDefinition,
): ReadonlyArray<CanvasBlockChange> {
  const diff = diffCanvasDefinitions(earlier, later);
  const byId = new Map(
    [...earlier.blocks, ...later.blocks].map((block) => [String(block.blockId), block]),
  );
  return diff.blocks.map((entry) => {
    const block = byId.get(entry.blockId);
    return {
      kind: entry.kind === "modified" ? "changed" : entry.kind,
      blockId: entry.blockId,
      label: block === undefined ? entry.label : canvasBlockLabel(block),
    };
  });
}

const CHANGE_LABELS = { added: "Added", removed: "Removed", changed: "Changed" } as const;

type CompareMode = "summary" | "visual";

const MODES: ReadonlyArray<{ readonly id: CompareMode; readonly label: string }> = [
  { id: "summary", label: "Summary" },
  { id: "visual", label: "Visual side-by-side" },
];

export function CanvasVersionCompare(props: {
  readonly earlier: {
    readonly sequence: number;
    readonly versionId?: string;
    readonly label?: string;
    readonly definition: CanvasDefinition;
  };
  readonly later: {
    readonly sequence: number;
    readonly versionId?: string;
    readonly label?: string;
    readonly definition: CanvasDefinition;
  };
  readonly history?: ReadonlyArray<CanvasVersionHistoryEntry>;
  readonly onPickVersions?: (earlierVersionId: string, laterVersionId: string) => void;
}) {
  const [mode, setMode] = useState<CompareMode>("summary");
  const diff = diffCanvasDefinitions(props.earlier.definition, props.later.definition);
  const changes = compareCanvasVersions(props.earlier.definition, props.later.definition);
  const earlierLabel = props.earlier.label ?? `v${String(props.earlier.sequence)}`;
  const laterLabel = props.later.label ?? `v${String(props.later.sequence)}`;

  return (
    <section
      aria-label={`Changes from ${earlierLabel} to ${laterLabel}`}
      className="artifact-panel"
    >
      <div className="canvas-compare__toolbar">
        {props.history !== undefined &&
        props.history.length >= 2 &&
        props.onPickVersions !== undefined &&
        props.earlier.versionId !== undefined &&
        props.later.versionId !== undefined ? (
          <div className="canvas-compare__pickers">
            <OctantSelectField
              aria-label="Earlier version"
              onValueChange={(value) => props.onPickVersions?.(value, props.later.versionId ?? "")}
              options={props.history.map((entry) => ({
                id: String(entry.versionId),
                label: `v${String(entry.sequence)} · ${entry.title}`,
              }))}
              value={props.earlier.versionId}
            />
            <span aria-hidden="true">→</span>
            <OctantSelectField
              aria-label="Later version"
              onValueChange={(value) =>
                props.onPickVersions?.(props.earlier.versionId ?? "", value)
              }
              options={props.history.map((entry) => ({
                id: String(entry.versionId),
                label: `v${String(entry.sequence)} · ${entry.title}`,
              }))}
              value={props.later.versionId}
            />
          </div>
        ) : null}
        <OctantToggleGroup<CompareMode>
          aria-label="How to compare"
          onValueChange={(chosen) => {
            const next = chosen[0];
            if (next !== undefined) setMode(next);
          }}
          value={[mode]}
        >
          {MODES.map((option) => (
            <OctantToggleGroupItem key={option.id} value={option.id}>
              {option.label}
            </OctantToggleGroupItem>
          ))}
        </OctantToggleGroup>
      </div>

      {diff.titleChanged ? (
        <p className="artifact-panel__note">
          Title changed from “{props.earlier.definition.title}”.
        </p>
      ) : null}

      {mode === "visual" ? (
        <div className="canvas-compare__visual" data-testid="canvas-compare-visual">
          <div className="canvas-compare__pane">
            <h3>{earlierLabel}</h3>
            <CanvasView input={props.earlier.definition} placement="thread" />
          </div>
          <div className="canvas-compare__pane">
            <h3>{laterLabel}</h3>
            <CanvasView input={props.later.definition} placement="thread" />
          </div>
        </div>
      ) : null}

      {changes.length === 0 ? (
        <p className="artifact-panel__note">No blocks changed.</p>
      ) : (
        <ul className="artifact-lines">
          {changes.map((change, index) => {
            const detail = diff.blocks[index];
            return (
              <li
                className="canvas-compare__change"
                data-change={change.kind}
                key={`${change.kind}:${change.blockId}`}
              >
                <span className="canvas-compare__kind">{CHANGE_LABELS[change.kind]}</span>
                <span>{change.label}</span>
                {detail !== undefined && detail.children.length > 0 ? (
                  <ul className="canvas-compare__children">
                    {detail.children.map((child) => (
                      <li key={`${child.elementKind}:${child.id}`}>
                        {child.kind} {child.elementKind}: {child.label}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
